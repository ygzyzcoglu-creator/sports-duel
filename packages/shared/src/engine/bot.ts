import { attackPlans, defensePlans } from './rules';
import { blend, other, outfield, type TurnFlags } from './core';
import { nextRandom } from './rng';
import { footballOdds } from './football';
import { basketballOdds } from './basketball';
import { cardBlocker, defaultKeyPlayer, validateAction } from './match';
import type { CardPlay, MatchState, Side, TurnAction } from './types';

export type BotLevel = 'easy' | 'normal' | 'hard';
export const BOT_LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];

const NO_FLAGS = (): TurnFlags => [new Set(), new Set()];

/** Expected points of one possession, without card effects. Deterministic (no RNG). */
export function expectedPoints(st: MatchState, att: Side, a: TurnAction, d: TurnAction): number {
  if (st.sport === 'football') {
    const o = footballOdds(st, att, a, d, NO_FLAGS());
    return o.pChance * (1 - o.pOffside) * o.pScore;
  }
  const o = basketballOdds(st, att, a, d, NO_FLAGS());
  const pc = o.pChance * (1 - o.pSteal);
  return pc * (o.pScore * o.points + (1 - o.pScore) * o.pOreb * o.pPutback);
}

/** Frequency model of what `side` did in a role so far (Laplace-smoothed). */
function tendencies(st: MatchState, side: Side, role: 'attack' | 'defense'): Map<string, number> {
  const plans = role === 'attack' ? attackPlans(st.sport) : defensePlans(st.sport);
  const counts = new Map(plans.map((p) => [p.id, 1]));
  for (const r of st.log) {
    const isAtt = r.attacker === side;
    if ((role === 'attack') !== isAtt) continue;
    const plan = r.actions[side].plan;
    counts.set(plan, (counts.get(plan) ?? 1) + 1);
  }
  const total = [...counts.values()].reduce((s, v) => s + v, 0);
  return new Map([...counts].map(([k, v]) => [k, v / total]));
}

function pickSoft<T>(st: MatchState, items: { item: T; score: number }[], temperature: number): T {
  if (temperature <= 0) return items.reduce((b, x) => (x.score > b.score ? x : b)).item;
  const max = Math.max(...items.map((x) => x.score));
  const w = items.map((x) => Math.exp((x.score - max) / temperature));
  let r = nextRandom(st) * w.reduce((s, v) => s + v, 0);
  for (let i = 0; i < items.length; i++) if ((r -= w[i]!) <= 0) return items[i]!.item;
  return items[items.length - 1]!.item;
}

const TEMP: Record<BotLevel, number> = { easy: 0.25, normal: 0.04, hard: 0.01 };

