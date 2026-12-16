import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PLACEMENT_GAMES, displayRating, rankTier, type ProfileResponse, type RatingInfo, type Sport } from '@sports-duel/shared';
import { authenticate, toPublicUser } from './auth';
import { AppError, notFound } from '../lib/errors';

export const AVATAR_MAX_BYTES = 256 * 1024;

/** Detects the real image type from magic bytes; the declared type is not trusted. */
export function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function profileRoutes(app: FastifyInstance) {
  app.get('/api/profile', { preHandler: authenticate }, async (req): Promise<ProfileResponse> => {
    const uid = req.user.sub;
    const [u, w, c, m, r] = await Promise.all([
      app.pool.query('SELECT id, username, avatar, level, xp, created_at FROM users WHERE id=$1', [uid]),
      app.pool.query('SELECT coins, gems FROM wallets WHERE user_id=$1', [uid]),
      app.pool.query(
        `SELECT d.sport, count(*)::int AS n, count(DISTINCT uc.card_id)::int AS uniq
         FROM user_cards uc JOIN card_definitions d ON d.id = uc.card_id WHERE uc.user_id=$1 GROUP BY d.sport`, [uid]),
      app.pool.query(
        `SELECT count(*)::int AS played,
                count(*) FILTER (WHERE (result='p1' AND player1_id=$1) OR (result='p2' AND player2_id=$1))::int AS wins
         FROM matches WHERE (player1_id=$1 OR player2_id=$1) AND status='finished'`, [uid]),
      app.pool.query('SELECT * FROM ratings WHERE user_id=$1', [uid]),
    ]);
    if (!u.rows[0]) throw new AppError(401, 'unauthorized', 'Hesap bulunamadı.');
    const bySport = { football: 0, basketball: 0 };
    let unique = 0;
    for (const row of c.rows) { bySport[row.sport as Sport] = row.n; unique += row.uniq; }
    const ratings: Record<Sport, RatingInfo | null> = { football: null, basketball: null };
    for (const row of r.rows) {
      if (!row.games) continue;
      const display = displayRating(row);
      const tier = rankTier(display);
      const placement = row.games < PLACEMENT_GAMES;
      ratings[row.sport as Sport] = {
        display, placement, tier: placement ? 'placement' : tier.id,
        tierName: placement ? `Yerleştirme ${row.games}/${PLACEMENT_GAMES}` : tier.name, games: row.games, wins: row.wins, losses: row.losses, draws: row.draws };
    }
    return {
      user: toPublicUser(u.rows[0]),
      wallet: { coins: w.rows[0]?.coins ?? 0, gems: w.rows[0]?.gems ?? 0 },
      stats: { cardsOwned: bySport.football + bySport.basketball, uniqueCards: unique, bySport, matchesPlayed: m.rows[0]?.played ?? 0, wins: m.rows[0]?.wins ?? 0 },
      ratings,
    };
  });

  // Client resizes/re-encodes to ≤256px before upload; the server re-checks size and the real type.
  app.put('/api/profile/avatar', { preHandler: authenticate, bodyLimit: 400 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { image } = z.object({ image: z.string().max(400 * 1024) }).parse(req.body);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!m) throw new AppError(422, 'bad_image', 'Görsel PNG, JPEG veya WebP olmalı.');
    const buf = Buffer.from(m[2]!, 'base64');
    if (buf.length > AVATAR_MAX_BYTES) throw new AppError(422, 'too_large', 'Görsel en fazla 256 KB olabilir.');
    const mime = sniffImage(buf);
    if (!mime) throw new AppError(422, 'bad_image', 'Dosya geçerli bir görsel değil.');
    const uid = req.user.sub;
    await app.pool.query(
      `INSERT INTO user_avatars (user_id, mime, data) VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, updated_at=now()`, [uid, mime, buf]);
    const avatar = `upload:${Date.now()}`;
    await app.pool.query('UPDATE users SET avatar=$2 WHERE id=$1', [uid, avatar]);
    return { avatar };
  });

  app.delete('/api/profile/avatar', { preHandler: authenticate }, async (req) => {
    await app.pool.query('DELETE FROM user_avatars WHERE user_id=$1', [req.user.sub]);
    await app.pool.query(`UPDATE users SET avatar='default' WHERE id=$1`, [req.user.sub]);
    return { avatar: 'default' };
  });

  // Public (used in <img>): avatars are not secret. Served with the sniffed type and nosniff.
  app.get('/api/users/:id/avatar', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { rows } = await app.pool.query<{ mime: string; data: Buffer }>('SELECT mime, data FROM user_avatars WHERE user_id=$1', [id]);
    if (!rows[0]) throw notFound('Profil fotoğrafı');
    reply.header('content-type', rows[0].mime).header('cache-control', 'public, max-age=86400').header('x-content-type-options', 'nosniff');
    return reply.send(rows[0].data);
  });
}
