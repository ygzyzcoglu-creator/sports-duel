import { weightedAverage, clamp } from './util';

export const BASKETBALL_POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C'] as const;
export type BasketballPosition = (typeof BASKETBALL_POSITIONS)[number];

export const BASKETBALL_POSITION_LABELS: Record<BasketballPosition, string> = {
  PG: 'Point Guard', SG: 'Shooting Guard', SF: 'Small Forward', PF: 'Power Forward', C: 'Center',
};

export const BASKETBALL_STATS = [
  'attack', 'defense', 'shooting', 'threePoint', 'midRange', 'finishing', 'passing',
  'ballHandling', 'rebounding', 'speed', 'physical', 'stamina',
] as const;
export type BasketballStat = (typeof BASKETBALL_STATS)[number];
export type BasketballStats = Record<BasketballStat, number>;

export const BASKETBALL_STAT_LABELS: Record<BasketballStat, string> = {
  attack: 'Attack', defense: 'Defense', shooting: 'Shooting', threePoint: 'Three Point', midRange: 'Mid Range',
  finishing: 'Finishing', passing: 'Passing', ballHandling: 'Ball Handling', rebounding: 'Rebounding',
  speed: 'Speed', physical: 'Physical', stamina: 'Stamina',
};

export const BASKETBALL_OVR_WEIGHTS: Record<BasketballPosition, Partial<Record<BasketballStat, number>>> = {
  PG: { passing: 0.22, ballHandling: 0.22, speed: 0.14, threePoint: 0.12, attack: 0.1, midRange: 0.08, defense: 0.07, stamina: 0.05 },
  SG: { shooting: 0.2, threePoint: 0.2, midRange: 0.14, attack: 0.12, ballHandling: 0.1, speed: 0.1, defense: 0.08, stamina: 0.06 },
  SF: { attack: 0.15, shooting: 0.13, finishing: 0.13, defense: 0.13, speed: 0.1, physical: 0.1, midRange: 0.1, rebounding: 0.08, threePoint: 0.08 },
  PF: { physical: 0.18, rebounding: 0.18, finishing: 0.16, defense: 0.16, midRange: 0.1, attack: 0.1, stamina: 0.06, shooting: 0.06 },
  C: { rebounding: 0.24, defense: 0.22, physical: 0.2, finishing: 0.18, stamina: 0.08, attack: 0.08 },
};

export function basketballOverall(position: BasketballPosition, stats: BasketballStats): number {
  return clamp(Math.round(weightedAverage(stats, BASKETBALL_OVR_WEIGHTS[position])), 1, 99);
}

/** Descriptive archetype for a 3-player lineup (shown in the deck builder). */
export type BasketballStyle = 'offense' | 'defense' | 'three-point' | 'balanced' | 'inside';

export function basketballLineupStyle(players: { stats: BasketballStats }[]): BasketballStyle {
  if (players.length === 0) return 'balanced';
  const avg = (k: BasketballStat) => players.reduce((s, p) => s + p.stats[k], 0) / players.length;
  const off = avg('attack');
  const def = avg('defense');
  const three = avg('threePoint');
  const inside = (avg('finishing') + avg('rebounding')) / 2;
  if (three >= off && three - Math.max(def, inside) >= 6) return 'three-point';
  if (inside - Math.max(off, three) >= 6) return 'inside';
  if (off - def >= 8) return 'offense';
  if (def - off >= 8) return 'defense';
  return 'balanced';
}

export const BASKETBALL_STYLE_LABELS: Record<BasketballStyle, string> = {
  offense: 'Hücum odaklı', defense: 'Savunma odaklı', 'three-point': 'Üç sayı odaklı', balanced: 'Dengeli', inside: 'Pota altı odaklı',
};
