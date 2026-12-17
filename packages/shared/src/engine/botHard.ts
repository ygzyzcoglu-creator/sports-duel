/**
 * "Zor" bot. Two ideas make it stronger than the normal bot without any hidden information:
 *
 * 1. Plans are a guessing game (attack plan + key player vs defence plan + mark target), so a
 *    fixed "best" choice is exploitable. The bot builds the payoff matrix of expected points for
 *    every option pair, solves it for the equilibrium mix (regret matching), and samples from it:
 *    it cannot be read. When the opponent's revealed history shows a real habit, it shifts part of
 *    its mix towards the best answer to that habit — the more evidence and the bigger the gain,
 *    the more it exploits.
 * 2. Tactic cards are judged by what they actually do: each affordable play (1–2 cards, with
 *    targets) is evaluated with the real odds formulas against the expected defence/attack, plus
 *    what lingering effects are worth next turn, minus the value of the momentum and the card
 *    spent (which falls to zero as the match runs out). Plan and cards are chosen together when a
 *    card changes the picture (a free kick, a long-range shot card, an offside trap).
 *
 * The bot only reads what its side may know: its own hand, public state and the revealed log.
 * Its random draws come from the match RNG, so a match stays reproducible from its seed.
 */
import { MATCH_RULES, attackPlans, defensePlans } from './rules';
import { other, outfield, goalkeeper, type TurnFlags } from './core';
import { nextRandom } from './rng';
import { cardBlocker, defaultKeyPlayer, validateAction } from './match';
import { expectedPoints, noFlags, optionKey, withCards } from './botEval';
import type { BookCard, CardPlay, MatchState, Side, TurnAction } from './types';

const GK_STATS = new Set(['reflex', 'diving', 'handling', 'positioning']);

/** Tuning (checked by server/src/sim/botBench.ts). */
export const HARD_BOT = {
  solverIterations: 400,
  /** Prior weight (in observed turns) of the equilibrium when modelling the opponent. */
  /** Older turns count less when scoring the opponent models. */
  modelDecay: 0.85,
  /** How sharply the "counter" model answers my past choices (points). */
  counterTemperature: 0.015,
  /** Exploitation share grows with evidence n as n / (n + exploitHalf) … */
  exploitHalf: 0.5,
  /** … and with the expected gain over the equilibrium, saturating at this many points. */
  exploitGainFull: 0.01,
  maxExploit: 1,
  /** Softness of the best response (points): options a few hundredths of a goal behind the best still get some weight. */
  exploitTemperature: 0.004,
  /** Value of one momentum point / one hand card, early in the match (scaled down to 0 at the end). */
  momentumValue: 0.012,
  cardValue: 0.006,
  /** Next-turn value of lingering effects is discounted (the opponent will react). */
  lingerDiscount: 0.7,
  /** Switch to another option when cards make it this much better than the sampled one. */
  switchMargin: 0.06,
};

interface Game { att: TurnAction[]; def: TurnAction[]; m: number[][] }

function attackOptions(st: MatchState, side: Side): TurnAction[] {
  const out: TurnAction[] = [];
  const players = st.sport === 'football' ? outfield(st, side) : st.sides[side].players;
  for (const plan of attackPlans(st.sport))
    for (const p of players) out.push({ plan: plan.id, keyPlayer: p.uid, cards: [] });
  return out;
}

function defenseOptions(st: MatchState, side: Side): TurnAction[] {
  const out: TurnAction[] = [];
  for (const plan of defensePlans(st.sport)) {
    if (!plan.needsTarget) { out.push({ plan: plan.id, cards: [] }); continue; }
    for (const p of outfield(st, other(side))) out.push({ plan: plan.id, markTarget: p.uid, cards: [] });
  }
  return out;
}

function buildGame(st: MatchState, att: Side): Game {
  const a = attackOptions(st, att);
  const d = defenseOptions(st, other(att));
  return { att: a, def: d, m: a.map((x) => d.map((y) => expectedPoints(st, att, x, y))) };
}

