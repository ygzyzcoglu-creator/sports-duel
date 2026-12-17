import { describe, expect, it } from 'vitest';
import {
  attackPlans, botAction, createMatch, defensePlans, hardBotAction, solveZeroSum, submitAction, validateAction,
  type MatchState, type Side, type TurnAction,
} from '../src';
import { bbSide, fbSide } from './fixtures';

describe('zero-sum solver', () => {
  it('finds the uniform mix of rock-paper-scissors', () => {
    const { x, y, value } = solveZeroSum([[0, -1, 1], [1, 0, -1], [-1, 1, 0]], 3000);
    for (const p of [...x, ...y]) expect(p).toBeCloseTo(1 / 3, 1);
    expect(Math.abs(value)).toBeLessThan(0.02);
  });

  it('never plays a dominated option and finds the saddle point', () => {
    // Row 1 dominates row 0; column 0 is the defender's best answer → value 2.
    const { x, y, value } = solveZeroSum([[1, 3], [2, 4]], 2000);
    expect(x[1]).toBeGreaterThan(0.95);
    expect(y[0]).toBeGreaterThan(0.95);
    expect(value).toBeCloseTo(2, 1);
  });
});

function play(st: MatchState, pick: (st: MatchState, side: Side) => TurnAction) {
  let guard = 0;
  while (st.status === 'active' && guard++ < 100) {
    for (const side of [0, 1] as Side[]) {
      if (st.status !== 'active' || st.pending[side]) continue;
      const action = pick(st, side);
      expect(validateAction(st, side, action)).toBeNull();
      submitAction(st, side, action);
    }
  }
  return st;
}

describe('hard bot', () => {
  it('only makes legal moves, plays cards, and is reproducible from the seed', () => {
    for (const [sport, mk] of [['football', fbSide], ['basketball', bbSide]] as const) {
      for (let seed = 1; seed <= 6; seed++) {
        const run = () => play(createMatch(sport, seed, [mk(70, 'A'), mk(72, 'B')]), (st, side) => botAction(st, side, side === 0 ? 'hard' : 'normal'));
        const a = run();
        expect(a.status).toBe('finished');
        expect(JSON.stringify(run().log)).toBe(JSON.stringify(a.log));
        if (seed === 1) expect(a.sides[0].stats.momentumSpent).toBeGreaterThan(0);
      }
    }
  });

  it('does not always pick the same attack (cannot be read)', () => {
    const plans = new Set<string>();
    const keys = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      play(createMatch('football', seed, [fbSide(70, 'A'), fbSide(70, 'B')]), (st, side) => {
        const a = side === 0 ? hardBotAction(st, side) : botAction(st, side, 'normal');
        if (side === 0 && st.possession === 0) { plans.add(a.plan); keys.add(a.keyPlayer!); }
        return a;
      });
    }
    expect(plans.size).toBeGreaterThanOrEqual(2);
    expect(keys.size).toBeGreaterThanOrEqual(2);
  });

  it('learns a one-track opponent and answers it', () => {
    // The opponent always defends the paint: the hard bot should shoot from outside more and more.
    let early = 0;
    let late = 0;
    let earlyN = 0;
    let lateN = 0;
    for (let seed = 1; seed <= 40; seed++) {
      play(createMatch('basketball', seed, [bbSide(72, 'A'), bbSide(72, 'B')]), (st, side) => {
        if (side === 1) {
          const attacking = st.possession === 1;
          return attacking
            ? { plan: attackPlans('basketball')[2]!.id, keyPlayer: st.sides[1].players[0]!.uid, cards: [] }
            : { plan: defensePlans('basketball').find((p) => p.id === 'paint')!.id, cards: [] };
        }
        const a = hardBotAction(st, 0);
        if (st.possession === 0) {
          const three = a.plan === 'three' ? 1 : 0;
          if (st.turn <= 4) { early += three; earlyN++; } else if (st.turn >= 10) { late += three; lateN++; }
        }
        return a;
      });
    }
    expect(late / lateN).toBeGreaterThan(early / earlyN + 0.15);
    expect(late / lateN).toBeGreaterThan(0.6);
  });
});
