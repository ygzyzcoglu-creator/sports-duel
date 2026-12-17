/**
 * Evaluation helpers shared by the bots: expected points of a possession, opponent models from the
 * public match log, and "what if I played these cards" without touching the real match state.
 * Everything here is deterministic (no RNG) and only reads information the bot's side may know:
 * plans, key players and mark targets of past turns are revealed to both players after each turn.
 */
import { attackPlans, defensePlans } from './rules';
import { findPlayer, other, type TurnFlags } from './core';
import { footballOdds } from './football';
import { basketballOdds } from './basketball';
import type { ActiveEffect, CardPlay, MatchState, Side, TurnAction } from './types';

export const noFlags = (): TurnFlags => [new Set(), new Set()];

/** Expected points of one possession for `att`, given both actions and this turn's card flags. */
export function expectedPoints(st: MatchState, att: Side, a: TurnAction, d: TurnAction, flags: TurnFlags = noFlags()): number {
  if (st.sport === 'football') {
    const o = footballOdds(st, att, a, d, flags);
    let ev = o.pChance * (1 - o.pOffside) * o.pScore;
    // A stopped attack can still give a free kick to the attacker (Kayarak Müdahale).
    if (flags[other(att)].has('foul_risk') && !o.freeKick) ev += (1 - o.pChance) * 0.2 * Math.max(0.05, o.pScore * 0.75);
    return ev;
  }
  const o = basketballOdds(st, att, a, d, flags);
  const pc = o.pChance * (1 - o.pSteal);
  return pc * (o.pScore * o.points + (1 - o.pScore) * o.pOreb * o.pPutback);
}

/** Laplace-smoothed frequency of the plans `side` chose in a role so far. */
export function planFrequencies(st: MatchState, side: Side, role: 'attack' | 'defense'): Map<string, number> {
  const plans = role === 'attack' ? attackPlans(st.sport) : defensePlans(st.sport);
  const counts = new Map(plans.map((p) => [p.id, 1]));
  for (const r of st.log) {
    if ((r.attacker === side) !== (role === 'attack')) continue;
    const plan = r.actions[side].plan;
    counts.set(plan, (counts.get(plan) ?? 1) + 1);
  }
  const total = [...counts.values()].reduce((s, v) => s + v, 0);
  return new Map([...counts].map(([k, v]) => [k, v / total]));
}

/** Past choices of `side` in a role as option keys (see `optionKey`), oldest first. */
export function pastChoices(st: MatchState, side: Side, role: 'attack' | 'defense'): string[] {
  const out: string[] = [];
  for (const r of st.log) {
    if ((r.attacker === side) !== (role === 'attack')) continue;
    const a = r.actions[side];
    if (a.timedOut) continue;
    out.push(optionKey({ plan: a.plan, keyPlayer: role === 'attack' ? a.keyPlayer : undefined, markTarget: role === 'defense' ? a.markTarget : undefined, cards: [] }));
  }
  return out;
}

export const optionKey = (a: TurnAction) => `${a.plan}|${a.keyPlayer ?? ''}|${a.markTarget ?? ''}`;

/**
 * Runs `fn` as if `side` had played `plays` this turn (same effects as the engine's playCards),
 * then restores the state exactly. `minDuration` keeps only effects that last at least that many
 * turns (2 = "still active next turn").
 */
export function withCards<T>(st: MatchState, side: Side, plays: CardPlay[], flags: TurnFlags, fn: () => T, minDuration = 1): T {
  const savedEffects = st.effects;
  const energy: { side: Side; uid: string; value: number }[] = [];
  const opp = other(side);
  st.effects = [...st.effects];
  try {
    for (const play of plays) {
      const hc = st.sides[side].hand.find((h) => h.hid === play.hid);
      if (!hc) continue;
      const card = st.book[hc.cardId]!;
      if (minDuration <= 1 && card.data.effect) flags[side].add(card.data.effect);
      if (card.data.durationTurns < minDuration) continue;
      let modifiers = { ...card.data.modifiers } as Record<string, number>;
      if (card.kind === 'defense' && flags[opp].has('tax_defense_card'))
        modifiers = Object.fromEntries(Object.entries(modifiers).map(([k, v]) => [k, Math.round(v / 2)]));
      const targetSide = card.data.target.startsWith('own') ? side : opp;
      const targetPlayer = card.data.target.endsWith('player') ? (play.target ?? null) : null;
      const eff: ActiveEffect = {
        eid: 'what-if', cardId: card.id, name: card.name, owner: side, targetSide, targetPlayer, modifiers,
        poison: card.kind === 'poison', turnsLeft: card.data.durationTurns,
      };
      st.effects.push(eff);
      if (card.data.effect === 'boost_forward_speed' && st.sport === 'football')
        for (const p of st.sides[side].players.filter((x) => x.slot === 'FWD')) st.effects.push({ ...eff, targetPlayer: p.uid, modifiers: { speed: 3 } });
      if (card.data.effect === 'energy_drain' && targetPlayer) {
        const t = findPlayer(st, targetSide, targetPlayer);
        if (t) { energy.push({ side: targetSide, uid: t.uid, value: t.energy }); t.energy = Math.max(0, t.energy - 15); }
      }
    }
    return fn();
  } finally {
    st.effects = savedEffects;
    for (const e of energy) findPlayer(st, e.side, e.uid)!.energy = e.value;
  }
}
