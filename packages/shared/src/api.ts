import type { CardDefinition } from './cards';
import type { Sport } from './sports';

/** Shapes exchanged over the REST API (kept in shared so client & server agree). */
export interface PublicUser {
  id: string;
  username: string;
  avatar: string;
  level: number;
  xp: number;
  createdAt: string;
}

export interface Wallet {
  coins: number;
  gems: number;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface CollectionEntry {
  instanceId: string;
  cardId: string;
  source: string;
  /** Obtained with free coins or on the market: can be listed or quick-sold. Gem/starter cards are account-bound. */
  tradable: boolean;
  /** Currently listed on the market (not usable in decks). */
  locked: boolean;
  acquiredAt: string;
}

export interface CollectionResponse {
  cards: CollectionEntry[];
}

export interface CatalogResponse {
  cards: CardDefinition[];
  dataNotice: string;
}

export interface DeckDto {
  id: string;
  sport: Sport;
  name: string;
  formation: string | null;
  lineup: string[];
  tactics: string[];
  isActive: boolean;
  valid: boolean;
  updatedAt: string;
}

export interface ProfileResponse {
  user: PublicUser;
  wallet: Wallet;
  stats: {
    cardsOwned: number;
    uniqueCards: number;
    bySport: Record<Sport, number>;
    matchesPlayed: number;
    wins: number;
  };
  /** Ranked ratings per sport (display value, conservative); null = no ranked games yet. */
  ratings: Record<Sport, RatingInfo | null>;
}

export interface RatingInfo { display: number; tier: string; tierName: string; placement: boolean; games: number; wins: number; losses: number; draws: number }

export interface ApiError {
  error: string;
  message: string;
  issues?: { code: string; message: string }[];
}
