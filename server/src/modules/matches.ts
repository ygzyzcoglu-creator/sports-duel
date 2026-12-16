import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BOT_LEVELS, MATCH_RULES, type BotLevel, type TurnAction } from '@sports-duel/shared';
import { authenticate } from './auth';
import { buildBotSide } from './botOpponent';
import { withTransaction } from '../db/pool';

export { REWARDS } from './matchService';

const createSchema = z.object({ sport: z.enum(['football', 'basketball']), level: z.enum(BOT_LEVELS as [BotLevel, ...BotLevel[]]) });
const idParam = z.object({ id: z.string().uuid() });
const actionSchema = z.object({
  turn: z.number().int().min(1),
  action: z.object({
    plan: z.string().max(24),
    keyPlayer: z.string().max(64).optional(),
    markTarget: z.string().max(64).optional(),
    cards: z.array(z.object({ hid: z.string().max(16), target: z.string().max(64).optional() })).max(MATCH_RULES.maxCardsPerTurn),
  }),
});

export async function matchRoutes(app: FastifyInstance) {
  const svc = app.matches;

  app.post('/api/matches', { preHandler: authenticate }, async (req, reply) => {
    const { sport, level } = createSchema.parse(req.body);
    const uid = req.user.sub;
    await app.pool.query('DELETE FROM mm_queue WHERE user_id=$1', [uid]);
    const r = await svc.createBot(uid, sport, level, (avg, seed) => buildBotSide(app.catalog.all(), sport, avg, level, seed));
    reply.status(201);
    return { match: await svc.dto(app.pool, r, 0) };
  });

  app.get('/api/matches/active', { preHandler: authenticate }, async (req) => {
    const id = await svc.activeMatchOf(app.pool, req.user.sub);
    if (!id) return { match: null };
    return getOne(id, req.user.sub);
  });

  async function getOne(id: string, uid: string) {
    const { r, side, changed } = await withTransaction(app.pool, async (c) => {
      const { r, side } = await svc.lock(c, id, uid);
      const changed = svc.applyTimeouts(r);
      if (changed) await svc.save(c, r);
      return { r, side, changed };
    });
    if (changed) await svc.notify(r);
    return { match: await svc.dto(app.pool, r, side) };
  }

  app.get('/api/matches', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query(
      `SELECT m.id, m.sport, m.mode, m.bot_level, m.forfeit, m.finished_at,
              CASE WHEN m.player1_id=$1 THEN 0 ELSE 1 END AS side,
              CASE WHEN m.result='draw' THEN 'draw'
                   WHEN (m.result='p1') = (m.player1_id=$1) THEN 'win' ELSE 'loss' END AS outcome,
              CASE WHEN m.player1_id=$1 THEN m.score1 ELSE m.score2 END AS my_score,
              CASE WHEN m.player1_id=$1 THEN m.score2 ELSE m.score1 END AS opp_score,
              CASE WHEN m.player1_id=$1 THEN m.state->'sides'->1->>'name' ELSE m.state->'sides'->0->>'name' END AS opponent,
              CASE WHEN m.player1_id=$1 THEN m.rating_change->0 ELSE m.rating_change->1 END AS rating_change,
              mr.coins, mr.xp
       FROM matches m LEFT JOIN match_rewards mr ON mr.match_id = m.id AND mr.user_id = $1
       WHERE (m.player1_id=$1 OR m.player2_id=$1) AND m.status='finished'
       ORDER BY m.finished_at DESC LIMIT 25`, [req.user.sub]);
    return {
      matches: rows.map((r) => ({
        id: r.id, sport: r.sport, mode: r.mode, botLevel: r.bot_level, outcome: r.outcome, forfeit: r.forfeit,
        myScore: r.my_score, oppScore: r.opp_score, opponent: r.opponent, ratingChange: r.rating_change,
        rewards: r.coins === null ? null : { coins: r.coins, xp: r.xp }, finishedAt: r.finished_at?.toISOString(),
      })),
    };
  });

  app.get('/api/matches/:id', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    return getOne(id, req.user.sub);
  });

  // Per-user limit (rate limiting runs before auth, so the token is verified here just to get the key).
  const actionLimit = {
    rateLimit: {
      max: 40, timeWindow: '10 seconds',
      keyGenerator: (req: { headers: Record<string, unknown>; ip: string }) => {
        const h = req.headers.authorization;
        if (typeof h === 'string' && h.startsWith('Bearer ')) {
          try { return `u:${app.jwt.verify<{ sub: string }>(h.slice(7)).sub}`; } catch { /* fall through */ }
        }
        return `ip:${req.ip}`;
      },
    },
  };

  app.post('/api/matches/:id/action', { preHandler: authenticate, config: actionLimit }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = actionSchema.parse(req.body);
    const { r, side } = await withTransaction(app.pool, async (c) => {
      const { r, side } = await svc.lock(c, id, req.user.sub);
      await svc.act(c, r, side, body.turn, body.action as TurnAction);
      return { r, side };
    });
    await svc.notify(r);
    return { match: await svc.dto(app.pool, r, side) };
  });

  app.post('/api/matches/:id/forfeit', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { r, side } = await withTransaction(app.pool, async (c) => {
      const { r, side } = await svc.lock(c, id, req.user.sub);
      await svc.forfeit(c, r, side);
      return { r, side };
    });
    await svc.notify(r);
    return { match: await svc.dto(app.pool, r, side) };
  });
}
