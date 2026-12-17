/**
 * Bot strength benchmark. Both sides get EQUAL squads (same average overall), so only the
 * decisions differ; sides alternate to cancel the first-possession bias. Besides the bot levels it
 * plays scripted "human-like" personas with typical habits, to show how each bot copes with them.
 *   npm run bench:bots -w server [-- N]
 */
import { fileURLToPath } from 'node:url';
import {
  attackPlans, botAction, createMatch, defaultKeyPlayer, defensePlans, expectedPoints, outfield, submitAction, validateAction,
  type BotLevel, type MatchState, type Side, type Sport, type TurnAction,
} from '@sports-duel/shared';
import { buildTeam } from './balance';
import { mulberry32, type Rng } from '../seed/rng';

export type Controller = (st: MatchState, side: Side) => TurnAction;

const bot = (level: BotLevel): Controller => (st, side) => botAction(st, side, level);

/** Persona move: a plan by the persona's rule, its best player, and the normal bot's card play if it still fits. */
function personaMove(st: MatchState, side: Side, plan: string): TurnAction {
  const attacking = st.possession === side;
  const cards = botAction(st, side, 'normal').cards;
  const opp = side === 0 ? 1 : 0;
  const action: TurnAction = attacking
    ? { plan, keyPlayer: defaultKeyPlayer(st, side, plan).uid, cards }
    : { plan, markTarget: defensePlans(st.sport).find((p) => p.id === plan)?.needsTarget ? [...outfield(st, opp)].sort((a, b) => b.overall - a.overall)[0]!.uid : undefined, cards };
  if (validateAction(st, side, action)) action.cards = [];
  return action;
}

const plansFor = (st: MatchState, side: Side) => (st.possession === side ? attackPlans(st.sport) : defensePlans(st.sport)).map((p) => p.id);
const myPast = (st: MatchState, side: Side) => st.log.filter((r) => (r.attacker === side) === (st.possession === side));

/** Has a favourite plan per role (60 %), otherwise random; always uses the star player. */
export function habitPersona(rng: Rng): Controller {
  const fav = new Map<string, string>();
  return (st, side) => {
    const plans = plansFor(st, side);
    const role = st.possession === side ? 'a' : 'd';
    if (!fav.has(role)) fav.set(role, plans[Math.floor(rng() * plans.length)]!);
    return personaMove(st, side, rng() < 0.6 ? fav.get(role)! : plans[Math.floor(rng() * plans.length)]!);
  };
}

/** Answers the plan the opponent used most often in this situation (ties: the latest). */
export const counterPersona: Controller = (st, side) => {
  const opp: Side = side === 0 ? 1 : 0;
  const attacking = st.possession === side;
  const count = new Map<string, number>();
  for (const r of myPast(st, side)) count.set(r.actions[opp].plan, (count.get(r.actions[opp].plan) ?? 0) + 1);
  const theirPlans = attacking ? defensePlans(st.sport) : attackPlans(st.sport);
  const likely = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? theirPlans[0]!.id;
  let best = plansFor(st, side)[0]!;
  let bestVal = -Infinity;
  for (const plan of plansFor(st, side)) {
    if (!attacking && defensePlans(st.sport).find((p) => p.id === plan)?.needsTarget) continue;
    const me = personaMove(st, side, plan);
    const them: TurnAction = attacking ? { plan: likely, cards: [] } : { plan: likely, keyPlayer: defaultKeyPlayer(st, opp, likely).uid, cards: [] };
    const v = attacking ? expectedPoints(st, side, me, them) : -expectedPoints(st, opp, them, me);
    if (v > bestVal) { bestVal = v; best = plan; }
  }
  return personaMove(st, side, best);
};

/** Win-stay, lose-shift: repeats the last plan in this role if it worked, otherwise tries another. */
export function winStayPersona(rng: Rng): Controller {
  return (st, side) => {
    const plans = plansFor(st, side);
    const last = myPast(st, side).at(-1);
    if (!last) return personaMove(st, side, plans[Math.floor(rng() * plans.length)]!);
    const attacking = st.possession === side;
    const prev = last.actions[side].plan;
    const scored = last.events.some((e) => e.type === 'score');
    const worked = attacking ? scored : !scored;
    if (worked) return personaMove(st, side, prev);
    const others = plans.filter((p) => p !== prev);
    return personaMove(st, side, others[Math.floor(rng() * others.length)]!);
  };
}

export function share(sport: Sport, a: Controller, b: Controller, n: number, ovr = 72, seed = 7): number {
  const rng = mulberry32(seed);
  let won = 0;
  for (let i = 0; i < n; i++) {
    const flip = i % 2 === 1;
    const st = createMatch(sport, Math.floor(rng() * 2 ** 31), [buildTeam(rng, sport, ovr, 'A'), buildTeam(rng, sport, ovr, 'B')]);
    const ctl: [Controller, Controller] = flip ? [b, a] : [a, b];
    while (st.status === 'active') for (const side of [0, 1] as Side[]) if (st.status === 'active' && !st.pending[side]) submitAction(st, side, ctl[side](st, side));
    const aSide: Side = flip ? 1 : 0;
    won += st.result === aSide ? 1 : st.result === 'draw' ? 0.5 : 0;
  }
  return won / n;
}

export const levelShare = (sport: Sport, a: BotLevel, b: BotLevel, n: number, ovr = 72, seed = 7) => share(sport, bot(a), bot(b), n, ovr, seed);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const N = Number(process.argv[2] ?? 2000);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(6);
  for (const sport of ['football', 'basketball'] as const) {
    console.log(`\n=== ${sport} (N=${N} per row, equal squads) ===`);
    const t0 = performance.now();
    console.log(`hard vs normal: ${pct(levelShare(sport, 'hard', 'normal', N))}`);
    console.log(`hard vs easy:   ${pct(levelShare(sport, 'hard', 'easy', N))}`);
    console.log(`normal vs easy: ${pct(levelShare(sport, 'normal', 'easy', N))}`);
    const personas: [string, () => Controller][] = [
      ['habit (favourite plan 60 %)', () => habitPersona(mulberry32(99))],
      ['counter (answers your most used plan)', () => counterPersona],
      ['win-stay / lose-shift', () => winStayPersona(mulberry32(98))],
    ];
    for (const [name, make] of personas) {
      const n = Math.round(N / 2);
      console.log(`vs ${name}: normal ${pct(share(sport, bot('normal'), make(), n, 72, 31))}  hard ${pct(share(sport, bot('hard'), make(), n, 72, 31))}`);
    }
    console.log(`(${((performance.now() - t0) / 1000).toFixed(0)} s)`);
  }
}
