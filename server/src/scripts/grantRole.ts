/**
 * Grants a staff role. Roles are never granted through the API: only someone with database
 * access can make a moderator or admin. Every change is written to moderation_log.
 *   npm run grant-role -w server -- <username> <player|moderator|admin>
 */
import { loadConfig } from '../config';
import { createPool } from '../db/pool';
import { migrate } from '../db/migrate';

const [username, role] = process.argv.slice(2);
if (!username || !['player', 'moderator', 'admin'].includes(role ?? '')) {
  console.error('usage: grant-role <username> <player|moderator|admin>');
  process.exit(2);
}
const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool);
  const { rows } = await pool.query<{ id: string; role: string }>(
    `UPDATE users u SET role=$2 FROM (SELECT id, role FROM users WHERE lower(username)=lower($1) AND deleted_at IS NULL FOR UPDATE) old
     WHERE u.id = old.id RETURNING u.id, old.role`, [username, role]);
  if (!rows[0]) { console.error(`No active user named "${username}".`); process.exitCode = 1; }
  else {
    await pool.query(`INSERT INTO moderation_log (moderator_id, target_id, action, detail) VALUES (NULL, $1, 'role', $2)`,
      [rows[0].id, JSON.stringify({ from: rows[0].role, to: role, via: 'cli' })]);
    console.log(`${username}: ${rows[0].role} -> ${role}`);
  }
} finally {
  await pool.end();
}
