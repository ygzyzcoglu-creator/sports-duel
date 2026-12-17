import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ACHIEVEMENTS, PLACEMENT_GAMES, QUESTS, dailyQuestsFor, displayRating,
  type AchievementMetric, type QuestDef, type QuestMetric, type Side,
} from '@sports-duel/shared';
import { authenticate } from './auth';
import { AppError, notFound } from '../lib/errors';
import { withTransaction, type Client, type Queryable } from '../db/pool';
import { REWARDS, type MatchRow } from './matchService';
import { ensureCurrentSeason } from './rankings';

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const nextUtcMidnight = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));

/** Quests active for a user right now with their period keys. */
async function activeQuests(q: Queryable, userId: string, now = new Date()) {
  const season = await ensureCurrentSeason(q);
  const daily = dailyQuestsFor(userId, utcDay(now)).map((quest) => ({ quest, key: utcDay(now) }));
  const seasonal = QUESTS.filter((x) => x.period === 'season').map((quest) => ({ quest, key: `season:${season.id}` }));
  return { season, list: [...daily, ...seasonal] };
}

/** How much one finished match advances each quest metric for one side. */
export function matchIncrements(r: MatchRow, side: Side): Record<QuestMetric, number> {
  const s = r.state.sides[side];
  const won = r.state.result === side;
  const online = r.mode !== 'bot';
  return {
    wins: won ? 1 : 0,
    online_played: online ? 1 : 0,
    football_played: r.sport === 'football' ? 1 : 0,
    basketball_played: r.sport === 'basketball' ? 1 : 0,
    tactics_played: s.stats.cardsPlayed.attack + s.stats.cardsPlayed.defense + s.stats.cardsPlayed.poison,
    scored: s.score,
    ranked_wins: r.mode === 'ranked' && won ? 1 : 0,
    ranked_played: r.mode === 'ranked' ? 1 : 0,
    competition_played: r.mode === 'league' || r.mode === 'cup' ? 1 : 0,
  };
}

/**
 * Match-finish hook (same transaction as the result): advances the quest progress of each human player.
 * Abandoned matches, the side that resigned and matches resigned before real play count for nobody.
 */
export async function recordQuestProgress(c: Client, r: MatchRow, abandoned: boolean) {
  if (abandoned) return;
  const earlyForfeit = r.state.forfeit !== null && r.state.log.length < REWARDS.minTurnsForForfeitWin;
  if (earlyForfeit) return;
  const sides: Side[] = r.player2_id ? [0, 1] : [0];
  for (const side of sides) {
    if (r.state.forfeit === side) continue;
    const uid = side === 0 ? r.player1_id : r.player2_id!;
    const inc = matchIncrements(r, side);
    const { list } = await activeQuests(c, uid);
    for (const { quest, key } of list) {
      const add = inc[quest.metric];
      if (!add) continue;
      await c.query(
        `INSERT INTO user_quests (user_id, quest_id, period_key, progress) VALUES ($1,$2,$3, LEAST($4::int,$5::int))
         ON CONFLICT (user_id, quest_id, period_key) DO UPDATE SET progress = LEAST(user_quests.progress + $4::int, $5::int)`,
        [uid, quest.id, key, add, quest.target]);
    }
  }
}

