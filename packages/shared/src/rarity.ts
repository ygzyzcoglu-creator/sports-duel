export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'] as const;
export type Rarity = (typeof RARITIES)[number];

export interface RarityInfo {
  id: Rarity;
  label: string;
  tier: number;
  /** Inclusive overall-rating band for player cards. Bands overlap on purpose (no strict dominance). */
  ovrBand: readonly [number, number];
  /** Number of special-ability slots a player card of this rarity carries. */
  abilitySlots: number;
  color: string;
}

export const RARITY_INFO: Record<Rarity, RarityInfo> = {
  common: { id: 'common', label: 'Common', tier: 1, ovrBand: [55, 66], abilitySlots: 0, color: '#9aa4b2' },
  uncommon: { id: 'uncommon', label: 'Uncommon', tier: 2, ovrBand: [60, 70], abilitySlots: 1, color: '#3ddc84' },
  rare: { id: 'rare', label: 'Rare', tier: 3, ovrBand: [66, 75], abilitySlots: 1, color: '#3b9cff' },
  epic: { id: 'epic', label: 'Epic', tier: 4, ovrBand: [72, 81], abilitySlots: 1, color: '#b25cff' },
  legendary: { id: 'legendary', label: 'Legendary', tier: 5, ovrBand: [78, 87], abilitySlots: 2, color: '#ffb020' },
  mythic: { id: 'mythic', label: 'Mythic', tier: 6, ovrBand: [84, 91], abilitySlots: 2, color: '#ff3d6e' },
};

export function rarityTier(r: Rarity): number {
  return RARITY_INFO[r].tier;
}
