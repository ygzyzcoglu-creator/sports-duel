import { create } from 'zustand';
import { io, type Socket } from 'socket.io-client';
import { refreshSession, useAuth } from './auth';

export interface InviteDto {
  id: string; sport: 'football' | 'basketball'; status: string; matchId: string | null; expiresAt: string;
  from: { id: string; username: string }; to: { id: string; username: string };
  /** Set when the invite is a league/cup fixture challenge. */
  fixture: { id: string; competitionId: string; competitionName: string; kind: 'league' | 'cup' } | null;
}

type Listener = (data: any) => void;

interface RealtimeState {
  connected: boolean;
  /** Incoming friendly-match invites shown as a global prompt. */
  invites: InviteDto[];
  /** Friends' presence updates received since the friend list was loaded. */
  presence: Record<string, boolean>;
  /** Bumped when the friend list should be reloaded. */
  friendsVersion: number;
  /** Bumped on any league/cup change or invitation, so open competition screens reload. */
  competitionVersion: number;
  dismissInvite: (id: string) => void;
}

export const useRealtime = create<RealtimeState>((set) => ({
  connected: false,
  invites: [],
  presence: {},
  friendsVersion: 0,
  competitionVersion: 0,
  dismissInvite: (id) => set((s) => ({ invites: s.invites.filter((i) => i.id !== id) })),
}));

let socket: Socket | null = null;
const listeners = new Map<string, Set<Listener>>();

/** Subscribes to a server push event; returns an unsubscribe function. */
export function onPush(event: string, fn: Listener) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(fn);
  return () => { listeners.get(event)!.delete(fn); };
}

function emitLocal(event: string, data: unknown) {
  for (const fn of listeners.get(event) ?? []) fn(data);
}

export function connectRealtime() {
  if (socket) return;
  const url = import.meta.env.VITE_API_URL as string | undefined;
  const opts = {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    // Always hand the current access token (it rotates every 15 min).
    auth: (cb: (d: object) => void) => cb({ token: useAuth.getState().token }),
  };
  socket = url ? io(url, opts) : io(opts);
  socket.on('connect', () => useRealtime.setState({ connected: true }));
  socket.on('disconnect', () => useRealtime.setState({ connected: false }));
  socket.on('connect_error', async (err) => {
    useRealtime.setState({ connected: false });
    if (err.message === 'unauthorized') {
      const token = await refreshSession();
      if (!token) { disconnectRealtime(); useAuth.getState().logout(); return; }
      socket?.connect();
    }
    // Suspended or deleted account: one API call ends the session with the server's reason.
    if (err.message === 'forbidden') {
      disconnectRealtime();
      void import('./api').then((m) => m.api('/api/auth/me').catch(() => {}));
    }
  });
  socket.on('invite', ({ invite }: { invite: InviteDto }) =>
    useRealtime.setState((s) => ({ invites: [invite, ...s.invites.filter((i) => i.id !== invite.id)] })));
  socket.on('invite:update', (d: { id: string }) => useRealtime.getState().dismissInvite(d.id));
  socket.on('presence', (d: { userId: string; online: boolean }) =>
    useRealtime.setState((s) => ({ presence: { ...s.presence, [d.userId]: d.online } })));
  socket.on('friends:changed', () => useRealtime.setState((s) => ({ friendsVersion: s.friendsVersion + 1 })));
  const bumpCompetitions = () => useRealtime.setState((s) => ({ competitionVersion: s.competitionVersion + 1 }));
  socket.on('competition:update', bumpCompetitions);
  socket.on('competition:invite', bumpCompetitions);
  // Balance changed on the server (purchase settled, market sale): refresh the wallet in the top bar.
  socket.on('wallet:update', () => { void import('./game').then((m) => m.useGame.getState().loadProfile().catch(() => {})); });
  socket.onAny((event, data) => emitLocal(event, data));
}

export function disconnectRealtime() {
  socket?.disconnect();
  socket = null;
  useRealtime.setState({ connected: false, invites: [], presence: {} });
}
