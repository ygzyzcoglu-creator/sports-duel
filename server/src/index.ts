import { loadConfig } from './config';
import { createPool } from './db/pool';
import { migrate } from './db/migrate';
import { buildApp } from './app';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
await migrate(pool, (m) => console.log(`[migrate] ${m}`));
const app = await buildApp({ config, pool, logger: true });
await app.listen({ port: config.port, host: config.host });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
