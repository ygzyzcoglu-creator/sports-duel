import { blockedEither } from './safety';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth';
import { AppError, notFound } from '../lib/errors';
import { withTransaction } from '../db/pool';

export const FRIEND_LIMITS = { maxFriends: 200, maxPendingOut: 50 };
const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
const uuid = z.object({ id: z.string().uuid() });

export interface FriendDto {
  id: string; username: string; level: number; avatar: string;
  online: boolean; inMatch: boolean; since: string;
}

/** Ids of accepted friends. */
export async function friendIds(app: FastifyInstance, uid: string): Promise<string[]> {
  const { rows } = await app.pool.query<{ id: string }>(
    `SELECT CASE WHEN user_lo=$1 THEN user_hi ELSE user_lo END AS id FROM friendships
     WHERE (user_lo=$1 OR user_hi=$1) AND status='accepted'`, [uid]);
  return rows.map((r) => r.id);
}

export async function areFriends(app: FastifyInstance, a: string, b: string) {
  const [lo, hi] = pair(a, b);
  const { rows } = await app.pool.query(`SELECT 1 FROM friendships WHERE user_lo=$1 AND user_hi=$2 AND status='accepted'`, [lo, hi]);
  return rows.length > 0;
}

export async function friendRoutes(app: FastifyInstance) {
  // Presence fan-out: friends see each other come online / go offline.
  app.realtime.onPresence({
    online: async (uid) => { for (const f of await friendIds(app, uid)) app.realtime.toUser(f, 'presence', { userId: uid, online: true }); },
    offline: async (uid) => { for (const f of await friendIds(app, uid)) app.realtime.toUser(f, 'presence', { userId: uid, online: false }); },
  });

  app.get('/api/friends', { preHandler: authenticate }, async (req) => {
    const uid = req.user.sub;
    const { rows } = await app.pool.query(
      `SELECT u.id, u.username, u.level, u.avatar, f.status, f.requester, coalesce(f.accepted_at, f.created_at) AS since,
              EXISTS (SELECT 1 FROM active_players a WHERE a.user_id = u.id) AS in_match
       FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_lo=$1 THEN f.user_hi ELSE f.user_lo END
       WHERE f.user_lo=$1 OR f.user_hi=$1
       ORDER BY u.username`, [uid]);
    const online = await app.realtime.onlineSet(rows.filter((r) => r.status === 'accepted').map((r) => r.id));
    const dto = (r: (typeof rows)[number]): FriendDto => ({
      id: r.id, username: r.username, level: r.level, avatar: r.avatar, online: online.has(r.id), inMatch: r.in_match, since: r.since.toISOString(),
    });
    return {
      friends: rows.filter((r) => r.status === 'accepted').map(dto).sort((a, b) => Number(b.online) - Number(a.online)),
      incoming: rows.filter((r) => r.status === 'pending' && r.requester !== uid).map((r) => ({ ...dto(r), online: false })),
      outgoing: rows.filter((r) => r.status === 'pending' && r.requester === uid).map((r) => ({ ...dto(r), online: false })),
    };
  });

  app.get('/api/users/search', { preHandler: authenticate }, async (req) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(20) }).parse(req.query);
    const uid = req.user.sub;
    const like = q.replace(/[\\%_]/g, (m) => `\\${m}`) + '%';
    const { rows } = await app.pool.query(
      `SELECT u.id, u.username, u.level, u.avatar, f.status, f.requester
       FROM users u LEFT JOIN friendships f ON f.user_lo = LEAST(u.id, $1::uuid) AND f.user_hi = GREATEST(u.id, $1::uuid)
       WHERE lower(u.username) LIKE lower($2) AND u.id <> $1 AND u.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id=u.id AND b.blocked_id=$1) ORDER BY length(u.username), u.username LIMIT 10`, [uid, like]);
    return {
      users: rows.map((r) => ({
        id: r.id, username: r.username, level: r.level, avatar: r.avatar,
        relation: r.status === 'accepted' ? 'friend' : r.status === 'pending' ? (r.requester === uid ? 'outgoing' : 'incoming') : 'none',
      })),
    };
  });

  app.post('/api/friends/request', { preHandler: authenticate, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username } = z.object({ username: z.string().trim().min(3).max(20) }).parse(req.body);
    const uid = req.user.sub;
    const result = await withTransaction(app.pool, async (c) => {
      const t = await c.query<{ id: string }>('SELECT id FROM users WHERE lower(username)=lower($1) AND deleted_at IS NULL', [username]);
      const target = t.rows[0]?.id;
      if (!target) throw notFound('Kullanıcı');
      if (target === uid) throw new AppError(422, 'self', 'Kendini arkadaş olarak ekleyemezsin.');
      if (await blockedEither(c, uid, target)) throw new AppError(403, 'blocked', 'Bu kullanıcıya istek gönderilemiyor.');
      const [lo, hi] = pair(uid, target);
      const ex = await c.query<{ status: string; requester: string }>('SELECT status, requester FROM friendships WHERE user_lo=$1 AND user_hi=$2 FOR UPDATE', [lo, hi]);
      const row = ex.rows[0];
      if (row?.status === 'accepted') throw new AppError(409, 'already_friends', 'Zaten arkadaşsınız.');
      if (row?.requester === uid) throw new AppError(409, 'already_requested', 'İstek zaten gönderildi.');
      const counts = await c.query<{ friends: number; out: number }>(
        `SELECT count(*) FILTER (WHERE status='accepted')::int AS friends, count(*) FILTER (WHERE status='pending' AND requester=$1)::int AS out
         FROM friendships WHERE user_lo=$1 OR user_hi=$1`, [uid]);
      if (counts.rows[0]!.friends >= FRIEND_LIMITS.maxFriends) throw new AppError(422, 'friend_limit', `En fazla ${FRIEND_LIMITS.maxFriends} arkadaşın olabilir.`);
      if (row) {
        // They already asked us: accept.
        await c.query(`UPDATE friendships SET status='accepted', accepted_at=now() WHERE user_lo=$1 AND user_hi=$2`, [lo, hi]);
        return { target, status: 'accepted' as const };
      }
      if (counts.rows[0]!.out >= FRIEND_LIMITS.maxPendingOut) throw new AppError(422, 'pending_limit', 'Çok fazla bekleyen isteğin var.');
      await c.query(`INSERT INTO friendships (user_lo, user_hi, requester, status) VALUES ($1,$2,$3,'pending')`, [lo, hi, uid]);
      return { target, status: 'pending' as const };
    });
    app.realtime.toUser(result.target, 'friends:changed');
    reply.status(201);
    return { status: result.status };
  });

  app.post('/api/friends/:id/accept', { preHandler: authenticate }, async (req) => {
    const { id } = uuid.parse(req.params);
    const uid = req.user.sub;
    const [lo, hi] = pair(uid, id);
    const { rowCount } = await app.pool.query(
      `UPDATE friendships SET status='accepted', accepted_at=now() WHERE user_lo=$1 AND user_hi=$2 AND status='pending' AND requester=$3`, [lo, hi, id]);
    if (!rowCount) throw notFound('Arkadaşlık isteği');
    app.realtime.toUser(id, 'friends:changed');
    return { ok: true };
  });

  /** Removes a friend, declines an incoming request, or cancels an outgoing one. */
  app.delete('/api/friends/:id', { preHandler: authenticate }, async (req) => {
    const { id } = uuid.parse(req.params);
    const [lo, hi] = pair(req.user.sub, id);
    const { rowCount } = await app.pool.query('DELETE FROM friendships WHERE user_lo=$1 AND user_hi=$2', [lo, hi]);
    if (!rowCount) throw notFound('Arkadaşlık');
    app.realtime.toUser(id, 'friends:changed');
    return { ok: true };
  });
}
