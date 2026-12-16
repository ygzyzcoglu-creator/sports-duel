import type { PlayerCard, TacticCard, TacticCardData, FootballLine, SideSetup } from '../src';

let n = 0;
export function fbCard(position: 'GK' | 'CB' | 'CM' | 'ST' | 'LW', ovr: number, id = `fb-x-${n++}`): PlayerCard {
  const s = (d: number) => Math.max(20, Math.min(99, ovr + d));
  const gk = position === 'GK';
  return {
    id, sport: 'football', kind: 'player', name: id, rarity: 'rare', series: 'base', acquisition: 'standard',
    dataSource: 'sample', requiresLicense: false,
    data: {
      position, altPositions: [], club: 'c', nation: 'n', league: 'l', overall: ovr,
      stats: gk
        ? { attack: s(-40), defense: s(-20), speed: s(-25), technique: s(-25), physical: s(0), passing: s(-10), shooting: s(-40), stamina: s(-10), reflex: s(2), positioning: s(0), handling: s(0), diving: s(1) }
        : { attack: s(0), defense: s(position === 'CB' ? 5 : -15), speed: s(0), technique: s(0), physical: s(0), passing: s(0), shooting: s(position === 'ST' ? 5 : -5), stamina: s(0) },
      abilities: [], art: { seed: 1, skin: 0, hair: 0, kit: '#000' },
    } as never,
  };
}
export function bbCard(position: 'PG' | 'SG' | 'SF' | 'PF' | 'C', ovr: number, id = `bb-x-${n++}`): PlayerCard {
  const keys = ['attack', 'defense', 'shooting', 'threePoint', 'midRange', 'finishing', 'passing', 'ballHandling', 'rebounding', 'speed', 'physical', 'stamina'];
  return {
    id, sport: 'basketball', kind: 'player', name: id, rarity: 'rare', series: 'base', acquisition: 'standard',
    dataSource: 'sample', requiresLicense: false,
    data: { position, altPositions: [], club: 'c', nation: 'n', league: 'l', overall: ovr, stats: Object.fromEntries(keys.map((k) => [k, ovr])) as never, abilities: [], art: { seed: 1, skin: 0, hair: 0, kit: '#000' } },
  };
}
export function tactic(id: string, sport: 'football' | 'basketball', kind: 'attack' | 'defense' | 'poison', data: Partial<TacticCardData>): TacticCard {
  return {
    id, sport, kind, name: id, rarity: 'common', series: 'base', acquisition: 'standard', dataSource: 'sample', requiresLicense: false,
    data: { description: '', cost: 1, phase: 'any', target: 'own_team', modifiers: {}, durationTurns: 1, ...data },
  };
}

export const FB_TACTICS: TacticCard[] = [
  ...Array.from({ length: 5 }, (_, i) => tactic(`fa${i}`, 'football', 'attack', { phase: 'attack', target: 'own_player', modifiers: { shooting: 6 } })),
  ...Array.from({ length: 5 }, (_, i) => tactic(`fd${i}`, 'football', 'defense', { phase: 'defense', target: 'own_team', modifiers: { defense: 3 } })),
  tactic('fp0', 'football', 'poison', { target: 'opponent_player', modifiers: { shooting: -7 } }),
  tactic('fp1', 'football', 'poison', { target: 'opponent_player', modifiers: { shooting: -5 } }),
];

export function fbSide(ovr: number, name = 'A', userId: string | null = null): SideSetup {
  const layout: [('GK' | 'CB' | 'CM' | 'ST'), FootballLine][] = [['GK', 'GK'], ['CB', 'DEF'], ['CB', 'DEF'], ['CM', 'MID'], ['ST', 'FWD']];
  return {
    userId, name, isBot: false, formation: 'block',
    players: layout.map(([pos, slot], i) => ({ uid: `${name}${i}`, card: fbCard(pos, ovr, `${name}-c${i}`), slot })),
    tactics: FB_TACTICS,
  };
}
export function bbSide(ovr: number, name = 'A'): SideSetup {
  return {
    userId: null, name, isBot: false, formation: null,
    players: (['PG', 'SF', 'C'] as const).map((pos, i) => ({ uid: `${name}${i}`, card: bbCard(pos, ovr, `${name}-c${i}`), slot: 'ANY' as const })),
    tactics: [
      ...Array.from({ length: 6 }, (_, i) => tactic(`ba${i}`, 'basketball', 'attack', { phase: 'attack', target: 'own_player', modifiers: { threePoint: 6 } })),
      ...Array.from({ length: 6 }, (_, i) => tactic(`bd${i}`, 'basketball', 'defense', { phase: 'defense', target: 'own_team', modifiers: { defense: 3 } })),
    ],
  };
}
