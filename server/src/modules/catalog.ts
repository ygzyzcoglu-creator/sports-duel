import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CardDefinition } from '@sports-duel/shared';
import type { Pool } from '../db/pool';

interface CardRow {
  id: string; sport: string; kind: string; name: string; rarity: string; series: string; acquisition: string;
  data: unknown; data_source: string; requires_license: boolean;
}

export const DATA_NOTICE =
  'Tüm sporcular, kulüpler ve ligler kurgusal örnek verilerdir; gerçek kişileri temsil etmez. ' +
  'Lisanslı bir veri sağlayıcısı bağlanana kadar istatistikler güncellenmez.';

/** In-memory read cache of active card definitions (the catalog is small and read constantly). */
export class CardCatalog {
  private byId = new Map<string, CardDefinition>();
  private derived = new Map<string, unknown>();
  constructor(private pool: Pool) {}

  async reload() {
    const { rows } = await this.pool.query<CardRow>('SELECT * FROM card_definitions WHERE active');
    this.byId = new Map(rows.map((r) => [r.id, rowToCard(r)]));
    this.derived.clear();
  }
  /** Values computed only from the catalog (odds tables, the serialized list) — kept until the next reload. */
  memo<T>(key: string, compute: () => T): T {
    if (!this.derived.has(key)) this.derived.set(key, compute());
    return this.derived.get(key) as T;
  }
  get(id: string) {
    return this.byId.get(id);
  }
  all() {
    return [...this.byId.values()];
  }
}

export function rowToCard(r: CardRow): CardDefinition {
  return {
    id: r.id, sport: r.sport, kind: r.kind, name: r.name, rarity: r.rarity, series: r.series,
    acquisition: r.acquisition, dataSource: r.data_source, requiresLicense: r.requires_license, data: r.data,
  } as CardDefinition;
}

export async function catalogRoutes(app: FastifyInstance) {
  // The catalog is the largest response and identical for everyone: serialize it once per
  // reload and let browsers revalidate it with an ETag.
  app.get('/api/cards', async (req, reply) => {
    const { body, etag } = app.catalog.memo('cards-response', () => {
      const body = JSON.stringify({ cards: app.catalog.all(), dataNotice: DATA_NOTICE });
      return { body, etag: `"${createHash('sha1').update(body).digest('base64url').slice(0, 20)}"` };
    });
    reply.header('etag', etag).header('cache-control', 'no-cache');
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    return reply.type('application/json; charset=utf-8').send(body);
  });
}
