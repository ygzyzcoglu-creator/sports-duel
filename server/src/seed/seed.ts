import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config';
import { createPool, withTransaction, type Pool } from '../db/pool';
import { migrate } from '../db/migrate';
import { buildCatalog } from './catalog';

/**
 * Upserts the card catalog. Idempotent. Cards removed from the catalog are deactivated, never deleted
 * (players may own them).
 */
export async function seedCatalog(pool: Pool) {
  const cards = buildCatalog();
  await withTransaction(pool, async (c) => {
    for (const card of cards) {
      await c.query(
        `INSERT INTO card_definitions (id, sport, kind, name, rarity, series, acquisition, data, data_source, requires_license, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)
         ON CONFLICT (id) DO UPDATE SET
           sport=EXCLUDED.sport, kind=EXCLUDED.kind, name=EXCLUDED.name, rarity=EXCLUDED.rarity, series=EXCLUDED.series,
           acquisition=EXCLUDED.acquisition, data=EXCLUDED.data, data_source=EXCLUDED.data_source,
           requires_license=EXCLUDED.requires_license, active=true,
           version = card_definitions.version + CASE WHEN card_definitions.data IS DISTINCT FROM EXCLUDED.data THEN 1 ELSE 0 END,
           updated_at = CASE WHEN card_definitions.data IS DISTINCT FROM EXCLUDED.data THEN now() ELSE card_definitions.updated_at END`,
        [card.id, card.sport, card.kind, card.name, card.rarity, card.series, card.acquisition, JSON.stringify(card.data), card.dataSource, card.requiresLicense],
      );
    }
    await c.query('UPDATE card_definitions SET active=false WHERE NOT (id = ANY($1))', [cards.map((x) => x.id)]);
  });
  return cards.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = createPool(loadConfig().databaseUrl);
  migrate(pool, console.log)
    .then(() => seedCatalog(pool))
    .then((n) => console.log(`seeded ${n} card definitions`))
    .finally(() => pool.end());
}
