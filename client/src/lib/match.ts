import type { BotLevel, MatchSummary, MatchView, Sport, TurnAction } from '@sports-duel/shared';
import { api } from './api';

export interface Rewards { coins: number; xp: number; capped: boolean; levelUp: number | null }

export interface MatchDto {
  id: string;
  sport: Sport;
  mode: string;
  level: BotLevel | null;
  status: 'active' | 'finished';
  deadline: string | null;
  serverNow: string;
  view: MatchView;
  summary: MatchSummary | null;
  rewards: Rewards | null;
}

export interface MatchHistoryItem {
  id: string; sport: Sport; mode: string; bot_level: BotLevel; result: 'p1' | 'p2' | 'draw'; forfeit: boolean;
  score1: number; score2: number; rewards: Rewards | null; finished_at: string; opponent: string;
}

export const matchApi = {
  start: (sport: Sport, level: BotLevel) => api<{ match: MatchDto }>('/api/matches', { method: 'POST', body: { sport, level } }),
  get: (id: string) => api<{ match: MatchDto }>(`/api/matches/${id}`),
  active: () => api<{ match: MatchDto | null }>('/api/matches/active'),
  act: (id: string, turn: number, action: TurnAction) => api<{ match: MatchDto }>(`/api/matches/${id}/action`, { method: 'POST', body: { turn, action } }),
  forfeit: (id: string) => api<{ match: MatchDto }>(`/api/matches/${id}/forfeit`, { method: 'POST' }),
  history: () => api<{ matches: MatchHistoryItem[] }>('/api/matches'),
};

export const LEVEL_LABELS: Record<BotLevel, string> = { easy: 'Kolay', normal: 'Normal', hard: 'Zor' };
