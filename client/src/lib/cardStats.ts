import {
  BASKETBALL_STAT_LABELS, FOOTBALL_STAT_LABELS, FOOTBALL_POSITION_LINE,
  type CardDefinition, type PlayerCard,
} from '@sports-duel/shared';

const SHORT: Record<string, string> = {
  attack: 'ATK', defense: 'DEF', speed: 'SPD', technique: 'TEC', physical: 'PHY', passing: 'PAS', shooting: 'SHO',
  stamina: 'STA', reflex: 'REF', positioning: 'POS', handling: 'HAN', diving: 'DIV', threePoint: '3PT',
  midRange: 'MID', finishing: 'FIN', ballHandling: 'BHD', rebounding: 'REB',
};

/** Six headline stats chosen by position for the card face. */
export function keyStats(card: PlayerCard) {
  let keys: string[];
  if (card.sport === 'football') {
    keys = FOOTBALL_POSITION_LINE[card.data.position] === 'GK'
      ? ['reflex', 'diving', 'handling', 'positioning', 'passing', 'physical']
      : ['attack', 'shooting', 'passing', 'technique', 'speed', 'defense'];
  } else {
    keys = ['attack', 'defense', 'threePoint', 'finishing', 'rebounding', 'speed'];
  }
  const stats = card.data.stats as unknown as Record<string, number>;
  return keys.map((k) => ({ key: k, short: SHORT[k] ?? k, value: stats[k] ?? 0 }));
}

export function allStats(card: PlayerCard) {
  const labels: Record<string, string> = card.sport === 'football' ? FOOTBALL_STAT_LABELS : BASKETBALL_STAT_LABELS;
  return Object.entries(card.data.stats as unknown as Record<string, number>).map(([k, v]) => ({ key: k, label: labels[k] ?? k, value: v }));
}

/**
 * Language tag for a card's name so CSS uppercase is correct: Turkish names need İ/I rules,
 * foreign names must not get a dotted İ ("Liam" → "LIAM", "Yiğit" → "YİĞİT").
 */
export function nameLang(card: CardDefinition): 'tr' | 'en' {
  if (card.kind === 'player') return card.data.nation === 'Türkiye' ? 'tr' : 'en';
  return card.sport === 'football' && card.kind !== 'poison' ? 'tr' : 'en';
}

export function statColor(v: number) {
  if (v >= 85) return '#22e3a5';
  if (v >= 75) return '#7ddc3d';
  if (v >= 65) return '#f2c94c';
  if (v >= 50) return '#f2994a';
  return '#eb5757';
}
