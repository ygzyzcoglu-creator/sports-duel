export const SPORTS = ['football', 'basketball'] as const;
export type Sport = (typeof SPORTS)[number];

export const CARD_KINDS = ['player', 'attack', 'defense', 'poison'] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export type TacticKind = Exclude<CardKind, 'player'>;
export const TACTIC_KINDS: readonly TacticKind[] = ['attack', 'defense', 'poison'];

/** How a card may be obtained. `paid_only` cards can never be granted from free sources. */
export const ACQUISITIONS = ['starter', 'standard', 'premium', 'paid_only', 'reward'] as const;
export type Acquisition = (typeof ACQUISITIONS)[number];

export const SERIES = ['base', 'starter', 'special', 'limited', 'legends'] as const;
export type Series = (typeof SERIES)[number];

export const SPORT_LABELS: Record<Sport, string> = { football: 'Football', basketball: 'Basketball' };
export const KIND_LABELS: Record<CardKind, string> = {
  player: 'Oyuncu',
  attack: 'Attack',
  defense: 'Defense',
  poison: 'Poison',
};
