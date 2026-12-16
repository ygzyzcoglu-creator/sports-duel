import type { Sport, TacticKind } from '../sports';
import type { Rarity } from '../rarity';
import type { FootballLine } from '../football';
import type { TacticCardData } from '../cards';

export type Side = 0 | 1;

export interface MatchPlayer {
  uid: string;
  cardId: string;
  name: string;
  position: string;
  /** Football: tactical line the player is deployed in. Basketball: 'ANY'. */
  slot: FootballLine | 'ANY';
  fit: number;
  overall: number;
  rarity: Rarity;
  stats: Record<string, number>;
  abilities: string[];
  /** 0..100, drains as the player is involved. */
  energy: number;
}

export interface BookCard {
  id: string;
  name: string;
  kind: TacticKind;
  rarity: Rarity;
  data: TacticCardData;
}

export interface HandCard {
  hid: string;
  cardId: string;
}

export interface SideStats {
  attacks: number;
  chances: number;
  shots: number;
  scores: number;
  saves: number;
  stops: number;
  rebounds: number;
  turnovers: number;
  cardsPlayed: Record<TacticKind, number>;
  momentumSpent: number;
}

export interface SideState {
  userId: string | null;
  name: string;
  isBot: boolean;
  formation: string | null;
  players: MatchPlayer[];
  deck: string[];
  hand: HandCard[];
  discard: string[];
  momentum: number;
  score: number;
  stats: SideStats;
  playerStats: Record<string, { scores: number; shots: number; stops: number; assists: number }>;
}

export interface ActiveEffect {
  eid: string;
  cardId: string;
  name: string;
  owner: Side;
  targetSide: Side;
  /** null = whole team */
  targetPlayer: string | null;
  modifiers: Record<string, number>;
  poison: boolean;
  turnsLeft: number;
}

export interface CardPlay {
  hid: string;
  /** Player uid for own_player / opponent_player cards. */
  target?: string;
}

export interface TurnAction {
  plan: string;
  /** Attacker: ball carrier / shooter. */
  keyPlayer?: string;
  /** Defender with plan 'mark': the opponent being marked. */
  markTarget?: string;
  cards: CardPlay[];
}

export type MatchEventType =
  | 'plans' | 'card' | 'card_fizzle' | 'chance' | 'intercept' | 'offside' | 'foul' | 'steal'
  | 'shot' | 'save' | 'miss' | 'block' | 'score' | 'rebound' | 'mark' | 'set_piece' | 'fatigue' | 'timeout' | 'halftime';

export interface MatchEvent {
  type: MatchEventType;
  side: Side;
  player?: string;
  cardId?: string;
  target?: string;
  points?: number;
  text: string;
}

export interface RevealedAction {
  plan: string;
  keyPlayer?: string;
  markTarget?: string;
  cards: { cardId: string; target?: string }[];
  timedOut?: boolean;
}

export interface TurnResult {
  turn: number;
  attacker: Side;
  actions: [RevealedAction, RevealedAction];
  /** Probabilities the engine used, shown after the turn for transparency. */
  odds: { chance: number; score: number };
  events: MatchEvent[];
  score: [number, number];
}

export interface MatchState {
  v: 1;
  sport: Sport;
  turn: number;
  maxTurns: number;
  possession: Side;
  rng: number;
  sides: [SideState, SideState];
  book: Record<string, BookCard>;
  effects: ActiveEffect[];
  pending: [TurnAction | null, TurnAction | null];
  timedOut: [boolean, boolean];
  lastPossession: { attacker: Side; scored: boolean } | null;
  log: TurnResult[];
  status: 'active' | 'finished';
  /** null while active; 'draw' or winning side when finished. */
  result: Side | 'draw' | null;
  forfeit: Side | null;
  nextId: number;
}

/** What a single player is allowed to see. Opponent hand/deck order and RNG state are never sent. */
export interface MatchView {
  me: Side;
  sport: Sport;
  turn: number;
  maxTurns: number;
  possession: Side;
  status: MatchState['status'];
  result: MatchState['result'];
  forfeit: Side | null;
  sides: [PublicSide, PublicSide];
  hand: HandCard[];
  effects: ActiveEffect[];
  submitted: [boolean, boolean];
  log: TurnResult[];
  canPlay: Record<string, string | null>;
}

export interface PublicSide {
  name: string;
  isBot: boolean;
  formation: string | null;
  players: MatchPlayer[];
  momentum: number;
  score: number;
  handCount: number;
  deckCount: number;
  stats: SideStats;
  playerStats: SideState['playerStats'];
}