/** Zero-sum equilibrium by regret matching (average strategies converge). Attacker maximises. */
export function solveZeroSum(m: number[][], iterations = HARD_BOT.solverIterations): { x: number[]; y: number[]; value: number } {
  const R = m.length;
  const C = m[0]!.length;
  const rRegret = new Array(R).fill(0);
  const cRegret = new Array(C).fill(0);
  const xSum = new Array(R).fill(0);
  const ySum = new Array(C).fill(0);
  const strategy = (regret: number[]) => {
    const pos = regret.map((r) => Math.max(0, r));
    const t = pos.reduce((s, v) => s + v, 0);
    return t > 0 ? pos.map((v) => v / t) : regret.map(() => 1 / regret.length);
  };
  for (let it = 0; it < iterations; it++) {
    const x = strategy(rRegret);
    const y = strategy(cRegret);
    const rowVals = m.map((row) => row.reduce((s, v, j) => s + v * y[j]!, 0));
    const colVals = Array.from({ length: C }, (_, j) => m.reduce((s, row, i) => s + row[j]! * x[i]!, 0));
    const v = rowVals.reduce((s, rv, i) => s + rv * x[i]!, 0);
    for (let i = 0; i < R; i++) rRegret[i] += rowVals[i]! - v;
    for (let j = 0; j < C; j++) cRegret[j] += v - colVals[j]!; // the column player minimises
    for (let i = 0; i < R; i++) xSum[i] += x[i]!;
    for (let j = 0; j < C; j++) ySum[j] += y[j]!;
  }
  const x = xSum.map((v) => v / iterations);
  const y = ySum.map((v) => v / iterations);
  const value = m.reduce((s, row, i) => s + row.reduce((t, v, j) => t + v * x[i]! * y[j]!, 0), 0);
  return { x, y, value };
}

/**
 * Opponent model as a mixture of simple "experts", each a common way of playing:
 *   equilibrium — plays the balanced mix;
 *   habit       — repeats what they chose most often;
 *   counter     — answers what *I* chose most often so far (a very human reflex), judged by my
 *                 exact options or only by my plans, sharply or loosely;
 *   repeat      — tends to repeat their previous choice;
 *   random      — picks plans without a pattern.
 * Each expert is scored on how well it would have predicted the opponent's past choices in this
 * role (recent turns count more); the prediction is the score-weighted mix.
 */
function opponentModel(
  theirs: TurnAction[], theirEq: number[], mine: TurnAction[], myEq: number[],
  pay: (i: number, j: number) => number, pairs: { mine: number; theirs: number }[],
  star: (plan: string) => string,
): { q: number[]; n: number; weights: number[] } {
  const J = theirs.length;
  const uniform = 1 / J;
  /**
   * Who they pick inside a plan is learned separately from the plan itself: how often the
   * attacker uses the "star" (best player for the plan), and whom the marker usually marks.
   * Experts predict plans; this spreads each plan's probability over its options.
   */
  const who = (o: TurnAction) => o.keyPlayer ?? o.markTarget ?? '';
  const byPlan = new Map<string, number[]>();
  theirs.forEach((o, j) => byPlan.set(o.plan, [...(byPlan.get(o.plan) ?? []), j]));
  const withinPlan = (hist: number[]) => {
    const starUses = hist.filter((j) => theirs[j]!.keyPlayer && theirs[j]!.keyPlayer === star(theirs[j]!.plan)).length;
    const keyed = hist.filter((j) => theirs[j]!.keyPlayer).length;
    const sStar = (starUses + 1) / (keyed + 2);
    const targetCount = new Map<string, number>();
    for (const j of hist) if (theirs[j]!.markTarget) targetCount.set(theirs[j]!.markTarget!, (targetCount.get(theirs[j]!.markTarget!) ?? 0) + 1);
    return (p: number[]) => {
      const out = new Array(J).fill(0);
      for (const idx of byPlan.values()) {
        const mass = idx.reduce((t, j) => t + p[j]!, 0);
        if (idx.length === 1) { out[idx[0]!] = mass; continue; }
        const raw = idx.map((j) => {
          const o = theirs[j]!;
          if (o.keyPlayer) return sStar * (o.keyPlayer === star(o.plan) ? 1 : 0) + (1 - sStar) / idx.length;
          return (targetCount.get(who(o)) ?? 0) + 0.5;
        });
        const t = raw.reduce((a, b) => a + b, 0);
        idx.forEach((j, k) => { out[j] = mass * raw[k]! / t; });
      }
      return out;
    };
  };
  const habit = (hist: number[]) => {
    const c = new Array(J).fill(0.5);
    for (const j of hist) c[j]++;
    const t = c.reduce((a, b) => a + b, 0);
    return c.map((v) => v / t);
  };
  // Counter: answers my past choices. `planLevel` looks only at my plans (ignores key player / target).
  const counter = (myHist: number[], planLevel: boolean, temperature: number) => {
    const f = myEq.map((p) => p * 2);
    for (const i of myHist) f[i] = (f[i] ?? 0) + 1;
    if (planLevel) {
      const byPlan = new Map<string, number>();
      mine.forEach((o, i) => byPlan.set(o.plan, (byPlan.get(o.plan) ?? 0) + f[i]!));
      mine.forEach((o, i) => { f[i] = byPlan.get(o.plan)! / mine.filter((x) => x.plan === o.plan).length; });
    }
    const t = f.reduce((a, b) => a + b, 0);
    // Their value of each option against my past frequency (they want to minimise my payoff).
    const v = theirs.map((_, j) => f.reduce((s, w, i) => s + (w / t) * pay(i, j), 0));
    const min = Math.min(...v);
    const w = v.map((x) => Math.exp(-(x - min) / temperature));
    const tw = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / tw);
  };
  const repeat = (hist: number[]) => {
    if (!hist.length) return theirEq;
    const last = hist[hist.length - 1]!;
    return theirEq.map((p, j) => 0.4 * p + (j === last ? 0.6 : 0));
  };
  const experts = (prefix: { mine: number; theirs: number }[]) => {
    const th = prefix.map((p) => p.theirs);
    const mh = prefix.map((p) => p.mine);
    const spread = withinPlan(th);
    const random = spread(theirs.map(() => uniform));
    return [theirEq, spread(habit(th)), spread(counter(mh, false, HARD_BOT.counterTemperature)), spread(counter(mh, true, HARD_BOT.counterTemperature * 3)), spread(repeat(th)), random];
  };
  const logW = [Math.log(2), 0, 0, 0, 0, 0]; // slight prior for the balanced model
  for (let t = 0; t < pairs.length; t++) {
    const preds = experts(pairs.slice(0, t));
    const age = pairs.length - 1 - t;
    const decay = Math.pow(HARD_BOT.modelDecay, age);
    preds.forEach((p, e) => { logW[e]! += decay * Math.log(0.85 * p[pairs[t]!.theirs]! + 0.15 * uniform); });
  }
  const maxW = Math.max(...logW);
  const w = logW.map((l) => Math.exp(l - maxW));
  const tw = w.reduce((a, b) => a + b, 0);
  const weights = w.map((x) => x / tw);
  const now = experts(pairs);
  const q = theirs.map((_, j) => now.reduce((s, p, e) => s + weights[e]! * p[j]!, 0));
  return { q, n: pairs.length, weights };
}

