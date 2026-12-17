import { blockedPairs, exhaustedRankedPairs, pairKey } from './safety';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RATING_DEFAULT, type Sport } from '@sports-duel/shared';
import { authenticate } from './auth';
import { AppError } from '../lib/errors';
import { withTransaction } from '../db/pool';
import type { MatchRow } from './matchService';

type QueueMode = 'quick' | 'ranked';
interface QueueRow { user_id: string; sport: Sport; mode: QueueMode; rating: number; enqueued_at: Date }

/** Ranked search window widens the longer players wait; quick match ignores rating. */
export const MM = { baseWindow: 150, widenPerSecond: 20, maxWindow: 700, tickMs: 1500 };
export const rankedWindow = (waitedSec: number) => Math.min(MM.maxWindow, MM.baseWindow + MM.widenPerSecond * waitedSec);

/** Greedy pairing, oldest first. Pure so it can be unit-tested. */
export function pairQueue(rows: QueueRow[], now = Date.now(), avoid: (a: QueueRow, b: QueueRow) => boolean = () => false): [QueueRow, QueueRow][] {
  const pool = [...rows].sort((a, b) => a.enqueued_at.getTime() - b.enqueued_at.getTime());
  const used = new Set<string>();
  const pairs: [QueueRow, QueueRow][] = [];
  for (const a of pool) {
    if (used.has(a.user_id)) continue;
    let best: QueueRow | null = null;
    for (const b of pool) {
      if (b === a || used.has(b.user_id) || b.sport !== a.sport || b.mode !== a.mode || avoid(a, b)) continue;
      if (a.mode === 'ranked') {
        const waited = Math.max(now - a.enqueued_at.getTime(), now - b.enqueued_at.getTime()) / 1000;
        const gap = Math.abs(a.rating - b.rating);
        if (gap > rankedWindow(waited)) continue;
        if (!best || gap < Math.abs(a.rating - best.rating)) best = b;
      } else { best = b; break; }
    }
    if (best) { used.add(a.user_id); used.add(best.user_id); pairs.push([a, best]); }
  }
  return pairs;
}

export async function matchmakingRoutes(app: FastifyInstance) {
  const svc = app.matches;

  /** Pairs waiting players. Safe to run on several instances at once (SKIP LOCKED). */
  async function runMatcher() {
    const created: MatchRow[] = [];
    const dropped: { user: string; reason: string }[] = [];
    await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<QueueRow>('SELECT * FROM mm_queue ORDER BY enqueued_at LIMIT 200 FOR UPDATE SKIP LOCKED');
      // Never pair players who blocked each other; in ranked, skip pairs that already hit today's rated-games limit.
      const ids = rows.map((r) => r.user_id);
      const blocked = await blockedPairs(c, ids);
      const exhausted = await exhaustedRankedPairs(c, rows.filter((r) => r.mode === 'ranked').map((r) => r.user_id));
      const avoid = (a: QueueRow, b: QueueRow) => {
        const k = pairKey(a.user_id, b.user_id);
        return blocked.has(k) || (a.mode === 'ranked' && exhausted.has(k));
      };
      for (const [a, b] of pairQueue(rows, Date.now(), avoid)) {
        await c.query('SAVEPOINT pair');
        try {
          const m = await svc.createPvp(c, a.sport, a.mode, a.user_id, b.user_id);
          await c.query('DELETE FROM mm_queue WHERE user_id = ANY($1)', [[a.user_id, b.user_id]]);
          await c.query('RELEASE SAVEPOINT pair');
          created.push(m);
        } catch (err) {
          await c.query('ROLLBACK TO SAVEPOINT pair');
          // Someone's deck or state changed while waiting: drop the side(s) that can no longer play.
          for (const u of [a, b]) {
            try {
              await svc.assertFree(c, u.user_id);
              await svc.humanSide(c, u.user_id, u.sport);
            } catch (e) {
              await c.query('DELETE FROM mm_queue WHERE user_id=$1', [u.user_id]);
              dropped.push({ user: u.user_id, reason: (e as Error).message });
            }
          }
          if (!(err instanceof AppError)) throw err;
        }
      }
    });
    for (const d of dropped) app.realtime.toUser(d.user, 'queue:update', { status: 'removed', reason: d.reason });
    for (const m of created) await svc.notify(m, 'match:found');
    return created;
  }

  let timer: NodeJS.Timeout | null = null;
  let running = false;
  app.addHook('onReady', async () => {
    timer = setInterval(async () => {
      if (running) return;
      running = true;
      try { await runMatcher(); } catch (err) { app.log.error(err, 'matchmaker'); } finally { running = false; }
    }, MM.tickMs);
    timer.unref();
  });
  app.addHook('onClose', async () => { if (timer) clearInterval(timer); });
  app.decorate('runMatcher', runMatcher);

  // Leaving (closing every tab) removes you from the queue.
  app.realtime.onPresence({
    online: () => {},
    offline: async (uid) => { await app.pool.query('DELETE FROM mm_queue WHERE user_id=$1', [uid]); },
  });

  const joinSchema = z.object({ sport: z.enum(['football', 'basketball']), mode: z.enum(['quick', 'ranked']) });

  app.post('/api/matchmaking/join', { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { sport, mode } = joinSchema.parse(req.body);
    const uid = req.user.sub;
    await svc.assertFree(app.pool, uid, 'Senin');
    await svc.humanSide(app.pool, uid, sport);
    const r = await app.pool.query<{ rating: number }>('SELECT rating FROM ratings WHERE user_id=$1 AND sport=$2', [uid, sport]);
    const rating = r.rows[0]?.rating ?? RATING_DEFAULT.rating;
    await app.pool.query(
      `INSERT INTO mm_queue (user_id, sport, mode, rating) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET sport=EXCLUDED.sport, mode=EXCLUDED.mode, rating=EXCLUDED.rating, enqueued_at=now()`,
      [uid, sport, mode, rating]);
    const created = await runMatcher();
    const mine = created.find((m) => m.player1_id === uid || m.player2_id === uid);
    return mine ? { status: 'matched', matchId: mine.id } : { status: 'queued' };
  });

  app.post('/api/matchmaking/leave', { preHandler: authenticate }, async (req) => {
    await app.pool.query('DELETE FROM mm_queue WHERE user_id=$1', [req.user.sub]);
    return { ok: true };
  });

  app.get('/api/matchmaking/status', { preHandler: authenticate }, async (req) => {
    const uid = req.user.sub;
    const { rows } = await app.pool.query<QueueRow>('SELECT * FROM mm_queue WHERE user_id=$1', [uid]);
    const q = rows[0];
    if (!q) return { queued: false, matchId: await svc.activeMatchOf(app.pool, uid) };
    const size = await app.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM mm_queue WHERE sport=$1 AND mode=$2', [q.sport, q.mode]);
    return {
      queued: true, sport: q.sport, mode: q.mode, enqueuedAt: q.enqueued_at.toISOString(), serverNow: new Date().toISOString(),
      waiting: size.rows[0]!.n,
    };
  });
}
