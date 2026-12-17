import { loadConfig } from '../src/config';
import { createPool, type Pool } from '../src/db/pool';
import { migrate } from '../src/db/migrate';
import { seedCatalog } from '../src/seed/seed';
import { buildApp } from '../src/app';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://sportsduel:sportsduel@localhost:5432/sportsduel_test';

export async function setupTestApp(overrides: Record<string, unknown> = {}) {
  const pool: Pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  await seedCatalog(pool);
  const config = { ...loadConfig({ DATABASE_URL: TEST_DB }), starterCoins: 500, ...overrides } as ReturnType<typeof loadConfig>;
  const app = await buildApp({ config, pool });
  return { app, pool };
}

let n = 0;
export async function registerUser(app: Awaited<ReturnType<typeof setupTestApp>>['app'], name?: string) {
  const username = name ?? `player_${Date.now() % 100000}_${n++}`;
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, email: `${username}@example.test`, password: 'correct-horse-9', acceptTerms: true, ageConfirmed: true } });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  const body = res.json();
  const cookie = res.cookies.find((c) => c.name === 'sd_refresh')?.value;
  return { token: body.token as string, user: body.user, auth: { authorization: `Bearer ${body.token}` }, refresh: cookie! };
}
