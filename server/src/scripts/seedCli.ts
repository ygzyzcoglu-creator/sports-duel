/** Production entry (dist/seed.js): migrations, then the idempotent card-catalog upsert. */
import { loadConfig } from '../config';
import { createPool } from '../db/pool';
import { migrate } from '../db/migrate';
import { seedCatalog } from '../seed/seed';

const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool, console.log);
  console.log(`seeded ${await seedCatalog(pool)} card definitions`);
} finally {
  await pool.end();
}
