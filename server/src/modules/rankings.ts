import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  PLACEMENT_GAMES, RANKED_SEASON, RATING_DEFAULT, displayRating, rankTier, type RatingInfo, type Sport,
} from '@sports-duel/shared';
import { authenticate } from './auth';
import { friendIds } from './friends';
import { notFound } from '../lib/errors';
import { withTransaction, type Queryable } from '../db/pool';

const DAY = 86_400_000;
const SPORTS: Sport[] = ['football', 'basketball'];
const sportQuery = z.object({ sport: z.enum(['football', 'basketball']) });
/** Leaderboard order: conservative rating (rating − 2·RD), the same number players see. */
const ORDER = `(r.rating - 2 * r.rd) DESC, r.wins DESC, r.user_id`;

export interface RankedSeason { id: number; name: string; starts_at: Date; ends_at: Date; status: 'active' | 'closed' }

export const ratingInfo = (row: { rating: number; rd: number; games: number; wins: number; losses: number; draws: number } | undefined): RatingInfo | null => {
  if (!row || !row.games) return null;
  const display = displayRating(row);
  const placement = row.games < PLACEMENT_GAMES;
  const tier = rankTier(display);
  return {
    display, placement, tier: placement ? 'placement' : tier.id,
    tierName: placement ? `Yerleştirme ${row.games}/${PLACEMENT_GAMES}` : tier.name,
    games: row.games, wins: row.wins, losses: row.losses, draws: row.draws,
  };
};

/** Returns the active ranked season, creating the first one if none exists. */
export async function ensureCurrentSeason(q: Queryable): Promise<RankedSeason> {
  const { rows } = await q.query<RankedSeason>(`SELECT * FROM ranked_seasons WHERE status='active'`);
  if (rows[0]) return rows[0];
  const { rows: n } = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM ranked_seasons');
  const { rows: ins } = await q.query<RankedSeason>(
    `INSERT INTO ranked_seasons (name, starts_at, ends_at) VALUES ($1, now(), now() + make_interval(days => $2))
     ON CONFLICT (status) WHERE status = 'active' DO NOTHING RETURNING *`, [`Sezon ${n[0]!.n + 1}`, RANKED_SEASON.lengthDays]);
  return ins[0] ?? (await q.query<RankedSeason>(`SELECT * FROM ranked_seasons WHERE status='active'`)).rows[0]!;
}

/**
 * Closes the ranked season if it is over (or `force`): archives the final table per sport, pays tier rewards
 * and the top-three bonus, gives trophies, soft-resets ratings and opens the next season. Idempotent per season.
 */
export async function rolloverRankedSeason(app: FastifyInstance, opts: { force?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const result = await withTransaction(app.pool, async (c) => {
    await ensureCurrentSeason(c);
    const { rows } = await c.query<RankedSeason>(`SELECT * FROM ranked_seasons WHERE status='active' FOR UPDATE`);
    const season = rows[0]!;
    if (!opts.force && season.ends_at.getTime() > now.getTime()) return null;
    const paid: { userId: string; sport: Sport; rank: number; coins: number }[] = [];
    for (const sport of SPORTS) {
      const { rows: board } = await c.query<{ user_id: string; rating: number; rd: number; games: number; wins: number }>(
        `SELECT r.* FROM ratings r WHERE r.sport=$1 AND r.games >= $2 ORDER BY ${ORDER} FOR UPDATE`, [sport, PLACEMENT_GAMES]);
      for (const [i, row] of board.entries()) {
        const rank = i + 1;
        const display = displayRating(row);
        const tier = rankTier(display);
        const coins = (RANKED_SEASON.rewardsByTier[tier.id] ?? 0) + (RANKED_SEASON.topThreeBonus[i] ?? 0);
        await c.query(
          `INSERT INTO ranked_season_results (season_id, user_id, sport, rank, display, tier, games, wins, coins)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [season.id, row.user_id, sport, rank, display, tier.id, row.games, row.wins, coins]);
        if (coins > 0) {
          await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [row.user_id, coins]);
          await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,'ranked_season',$3)`,
            [row.user_id, coins, `${season.id}:${sport}`]);
        }
        if (rank <= 3 || tier.id === 'champion') {
          await c.query(
            `INSERT INTO user_trophies (user_id, kind, title, detail, coins) VALUES ($1,'ranked_season',$2,$3,$4)`,
            [row.user_id, `${season.name} · ${sport === 'football' ? 'Futbol' : 'Basketbol'}`,
              `Dereceli ${rank}. · ${tier.name} · ${display}`, coins]);
        }
        paid.push({ userId: row.user_id, sport, rank, coins });
      }
      // Soft reset for everyone who played: halfway back to the default, more uncertainty, placement again.
      await c.query(
        `UPDATE ratings SET rating = $2 + (rating - $2) * $3, rd = GREATEST(rd, $4), games = 0, wins = 0, losses = 0, draws = 0, updated_at = now()
         WHERE sport = $1`, [sport, RATING_DEFAULT.rating, RANKED_SEASON.softResetShare, RANKED_SEASON.resetRd]);
    }
    await c.query(`UPDATE ranked_seasons SET status='closed', ends_at = LEAST(ends_at, now()) WHERE id=$1`, [season.id]);
    const next = await ensureCurrentSeason(c);
    return { closed: season, next, paid };
  });
  return result;
}

