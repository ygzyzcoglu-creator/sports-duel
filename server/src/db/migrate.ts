import { readdirSync, readFileSync } from 'node:fs';
import { resource } from '../lib/resources';
import { withTransaction, type Pool } from './pool';

// src/db/migrations in development, dist/migrations in the production bundle.
const MIGRATIONS_DIR = resource(import.meta.url, './migrations/');

/** Applies pending *.sql migrations in filename order, each in its own transaction. */
export async function migrate(pool: Pool, log: (m: string) => void = () => {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await pool.query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.version));
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  if (files.length === 0) throw new Error(`no migrations found in ${MIGRATIONS_DIR.pathname}`);
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8');
    await withTransaction(pool, async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    });
    log(`applied ${file}`);
  }
}

