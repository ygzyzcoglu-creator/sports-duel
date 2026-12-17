import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AppError, notFound } from '../lib/errors';
import { verifyPassword } from '../lib/password';
import { authenticate } from './auth';
import { withTransaction, type Client, type Pool, type Queryable } from '../db/pool';

/* -------------------------------------------------------------------------- */
/* Limits                                                                      */
/* -------------------------------------------------------------------------- */

export const SAFETY = {
  /** Failed logins before an account is locked, and for how long. */
  maxFailedLogins: 5,
  lockMinutes: 15,
  /** Rated ranked games between the same two players per 24 h; later ones are played but unrated. */
  rankedPairPerDay: 3,
  /** Market purchases from the same seller per 24 h (stops coin funnelling between accounts). */
  marketPairPerDay: 5,
  reportsPerDay: 10,
  /** Account status is cached briefly so that bans/deletions take effect within this window on every instance. */
  statusCacheMs: 30_000,
};

/* -------------------------------------------------------------------------- */
/* Account status (bans, deletion)                                             */
/* -------------------------------------------------------------------------- */

interface Status { role: string; bannedUntil: Date | null; deleted: boolean; at: number }
const statusCache = new Map<string, Status>();
export const forgetStatus = (uid: string) => statusCache.delete(uid);

export async function accountStatus(q: Queryable, uid: string): Promise<Status | null> {
  const hit = statusCache.get(uid);
  if (hit && Date.now() - hit.at < SAFETY.statusCacheMs) return hit;
  const { rows } = await q.query<{ role: string; banned_until: Date | null; deleted_at: Date | null }>(
    'SELECT role, banned_until, deleted_at FROM users WHERE id=$1', [uid]);
  if (!rows[0]) { statusCache.delete(uid); return null; }
  const s = { role: rows[0].role, bannedUntil: rows[0].banned_until, deleted: !!rows[0].deleted_at, at: Date.now() };
  if (statusCache.size > 50_000) statusCache.clear();
  statusCache.set(uid, s);
  return s;
}

export const isBanned = (s: { bannedUntil: Date | null }) => !!s.bannedUntil && s.bannedUntil.getTime() > Date.now();
export const banMessage = (until: Date) =>
  until.getFullYear() > 9000 ? 'Hesabın kalıcı olarak askıya alındı.' : `Hesabın ${until.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} tarihine kadar askıya alındı.`;

/** Rejects banned and deleted accounts (called from `authenticate`). */
export async function assertActive(pool: Pool, uid: string) {
  const s = await accountStatus(pool, uid);
  if (!s || s.deleted) throw new AppError(401, 'unauthorized', 'Hesap bulunamadı.');
  if (isBanned(s)) throw new AppError(403, 'banned', banMessage(s.bannedUntil!));
  return s;
}

// Staff rights are read fresh (not from the 30 s status cache): granting or revoking a moderator
// must take effect immediately, and these endpoints are rarely called.
async function requireModerator(req: FastifyRequest) {
  const { rows } = await req.server.pool.query<{ role: string }>('SELECT role FROM users WHERE id=$1 AND deleted_at IS NULL', [req.user.sub]);
  const role = rows[0]?.role;
  if (role !== 'moderator' && role !== 'admin') throw new AppError(403, 'forbidden', 'Bu işlem için moderatör yetkisi gerekir.');
}

/* -------------------------------------------------------------------------- */
/* Blocks and abuse flags                                                      */
/* -------------------------------------------------------------------------- */

/** True if either user blocked the other. */
export async function blockedEither(q: Queryable, a: string, b: string) {
  const { rows } = await q.query(
    'SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1', [a, b]);
  return rows.length > 0;
}

/** Pairs (as "a|b" with a<b) among these users that must not be matched: blocks either way. */
export async function blockedPairs(q: Queryable, users: string[]) {
  if (users.length < 2) return new Set<string>();
  const { rows } = await q.query<{ a: string; b: string }>(
    'SELECT blocker_id AS a, blocked_id AS b FROM user_blocks WHERE blocker_id = ANY($1) AND blocked_id = ANY($1)', [users]);
  return new Set(rows.map((r) => pairKey(r.a, r.b)));
}
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export async function flagAbuse(q: Queryable, userId: string, otherId: string | null, kind: string, detail: object = {}) {
  // One open flag per user/other/kind per day is enough for a moderator.
  await q.query(
    `INSERT INTO abuse_flags (user_id, other_id, kind, detail)
     SELECT $1,$2,$3,$4 WHERE NOT EXISTS (
       SELECT 1 FROM abuse_flags WHERE user_id=$1 AND other_id IS NOT DISTINCT FROM $2 AND kind=$3 AND NOT reviewed AND created_at > now() - interval '1 day')`,
    [userId, otherId, kind, JSON.stringify(detail)]);
}

