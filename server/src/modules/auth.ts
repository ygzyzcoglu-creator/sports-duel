import { countEvent } from '../lib/metrics';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthResponse, PublicUser } from '@sports-duel/shared';
import { hashPassword, verifyPassword } from '../lib/password';
import { AppError } from '../lib/errors';
import { withTransaction, type Queryable } from '../db/pool';
import { grantStarterPack } from './starter';
import { SAFETY, assertActive, banMessage, forgetStatus, isBanned } from './safety';

/** Bump when the Terms / Privacy texts change materially; stored with each account's consent. */
export const TERMS_VERSION = '2026-12';

export const registerSchema = z.object({
  username: z.string().trim().min(3).max(20).regex(/^[a-zA-Z0-9_]+$/, 'Kullanıcı adı yalnızca harf, rakam ve _ içerebilir.'),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, 'Parola en az 8 karakter olmalı.').max(128),
  acceptTerms: z.literal(true, { message: 'Kullanım Koşulları ve Gizlilik Politikası kabul edilmeli.' }),
  ageConfirmed: z.literal(true, { message: 'Kayıt için en az 13 yaşında olmalısın.' }),
});
const loginSchema = z.object({ login: z.string().trim().min(1).max(254), password: z.string().min(1).max(128) });

interface UserRow { id: string; username: string; avatar: string; level: number; xp: number; created_at: Date; password_hash?: string }

export const toPublicUser = (r: UserRow): PublicUser => ({
  id: r.id, username: r.username, avatar: r.avatar, level: r.level, xp: r.xp, createdAt: r.created_at.toISOString(),
});

declare module '@fastify/jwt' {
  interface FastifyJWT { payload: { sub: string }; user: { sub: string } }
}

export async function authenticate(req: FastifyRequest, _reply: FastifyReply) {
  try {
    await req.jwtVerify();
  } catch {
    throw new AppError(401, 'unauthorized', 'Oturum açmanız gerekiyor.');
  }
  // Bans and deletions apply to already-issued access tokens too (cached per instance for a few seconds).
  await assertActive(req.server.pool, req.user.sub);
}

export const SESSION = { accessTtl: '15m', refreshDays: 30, cookie: 'sd_refresh' };
const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');

/** Issues a refresh token (random, only its hash is stored). Same family = same login session. */
async function issueRefresh(q: Queryable, userId: string, family: string = randomUUID()) {
  const token = randomBytes(32).toString('base64url');
  await q.query(
    `INSERT INTO refresh_tokens (user_id, family, token_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(days => $4))`,
    [userId, family, sha256(token), SESSION.refreshDays]);
  return token;
}

// A real-but-unusable hash so that login for unknown users costs the same time (no user enumeration by timing).
let dummyHash: Promise<string> | undefined;