/** My and their past choices (as option indices) in the turns where we had today's roles. */
function rolePairs(st: MatchState, side: Side, mine: TurnAction[], theirs: TurnAction[]): { mine: number; theirs: number }[] {
  const attacking = st.possession === side;
  const opp = other(side);
  const mIdx = new Map(mine.map((o, i) => [optionKey(o), i]));
  const tIdx = new Map(theirs.map((o, i) => [optionKey(o), i]));
  const key = (a: { plan: string; keyPlayer?: string; markTarget?: string }, att: boolean) =>
    optionKey({ plan: a.plan, keyPlayer: att ? a.keyPlayer : undefined, markTarget: att ? undefined : a.markTarget, cards: [] });
  const out: { mine: number; theirs: number }[] = [];
  for (const r of st.log) {
    if ((r.attacker === side) !== attacking) continue;
    const ra = r.actions[opp];
    if (ra.timedOut) continue;
    const ti = tIdx.get(key(ra, !attacking));
    const mi = mIdx.get(key(r.actions[side], attacking));
    if (ti === undefined || mi === undefined) continue;
    out.push({ mine: mi, theirs: ti });
  }
  return out;
}

/**
 * Mix of the equilibrium and a soft best response to the opponent model (better options get
 * exponentially more weight, so the answer is still not a single predictable move). The share of
 * the response grows with evidence (turns observed) and with the expected gain over the equilibrium.
 * `sign` = +1 maximise, -1 minimise.
 */
function exploitMix(eq: number[], values: number[], sign: 1 | -1, n: number): number[] {
  const eqVal = values.reduce((s, v, i) => s + v * eq[i]!, 0);
  const top = Math.max(...values.map((v) => sign * v));
  const w = values.map((v) => Math.exp((sign * v - top) / HARD_BOT.exploitTemperature));
  const tw = w.reduce((a, b) => a + b, 0);
  const br = w.map((x) => x / tw);
  const brVal = values.reduce((s, v, i) => s + v * br[i]!, 0);
  const gain = sign * (brVal - eqVal);
  const lambda = Math.max(0, Math.min(HARD_BOT.maxExploit, (n / (n + HARD_BOT.exploitHalf)) * Math.min(1, gain / HARD_BOT.exploitGainFull)));
  return eq.map((p, i) => p * (1 - lambda) + lambda * br[i]!);
}