export async function rankingRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => { await ensureCurrentSeason(app.pool); });

  const usersSelect = `u.id, u.username, u.avatar, u.level`;
  const entry = (r: Record<string, any>, rank: number) => ({
    rank, user: { id: r.id, username: r.username, avatar: r.avatar, level: r.level }, ...ratingInfo(r as any)!,
  });

  /** Deleted and currently banned accounts are kept out of public leaderboards. */
  const LISTED = 'u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until < now())';

  app.get('/api/rankings', { preHandler: authenticate }, async (req) => {
    const { sport, scope } = z.object({ sport: z.enum(['football', 'basketball']), scope: z.enum(['global', 'friends']).default('global') }).parse(req.query);
    const uid = req.user.sub;
    const season = await ensureCurrentSeason(app.pool);
    const ids = scope === 'friends' ? [...(await friendIds(app, uid)), uid] : null;
    const { rows } = await app.pool.query(
      `SELECT ${usersSelect}, r.* FROM ratings r JOIN users u ON u.id = r.user_id
       WHERE r.sport=$1 AND r.games >= $2 AND ${LISTED} ${ids ? 'AND r.user_id = ANY($3)' : ''} ORDER BY ${ORDER} LIMIT 100`,
      ids ? [sport, PLACEMENT_GAMES, ids] : [sport, PLACEMENT_GAMES]);
    const entries = rows.map((r, i) => entry(r, i + 1));
    // My own position even when I am outside the top 100.
    let me = entries.find((e) => e.user.id === uid) ?? null;
    const { rows: mine } = await app.pool.query(`SELECT ${usersSelect}, r.* FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.sport=$1 AND r.user_id=$2`, [sport, uid]);
    if (!me && mine[0] && mine[0].games >= PLACEMENT_GAMES) {
      const { rows: pos } = await app.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.sport=$1 AND r.games >= $2 AND ${LISTED} AND (r.rating - 2*r.rd) > $3 ${ids ? 'AND r.user_id = ANY($4)' : ''}`,
        ids ? [sport, PLACEMENT_GAMES, mine[0].rating - 2 * mine[0].rd, ids] : [sport, PLACEMENT_GAMES, mine[0].rating - 2 * mine[0].rd]);
      me = entry(mine[0], pos[0]!.n + 1);
    }
    const placement = mine[0] && mine[0].games > 0 && mine[0].games < PLACEMENT_GAMES ? { games: mine[0].games, needed: PLACEMENT_GAMES } : null;
    const { rows: total } = await app.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.sport=$1 AND r.games >= $2 AND ${LISTED}`, [sport, PLACEMENT_GAMES]);
    return {
      season: { id: season.id, name: season.name, startsAt: season.starts_at.toISOString(), endsAt: season.ends_at.toISOString() },
      rewards: { byTier: RANKED_SEASON.rewardsByTier, topThreeBonus: RANKED_SEASON.topThreeBonus },
      scope, entries, me, placement, rankedPlayers: total[0]!.n,
    };
  });

  /** Podiums of the last closed seasons. */
  app.get('/api/rankings/history', { preHandler: authenticate }, async (req) => {
    const { sport } = sportQuery.parse(req.query);
    const { rows } = await app.pool.query(
      `SELECT s.id AS season_id, s.name, s.ends_at, res.rank, res.display, res.tier, res.user_id, u.username, u.avatar, u.level
       FROM ranked_seasons s JOIN ranked_season_results res ON res.season_id = s.id AND res.sport = $1 AND res.rank <= 3
       JOIN users u ON u.id = res.user_id AND u.deleted_at IS NULL
       WHERE s.status='closed' ORDER BY s.id DESC, res.rank LIMIT 30`, [sport]);
    const seasons = new Map<number, { id: number; name: string; endedAt: string; podium: unknown[] }>();
    for (const r of rows) {
      if (!seasons.has(r.season_id)) seasons.set(r.season_id, { id: r.season_id, name: r.name, endedAt: r.ends_at.toISOString(), podium: [] });
      seasons.get(r.season_id)!.podium.push({ rank: r.rank, display: r.display, tier: r.tier,
        user: { id: r.user_id, username: r.username, avatar: r.avatar, level: r.level } });
    }
    const out = [...seasons.values()];
    return { seasons: out };
  });

  /** Public profile: what any signed-in player may see about another. */
  app.get('/api/players/:username', { preHandler: authenticate }, async (req) => {
    const { username } = z.object({ username: z.string().min(1).max(40) }).parse(req.params);
    const uid = req.user.sub;
    const { rows: u } = await app.pool.query('SELECT id, username, avatar, level, created_at FROM users WHERE lower(username) = lower($1) AND deleted_at IS NULL', [username]);
    const user = u[0];
    if (!user) throw notFound('Oyuncu');
    const [ratings, stats, trophies, recent, seasons, rel] = await Promise.all([
      app.pool.query('SELECT * FROM ratings WHERE user_id=$1', [user.id]),
      app.pool.query(
        `SELECT count(*)::int AS played,
                count(*) FILTER (WHERE (result='p1' AND player1_id=$1) OR (result='p2' AND player2_id=$1))::int AS wins,
                count(*) FILTER (WHERE result='draw')::int AS draws
         FROM matches WHERE (player1_id=$1 OR player2_id=$1) AND status='finished' AND mode <> 'bot'`, [user.id]),
      app.pool.query('SELECT kind, title, detail, competition_id, created_at FROM user_trophies WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30', [user.id]),
      // Only online (human vs human) matches are public; bot games and rewards stay private.
      app.pool.query(
        `SELECT m.id, m.sport, m.mode, m.finished_at, m.forfeit,
                CASE WHEN m.result='draw' THEN 'draw' WHEN (m.result='p1') = (m.player1_id=$1) THEN 'win' ELSE 'loss' END AS outcome,
                CASE WHEN m.player1_id=$1 THEN m.score1 ELSE m.score2 END AS my_score,
                CASE WHEN m.player1_id=$1 THEN m.score2 ELSE m.score1 END AS opp_score,
                ou.username AS opponent
         FROM matches m JOIN users ou ON ou.id = CASE WHEN m.player1_id=$1 THEN m.player2_id ELSE m.player1_id END
         WHERE (m.player1_id=$1 OR m.player2_id=$1) AND m.status='finished' AND m.mode <> 'bot'
         ORDER BY m.finished_at DESC LIMIT 10`, [user.id]),
      app.pool.query(
        `SELECT s.name, res.sport, res.rank, res.tier, res.display FROM ranked_season_results res JOIN ranked_seasons s ON s.id = res.season_id
         WHERE res.user_id=$1 ORDER BY s.id DESC LIMIT 12`, [user.id]),
      uid === user.id ? Promise.resolve(null) : app.pool.query(
        `SELECT status, requester FROM friendships WHERE user_lo = LEAST($1::uuid, $2::uuid) AND user_hi = GREATEST($1::uuid, $2::uuid)`, [uid, user.id]),
    ]);
    const bySport: Record<Sport, RatingInfo | null> = { football: null, basketball: null };
    for (const r of ratings.rows) bySport[r.sport as Sport] = ratingInfo(r);
    const relRow = rel?.rows[0];
    const relation = uid === user.id ? 'self'
      : !relRow ? 'none' : relRow.status === 'accepted' ? 'friend' : relRow.requester === uid ? 'outgoing' : 'incoming';
    const canSeeOnline = relation === 'friend' || relation === 'self';
    return {
      user: { id: user.id, username: user.username, avatar: user.avatar, level: user.level, createdAt: user.created_at.toISOString() },
      relation,
      online: canSeeOnline ? await app.realtime.isOnline(user.id) : null, // presence is shared with friends only
      ratings: bySport,
      stats: { played: stats.rows[0].played, wins: stats.rows[0].wins, draws: stats.rows[0].draws },
      trophies: trophies.rows.map((t) => ({ kind: t.kind, title: t.title, detail: t.detail, competitionId: t.competition_id, at: t.created_at.toISOString() })),
      seasons: seasons.rows,
      recent: recent.rows.map((m) => ({ id: m.id, sport: m.sport, mode: m.mode, outcome: m.outcome, forfeit: m.forfeit,
        myScore: m.my_score, oppScore: m.opp_score, opponent: m.opponent, finishedAt: m.finished_at?.toISOString() })),
    };
  });
}
