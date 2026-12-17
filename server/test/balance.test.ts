/**
 * Balance guard rails (fixed seeds → deterministic). If an engine/card change moves these numbers,
 * the change is a balance decision and must be made consciously.
 */
import { describe, expect, it } from 'vitest';
import { createMatch } from '@sports-duel/shared';
import { buildTeam, play, share, simulate } from '../src/sim/balance';
import { mulberry32 } from '../src/seed/rng';
import { levelShare } from '../src/sim/botBench';

const N = 300;

describe.each(['football', 'basketball'] as const)('%s balance', (sport) => {
  it('equal teams are a coin flip', () => {
    const s = share(simulate(sport, 70, 70, N, ['normal', 'normal'], 11));
    expect(s).toBeGreaterThan(0.42);
    expect(s).toBeLessThan(0.58);
  });
  it('+10 overall is a clear advantage but not a guarantee', () => {
    const s = share(simulate(sport, 80, 70, N, ['normal', 'normal'], 12));
    expect(s).toBeGreaterThan(0.58);
    expect(s).toBeLessThan(0.76);
  });
  it('+15 overall still loses a meaningful share of games', () => {
    expect(share(simulate(sport, 85, 70, N, ['normal', 'normal'], 13))).toBeLessThan(0.85);
  });
  it('using tactic cards is a real advantage', () => {
    const rng = mulberry32(14);
    let pts = 0;
    for (let i = 0; i < N; i++) {
      const a = buildTeam(rng, sport, 72, 'A');
      const b = buildTeam(rng, sport, 72, 'B');
      b.tactics = [];
      const st = play(createMatch(sport, Math.floor(rng() * 2 ** 31), [a, b]), ['normal', 'normal']);
      pts += st.result === 0 ? 1 : st.result === 'draw' ? 0.5 : 0;
    }
    expect(pts / N).toBeGreaterThan(0.54);
  });
});

it('predictable play is punished in basketball', () => {
  expect(share(simulate('basketball', 70, 70, N, ['easy', 'normal'], 15))).toBeLessThan(0.47);
});

describe('bot difficulty', () => {
  // Equal squads: only the decisions differ. The in-game hard bot also gets +3 overall.
  it.each(['football', 'basketball'] as const)('%s: the hard bot beats the normal bot', (sport) => {
    const s = levelShare(sport, 'hard', 'normal', 300, 72, 41);
    console.log(`${sport} hard vs normal (equal squads, 300 games): ${(s * 100).toFixed(1)}%`);
    expect(s).toBeGreaterThan(0.53);
  }, 90_000);
});
