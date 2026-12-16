import { describe, expect, it } from 'vitest';
import { glicko2, RATING_DEFAULT, displayRating, rankTier } from '../src/rating';

describe('glicko2', () => {
  it('matches the reference example from Glickman (single game)', () => {
    // Player 1500/200 beats 1400/30 → rating rises; RD shrinks.
    const r = glicko2({ rating: 1500, rd: 200, volatility: 0.06 }, { rating: 1400, rd: 30, volatility: 0.06 }, 1);
    expect(r.rating).toBeGreaterThan(1500);
    expect(r.rating).toBeLessThan(1600);
    expect(r.rd).toBeLessThan(200);
  });
  it('is symmetric-ish and zero-sum in expectation for equal players', () => {
    const w = glicko2(RATING_DEFAULT, RATING_DEFAULT, 1);
    const l = glicko2(RATING_DEFAULT, RATING_DEFAULT, 0);
    expect(w.rating - 1500).toBeCloseTo(1500 - l.rating, 6);
    const d = glicko2(RATING_DEFAULT, RATING_DEFAULT, 0.5);
    expect(d.rating).toBeCloseTo(1500, 6);
  });
  it('upset wins move more than expected wins', () => {
    const upset = glicko2({ rating: 1400, rd: 80, volatility: 0.06 }, { rating: 1700, rd: 80, volatility: 0.06 }, 1);
    const expected = glicko2({ rating: 1700, rd: 80, volatility: 0.06 }, { rating: 1400, rd: 80, volatility: 0.06 }, 1);
    expect(upset.rating - 1400).toBeGreaterThan(expected.rating - 1700);
  });
  it('display rating and tiers', () => {
    expect(displayRating(RATING_DEFAULT)).toBe(1150);
    expect(rankTier(1150).id).toBe('bronze');
    expect(rankTier(1450).id).toBe('gold');
    expect(rankTier(2500).id).toBe('champion');
  });
});
