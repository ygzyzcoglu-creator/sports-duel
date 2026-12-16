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
  constructor(private pool: Pool) {}

  async reload() {
    const { rows } = await this.pool.query<CardRow>('SELECT * FROM card_definitions WHERE active');
    this.byId = new Map(rows.map((r) => [r.id, rowToCard(r)]));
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
  app.get('/api/cards', async () => ({ cards: app.catalog.all(), dataNotice: DATA_NOTICE }));
}
