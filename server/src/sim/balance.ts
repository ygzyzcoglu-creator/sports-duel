/**
 * Monte Carlo balance simulation with the real sample catalog.
 * `npm run sim -w server` prints win rates; server/test/balance.test.ts asserts the targets.
 */
import { fileURLToPath } from 'node:url';
import {
  botAction, createMatch, getFormation, submitAction, FOOTBALL_POSITION_LINE,
  type BotLevel, type PlayerCard, type SideSetup, type Side, type Sport, type TacticCard, type MatchState,
} from '@sports-duel/shared';
import { loadSamplePlayers } from '../seed/catalog';
import { ALL_TACTICS } from '../seed/tacticCards';
import { mulberry32, type Rng } from '../seed/rng';

const players = loadSamplePlayers();

function pickNear(rng: Rng, pool: PlayerCard[], target: number, used: Set<string>): PlayerCard {
  for (let tol = 1; tol < 40; tol++) {
    const c = pool.filter((p) => !used.has(p.id) && Math.abs(p.data.overall - target) <= tol);
    if (c.length) {
      const p = c[Math.floor(rng() * c.length)]!;
      used.add(p.id);
      return p;
    }
  }
  throw new Error('no player');
}

export function randomTactics(rng: Rng, sport: Sport, allowRare = true): TacticCard[] {
  const pool = ALL_TACTICS.filter((t) => t.sport === sport && (allowRare || t.rarity !== 'rare'));
  const out: TacticCard[] = [];
  const want = { attack: 5, defense: 5, poison: 2 } as const;
  for (const kind of ['attack', 'defense', 'poison'] as const) {
    const cards = pool.filter((t) => t.kind === kind);
    const copies = new Map<string, number>();
    let guard = 0;
    while (out.filter((t) => t.kind === kind).length < want[kind] && guard++ < 200) {
      const c = cards[Math.floor(rng() * cards.length)]!;
      const max = kind === 'poison' ? 1 : 2;
      if ((copies.get(c.id) ?? 0) >= max) continue;
      copies.set(c.id, (copies.get(c.id) ?? 0) + 1);
      out.push(c);
    }
  }
  return out;
}

export function buildTeam(rng: Rng, sport: Sport, avgOvr: number, name: string, formation = 'control'): SideSetup {
  const used = new Set<string>();
  if (sport === 'football') {
    const f = getFormation(formation)!;
    const ps = f.slots.map((slot, i) => {
      const pool = players.filter((p) => p.sport === 'football' && p.series !== 'legends' && FOOTBALL_POSITION_LINE[p.data.position as never] === slot);
      return { uid: `${name}${i}`, card: pickNear(rng, pool, avgOvr, used), slot };
    });
    return { userId: null, name, isBot: true, formation, players: ps, tactics: randomTactics(rng, sport) };
  }
  const positions = ['PG', 'SF', 'C'];
  const ps = positions.map((pos, i) => {
    const pool = players.filter((p) => p.sport === 'basketball' && p.data.position === pos);
    return { uid: `${name}${i}`, card: pickNear(rng, pool, avgOvr, used), slot: 'ANY' as const };
  });
  return { userId: null, name, isBot: true, formation: null, players: ps, tactics: randomTactics(rng, sport) };
}

export function play(st: MatchState, levels: [BotLevel, BotLevel]) {
  while (st.status === 'active') {
    for (const side of [0, 1] as Side[]) if (st.status === 'active' && !st.pending[side]) submitAction(st, side, botAction(st, side, levels[side]));
  }
  return st;
}

export interface SimResult { win: number; draw: number; loss: number; avgFor: number; avgAgainst: number }

/** Side 0 has avg overall `a`, side 1 has `b`. */
export function simulate(sport: Sport, a: number, b: number, n: number, levels: [BotLevel, BotLevel] = ['normal', 'normal'], seed = 1): SimResult {
  const rng = mulberry32(seed);
  const r = { win: 0, draw: 0, loss: 0, avgFor: 0, avgAgainst: 0 };
  for (let i = 0; i < n; i++) {
    const forms = ['block', 'control', 'twin-strike'];
    const st = createMatch(sport, Math.floor(rng() * 2 ** 31), [
      buildTeam(rng, sport, a, 'A', forms[i % 3]), buildTeam(rng, sport, b, 'B', forms[(i + 1) % 3]),
    ]);
    play(st, levels);
    if (st.result === 0) r.win++; else if (st.result === 1) r.loss++; else r.draw++;
    r.avgFor += st.sides[0].score / n;
    r.avgAgainst += st.sides[1].score / n;
  }
  return r;
}

/** Win share counting a draw as half a win. */
export const share = (r: SimResult) => (r.win + r.draw / 2) / (r.win + r.draw + r.loss);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const N = Number(process.argv[2] ?? 600);
  for (const sport of ['football', 'basketball'] as const) {
    console.log(`\n=== ${sport} (N=${N}, normal vs normal) ===`);
    for (const [a, b] of [[70, 70], [73, 70], [75, 70], [80, 70], [85, 70]] as const) {
      const r = simulate(sport, a, b, N);
      console.log(`${a} vs ${b}: share ${(share(r) * 100).toFixed(1)}%  W${r.win} D${r.draw} L${r.loss}  score ${r.avgFor.toFixed(2)}-${r.avgAgainst.toFixed(2)}`);
    }
    for (const [lv, a, b] of [[['hard', 'easy'], 70, 75], [['hard', 'normal'], 70, 70], [['easy', 'normal'], 70, 70]] as const) {
      const r = simulate(sport, a, b, N, lv as unknown as [BotLevel, BotLevel]);
      console.log(`${lv[0]} ${a} vs ${lv[1]} ${b}: share ${(share(r) * 100).toFixed(1)}%  W${r.win} D${r.draw} L${r.loss}`);
    }
  }
}
