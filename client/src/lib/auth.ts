import { create } from 'zustand';
import type { PublicUser } from '@sports-duel/shared';

const KEY = 'sd.token';

interface AuthState {
  /** Short-lived access token (15 min). The long-lived refresh token is an httpOnly cookie the page cannot read. */
  token: string | null;
  user: PublicUser | null;
  setSession: (token: string, user: PublicUser) => void;
  setUser: (user: PublicUser) => void;
  /** Why the session ended (e.g. a suspension), shown once on the login screen. */
  notice: string | null;
  logout: (notice?: string) => void;
  clearNotice: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  token: localStorage.getItem(KEY),
  user: null,
  setSession: (token, user) => { localStorage.setItem(KEY, token); set({ token, user }); },
  setUser: (user) => set({ user }),
  notice: null,
  logout: (notice) => { localStorage.removeItem(KEY); set((s) => ({ token: null, user: null, notice: notice ?? s.notice })); },
  clearNotice: () => set({ notice: null }),
}));

const BASE = import.meta.env.VITE_API_URL ?? '';
let refreshing: Promise<string | null> | null = null;

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<string | null> {
  refreshing ??= fetch(`${BASE}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      if (!res.ok || res.status === 204) return null;
      const body = (await res.json()) as { token: string; user: PublicUser };
      useAuth.getState().setSession(body.token, body.user);
      return body.token;
    })
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

/** Server-side logout (revokes the refresh token family), then local cleanup. */
export async function signOut() {
  await fetch(`${BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {});
  useAuth.getState().logout();
}
