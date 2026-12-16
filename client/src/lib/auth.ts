import { create } from 'zustand';
import type { PublicUser } from '@sports-duel/shared';

const KEY = 'sd.token';

interface AuthState {
  token: string | null;
  user: PublicUser | null;
  setSession: (token: string, user: PublicUser) => void;
  setUser: (user: PublicUser) => void;
  logout: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  token: localStorage.getItem(KEY),
  user: null,
  setSession: (token, user) => { localStorage.setItem(KEY, token); set({ token, user }); },
  setUser: (user) => set({ user }),
  logout: () => { localStorage.removeItem(KEY); set({ token: null, user: null }); },
}));