function sample(st: MatchState, p: number[]): number {
  let r = nextRandom(st);
  for (let i = 0; i < p.length; i++) if ((r -= p[i]!) <= 0) return i;
  return p.length - 1;
}

/** Remaining-match scale for the value of saving momentum and cards: 1 early, 0 in the last turn. */
function spendScale(st: MatchState): number {
  const left = st.maxTurns - st.turn; // turns after this one
  return Math.max(0, Math.min(1, left / 6));
}

interface Candidate { plays: CardPlay[]; cost: number }

/** Legal single-card plays with every sensible target. */
function singlePlays(st: MatchState, side: Side, action: TurnAction): Candidate[] {
  const s = st.sides[side];
  const opp = other(side);
  const attacking = st.possession === side;
  const out: Candidate[] = [];
  for (const h of s.hand) {
    const card = st.book[h.cardId]!;
    if (cardBlocker(st, side, card)) continue;
    if (card.data.effect === 'combo_two_players' && action.plan !== 'drive' && action.plan !== 'post') continue;
    for (const target of cardTargets(st, side, opp, card, action, attacking)) out.push({ plays: [{ hid: h.hid, target }], cost: card.data.cost });
  }
  return out;
}

function cardTargets(st: MatchState, side: Side, opp: Side, card: BookCard, action: TurnAction, attacking: boolean): (string | undefined)[] {
  if (card.data.target === 'own_player') {
    if (Object.keys(card.data.modifiers).some((k) => GK_STATS.has(k))) {
      const gk = goalkeeper(st, side);
      return gk ? [gk.uid] : [];
    }
    if (attacking) return [action.keyPlayer];
    return outfield(st, side).map((p) => p.uid);
  }
  if (card.data.target === 'opponent_player') return (st.sport === 'football' ? outfield(st, opp) : st.sides[opp].players).map((p) => p.uid);
  return [undefined];
}

/** Value of my action+cards against the opponent's expected mix, from my point of view (points). */
function evaluate(st: MatchState, side: Side, action: TurnAction, plays: CardPlay[], oppOptions: TurnAction[], q: number[]): number {
  const attacking = st.possession === side;
  const att = st.possession;
  const flags: TurnFlags = noFlags();
  const now = withCards(st, side, plays, flags, () => {
    let ev = 0;
    for (let j = 0; j < oppOptions.length; j++) {
      if (q[j]! < 1e-4) continue;
      ev += q[j]! * (attacking ? expectedPoints(st, att, action, oppOptions[j]!, flags) : expectedPoints(st, att, oppOptions[j]!, action, flags));
    }
    return attacking ? ev : -ev;
  });
  if (!plays.length || st.turn >= st.maxTurns) return now;
  // Effects that are still active next turn, when the roles are swapped.
  const lasting = plays.some((p) => {
    const hc = st.sides[side].hand.find((h) => h.hid === p.hid);
    return hc ? st.book[hc.cardId]!.data.durationTurns >= 2 : false;
  });
  if (!lasting) return now;
  return now + HARD_BOT.lingerDiscount * (nextTurnValue(st, side, plays) - nextTurnValue(st, side, []));
}

/** Average value of next turn's possession (roles swapped) with the lasting part of `plays` active. */
function nextTurnValue(st: MatchState, side: Side, plays: CardPlay[]): number {
  const nextAtt = other(st.possession);
  return withCards(st, side, plays, noFlags(), () => {
    let ev = 0;
    let n = 0;
    for (const ap of attackPlans(st.sport)) {
      const key = defaultKeyPlayer(st, nextAtt, ap.id);
      for (const dp of defensePlans(st.sport)) {
        if (dp.needsTarget) continue;
        ev += expectedPoints(st, nextAtt, { plan: ap.id, keyPlayer: key.uid, cards: [] }, { plan: dp.id, cards: [] });
        n++;
      }
    }
    return (nextAtt === side ? 1 : -1) * (ev / n);
  }, 2);
}

function playCost(st: MatchState, side: Side, c: Candidate): number {
  if (!c.plays.length) return 0;
  const scale = spendScale(st);
  const s = st.sides[side];
  // Momentum that would overflow the cap next turn is nearly free.
  const overflow = s.momentum + MATCH_RULES.momentumPerTurn > MATCH_RULES.maxMomentum;
  const handFull = s.hand.length >= MATCH_RULES.maxHand - 1;
  return scale * (c.cost * HARD_BOT.momentumValue * (overflow ? 0.4 : 1) + c.plays.length * HARD_BOT.cardValue * (handFull ? 0.4 : 1));
}

