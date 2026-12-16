import { describe, expect, it } from 'vitest';
import {
  footballOverall, footballPositionFit, basketballOverall, FORMATIONS, validateDeck, RARITY_INFO, RARITIES,
  type CardDefinition, type DeckInput, basketballLineupStyle,
} from '../src';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('ratings', () => {
  it('rates a striker on shooting, not tackling', () => {
    const base = { attack: 80, defense: 30, speed: 80, technique: 80, physical: 70, passing: 70, shooting: 85, stamina: 75 };
    expect(footballOverall('FWD', base)).toBeGreaterThan(footballOverall('DEF', base));
  });
  it('rates goalkeepers on goalkeeping stats', () => {
    const gk = { attack: 20, defense: 40, speed: 40, technique: 40, physical: 60, passing: 60, shooting: 20, stamina: 60, reflex: 85, positioning: 82, handling: 80, diving: 84 };
    expect(footballOverall('GK', gk)).toBeGreaterThanOrEqual(80);
  });
  it('basketball overall depends on position', () => {
    const s = { attack: 70, defense: 70, shooting: 70, threePoint: 90, midRange: 80, finishing: 60, passing: 85, ballHandling: 90, rebounding: 40, speed: 85, physical: 50, stamina: 70 };
    expect(basketballOverall('PG', s)).toBeGreaterThan(basketballOverall('C', s));
  });
  it('rarity bands overlap so higher rarity does not strictly dominate', () => {
    for (let i = 1; i < RARITIES.length; i++) {
      const lo = RARITY_INFO[RARITIES[i - 1]!].ovrBand;
      const hi = RARITY_INFO[RARITIES[i]!].ovrBand;
      expect(hi[0]).toBeLessThanOrEqual(lo[1]);
    }
  });
});

describe('formations', () => {
  it('every formation is 1 GK + 4 outfield (5v5)', () => {
    for (const f of FORMATIONS) {
      expect(f.slots).toHaveLength(5);
      expect(f.slots.filter((s) => s === 'GK')).toHaveLength(1);
      expect(f.slots[0]).toBe('GK');
    }
  });
  it('position fit rewards correct placement', () => {
    expect(footballPositionFit('FWD', 'ST', [])).toBe(1);
    expect(footballPositionFit('MID', 'ST', ['CAM'])).toBe(0.92);
    expect(footballPositionFit('DEF', 'ST', [])).toBe(0.75);
    expect(footballPositionFit('GK', 'ST', [])).toBe(0.4);
  });
});

describe('basketball lineup style', () => {
  const p = (o: Partial<Record<string, number>>) => ({ stats: { attack: 70, defense: 70, shooting: 70, threePoint: 70, midRange: 70, finishing: 70, passing: 70, ballHandling: 70, rebounding: 70, speed: 70, physical: 70, stamina: 70, ...o } as never });
  it('detects three-point focus', () => {
    expect(basketballLineupStyle([p({ threePoint: 90 }), p({ threePoint: 88 }), p({ threePoint: 85 })])).toBe('three-point');
  });
  it('detects balanced', () => {
    expect(basketballLineupStyle([p({}), p({}), p({})])).toBe('balanced');
  });
});

/* ---------------------------------- Deck validation ---------------------------------- */

function fbPlayer(id: string, position: 'GK' | 'CB' | 'CM' | 'ST'): CardDefinition {
  return {
    id, sport: 'football', kind: 'player', name: id, rarity: 'common', series: 'base', acquisition: 'standard',
    dataSource: 'sample', requiresLicense: false,
    data: { position, altPositions: [], club: 'x', nation: 'x', league: 'x', overall: 60, stats: {} as never, abilities: [], art: { seed: 1, skin: 0, hair: 0, kit: '#000' } },
  };
}
function tactic(id: string, kind: 'attack' | 'defense' | 'poison', sport: 'football' | 'basketball' = 'football'): CardDefinition {
  return {
    id, sport, kind, name: id, rarity: 'common', series: 'base', acquisition: 'standard', dataSource: 'sample', requiresLicense: false,
    data: { description: '', cost: 1, phase: 'any', target: 'own_team', modifiers: {}, durationTurns: 1 },
  };
}

function buildValidFootball() {
  const owned = new Map<string, CardDefinition>();
  const lineupDefs = [fbPlayer('gk', 'GK'), fbPlayer('cb1', 'CB'), fbPlayer('cb2', 'CB'), fbPlayer('cm', 'CM'), fbPlayer('st', 'ST')];
  const lineup = lineupDefs.map((d, i) => { owned.set(uuid(i + 1), d); return uuid(i + 1); });
  const tacticDefs = [
    ...['a1', 'a1', 'a2', 'a3', 'a4'].map((id) => tactic(id, 'attack')),
    ...['d1', 'd1', 'd2', 'd3', 'd4'].map((id) => tactic(id, 'defense')),
    tactic('p1', 'poison'), tactic('p2', 'poison'),
  ];
  const tactics = tacticDefs.map((d, i) => { owned.set(uuid(100 + i), d); return uuid(100 + i); });
  const deck: DeckInput = { sport: 'football', name: 'Test', formation: 'block', lineup, tactics };
  return { deck, owned };
}

describe('validateDeck', () => {
  it('accepts a valid football deck', () => {
    const { deck, owned } = buildValidFootball();
    expect(validateDeck(deck, (id) => owned.get(id))).toEqual([]);
  });
  it('rejects cards the user does not own', () => {
    const { deck, owned } = buildValidFootball();
    deck.lineup[4] = uuid(999);
    expect(validateDeck(deck, (id) => owned.get(id)).map((i) => i.code)).toContain('not_owned');
  });
  it('rejects outfield player in goal and GK in the outfield', () => {
    const { deck, owned } = buildValidFootball();
    [deck.lineup[0], deck.lineup[1]] = [deck.lineup[1]!, deck.lineup[0]!];
    const codes = validateDeck(deck, (id) => owned.get(id)).map((i) => i.code);
    expect(codes).toContain('gk_slot');
    expect(codes).toContain('gk_outfield');
  });
  it('enforces poison limits (max 1 copy)', () => {
    const { deck, owned } = buildValidFootball();
    owned.set(uuid(500), tactic('p1', 'poison'));
    deck.tactics[11] = uuid(500); // replaces p2 with a second p1
    expect(validateDeck(deck, (id) => owned.get(id)).map((i) => i.code)).toContain('max_copies');
  });
  it('enforces per-kind maximums', () => {
    const { deck, owned } = buildValidFootball();
    for (let i = 0; i < 4; i++) { owned.set(uuid(600 + i), tactic(`pz${i}`, 'poison')); deck.tactics[i] = uuid(600 + i); }
    expect(validateDeck(deck, (id) => owned.get(id)).map((i) => i.code)).toContain('max_kind');
  });
  it('rejects cross-sport cards', () => {
    const { deck, owned } = buildValidFootball();
    owned.set(uuid(700), tactic('bb', 'attack', 'basketball'));
    deck.tactics[0] = uuid(700);
    expect(validateDeck(deck, (id) => owned.get(id)).map((i) => i.code)).toContain('wrong_sport');
  });
  it('rejects reusing the same instance', () => {
    const { deck, owned } = buildValidFootball();
    deck.tactics[1] = deck.tactics[0]!;
    expect(validateDeck(deck, (id) => owned.get(id)).map((i) => i.code)).toContain('duplicate_instance');
  });
});