async function credit(c: Client, userId: string, coins: number, reason: string, ref: string) {
  await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [userId, coins]);
  await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,$3,$4)`, [userId, coins, reason, ref]);
}

/** Server-side achievement metrics (never trusted from the client). */
export async function achievementMetrics(q: Queryable, userId: string): Promise<Record<AchievementMetric, number>> {
  const [m, cards, packs, titles, ratings, seasons, sales, user] = await Promise.all([
    q.query<{ wins: number; online_wins: number }>(
      `SELECT count(*) FILTER (WHERE won)::int AS wins, count(*) FILTER (WHERE won AND mode <> 'bot')::int AS online_wins FROM (
         SELECT mode, (result='p1' AND player1_id=$1) OR (result='p2' AND player2_id=$1) AS won
         FROM matches WHERE (player1_id=$1 OR player2_id=$1) AND status='finished') t`, [userId]),
    q.query<{ n: number }>('SELECT count(DISTINCT card_id)::int AS n FROM user_cards WHERE user_id=$1', [userId]),
    q.query<{ n: number }>('SELECT count(*)::int AS n FROM pack_openings WHERE user_id=$1', [userId]),
    q.query<{ n: number }>(`SELECT count(*)::int AS n FROM user_trophies WHERE user_id=$1 AND kind IN ('league_champion','cup_winner')`, [userId]),
    q.query<{ rating: number; rd: number; games: number }>('SELECT rating, rd, games FROM ratings WHERE user_id=$1', [userId]),
    q.query<{ best: number | null }>('SELECT max(display)::int AS best FROM ranked_season_results WHERE user_id=$1', [userId]),
    q.query<{ n: number }>(`SELECT count(*)::int AS n FROM market_listings WHERE seller_id=$1 AND status='sold'`, [userId]),
    q.query<{ level: number }>('SELECT level FROM users WHERE id=$1', [userId]),
  ]);
  const live = ratings.rows.filter((r) => r.games >= PLACEMENT_GAMES).map((r) => displayRating(r));
  return {
    wins: m.rows[0]!.wins, online_wins: m.rows[0]!.online_wins, unique_cards: cards.rows[0]!.n, packs_opened: packs.rows[0]!.n,
    titles: titles.rows[0]!.n, best_rating: Math.max(0, seasons.rows[0]!.best ?? 0, ...live),
    market_sales: sales.rows[0]!.n, level: user.rows[0]?.level ?? 1,
  };
}

export async function progressionRoutes(app: FastifyInstance) {
  const questDto = (quest: QuestDef, row?: { progress: number; claimed_at: Date | null }) => ({
    id: quest.id, title: quest.title, period: quest.period, target: quest.target, coins: quest.coins,
    progress: Math.min(row?.progress ?? 0, quest.target), claimed: !!row?.claimed_at,
  });

  app.get('/api/quests', { preHandler: authenticate }, async (req) => {
    const uid = req.user.sub;
    const { season, list } = await activeQuests(app.pool, uid);
    const { rows } = await app.pool.query<{ quest_id: string; period_key: string; progress: number; claimed_at: Date | null }>(
      'SELECT quest_id, period_key, progress, claimed_at FROM user_quests WHERE user_id=$1 AND period_key = ANY($2)',
      [uid, [...new Set(list.map((x) => x.key))]]);
    const row = (id: string, key: string) => rows.find((r) => r.quest_id === id && r.period_key === key);
    return {
      daily: list.filter((x) => x.quest.period === 'daily').map((x) => questDto(x.quest, row(x.quest.id, x.key))),
      dailyResetsAt: nextUtcMidnight().toISOString(),
      season: { id: season.id, name: season.name, endsAt: season.ends_at.toISOString(),
        quests: list.filter((x) => x.quest.period === 'season').map((x) => questDto(x.quest, row(x.quest.id, x.key))) },
    };
  });

  app.post('/api/quests/:id/claim', { preHandler: authenticate }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const uid = req.user.sub;
    const coins = await withTransaction(app.pool, async (c) => {
      const { list } = await activeQuests(c, uid);
      const entry = list.find((x) => x.quest.id === id);
      if (!entry) throw notFound('Aktif görev');
      const { rows } = await c.query<{ progress: number; claimed_at: Date | null }>(
        'SELECT progress, claimed_at FROM user_quests WHERE user_id=$1 AND quest_id=$2 AND period_key=$3 FOR UPDATE', [uid, id, entry.key]);
      if (!rows[0] || rows[0].progress < entry.quest.target) throw new AppError(409, 'not_complete', 'Görev henüz tamamlanmadı.');
      if (rows[0].claimed_at) throw new AppError(409, 'already_claimed', 'Bu ödülü zaten aldın.');
      await c.query('UPDATE user_quests SET claimed_at=now() WHERE user_id=$1 AND quest_id=$2 AND period_key=$3', [uid, id, entry.key]);
      await credit(c, uid, entry.quest.coins, 'quest', `${id}:${entry.key}`);
      return entry.quest.coins;
    });
    return { coins };
  });

  app.get('/api/achievements', { preHandler: authenticate }, async (req) => {
    const uid = req.user.sub;
    const [metrics, claimed] = await Promise.all([
      achievementMetrics(app.pool, uid),
      app.pool.query<{ achievement_id: string; claimed_at: Date }>('SELECT achievement_id, claimed_at FROM user_achievements WHERE user_id=$1', [uid]),
    ]);
    return {
      achievements: ACHIEVEMENTS.map((a) => {
        const done = claimed.rows.find((r) => r.achievement_id === a.id);
        return { ...a, progress: Math.min(metrics[a.metric], a.target), claimed: !!done, claimedAt: done?.claimed_at.toISOString() ?? null };
      }),
    };
  });

  app.post('/api/achievements/:id/claim', { preHandler: authenticate }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a) throw notFound('Başarım');
    const uid = req.user.sub;
    await withTransaction(app.pool, async (c) => {
      const metrics = await achievementMetrics(c, uid);
      if (metrics[a.metric] < a.target) throw new AppError(409, 'not_complete', 'Başarım henüz tamamlanmadı.');
      const ins = await c.query('INSERT INTO user_achievements (user_id, achievement_id, coins) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [uid, a.id, a.coins]);
      if (ins.rowCount !== 1) throw new AppError(409, 'already_claimed', 'Bu ödülü zaten aldın.');
      await credit(c, uid, a.coins, 'achievement', a.id);
    });
    return { coins: a.coins };
  });
}
