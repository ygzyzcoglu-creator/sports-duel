import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthResponse, PublicUser } from '@sports-duel/shared';
import { hashPassword, verifyPassword } from '../lib/password';
import { AppError } from '../lib/errors';
import { withTransaction } from '../db/pool';
import { grantStarterPack } from './starter';

export const registerSchema = z.object({
  username: z.string().trim().min(3).max(20).regex(/^[a-zA-Z0-9_]+$/, 'Kullanıcı adı yalnızca harf, rakam ve _ içerebilir.'),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, 'Parola en az 8 karakter olmalı.').max(128),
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
}

// A real-but-unusable hash so that login for unknown users costs the same time (no user enumeration by timing).
let dummyHash: Promise<string> | undefined;

export async function authRoutes(app: FastifyInstance) {
  const authRateLimit = { rateLimit: { max: app.config.isProduction ? 10 : 100, timeWindow: '1 minute' } };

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
        `INSERT INTO users (username, email, password_hash) VALUES ($1,$2,$3) RETURNING id, username, avatar, level, xp, created_at`,
        [body.username, body.email, passwordHash]);
      await grantStarterPack(c, app.catalog, rows[0]!.id, app.config.starterCoins);
      return rows[0]!;
    }).catch((err) => {
      if (err?.code === '23505') throw new AppError(409, 'taken', 'Kullanıcı adı veya e-posta kullanımda.');
      throw err;
    });
    reply.status(201);
    return { token: app.jwt.sign({ sub: user.id }), user: toPublicUser(user) };
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (req): Promise<AuthResponse> => {
    const body = loginSchema.parse(req.body);
    const { rows } = await app.pool.query<UserRow & { password_hash: string }>(
      `SELECT id, username, avatar, level, xp, created_at, password_hash FROM users
       WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1`, [body.login]);
    const row = rows[0];
    dummyHash ??= hashPassword('dummy-password-for-timing');
    const ok = await verifyPassword(body.password, row?.password_hash ?? (await dummyHash));
    if (!row || !ok) throw new AppError(401, 'invalid_credentials', 'Kullanıcı adı/e-posta veya parola hatalı.');
    await app.pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
    return { token: app.jwt.sign({ sub: row.id }), user: toPublicUser(row) };
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query<UserRow>('SELECT id, username, avatar, level, xp, created_at FROM users WHERE id=$1', [req.user.sub]);
    if (!rows[0]) throw new AppError(401, 'unauthorized', 'Hesap bulunamadı.');
    return { user: toPublicUser(rows[0]) };
  });
}
