import type { Acquisition, CardKind, Series, Sport, TacticKind } from './sports';
import type { Rarity } from './rarity';
import type { FootballGkStats, FootballOutfieldStats, FootballPosition, FootballStat } from './football';
import type { BasketballPosition, BasketballStat, BasketballStats } from './basketball';

/** Where the data on a card came from. `sample` = fictional placeholder data, not a real athlete. */
export type DataSource = 'sample' | `provider:${string}`;

export interface CardBase {
  id: string;
  sport: Sport;
  kind: CardKind;
  name: string;
  rarity: Rarity;
  series: Series;
  acquisition: Acquisition;
  dataSource: DataSource;
  /** True for cards that may only go live once name/image rights are licensed. */
  requiresLicense: boolean;
}

export interface PlayerAbilityRef {
  id: string;
}

export interface FootballPlayerData {
  position: FootballPosition;
  altPositions: FootballPosition[];
  club: string;
  nation: string;
  league: string;
  overall: number;
  stats: FootballOutfieldStats | FootballGkStats;
  abilities: string[];
  /** Seed for the procedural placeholder portrait. */
  art: { seed: number; skin: number; hair: number; kit: string };
}

export interface BasketballPlayerData {
  position: BasketballPosition;
  altPositions: BasketballPosition[];
  club: string;
  nation: string;
  league: string;
  overall: number;
  stats: BasketballStats;
  abilities: string[];
  art: { seed: number; skin: number; hair: number; kit: string };
}

export type TacticTarget = 'own_player' | 'own_team' | 'opponent_player' | 'opponent_team';
export type TacticPhase = 'attack' | 'defense' | 'any';

export interface TacticCardData {
  description: string;
  /** Momentum energy cost in a match (Aşama 2). */
  cost: number;
  phase: TacticPhase;
  target: TacticTarget;
  modifiers: Partial<Record<FootballStat | BasketballStat, number>>;
  durationTurns: number;
  /** Optional engine keyword for effects that are not plain stat changes (resolved in Aşama 2). */
  effect?: string;
}

export interface FootballPlayerCard extends CardBase { sport: 'football'; kind: 'player'; data: FootballPlayerData }
export interface BasketballPlayerCard extends CardBase { sport: 'basketball'; kind: 'player'; data: BasketballPlayerData }
export interface TacticCard extends CardBase { kind: TacticKind; data: TacticCardData }

export type PlayerCard = FootballPlayerCard | BasketballPlayerCard;
export type CardDefinition = PlayerCard | TacticCard;

export function isPlayerCard(c: CardDefinition): c is PlayerCard {
  return c.kind === 'player';
}
export function isTacticCard(c: CardDefinition): c is TacticCard {
  return c.kind !== 'player';
}

/** A card instance owned by a user. */
export interface OwnedCard {
  instanceId: string;
  cardId: string;
  source: string;
  acquiredAt: string;
}

/* ------------------------------- Player abilities ------------------------------- */

export interface AbilityDefinition {
  id: string;
  sport: Sport;
  name: string;
  description: string;
  /** Lightweight passive bonus applied by the match engine in the given situation. */
  situation: 'attack' | 'defense' | 'shot' | 'save' | 'late_game' | 'always';
  bonus: Partial<Record<FootballStat | BasketballStat, number>>;
}

export const ABILITIES: readonly AbilityDefinition[] = [
  // Football
  { id: 'fb-clinical', sport: 'football', name: 'Soğukkanlı Bitirici', description: 'Ceza sahası içi şutlarda +4 Shooting.', situation: 'shot', bonus: { shooting: 4 } },
  { id: 'fb-playmaker', sport: 'football', name: 'Oyun Kurucu', description: 'Hücum başlatırken +4 Passing.', situation: 'attack', bonus: { passing: 4 } },
  { id: 'fb-engine', sport: 'football', name: 'Motor', description: 'Maçın son bölümünde Stamina kaybı yarıya iner.', situation: 'late_game', bonus: { stamina: 6 } },
  { id: 'fb-rock', sport: 'football', name: 'Kaya', description: 'Savunma düellolarında +4 Physical.', situation: 'defense', bonus: { physical: 4 } },
  { id: 'fb-interceptor', sport: 'football', name: 'Pas Arası Ustası', description: 'Savunmada +3 Defense.', situation: 'defense', bonus: { defense: 3 } },
  { id: 'fb-rocket', sport: 'football', name: 'Roket', description: 'Kontra ataklarda +5 Speed.', situation: 'attack', bonus: { speed: 5 } },
  { id: 'fb-dribbler', sport: 'football', name: 'Dripling Sanatçısı', description: 'Bire birde +4 Technique.', situation: 'attack', bonus: { technique: 4 } },
  { id: 'fb-cat', sport: 'football', name: 'Kedi Refleksi', description: 'Kurtarışlarda +4 Reflex.', situation: 'save', bonus: { reflex: 4 } },
  { id: 'fb-commander', sport: 'football', name: 'Ceza Sahası Hakimi', description: 'Hava toplarında +4 Handling.', situation: 'save', bonus: { handling: 4 } },
  { id: 'fb-captain', sport: 'football', name: 'Kaptan', description: 'Takımın tüm oyuncularına +1 Stamina.', situation: 'always', bonus: { stamina: 1 } },
  // Basketball
  { id: 'bb-sniper', sport: 'basketball', name: 'Keskin Nişancı', description: 'Üç sayı denemelerinde +4 Three Point.', situation: 'shot', bonus: { threePoint: 4 } },
  { id: 'bb-floor-general', sport: 'basketball', name: 'Saha Generali', description: 'Hücum kurarken +4 Passing.', situation: 'attack', bonus: { passing: 4 } },
  { id: 'bb-rim-protector', sport: 'basketball', name: 'Pota Koruyucu', description: 'Pota altı savunmada +4 Defense.', situation: 'defense', bonus: { defense: 4 } },
  { id: 'bb-glass-cleaner', sport: 'basketball', name: 'Ribaund Makinesi', description: 'Ribaund mücadelesinde +5 Rebounding.', situation: 'always', bonus: { rebounding: 5 } },
  { id: 'bb-slasher', sport: 'basketball', name: 'Penetre Uzmanı', description: 'Potaya atakta +4 Finishing.', situation: 'shot', bonus: { finishing: 4 } },
  { id: 'bb-handles', sport: 'basketball', name: 'Top Cambazı', description: 'Bire birde +4 Ball Handling.', situation: 'attack', bonus: { ballHandling: 4 } },
  { id: 'bb-clutch', sport: 'basketball', name: 'Clutch Gen', description: 'Son periyotta +4 Shooting.', situation: 'late_game', bonus: { shooting: 4 } },
  { id: 'bb-pest', sport: 'basketball', name: 'Yapışkan Savunmacı', description: 'Çevre savunmasında +3 Speed.', situation: 'defense', bonus: { speed: 3 } },
];

export function getAbility(id: string): AbilityDefinition | undefined {
  return ABILITIES.find((a) => a.id === id);
}
