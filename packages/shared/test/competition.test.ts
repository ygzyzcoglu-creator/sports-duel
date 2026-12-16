import { describe, expect, it } from 'vitest';
import {
  bracketOrder, competitionReward, computeStandings, cupFirstRound, knockoutWinner, leaguePlayoffPairs, nextCupRound, roundRobin,
  type FixtureLike,
} from '../src/competition';

const done = (home: string, away: string, hs: number, as: number): FixtureLike =>
  ({ home, away, homeScore: hs, awayScore: as, status: 'done', winner: hs > as ? home : as > hs ? away : null, stage: 'regular' });

describe('roundRobin', () => {
  it('every pair meets exactly once, nobody plays twice in a round', () => {
    for (const n of [3, 4, 5, 6, 8, 11, 16]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const rounds = roundRobin(ids);
      expect(rounds).toHaveLength(n % 2 ? n : n - 1);
      const seen = new Set<string>();
      for (const r of rounds) {
        const inRound = r.flat();
        expect(new Set(inRound).size).toBe(inRound.length);
        for (const [h, a] of r) {
          const key = [h, a].sort().join('-');
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
      expect(seen.size).toBe((n * (n - 1)) / 2);
    }
  });
  it('double round robin swaps home and away', () => {
    const r = roundRobin(['a', 'b', 'c', 'd'], true);
    expect(r).toHaveLength(6);
    const homeGames = (id: string) => r.flat().filter(([h]) => h === id).length;
    for (const id of ['a', 'b', 'c', 'd']) expect(homeGames(id)).toBe(3);
  });
});

describe('standings', () => {
  it('points, then score difference, then goals for; walkovers and voids', () => {
    const rows = computeStandings(['a', 'b', 'c', 'd'], [
      done('a', 'b', 2, 0), done('c', 'd', 1, 1), done('a', 'c', 0, 1), done('b', 'd', 3, 0),
      { home: 'a', away: 'd', status: 'walkover' as const, winner: 'a', homeScore: null, awayScore: null, stage: 'regular' },
      { home: 'b', away: 'c', status: 'void' as const, winner: null, homeScore: null, awayScore: null, stage: 'regular' },
      done('a', 'b', 9, 0) as FixtureLike & { stage: string },
    ].map((f, i): FixtureLike => (i === 6 ? { ...f, stage: 'final' } : f)));
    expect(rows.map((r) => r.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(rows[0]).toMatchObject({ played: 3, won: 2, lost: 1, points: 6, scoreFor: 5, scoreAgainst: 1 });
    expect(rows.find((r) => r.id === 'b')).toMatchObject({ played: 3, lost: 2, points: 3 });
    expect(rows.find((r) => r.id === 'c')!.form).toEqual(['D', 'W', 'L']);
  });
  it('head-to-head breaks a full tie', () => {
    const rows = computeStandings(['x', 'y'], [done('x', 'y', 1, 0), done('y', 'x', 1, 0)]);
    expect(rows[0]!.points).toBe(rows[1]!.points);
    expect(rows.map((r) => r.id)).toEqual(['x', 'y']); // falls through to id
  });
});

describe('playoffs & cups', () => {
  it('league playoffs seed 1v4, 2v3', () => {
    expect(leaguePlayoffPairs(['a', 'b', 'c', 'd', 'e'], 4)).toEqual([['a', 'd'], ['b', 'c']]);
    expect(leaguePlayoffPairs(['a', 'b'], 2)).toEqual([['a', 'b']]);
    expect(leaguePlayoffPairs(['a', 'b', 'c'], 4)).toEqual([]);
  });
  it('bracket keeps top seeds apart and gives byes to the best seeds', () => {
    expect(bracketOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    const r = cupFirstRound(['s1', 's2', 's3', 's4', 's5', 's6']);
    expect(r).toEqual([['s1', null], ['s4', 's5'], ['s2', null], ['s3', 's6']]);
    expect(nextCupRound(['s1', 's4', 's2', 's3'])).toEqual([['s1', 's4'], ['s2', 's3']]);
  });
  it('drawn knockout games: chances, then better seed', () => {
    expect(knockoutWinner('h', 'a', 2, 1, 0, 9, 'a')).toBe('h');
    expect(knockoutWinner('h', 'a', 1, 1, 3, 5, 'h')).toBe('a');
    expect(knockoutWinner('h', 'a', 1, 1, 4, 4, 'h')).toBe('h');
  });
  it('rewards need a real field and scale with it', () => {
    expect(competitionReward(3, 1)).toBe(0);
    expect(competitionReward(4, 1)).toBe(150);
    expect(competitionReward(16, 1)).toBe(400);
    expect(competitionReward(8, 2)).toBe(125);
  });
});
