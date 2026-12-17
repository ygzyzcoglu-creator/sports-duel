import { describe, expect, it } from 'vitest';
import {
  PACKS, GEM_ONLY_SERIES, validatePacks, effectiveWeights, rollRarity, chanceAtLeast, getPack,
  dailyQuestsFor, QUESTS, marketFee, isTradableSource, MARKET_BANDS, QUICK_SELL, RARITIES, type Rarity,
} from '../src';

describe('pack definitions', () => {
  it('are internally consistent: weights sum to 100 %, coin packs never contain premium series', () => {
    expect(validatePacks()).toEqual([]);
    for (const p of PACKS) {
      if (p.prices.coins !== undefined) for (const s of p.slots) for (const ser of s.series) expect(GEM_ONLY_SERIES).not.toContain(ser);
    }
    // the Legends series is only in a gems-only pack
    const withLegends = PACKS.filter((p) => p.slots.some((s) => s.series.includes('legends')));
    expect(withLegends.map((p) => p.id)).toEqual(['legends']);
    expect(withLegends[0]!.prices).toEqual({ gems: 600 });
  });

  it('a validator catches a broken definition', () => {
    const bad = { ...getPack('basic')!, slots: [{ label: 'x', count: 1, pool: 'player' as const, series: ['legends' as const], weights: { common: 5000 } }] };
    expect(validatePacks([bad])).toHaveLength(2);
  });

  it('strong cards are rare: Basic Pack ≈ 2 % Legendary+ (1 in 50), Mythic ≈ 0.2 % (1 in 500)', () => {
    const basic = getPack('basic')!;
    expect(chanceAtLeast(basic, 'legendary')).toBeCloseTo(0.0199, 3);
    expect(chanceAtLeast(basic, 'mythic')).toBeCloseTo(0.002, 3);
    expect(chanceAtLeast(getPack('premium')!, 'rare')).toBe(1); // guaranteed slot
    expect(chanceAtLeast(getPack('elite')!, 'epic')).toBe(1);
  });
});

describe('rolling', () => {
  it('maps the roll range exactly onto the weights', () => {
    const w = { common: 6000, rare: 3999, mythic: 1 };
    expect(rollRarity(w, 0)).toBe('common');
    expect(rollRarity(w, 5999)).toBe('common');
    expect(rollRarity(w, 6000)).toBe('rare');
    expect(rollRarity(w, 9998)).toBe('rare');
    expect(rollRarity(w, 9999)).toBe('mythic');
    expect(() => rollRarity({}, 0)).toThrow();
  });

  it('renormalises over the rarities that exist for a sport and still sums to 10 000', () => {
    const w = effectiveWeights({ epic: 6500, legendary: 3000, mythic: 500 }, new Set<Rarity>(['epic', 'legendary']));
    expect(w).toEqual({ epic: 6842, legendary: 3158 });
    const all = effectiveWeights(getPack('basic')!.slots[0]!.weights, new Set(RARITIES));
    expect(Object.values(all).reduce((a, b) => a + b!, 0)).toBe(10_000);
  });
});

describe('quests, market, trading', () => {
  it('daily quests are deterministic per user and day, 3 distinct quests', () => {
    const a = dailyQuestsFor('user-1', '2026-12-17');
    expect(a).toHaveLength(3);
    expect(new Set(a.map((q) => q.id)).size).toBe(3);
    expect(dailyQuestsFor('user-1', '2026-12-17')).toEqual(a);
    const days = new Set(Array.from({ length: 10 }, (_, i) => dailyQuestsFor('user-1', `2026-12-${10 + i}`).map((q) => q.id).join()));
    expect(days.size).toBeGreaterThan(3);
    for (const q of a) expect(QUESTS.find((x) => x.id === q.id)!.period).toBe('daily');
  });

  it('market fee and bands; gem-bought cards are never tradable', () => {
    expect(marketFee(100)).toBe(5);
    expect(marketFee(10)).toBe(1);
    expect(isTradableSource('pack:coins')).toBe(true);
    expect(isTradableSource('market')).toBe(true);
    for (const s of ['pack:gems', 'starter', 'reward']) expect(isTradableSource(s)).toBe(false);
    // quick-sell is always below the market floor (no arbitrage from buying cheap and quick-selling)
    for (const r of RARITIES) expect(QUICK_SELL.player[r]).toBeLessThan(MARKET_BANDS.player[r][0]);
  });
});
