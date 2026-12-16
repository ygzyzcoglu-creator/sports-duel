import type { BasketballPlayerCard, FootballPlayerCard } from '@sports-duel/shared';
import { footballOverall, basketballOverall } from '@sports-duel/shared';

/**
 * LEGENDS SERIES — placeholders.
 * The real retired athletes requested for this series need name/image (NIL) licenses before use.
 * Until then the series contains clearly fictional "archetype" legends. They are `paid_only`:
 * they never drop from normal packs and can never be bought with free coins (enforced server-side).
 * Their overall stays inside the Mythic band: collection value is high, raw power is capped.
 */
const fbStats = (o: Record<string, number>) => ({ attack: 70, defense: 50, speed: 75, technique: 80, physical: 70, passing: 78, shooting: 72, stamina: 75, ...o });
const bbStats = (o: Record<string, number>) => ({ attack: 80, defense: 70, shooting: 78, threePoint: 72, midRange: 80, finishing: 80, passing: 74, ballHandling: 76, rebounding: 70, speed: 78, physical: 74, stamina: 78, ...o });

type FbSpec = [id: string, name: string, pos: FootballPlayerCard['data']['position'], line: 'GK' | 'DEF' | 'MID' | 'FWD', rarity: 'legendary' | 'mythic', stats: Record<string, number>, abilities: string[]];
type BbSpec = [id: string, name: string, pos: BasketballPlayerCard['data']['position'], rarity: 'legendary' | 'mythic', stats: Record<string, number>, abilities: string[]];

const FB: FbSpec[] = [
  ['fb-leg-01', 'The Maestro', 'CAM', 'MID', 'mythic', fbStats({ technique: 95, passing: 93, attack: 88, stamina: 82 }), ['fb-playmaker', 'fb-dribbler']],
  ['fb-leg-02', 'The Phantom Striker', 'ST', 'FWD', 'mythic', fbStats({ shooting: 94, attack: 93, speed: 90, technique: 88, defense: 30 }), ['fb-clinical', 'fb-rocket']],
  ['fb-leg-03', 'The Iron Libero', 'CB', 'DEF', 'legendary', fbStats({ defense: 92, physical: 85, passing: 82, attack: 55, shooting: 45 }), ['fb-rock', 'fb-captain']],
  ['fb-leg-04', 'The Black Spider', 'GK', 'GK', 'legendary', fbStats({ reflex: 91, positioning: 88, handling: 86, diving: 88, attack: 20, shooting: 20 }), ['fb-cat', 'fb-commander']],
  ['fb-leg-05', 'The Samba Wizard', 'LW', 'FWD', 'legendary', fbStats({ technique: 94, speed: 86, attack: 87, shooting: 84, defense: 35 }), ['fb-dribbler', 'fb-playmaker']],
];
const BB: BbSpec[] = [
  ['bb-leg-01', 'Air Sovereign', 'SG', 'mythic', bbStats({ shooting: 94, midRange: 95, attack: 94, defense: 86, finishing: 92 }), ['bb-clutch', 'bb-slasher']],
  ['bb-leg-02', 'The Showtime Conductor', 'PG', 'mythic', bbStats({ passing: 96, ballHandling: 92, speed: 86, threePoint: 80 }), ['bb-floor-general', 'bb-handles']],
  ['bb-leg-03', 'The Dream Pivot', 'C', 'legendary', bbStats({ rebounding: 92, defense: 92, physical: 88, finishing: 90, threePoint: 40, ballHandling: 60 }), ['bb-rim-protector', 'bb-glass-cleaner']],
  ['bb-leg-04', 'The Sky Hook', 'C', 'legendary', bbStats({ finishing: 93, rebounding: 88, defense: 85, physical: 84, threePoint: 35 }), ['bb-slasher', 'bb-glass-cleaner']],
  ['bb-leg-05', 'The Fade Artist', 'PF', 'legendary', bbStats({ midRange: 94, shooting: 90, threePoint: 84, rebounding: 82, physical: 80 }), ['bb-sniper', 'bb-clutch']],
];

export const LEGEND_CARDS: (FootballPlayerCard | BasketballPlayerCard)[] = [
  ...FB.map(([id, name, position, line, rarity, stats, abilities], i): FootballPlayerCard => ({
    id, sport: 'football', kind: 'player', name, rarity, series: 'legends', acquisition: 'paid_only',
    dataSource: 'sample', requiresLicense: false,
    data: {
      position, altPositions: [], club: 'Legends XI', league: 'Legends Series', nation: '—',
      overall: Math.min(91, footballOverall(line, stats)), stats: stats as never, abilities,
      art: { seed: 9000 + i, skin: i % 6, hair: (i * 2) % 6, kit: '#d4af37' },
    },
  })),
  ...BB.map(([id, name, position, rarity, stats, abilities], i): BasketballPlayerCard => ({
    id, sport: 'basketball', kind: 'player', name, rarity, series: 'legends', acquisition: 'paid_only',
    dataSource: 'sample', requiresLicense: false,
    data: {
      position, altPositions: [], club: 'Legends Five', league: 'Legends Series', nation: '—',
      overall: Math.min(91, basketballOverall(position, stats as never)), stats: stats as never, abilities,
      art: { seed: 9100 + i, skin: (i + 3) % 6, hair: i % 6, kit: '#d4af37' },
    },
  })),
];
