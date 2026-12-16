import { weightedAverage, clamp } from './util';

export const FOOTBALL_LINES = ['GK', 'DEF', 'MID', 'FWD'] as const;
export type FootballLine = (typeof FOOTBALL_LINES)[number];

/** Real-world style detailed positions shown on the card; each maps to one tactical line. */
export const FOOTBALL_POSITIONS = ['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST'] as const;
export type FootballPosition = (typeof FOOTBALL_POSITIONS)[number];

export const FOOTBALL_POSITION_LINE: Record<FootballPosition, FootballLine> = {
  GK: 'GK', CB: 'DEF', LB: 'DEF', RB: 'DEF', CDM: 'MID', CM: 'MID', CAM: 'MID', LW: 'FWD', RW: 'FWD', ST: 'FWD',
};

export const FOOTBALL_POSITION_LABELS: Record<FootballPosition, string> = {
  GK: 'Kaleci', CB: 'Stoper', LB: 'Sol Bek', RB: 'Sağ Bek', CDM: 'Ön Libero', CM: 'Merkez Orta Saha',
  CAM: 'Ofansif Orta Saha', LW: 'Sol Kanat', RW: 'Sağ Kanat', ST: 'Santrfor',
};

export const FOOTBALL_LINE_LABELS: Record<FootballLine, string> = {
  GK: 'Kaleci', DEF: 'Defans', MID: 'Orta Saha', FWD: 'Forvet',
};

export const FOOTBALL_OUTFIELD_STATS = [
  'attack', 'defense', 'speed', 'technique', 'physical', 'passing', 'shooting', 'stamina',
] as const;
export const FOOTBALL_GK_STATS = ['reflex', 'positioning', 'handling', 'diving'] as const;
export type FootballOutfieldStat = (typeof FOOTBALL_OUTFIELD_STATS)[number];
export type FootballGkStat = (typeof FOOTBALL_GK_STATS)[number];
export type FootballStat = FootballOutfieldStat | FootballGkStat;

export type FootballOutfieldStats = Record<FootballOutfieldStat, number>;
/** Goalkeepers carry the outfield stats too (used for distribution / sweeping) plus GK stats. */
export type FootballGkStats = FootballOutfieldStats & Record<FootballGkStat, number>;

export const FOOTBALL_STAT_LABELS: Record<FootballStat, string> = {
  attack: 'Attack', defense: 'Defense', speed: 'Speed', technique: 'Technique', physical: 'Physical',
  passing: 'Passing', shooting: 'Shooting', stamina: 'Stamina',
  reflex: 'Reflex', positioning: 'Positioning', handling: 'Handling', diving: 'Diving',
};

/** Overall-rating weights per tactical line. Position matters: a striker is not rated on tackling. */
export const FOOTBALL_OVR_WEIGHTS: Record<FootballLine, Partial<Record<FootballStat, number>>> = {
  GK: { reflex: 0.3, positioning: 0.25, handling: 0.2, diving: 0.2, passing: 0.05 },
  DEF: { defense: 0.35, physical: 0.2, speed: 0.12, passing: 0.12, stamina: 0.1, technique: 0.06, attack: 0.05 },
  MID: { passing: 0.27, technique: 0.22, stamina: 0.13, attack: 0.12, defense: 0.1, speed: 0.08, shooting: 0.08 },
  FWD: { shooting: 0.3, attack: 0.25, speed: 0.17, technique: 0.15, physical: 0.08, passing: 0.05 },
};

export function footballOverall(line: FootballLine, stats: Partial<Record<FootballStat, number>>): number {
  const full = { ...emptyFootballStats(), ...stats } as Record<FootballStat, number>;
  return clamp(Math.round(weightedAverage(full, FOOTBALL_OVR_WEIGHTS[line])), 1, 99);
}

function emptyFootballStats(): Record<FootballStat, number> {
  const s = {} as Record<FootballStat, number>;
  for (const k of [...FOOTBALL_OUTFIELD_STATS, ...FOOTBALL_GK_STATS]) s[k] = 0;
  return s;
}

/* ---------------------------------- Formations ---------------------------------- */

export interface FormationModifiers {
  attack: number;
  defense: number;
  control: number;
}

export interface Formation {
  id: string;
  code: string;
  name: string;
  description: string;
  /** Ordered slots; index is the slot id used in decks. Exactly 1 GK + 4 outfield. */
  slots: readonly FootballLine[];
  /** Multiplicative team modifiers fed to the match engine (e.g. 0.08 = +8%). */
  modifiers: FormationModifiers;
  strengths: string[];
  weaknesses: string[];
}

export const FORMATIONS: readonly Formation[] = [
  {
    id: 'block',
    code: '1-2-1-1',
    name: 'Savunma Bloğu',
    description: 'İki stoperle kaleyi kapatır, kontra atağa oynar.',
    slots: ['GK', 'DEF', 'DEF', 'MID', 'FWD'],
    modifiers: { attack: -0.05, defense: 0.08, control: 0 },
    strengths: ['Defense kartları +1 tur etkili olabilir (Aşama 2)', 'Rakip şut isabeti düşer'],
    weaknesses: ['Daha az gol pozisyonu', 'Forvet yalnız kalır'],
  },
  {
    id: 'control',
    code: '1-1-2-1',
    name: 'Orta Saha Kontrolü',
    description: 'Topa sahip olarak oyunun temposunu belirler.',
    slots: ['GK', 'DEF', 'MID', 'MID', 'FWD'],
    modifiers: { attack: 0, defense: 0, control: 0.1 },
    strengths: ['Top sahipliği ve inisiyatif', 'Pas kartları daha ucuz (Aşama 2)'],
    weaknesses: ['Tek stoper, hızlı kontraya açık'],
  },
  {
    id: 'twin-strike',
    code: '1-1-1-2',
    name: 'Çift Forvet',
    description: 'İki forvetle sürekli baskı; risk yüksek, ödül yüksek.',
    slots: ['GK', 'DEF', 'MID', 'FWD', 'FWD'],
    modifiers: { attack: 0.08, defense: -0.06, control: -0.02 },
    strengths: ['Daha fazla gol fırsatı', 'Attack kart kombinasyonları güçlenir'],
    weaknesses: ['Savunma zayıf', 'Orta saha kolay geçilir'],
  },
];

export function getFormation(id: string): Formation | undefined {
  return FORMATIONS.find((f) => f.id === id);
}

/**
 * How well a player fits a slot. Applied as a multiplier to effective strength in matches,
 * so correct placement beats "just stack the highest overalls".
 */
export function footballPositionFit(
  slot: FootballLine,
  primary: FootballPosition,
  alternatives: readonly FootballPosition[],
): number {
  const primaryLine = FOOTBALL_POSITION_LINE[primary];
  if (primaryLine === slot) return 1;
  if ((slot === 'GK') !== (primaryLine === 'GK')) return 0.4;
  if (alternatives.some((p) => FOOTBALL_POSITION_LINE[p] === slot)) return 0.92;
  return 0.75;
}
