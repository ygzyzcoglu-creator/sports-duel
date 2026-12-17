import type { BotLevel, MatchSummary, MatchView, Sport, TurnAction } from '@sports-duel/shared';
import { api } from './api';

export type MatchMode = 'bot' | 'quick' | 'ranked' | 'friendly' | 'private' | 'league' | 'cup';
export interface Rewards { coins: number; xp: number; capped: boolean; levelUp: number | null }

export interface MatchDto {
  id: string;
  sport: Sport;
  mode: MatchMode;
  level: BotLevel | null;
  status: 'active' | 'finished';
  deadline: string | null;
  serverNow: string;
  view: MatchView;
  summary: MatchSummary | null;
  rewards: Rewards | null;
  ratingChange: { before: number; after: number } | null;
  /** Ranked match that was recorded but did not move ratings (anti-boosting). */
  unratedReason?: string | null;
  /** Set for league/cup fixture matches. */
  competition: { id: string; name: string; kind: 'league' | 'cup'; stage: string } | null;
  /** null for bot matches. */
  opponent: { id: string; online: boolean } | null;
}

export interface MatchHistoryItem {
  id: string; sport: Sport; mode: MatchMode; botLevel: BotLevel | null; outcome: 'win' | 'loss' | 'draw'; forfeit: boolean;
  myScore: number; oppScore: number; opponent: string; ratingChange: { before: number; after: number } | null;
  rewards: { coins: number; xp: number } | null; finishedAt: string;
}

export const matchApi = {
  start: (sport: Sport, level: BotLevel) => api<{ match: MatchDto }>('/api/matches', { method: 'POST', body: { sport, level } }),
  get: (id: string) => api<{ match: MatchDto }>(`/api/matches/${id}`),
  active: () => api<{ match: MatchDto | null }>('/api/matches/active'),
  act: (id: string, turn: number, action: TurnAction) => api<{ match: MatchDto }>(`/api/matches/${id}/action`, { method: 'POST', body: { turn, action } }),
  forfeit: (id: string) => api<{ match: MatchDto }>(`/api/matches/${id}/forfeit`, { method: 'POST' }),
  history: () => api<{ matches: MatchHistoryItem[] }>('/api/matches'),
};

export interface QueueStatus { queued: boolean; sport?: Sport; mode?: 'quick' | 'ranked'; enqueuedAt?: string; serverNow?: string; waiting?: number; matchId?: string | null }
export interface RoomDto { code: string; sport: Sport; status: string; matchId: string | null; expiresAt: string }

export const onlineApi = {
  join: (sport: Sport, mode: 'quick' | 'ranked') => api<{ status: 'queued' | 'matched'; matchId?: string }>('/api/matchmaking/join', { method: 'POST', body: { sport, mode } }),
  leave: () => api('/api/matchmaking/leave', { method: 'POST' }),
  status: () => api<QueueStatus>('/api/matchmaking/status'),
  createRoom: (sport: Sport) => api<{ room: RoomDto }>('/api/rooms', { method: 'POST', body: { sport } }),
  myRoom: () => api<{ room: RoomDto | null }>('/api/rooms/mine'),
  closeRoom: (code: string) => api(`/api/rooms/${code}`, { method: 'DELETE' }),
  joinRoom: (code: string) => api<{ matchId: string }>(`/api/rooms/${encodeURIComponent(code)}/join`, { method: 'POST' }),
  invite: (userId: string, sport: Sport) => api('/api/invites', { method: 'POST', body: { userId, sport } }),
  cancelInvite: (id: string) => api(`/api/invites/${id}/cancel`, { method: 'POST' }),
};

export interface FriendDto { id: string; username: string; level: number; avatar: string; online: boolean; inMatch: boolean; since: string }
export interface UserHit { id: string; username: string; level: number; avatar: string; relation: 'none' | 'friend' | 'incoming' | 'outgoing' }

export const friendsApi = {
  list: () => api<{ friends: FriendDto[]; incoming: FriendDto[]; outgoing: FriendDto[] }>('/api/friends'),
  search: (q: string) => api<{ users: UserHit[] }>(`/api/users/search?q=${encodeURIComponent(q)}`),
  request: (username: string) => api<{ status: 'pending' | 'accepted' }>('/api/friends/request', { method: 'POST', body: { username } }),
  accept: (id: string) => api(`/api/friends/${id}/accept`, { method: 'POST' }),
  remove: (id: string) => api(`/api/friends/${id}`, { method: 'DELETE' }),
};

export const LEVEL_LABELS: Record<BotLevel, string> = { easy: 'Kolay', normal: 'Normal', hard: 'Zor' };
export const LEVEL_HINTS: Record<BotLevel, string> = {
  easy: 'Sık hata yapar, kartlarını az kullanır.',
  normal: 'Senin en sık oynadığın plana karşılık verir.',
  hard: 'Tahmin edilemez oynar, alışkanlıklarını maç içinde öğrenip cezalandırır, kartlarını hesaplayarak kullanır. Kadrosu senden biraz güçlü (+3 OVR).',
};
export const MODE_LABELS: Record<MatchMode, string> = { bot: 'Bot', quick: 'Quick Match', ranked: 'Ranked', friendly: 'Dostluk', private: 'Özel Oda', league: 'Lig Maçı', cup: 'Kupa Maçı' };