export function botAction(st: MatchState, side: Side, level: BotLevel): TurnAction {
  const opp = other(side);
  const attacking = st.possession === side;
  let action: TurnAction;

  if (attacking) {
    const defModel = level === 'easy' ? null : tendencies(st, opp, 'defense');
    const options: { item: TurnAction; score: number }[] = [];
    for (const plan of attackPlans(st.sport)) {
      const key = defaultKeyPlayer(st, side, plan.id);
      let ev = 0;
      for (const dp of defensePlans(st.sport)) {
        const prob = defModel ? defModel.get(dp.id) ?? 0 : 1 / defensePlans(st.sport).length;
        // Assume a marking opponent guesses our most dangerous player for this plan.
        const d: TurnAction = { plan: dp.id, cards: [], markTarget: dp.needsTarget ? key.uid : undefined };
        ev += prob * expectedPoints(st, side, { plan: plan.id, keyPlayer: key.uid, cards: [] }, d);
      }
      options.push({ item: { plan: plan.id, keyPlayer: key.uid, cards: [] }, score: ev });
    }
    action = level === 'easy' && nextRandom(st) < 0.35 ? options[Math.floor(nextRandom(st) * options.length)]!.item : pickSoft(st, options, TEMP[level]);
  } else {
    const attModel = level === 'easy' ? null : tendencies(st, opp, 'attack');
    const options: { item: TurnAction; score: number }[] = [];
    for (const dp of defensePlans(st.sport)) {
      const targets = dp.needsTarget ? [...outfield(st, opp)].sort((a, b) => b.overall - a.overall).slice(0, 2).map((p) => p.uid) : [undefined];
      for (const markTarget of targets) {
        let ev = 0;
        for (const ap of attackPlans(st.sport)) {
          const prob = attModel ? attModel.get(ap.id) ?? 0 : 1 / attackPlans(st.sport).length;
          const key = defaultKeyPlayer(st, opp, ap.id);
          ev += prob * expectedPoints(st, opp, { plan: ap.id, keyPlayer: key.uid, cards: [] }, { plan: dp.id, markTarget, cards: [] });
        }
        options.push({ item: { plan: dp.id, markTarget, cards: [] }, score: -ev });
      }
    }
    action = level === 'easy' && nextRandom(st) < 0.35 ? options[Math.floor(nextRandom(st) * options.length)]!.item : pickSoft(st, options, TEMP[level]);
  }

  action.cards = chooseCards(st, side, action, level);
  // Safety net: never submit an illegal move.
  if (validateAction(st, side, action)) action.cards = [];
  return action;
}

function chooseCards(st: MatchState, side: Side, action: TurnAction, level: BotLevel): CardPlay[] {
  const s = st.sides[side];
  const opp = other(side);
  const attacking = st.possession === side;
  if (level === 'easy' && nextRandom(st) < 0.5) return [];
  const scored = s.hand
    .map((h) => ({ h, card: st.book[h.cardId]! }))
    .filter(({ card }) => !cardBlocker(st, side, card))
    .filter(({ card }) => card.data.effect !== 'combo_two_players' || action.plan === 'drive' || action.plan === 'post')
    .map(({ h, card }) => {
      const power = Object.values(card.data.modifiers).reduce((sum, v) => sum + Math.abs(v), 0) * card.data.durationTurns;
      // Prefer cards that fit the situation; hard bots save expensive cards for the late game.
      let value = power / card.data.cost;
      if (card.data.phase === (attacking ? 'attack' : 'defense')) value *= 1.3;
      if (level === 'hard' && card.data.cost >= 3 && st.turn < st.maxTurns / 2) value *= 0.6;
      return { h, card, value };
    })
    .sort((a, b) => b.value - a.value);

  const plays: CardPlay[] = [];
  let momentum = s.momentum;
  const keep = level === 'hard' ? 1 : 0;
  for (const { h, card } of scored) {
    if (plays.length >= 2 || card.data.cost > momentum - (plays.length ? keep : 0)) continue;
    let target: string | undefined;
    if (card.data.target === 'own_player') {
      const gkCard = Object.keys(card.data.modifiers).some((k) => ['reflex', 'diving', 'handling', 'positioning'].includes(k));
      target = gkCard ? s.players.find((p) => p.slot === 'GK')?.uid : attacking ? action.keyPlayer : bestBy(st, side, 'defense');
      if (!target) continue;
    } else if (card.data.target === 'opponent_player') {
      target = attacking ? bestBy(st, opp, 'defense') : likelyKey(st, opp);
    }
    plays.push({ hid: h.hid, target });
    momentum -= card.data.cost;
  }
  return plays;
}

function bestBy(st: MatchState, side: Side, stat: string) {
  return [...outfield(st, side)].sort((a, b) => blend(st, side, b, { [stat]: 1 }, []) - blend(st, side, a, { [stat]: 1 }, []))[0]?.uid;
}

function likelyKey(st: MatchState, side: Side) {
  const model = tendencies(st, side, 'attack');
  const plan = [...model].sort((a, b) => b[1] - a[1])[0]![0];
  return defaultKeyPlayer(st, side, plan).uid;
}
