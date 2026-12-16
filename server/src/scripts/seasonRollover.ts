/**
 * Closes the ranked season if it is due (or with --force), pays rewards and opens the next one.
 * The server also checks this once a minute; this CLI is for ops and testing.
 *   npm run season:rollover -w server [-- --force]
 */
import Fastify from 'fastify';
import { loadConfig } from '../config';
import { createPool } from '../db/pool';
import { migrate } from '../db/migrate';
import { rolloverRankedSeason } from '../modules/rankings';

const pool = createPool(loadConfig().databaseUrl);
const app = Fastify({ logger: false });
app.decorate('pool', pool);
try {
  await migrate(pool);
  const res = await rolloverRankedSeason(app, { force: process.argv.includes('--force') });
  if (!res) console.log('Ranked season is not over yet (use --force to close it now).');
  else console.log(`Closed "${res.closed.name}" (${res.paid.length} placed players paid). Opened "${res.next.name}" until ${res.next.ends_at.toISOString()}.`);
} finally {
  await pool.end();
}
