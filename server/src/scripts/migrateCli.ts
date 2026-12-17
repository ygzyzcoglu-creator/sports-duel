/** Production entry (dist/migrate.js): applies pending migrations and exits. */
import { loadConfig } from '../config';
import { createPool } from '../db/pool';
import { migrate } from '../db/migrate';

const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool, console.log);
  console.log('migrations up to date');
} finally {
  await pool.end();
}