/** Rated ranked games between two players in the last 24 h. */
export async function rankedGamesBetween(q: Queryable, a: string, b: string) {
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM matches WHERE mode='ranked' AND rating_change IS NOT NULL AND finished_at > now() - interval '1 day'
       AND ((player1_id=$1 AND player2_id=$2) OR (player1_id=$2 AND player2_id=$1))`, [a, b]);
  return rows[0]!.n;
}

/** Ranked pairs among these users that already hit the daily rated-games limit (the matcher avoids them). */
export async function exhaustedRankedPairs(q: Queryable, users: string[]) {
  if (users.length < 2) return new Set<string>();
  const { rows } = await q.query<{ a: string; b: string }>(
    `SELECT LEAST(player1_id, player2_id) AS a, GREATEST(player1_id, player2_id) AS b FROM matches
     WHERE mode='ranked' AND rating_change IS NOT NULL AND finished_at > now() - interval '1 day'
       AND player1_id = ANY($1) AND player2_id = ANY($1)
     GROUP BY 1, 2 HAVING count(*) >= $2`, [users, SAFETY.rankedPairPerDay]);
  return new Set(rows.map((r) => pairKey(r.a, r.b)));
}

/* -------------------------------------------------------------------------- */
/* Account deletion and data export (KVKK / GDPR)                              */
/* -------------------------------------------------------------------------- */

/**
 * Deletes an account: personal data is removed, the row is anonymised (purchase and ledger records are kept
 * for accounting obligations but no longer identify anyone). Irreversible.
 */
export async function deleteAccount(c: Client, uid: string) {
  const tomb = `deleted_${randomBytes(6).toString('hex')}`;
  await c.query(
    `UPDATE users SET username=$2, email=$2 || '@deleted.invalid', password_hash='!', avatar='default',
       deleted_at=now(), failed_logins=0, locked_until=NULL WHERE id=$1`, [uid, tomb]);
  await c.query('DELETE FROM user_avatars WHERE user_id=$1', [uid]);
  await c.query('DELETE FROM friendships WHERE user_lo=$1 OR user_hi=$1', [uid]);
  await c.query('DELETE FROM user_blocks WHERE blocker_id=$1 OR blocked_id=$1', [uid]);
  await c.query('UPDATE refresh_tokens SET revoked_at = coalesce(revoked_at, now()) WHERE user_id=$1', [uid]);
  await c.query('DELETE FROM mm_queue WHERE user_id=$1', [uid]);
  await c.query(`UPDATE match_invites SET status='cancelled' WHERE (from_user=$1 OR to_user=$1) AND status='pending'`, [uid]);
  await c.query('DELETE FROM private_rooms WHERE host_id=$1', [uid]);
  const listed = await c.query<{ user_card_id: string }>(
    `UPDATE market_listings SET status='cancelled', closed_at=now() WHERE seller_id=$1 AND status='active' RETURNING user_card_id`, [uid]);
  if (listed.rowCount) await c.query('UPDATE user_cards SET locked=false WHERE id = ANY($1)', [listed.rows.map((r) => r.user_card_id)]);
  // Leave leagues/cups that are not mid-season; running seasons keep the (anonymised) entry so fixtures stay consistent.
  await c.query(
    `DELETE FROM competition_members m WHERE m.user_id=$1 AND NOT EXISTS (
       SELECT 1 FROM competition_seasons s WHERE s.competition_id=m.competition_id AND s.status IN ('regular', 'playoffs'))`, [uid]);
  return tomb;
}

export async function exportAccount(q: Queryable, uid: string) {
  const one = async (sql: string) => (await q.query(sql, [uid])).rows;
  const [user] = await one(`SELECT id, username, email, level, xp, role, created_at, last_login_at, terms_version, terms_accepted_at FROM users WHERE id=$1`);
  return {
    exportedAt: new Date().toISOString(),
    user,
    wallet: (await one('SELECT coins::float8 AS coins, gems::float8 AS gems FROM wallets WHERE user_id=$1'))[0],
    ledger: await one('SELECT currency, delta::float8 AS delta, reason, ref, created_at FROM wallet_ledger WHERE user_id=$1 ORDER BY id'),
    cards: await one('SELECT card_id, source, tradable, acquired_at FROM user_cards WHERE user_id=$1 ORDER BY acquired_at'),
    decks: await one('SELECT sport, name, formation, lineup, tactics, updated_at FROM decks WHERE user_id=$1'),
    matches: await one(`SELECT id, sport, mode, status, result, score1, score2, created_at, finished_at,
                          (player1_id=$1) AS you_were_player1 FROM matches WHERE player1_id=$1 OR player2_id=$1 ORDER BY created_at`),
    ratings: await one('SELECT sport, rating, rd, games, wins, losses, draws FROM ratings WHERE user_id=$1'),
    friends: await one(`SELECT u.username, f.status, f.created_at FROM friendships f
                          JOIN users u ON u.id = CASE WHEN f.user_lo=$1 THEN f.user_hi ELSE f.user_lo END WHERE f.user_lo=$1 OR f.user_hi=$1`),
    blocks: await one('SELECT u.username, b.created_at FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1'),
    reportsFiled: await one('SELECT reason, detail, status, created_at FROM reports WHERE reporter_id=$1'),
    packOpenings: await one('SELECT pack_id, sport, currency, price, cards, created_at FROM pack_openings WHERE user_id=$1 ORDER BY created_at'),
    purchases: await one('SELECT bundle_id, gems, amount, currency, provider, status, created_at, paid_at, refunded_at FROM purchases WHERE user_id=$1'),
    marketListings: await one('SELECT card_id, price, fee, status, created_at, closed_at FROM market_listings WHERE seller_id=$1 OR buyer_id=$1'),
    quests: await one('SELECT quest_id, period_key, progress, claimed_at FROM user_quests WHERE user_id=$1'),
    achievements: await one('SELECT achievement_id, coins, claimed_at FROM user_achievements WHERE user_id=$1'),
    trophies: await one('SELECT kind, title, detail, coins, created_at FROM user_trophies WHERE user_id=$1'),
  };
}

/* -------------------------------------------------------------------------- */
/* Routes                                                                      */
/* -------------------------------------------------------------------------- */

const REASONS = ['cheating', 'boosting', 'offensive_name', 'harassment', 'other'] as const;

export async function safetyRoutes(app: FastifyInstance) {
  const uuid = z.object({ id: z.string().uuid() });

  // ---- blocks
  app.get('/api/blocks', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query(
      `SELECT u.id, u.username, b.created_at FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1 ORDER BY b.created_at DESC`, [req.user.sub]);
    return { blocks: rows.map((r) => ({ id: r.id, username: r.username, since: r.created_at.toISOString() })) };
  });

  app.post('/api/blocks', { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username } = z.object({ username: z.string().trim().min(3).max(40) }).parse(req.body);
    const uid = req.user.sub;
    const target = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ id: string }>('SELECT id FROM users WHERE lower(username)=lower($1) AND deleted_at IS NULL', [username]);
      const t = rows[0]?.id;
      if (!t) throw notFound('Kullanıcı');
      if (t === uid) throw new AppError(422, 'self', 'Kendini engelleyemezsin.');
      await c.query('INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid, t]);
      // Blocking ends the friendship, pending requests and invites between the two.
      await c.query('DELETE FROM friendships WHERE user_lo=LEAST($1::uuid,$2::uuid) AND user_hi=GREATEST($1::uuid,$2::uuid)', [uid, t]);
      await c.query(`UPDATE match_invites SET status='cancelled' WHERE status='pending' AND ((from_user=$1 AND to_user=$2) OR (from_user=$2 AND to_user=$1))`, [uid, t]);
      return t;
    });
    app.realtime.toUser(target, 'friends:changed');
    reply.status(201);
    return { ok: true };
  });

  app.delete('/api/blocks/:id', { preHandler: authenticate }, async (req) => {
    const { id } = uuid.parse(req.params);
    const { rowCount } = await app.pool.query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2', [req.user.sub, id]);
    if (!rowCount) throw notFound('Engel');
    return { ok: true };
  });

  // ---- reports
  app.post('/api/reports', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({
      username: z.string().trim().min(3).max(40),
      reason: z.enum(REASONS),
      detail: z.string().trim().max(500).optional(),
      matchId: z.string().uuid().optional(),
    }).parse(req.body);
    const uid = req.user.sub;
    await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ id: string }>('SELECT id FROM users WHERE lower(username)=lower($1) AND deleted_at IS NULL', [body.username]);
      const target = rows[0]?.id;
      if (!target) throw notFound('Kullanıcı');
      if (target === uid) throw new AppError(422, 'self', 'Kendini şikâyet edemezsin.');
      const today = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM reports WHERE reporter_id=$1 AND created_at > now() - interval '1 day'`, [uid]);
      if (today.rows[0]!.n >= SAFETY.reportsPerDay) throw new AppError(429, 'report_limit', 'Bugün için şikâyet sınırına ulaştın.');
      if (body.matchId) {
        const m = await c.query('SELECT 1 FROM matches WHERE id=$1 AND (player1_id=$2 OR player2_id=$2) AND (player1_id=$3 OR player2_id=$3)', [body.matchId, uid, target]);
        if (!m.rowCount) throw new AppError(422, 'match_mismatch', 'Bu maç ikiniz arasında oynanmamış.');
      }
      await c.query(
        `INSERT INTO reports (reporter_id, target_id, reason, detail, match_id) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (reporter_id, target_id) WHERE status='open' DO UPDATE SET reason=EXCLUDED.reason, detail=EXCLUDED.detail, match_id=coalesce(EXCLUDED.match_id, reports.match_id)`,
        [uid, target, body.reason, body.detail ?? null, body.matchId ?? null]);
    });
    reply.status(201);
    return { ok: true };
  });

  // ---- account: data export and deletion
  app.get('/api/profile/export', { preHandler: authenticate, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const data = await exportAccount(app.pool, req.user.sub);
    reply.header('content-disposition', `attachment; filename="sports-duel-verilerim.json"`);
    return data;
  });

  app.post('/api/profile/delete', { preHandler: authenticate, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { password, confirm } = z.object({ password: z.string().min(1).max(128), confirm: z.literal('HESABIMI SIL') }).parse(req.body);
    const uid = req.user.sub;
    const { rows } = await app.pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1 AND deleted_at IS NULL', [uid]);
    if (!rows[0] || !(await verifyPassword(password, rows[0].password_hash))) throw new AppError(401, 'invalid_password', 'Parola hatalı.');
    const active = await app.matches.activeMatchOf(app.pool, uid);
    if (active) {
      const r = await withTransaction(app.pool, async (c) => {
        const { r, side } = await app.matches.lock(c, active, uid);
        await app.matches.forfeit(c, r, side);
        return r;
      }).catch(() => null);
      if (r) await app.matches.notify(r);
    }
    await withTransaction(app.pool, (c) => deleteAccount(c, uid));
    forgetStatus(uid);
    app.realtime.disconnectUser(uid);
    reply.clearCookie('sd_refresh', { path: '/api/auth' });
    return { ok: true };
  });

  // ---- moderation (moderator/admin role, granted from the command line only)
  app.get('/api/admin/reports', { preHandler: [authenticate, requireModerator] }, async (req) => {
    const { status } = z.object({ status: z.enum(['open', 'actioned', 'dismissed']).default('open') }).parse(req.query);
    const { rows } = await app.pool.query(
      `SELECT r.*, ru.username AS reporter, tu.username AS target, tu.banned_until,
              (SELECT count(*)::int FROM reports x WHERE x.target_id=r.target_id) AS target_reports
       FROM reports r LEFT JOIN users ru ON ru.id=r.reporter_id JOIN users tu ON tu.id=r.target_id
       WHERE r.status=$1 ORDER BY r.created_at LIMIT 100`, [status]);
    return {
      reports: rows.map((r) => ({
        id: r.id, reporter: r.reporter, target: r.target, targetId: r.target_id, reason: r.reason, detail: r.detail, matchId: r.match_id,
        status: r.status, resolution: r.resolution, targetReports: r.target_reports, targetBannedUntil: r.banned_until?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
      })),
    };
  });

  app.get('/api/admin/flags', { preHandler: [authenticate, requireModerator] }, async () => {
    const { rows } = await app.pool.query(
      `SELECT f.*, u.username, o.username AS other FROM abuse_flags f JOIN users u ON u.id=f.user_id LEFT JOIN users o ON o.id=f.other_id
       WHERE NOT f.reviewed ORDER BY f.created_at DESC LIMIT 100`);
    return { flags: rows.map((f) => ({ id: f.id, username: f.username, other: f.other, kind: f.kind, detail: f.detail, createdAt: f.created_at.toISOString() })) };
  });

  app.post('/api/admin/flags/:id/review', { preHandler: [authenticate, requireModerator] }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    await app.pool.query('UPDATE abuse_flags SET reviewed=true WHERE id=$1', [id]);
    await app.pool.query(`INSERT INTO moderation_log (moderator_id, action, detail) VALUES ($1,'flag_reviewed',$2)`, [req.user.sub, JSON.stringify({ flag: id })]);
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/resolve', { preHandler: [authenticate, requireModerator] }, async (req) => {
    const { id } = uuid.parse(req.params);
    const body = z.object({
      action: z.enum(['dismiss', 'warn', 'ban']),
      days: z.number().int().min(1).max(3650).optional(), // omitted with 'ban' = permanent
      note: z.string().trim().max(500).optional(),
    }).parse(req.body);
    const mod = req.user.sub;
    const targetId = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ target_id: string; status: string }>('SELECT target_id, status FROM reports WHERE id=$1 FOR UPDATE', [id]);
      const r = rows[0];
      if (!r) throw notFound('Şikâyet');
      if (r.status !== 'open') throw new AppError(409, 'already_resolved', 'Bu şikâyet zaten sonuçlandı.');
      if (r.target_id === mod) throw new AppError(409, 'self', 'Kendi hakkındaki şikâyeti sonuçlandıramazsın.');
      const { rows: t } = await c.query<{ role: string }>('SELECT role FROM users WHERE id=$1', [r.target_id]);
      if (body.action === 'ban' && t[0]?.role !== 'player') throw new AppError(409, 'protected', 'Yetkili hesaplar buradan askıya alınamaz.');
      const resolution = body.action === 'dismiss' ? 'dismissed' : body.action === 'warn' ? 'warned' : body.days ? `banned ${body.days}d` : 'banned permanently';
      // Resolving one report about a user resolves all of their open reports with the same outcome.
      await c.query(
        `UPDATE reports SET status=$2, resolution=$3, resolved_by=$4, resolved_at=now() WHERE target_id=$1 AND status='open'`,
        [r.target_id, body.action === 'dismiss' ? 'dismissed' : 'actioned', body.note ? `${resolution}: ${body.note}` : resolution, mod]);
      if (body.action === 'ban') {
        await c.query(
          `UPDATE users SET banned_until = CASE WHEN $2::int IS NULL THEN '9999-12-31'::timestamptz ELSE now() + make_interval(days => $2::int) END,
             ban_reason=$3 WHERE id=$1`, [r.target_id, body.days ?? null, body.note ?? 'Topluluk kurallarının ihlali']);
        await c.query('UPDATE refresh_tokens SET revoked_at = coalesce(revoked_at, now()) WHERE user_id=$1', [r.target_id]);
        await c.query('DELETE FROM mm_queue WHERE user_id=$1', [r.target_id]);
      }
      await c.query(`INSERT INTO moderation_log (moderator_id, target_id, action, detail) VALUES ($1,$2,$3,$4)`,
        [mod, r.target_id, body.action, JSON.stringify({ report: id, days: body.days ?? null, note: body.note ?? null })]);
      return r.target_id;
    });
    if (body.action === 'ban') { forgetStatus(targetId); app.realtime.disconnectUser(targetId); }
    return { ok: true };
  });

  // Every player may ask; the answer only says whether the moderation panel should be offered.
  app.get('/api/admin/me', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query<{ role: string }>('SELECT role FROM users WHERE id=$1', [req.user.sub]);
    const role = rows[0]?.role ?? 'player';
    return { role, moderator: role === 'moderator' || role === 'admin' };
  });
}
