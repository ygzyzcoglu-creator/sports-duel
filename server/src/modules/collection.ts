import type { FastifyInstance } from 'fastify';
import type { CardDefinition, CollectionResponse } from '@sports-duel/shared';
import type { Queryable } from '../db/pool';
import type { CardCatalog } from './catalog';
import { authenticate } from './auth';

/** Loads the user's owned instances, resolved against the catalog. Ownership always comes from the DB. */
export async function loadOwned(pool: Queryable, catalog: CardCatalog, userId: string) {
  const { rows } = await pool.query<{ id: string; card_id: string; source: string; acquired_at: Date; tradable: boolean; locked: boolean }>(
    'SELECT id, card_id, source, acquired_at, tradable, locked FROM user_cards WHERE user_id=$1 ORDER BY acquired_at, id', [userId]);
  const map = new Map<string, CardDefinition>();
  for (const r of rows) {
    if (r.locked) continue; // listed on the market: not usable in decks or matches
    const card = catalog.get(r.card_id);
    if (card) map.set(r.id, card);
  }
  return { rows, map };
}

export async function collectionRoutes(app: FastifyInstance) {
  app.get('/api/collection', { preHandler: authenticate }, async (req): Promise<CollectionResponse> => {
    const { rows } = await loadOwned(app.pool, app.catalog, req.user.sub);
    return {
      cards: rows.map((r) => ({ instanceId: r.id, cardId: r.card_id, source: r.source, acquiredAt: r.acquired_at.toISOString(), tradable: r.tradable, locked: r.locked })),
    };
  });
}
