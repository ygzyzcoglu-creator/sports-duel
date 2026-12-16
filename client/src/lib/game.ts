import { create } from 'zustand';
import type { CardDefinition, CatalogResponse, CollectionEntry, CollectionResponse, DeckDto, ProfileResponse, Sport } from '@sports-duel/shared';
import { api } from './api';

export type DeckWithIssues = DeckDto & { issues: { code: string; message: string }[] };

interface GameState {
  catalog: Map<string, CardDefinition>;
  dataNotice: string;
  collection: CollectionEntry[];
  profile: ProfileResponse | null;
  decks: Record<Sport, DeckWithIssues[] | null>;
  loadCatalog: () => Promise<void>;
  loadCollection: () => Promise<void>;
  loadProfile: () => Promise<void>;
  loadDecks: (sport: Sport) => Promise<DeckWithIssues[]>;
  reset: () => void;
}

export const useGame = create<GameState>((set, get) => ({
  catalog: new Map(),
  dataNotice: '',
  collection: [],
  profile: null,
  decks: { football: null, basketball: null },
  loadCatalog: async () => {
    if (get().catalog.size) return;
    const res = await api<CatalogResponse>('/api/cards');
    set({ catalog: new Map(res.cards.map((c) => [c.id, c])), dataNotice: res.dataNotice });
  },
  loadCollection: async () => {
    const res = await api<CollectionResponse>('/api/collection');
    set({ collection: res.cards });
  },
  loadProfile: async () => set({ profile: await api<ProfileResponse>('/api/profile') }),
  loadDecks: async (sport) => {
    const res = await api<{ decks: DeckWithIssues[] }>(`/api/decks?sport=${sport}`);
    set((s) => ({ decks: { ...s.decks, [sport]: res.decks } }));
    return res.decks;
  },
  reset: () => set({ collection: [], profile: null, decks: { football: null, basketball: null } }),
}));

/** Owned card counts keyed by card definition id. */
export function ownedCounts(collection: CollectionEntry[]) {
  const m = new Map<string, number>();
  for (const c of collection) m.set(c.cardId, (m.get(c.cardId) ?? 0) + 1);
  return m;
}