export async function authRoutes(app: FastifyInstance) {
  const authRateLimit = { rateLimit: { max: app.config.isProduction ? 10 : 100, timeWindow: '1 minute' } };

  // httpOnly cookie: page scripts cannot read the refresh token; it is only sent to /api/auth.
  const setRefreshCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION.cookie, token, {
      httpOnly: true, sameSite: 'strict', secure: app.config.isProduction, path: '/api/auth', maxAge: SESSION.refreshDays * 86400,
    });
  const session = async (reply: FastifyReply, user: UserRow) => {
    setRefreshCookie(reply, await issueRefresh(app.pool, user.id));
    return { token: app.jwt.sign({ sub: user.id }), user: toPublicUser(user) };
  };

  app.post('/api/auth/register', { config: authRateLimit }, async (req, reply): Promise<AuthResponse> => {
    const body = registerSchema.parse(req.body);
    const passwordHash = await hashPassword(body.password);
    const user = await withTransaction(app.pool, async (c) => {
      const exists = await c.query(
        'SELECT lower(username) = lower($1) AS u, lower(email) = lower($2) AS e FROM users WHERE lower(username)=lower($1) OR lower(email)=lower($2)',
        [body.username, body.email]);
      if (exists.rows.some((r) => r.u)) throw new AppError(409, 'username_taken', 'Bu kullanıcı adı alınmış.');
      if (exists.rows.some((r) => r.e)) throw new AppError(409, 'email_taken', 'Bu e-posta ile kayıtlı bir hesap var.');
      const { rows } = await c.query<UserRow>(
        `INSERT INTO users (username, email, password_hash, terms_version, terms_accepted_at) VALUES ($1,$2,$3,$4, now())
         RETURNING id, username, avatar, level, xp, created_at`,
        [body.username, body.email, passwordHash, TERMS_VERSION]);
      await grantStarterPack(c, app.catalog, rows[0]!.id, app.config.starterCoins);
      return rows[0]!;
    }).catch((err) => {
      if (err?.code === '23505') throw new AppError(409, 'taken', 'Kullanıcı adı veya e-posta kullanımda.');
      throw err;
    });
    reply.status(201);
    countEvent('user_registered');
    return session(reply, user);
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (req, reply): Promise<AuthResponse> => {
    const body = loginSchema.parse(req.body);
    const { rows } = await app.pool.query<UserRow & { password_hash: string; locked_until: Date | null; banned_until: Date | null }>(
      `SELECT id, username, avatar, level, xp, created_at, password_hash, locked_until, banned_until FROM users
       WHERE (lower(username) = lower($1) OR lower(email) = lower($1)) AND deleted_at IS NULL LIMIT 1`, [body.login]);
    const row = rows[0];
    // Per-account lockout after repeated failures (on top of the per-IP rate limit): stops slow distributed guessing.
    if (row?.locked_until && row.locked_until.getTime() > Date.now()) {
      throw new AppError(429, 'account_locked', `Çok fazla hatalı deneme. ${Math.ceil((row.locked_until.getTime() - Date.now()) / 60000)} dakika sonra tekrar dene.`);
    }
    dummyHash ??= hashPassword('dummy-password-for-timing');
    const ok = await verifyPassword(body.password, row?.password_hash ?? (await dummyHash));
    if (!row || !ok) {
      if (row) {
        await app.pool.query(
          `UPDATE users SET
             locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END,
             failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END
           WHERE id=$1`, [row.id, SAFETY.maxFailedLogins, SAFETY.lockMinutes]);
      }
      countEvent('login_failed');
      throw new AppError(401, 'invalid_credentials', 'Kullanıcı adı/e-posta veya parola hatalı.');
    }
    if (row.banned_until && isBanned({ bannedUntil: row.banned_until })) throw new AppError(403, 'banned', banMessage(row.banned_until));
    await app.pool.query('UPDATE users SET last_login_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1', [row.id]);
    forgetStatus(row.id);
    return session(reply, row);
  });

  /** Rotates the refresh token. Presenting an already-rotated token revokes the whole session family (theft signal). */
  app.post('/api/auth/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply): Promise<AuthResponse | undefined> => {
    const presented = req.cookies[SESSION.cookie];
    const fail = () => {
      reply.clearCookie(SESSION.cookie, { path: '/api/auth' });
      return new AppError(401, 'session_expired', 'Oturumun sona erdi, lütfen tekrar giriş yap.');
    };
    // No session cookie at all is the normal logged-out state, not an error (the app probes once on load).
    if (!presented) return reply.status(204).send();
    const result = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha256(presented)]);
      const t = rows[0];
      if (!t) return null;
      if (t.revoked_at) {
        await c.query('UPDATE refresh_tokens SET revoked_at = coalesce(revoked_at, now()) WHERE family=$1', [t.family]);
        return null;
      }
      if (t.expires_at.getTime() < Date.now()) return null;
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id=$1', [t.id]);
      const u = await c.query<UserRow & { banned_until: Date | null }>(
        'SELECT id, username, avatar, level, xp, created_at, banned_until FROM users WHERE id=$1 AND deleted_at IS NULL', [t.user_id]);
      if (!u.rows[0] || isBanned({ bannedUntil: u.rows[0].banned_until })) return null;
      return { user: u.rows[0], token: await issueRefresh(c, t.user_id, t.family) };
    });
    if (!result) throw fail();
    setRefreshCookie(reply, result.token);
    return { token: app.jwt.sign({ sub: result.user.id }), user: toPublicUser(result.user) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const presented = req.cookies[SESSION.cookie];
    if (presented) {
      await app.pool.query(
        `UPDATE refresh_tokens SET revoked_at = coalesce(revoked_at, now())
         WHERE family = (SELECT family FROM refresh_tokens WHERE token_hash=$1)`, [sha256(presented)]);
    }
    reply.clearCookie(SESSION.cookie, { path: '/api/auth' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query<UserRow>('SELECT id, username, avatar, level, xp, created_at FROM users WHERE id=$1', [req.user.sub]);
    if (!rows[0]) throw new AppError(401, 'unauthorized', 'Hesap bulunamadı.');
    return { user: toPublicUser(rows[0]) };
  });
}