/** Best (net) card play for a fixed action. */
function bestCards(st: MatchState, side: Side, action: TurnAction, oppOptions: TurnAction[], q: number[]): { plays: CardPlay[]; net: number } {
  const base = evaluate(st, side, action, [], oppOptions, q);
  const singles = singlePlays(st, side, action)
    .map((c) => ({ c, gain: evaluate(st, side, action, c.plays, oppOptions, q) - base }))
    .sort((a, b) => b.gain - a.gain);
  let best = { plays: [] as CardPlay[], net: base };
  const consider = (c: Candidate, gain: number) => {
    const net = base + gain - playCost(st, side, c);
    if (net > best.net + 1e-9 && !validateAction(st, side, { ...action, cards: c.plays })) best = { plays: c.plays, net };
  };
  for (const { c, gain } of singles) consider(c, gain);
  // Pairs among the most promising singles (different cards, affordable together).
  const top = singles.filter((x) => x.gain > 0).slice(0, 5);
  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) {
      const a = top[i]!.c;
      const b = top[j]!.c;
      if (a.plays[0]!.hid === b.plays[0]!.hid || a.cost + b.cost > st.sides[side].momentum) continue;
      const pair: Candidate = { plays: [...a.plays, ...b.plays], cost: a.cost + b.cost };
      consider(pair, evaluate(st, side, action, pair.plays, oppOptions, q) - base);
    }
  }
  return best;
}

export function hardBotAction(st: MatchState, side: Side): TurnAction {
  const attacking = st.possession === side;
  const att = st.possession;
  const game = buildGame(st, att);
  const eq = solveZeroSum(game.m);
  const mine = attacking ? game.att : game.def;
  const theirs = attacking ? game.def : game.att;
  const myEq = attacking ? eq.x : eq.y;
  const theirEq = attacking ? eq.y : eq.x;

  // My payoff for (my option i, their option j): attacker's points, negated when I defend.
  const pay = (i: number, j: number) => (attacking ? game.m[i]![j]! : -game.m[j]![i]!);
  const stars = new Map(attackPlans(st.sport).map((p) => [p.id, defaultKeyPlayer(st, other(side), p.id).uid]));
  const model = opponentModel(theirs, theirEq, mine, myEq, pay, rolePairs(st, side, mine, theirs), (plan) => stars.get(plan) ?? '');
  // My options' value against the modelled opponent (attacker's points).
  const values = mine.map((_, i) => theirs.reduce((s, _o, j) => s + model.q[j]! * pay(i, j), 0));
  const mix = exploitMix(myEq, values, 1, model.n);
  const pick = sample(st, mix);
  let action: TurnAction = { ...mine[pick]!, cards: [] };

  // What the opponent is expected to do this turn. Options under 2 % are dropped for the card search (speed).
  const keepIdx = model.q.map((p, j) => (p >= 0.02 ? j : -1)).filter((j) => j >= 0);
  const qSum = keepIdx.reduce((t, j) => t + model.q[j]!, 0);
  const q = keepIdx.map((j) => model.q[j]! / qSum);
  const likely = keepIdx.map((j) => theirs[j]!);
  let best = bestCards(st, side, action, likely, q);
  // Cards can change which option is best (free kick, long-range shot, offside trap…): consider
  // switching when the difference is large. Cards are hidden until the reveal, so this stays unreadable.
  if (st.sides[side].hand.some((h) => st.book[h.cardId]!.data.effect && !cardBlocker(st, side, st.book[h.cardId]!))) {
    for (let i = 0; i < mine.length; i++) {
      if (i === pick) continue;
      const alt = bestCards(st, side, { ...mine[i]!, cards: [] }, likely, q);
      if (alt.plays.length && alt.net > best.net + HARD_BOT.switchMargin) { action = { ...mine[i]!, cards: [] }; best = alt; }
    }
  }
  action.cards = best.plays;
  if (validateAction(st, side, action)) action.cards = [];
  return action;
}

/** Exposed for tests: the equilibrium attack mix (plan → probability) in the current position. */
export function equilibriumPlanMix(st: MatchState): Record<string, number> {
  const game = buildGame(st, st.possession);
  const { x } = solveZeroSum(game.m);
  const mix: Record<string, number> = {};
  game.att.forEach((o, i) => { mix[o.plan] = (mix[o.plan] ?? 0) + x[i]!; });
  return mix;
}

