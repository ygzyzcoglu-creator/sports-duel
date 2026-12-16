import type { Emblem, RatingInfo, Sport } from '@sports-duel/shared';
import { api } from './api';

export type CompetitionKind = 'league' | 'cup';
export type SeasonStatus = 'registration' | 'regular' | 'playoffs' | 'finished';
export type Role = 'owner' | 'admin' | 'member';
export interface UserRef { id: string; username: string; avatar: string; level: number }

export interface CompetitionListItem {
  id: string; kind: CompetitionKind; name: string; sport: Sport; emblem: Emblem; capacity: number; isPublic: boolean;
  memberCount: number; myRole: Role | null; owner: { id: string; username: string };
  season: { number: number; status: SeasonStatus } | null;
}

export interface FixtureDto {
  id: string; stage: 'regular' | 'semi' | 'final' | 'cup'; round: number; slot: number; label: string;
  home: UserRef | null; away: UserRef | null;
  status: 'scheduled' | 'playing' | 'done' | 'walkover' | 'void';
  homeScore: number | null; awayScore: number | null; winnerId: string | null; decidedBy: string | null;
  deadline: string; matchId: string | null; mine: boolean; canChallenge: boolean; canSettle: boolean;
}

export interface StandingDto {
  id: string; rank: number; user: UserRef | null; left: boolean;
  played: number; won: number; drawn: number; lost: number; scoreFor: number; scoreAgainst: number; diff: number; points: number;
  form: ('W' | 'D' | 'L')[];
}

export interface CompetitionDetail {
  competition: {
    id: string; kind: CompetitionKind; name: string; sport: Sport; emblem: Emblem; capacity: number; isPublic: boolean;
    doubleRound: boolean; playoffSize: number; roundDays: number; ownerId: string; createdAt: string; joinCode: string | null;
  };
  myRole: Role | null;
  myInvite: { id: string } | null;
  members: (UserRef & { role: Role; online: boolean })[];
  season: {
    id: string; number: number; status: SeasonStatus; startedAt: string | null; finishedAt: string | null;
    champion: UserRef | null; runnerUp: UserRef | null; participants: UserRef[];
    standings: StandingDto[]; fixtures: FixtureDto[];
  } | null;
  history: { number: number; finishedAt: string | null; champion: UserRef | null; runnerUp: UserRef | null }[];
}

export interface CreateCompetition {
  kind: CompetitionKind; name: string; sport: Sport; emblem: Emblem; capacity: number;
  isPublic: boolean; doubleRound: boolean; playoffSize: number; roundDays: number;
}

export const competitionApi = {
  list: (sport?: Sport) => api<{ mine: CompetitionListItem[]; public: CompetitionListItem[]; invites: { id: string; invitedBy: string; competition: CompetitionListItem }[] }>(
    `/api/competitions${sport ? `?sport=${sport}` : ''}`),
  create: (body: CreateCompetition) => api<{ id: string }>('/api/competitions', { method: 'POST', body }),
  get: (id: string) => api<CompetitionDetail>(`/api/competitions/${id}`),
  update: (id: string, body: Partial<Pick<CreateCompetition, 'name' | 'emblem' | 'isPublic'>>) => api(`/api/competitions/${id}`, { method: 'PATCH', body }),
  archive: (id: string) => api(`/api/competitions/${id}`, { method: 'DELETE' }),
  joinByCode: (code: string) => api<{ id: string }>('/api/competitions/join', { method: 'POST', body: { code } }),
  join: (id: string) => api(`/api/competitions/${id}/join`, { method: 'POST' }),
  invite: (id: string, userId: string) => api(`/api/competitions/${id}/invites`, { method: 'POST', body: { userId } }),
  acceptInvite: (inviteId: string) => api<{ id: string }>(`/api/competition-invites/${inviteId}/accept`, { method: 'POST' }),
  declineInvite: (inviteId: string) => api(`/api/competition-invites/${inviteId}/decline`, { method: 'POST' }),
  leave: (id: string) => api(`/api/competitions/${id}/leave`, { method: 'POST' }),
  kick: (id: string, userId: string) => api(`/api/competitions/${id}/members/${userId}`, { method: 'DELETE' }),
  setRole: (id: string, userId: string, role: 'admin' | 'member') => api(`/api/competitions/${id}/members/${userId}/role`, { method: 'PUT', body: { role } }),
  start: (id: string) => api(`/api/competitions/${id}/start`, { method: 'POST' }),
  newSeason: (id: string) => api<{ number: number }>(`/api/competitions/${id}/seasons`, { method: 'POST' }),
  challenge: (fixtureId: string) => api(`/api/fixtures/${fixtureId}/challenge`, { method: 'POST' }),
  settle: (fixtureId: string, winnerId: string | null) => api(`/api/fixtures/${fixtureId}/settle`, { method: 'POST', body: { winnerId } }),
};

export interface RankingEntry extends RatingInfo { rank: number; user: UserRef }
export interface RankingsResponse {
  season: { id: number; name: string; startsAt: string; endsAt: string };
  rewards: { byTier: Record<string, number>; topThreeBonus: number[] };
  scope: 'global' | 'friends'; entries: RankingEntry[]; me: RankingEntry | null;
  placement: { games: number; needed: number } | null; rankedPlayers: number;
}
export interface PastSeason { id: number; name: string; endedAt: string; podium: { rank: number; display: number; tier: string; user: UserRef }[] }

export interface PlayerProfile {
  user: UserRef & { createdAt: string };
  relation: 'self' | 'friend' | 'incoming' | 'outgoing' | 'none';
  online: boolean | null;
  ratings: Record<Sport, RatingInfo | null>;
  stats: { played: number; wins: number; draws: number };
  trophies: { kind: string; title: string; detail: string | null; competitionId: string | null; at: string }[];
  seasons: { name: string; sport: Sport; rank: number; tier: string; display: number }[];
  recent: { id: string; sport: Sport; mode: string; outcome: 'win' | 'loss' | 'draw'; forfeit: boolean; myScore: number; oppScore: number; opponent: string; finishedAt: string }[];
}

export const rankingApi = {
  get: (sport: Sport, scope: 'global' | 'friends') => api<RankingsResponse>(`/api/rankings?sport=${sport}&scope=${scope}`),
  history: (sport: Sport) => api<{ seasons: PastSeason[] }>(`/api/rankings/history?sport=${sport}`),
  player: (username: string) => api<PlayerProfile>(`/api/players/${encodeURIComponent(username)}`),
};

export const STATUS_LABELS: Record<SeasonStatus, string> = {
  registration: 'Kayıt açık', regular: 'Sezon sürüyor', playoffs: 'Playoff', finished: 'Tamamlandı',
};
export const KIND_LABELS: Record<CompetitionKind, string> = { league: 'Lig', cup: 'Kupa' };
export const TROPHY_LABELS: Record<string, string> = {
  league_champion: 'Lig Şampiyonu', league_runner_up: 'Lig İkincisi', cup_winner: 'Kupa Şampiyonu', cup_runner_up: 'Kupa Finalisti', ranked_season: 'Dereceli Sezon',
};
