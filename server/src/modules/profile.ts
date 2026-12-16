import type { FastifyInstance } from 'fastify';
import type { ProfileResponse } from '@sports-duel/shared';
import { authenticate, toPublicUser } from './auth';
import { AppError } from '../lib/errors';

export async function profileRoutes(app: FastifyInstance) {
  app.get('/api/profile', { preHandler: authenticate }, async (req): Promise<ProfileResponse> => {
    const uid = req.user.sub;
    const [u, w, c, m] = await Promise.all([
      app.pool.query('SELECT id, username, avatar, level, xp, created_at FROM users WHERE id=$1', [uid]),
      app.pool.query('SELECT coins, gems FROM wallets WHERE user_id=$1', [uid]),
      app.pool.query(
        `SELECT d.sport, count(*)::int AS n, count(DISTINCT uc.card_id)::int AS uniq
         FROM user_cards uc JOIN card_definitions d ON d.id = uc.card_id WHERE uc.user_id=$1 GROUP BY d.sport`, [uid]),
      app.pool.query(
        `SELECT count(*)::int AS played, count(*) FILTER (WHERE result='p1')::int AS wins
         FROM matches WHERE player1_id=$1 AND status='finished'`, [uid]),
    ]);
    if (!u.rows[0]) throw new AppError(401, 'unauthorized', 'Hesap bulunamadı.');
    const bySport = { football: 0, basketball: 0 };
    let unique = 0;
    for (const r of c.rows) { bySport[r.sport as 'football' | 'basketball'] = r.n; unique += r.uniq; }
    return {
      user: toPublicUser(u.rows[0]),
      wallet: { coins: w.rows[0]?.coins ?? 0, gems: w.rows[0]?.gems ?? 0 },
      stats: { cardsOwned: bySport.football + bySport.basketball, uniqueCards: unique, bySport, matchesPlayed: m.rows[0]?.played ?? 0, wins: m.rows[0]?.wins ?? 0 },
    };
  });
}
