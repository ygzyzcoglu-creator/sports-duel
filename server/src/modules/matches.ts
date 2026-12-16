import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import {
  BOT_LEVELS, MATCH_RULES, botAction, createMatch, forfeitMatch, getFormation, submitAction, summarize, timeoutAction, toView,
  validateDeck, type BotLevel, type MatchState, type PlayerCard, type SideSetup, type Sport, type TacticCard, type TurnAction,
} from '@sports-duel/shared';
import { authenticate } from './auth';
import { loadOwned } from './collection';
import { buildBotSide } from './botOpponent';
import { AppError, notFound } from '../lib/errors';
import { withTransaction, type Client } from '../db/pool';

/** Human is always side 0 in bot matches. */
const HUMAN = 0 as const;
const BOT = 1 as const;

interface MatchRow {
  id: string; sport: Sport; mode: string; player1_id: string; bot_level: BotLevel | null; status: 'active' | 'finished';
  state: MatchState; turn_deadline: Date | null; consecutive_timeouts: number; result: string | null; forfeit: boolean;
  score1: number; score2: number; rewards: Rewards | null; created_at: Date; finished_at: Date | null;
}

export interface Rewards { coins: number; xp: number; capped: boolean; levelUp: number | null }

/** Coin rewards are deliberately modest; a daily cap stops bot farming. */
export const REWARDS = {
  winCoins: { easy: 20, normal: 35, hard: 50 } as Record<BotLevel, number>,
  drawShare: 0.4,
  lossCoins: 10,
  xp: { win: 120, draw: 70, loss: 40 },
  dailyRewardedMatches: 12,
  cappedXp: 20,
  xpPerLevel: 1000,
};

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
  const deadline = () => new Date(Date.now() + MATCH_RULES.turnSeconds * 1000);

  const dto = (r: MatchRow) => ({
    id: r.id, sport: r.sport, mode: r.mode, level: r.bot_level, status: r.status,
    deadline: r.status === 'active' ? r.turn_deadline?.toISOString() ?? null : null,
    serverNow: new Date().toISOString(),
    view: toView(r.state, HUMAN),
    summary: r.status === 'finished' ? summarize(r.state) : null,
    rewards: r.rewards,
  });

  /** Bots decide at the start of each turn, before the human. */
  const botMove = (st: MatchState, level: BotLevel) => {
    if (st.status === 'active' && !st.pending[BOT]) submitAction(st, BOT, botAction(st, BOT, level));
  };

  async function load(c: Client, id: string, userId: string) {
    const { rows } = await c.query<MatchRow>('SELECT * FROM matches WHERE id=$1 AND player1_id=$2 FOR UPDATE', [id, userId]);
    if (!rows[0]) throw notFound('Maç');
    return rows[0];
  }

  /** Applies any expired turn timers (auto-move, forfeit after repeated timeouts). */
  function applyTimeouts(r: MatchRow) {
    const now = Date.now();
    let changed = false;
    while (r.status === 'active' && r.state.status === 'active' && r.turn_deadline && r.turn_deadline.getTime() < now) {
      changed = true;
      r.consecutive_timeouts++;
      if (r.consecutive_timeouts >= MATCH_RULES.maxTimeouts) {
        forfeitMatch(r.state, HUMAN);
        r.state.log.at(-1)?.events.push({ type: 'timeout', side: HUMAN, text: 'Üst üste süre aşımı: maç hükmen kaybedildi.' });
        break;
      }
      submitAction(r.state, HUMAN, timeoutAction(r.state, HUMAN), { timedOut: true });
      botMove(r.state, r.bot_level!);
      r.turn_deadline = new Date(r.turn_deadline.getTime() + MATCH_RULES.turnSeconds * 1000);
    }
    return changed;
  }

  async function save(c: Client, r: MatchRow) {
    if (r.state.status === 'finished' && r.status === 'active') {
      r.status = 'finished';
      r.rewards = await grantRewards(c, r);
    }
    const res = r.state.result;
    await c.query(
      `UPDATE matches SET state=$2, status=$3, turn_deadline=$4, consecutive_timeouts=$5, result=$6, forfeit=$7,
         score1=$8, score2=$9, rewards=$10, finished_at = CASE WHEN $3 = 'finished' THEN coalesce(finished_at, now()) END
       WHERE id=$1`,
      [r.id, JSON.stringify(r.state), r.status, r.status === 'active' ? r.turn_deadline : null, r.consecutive_timeouts,
        res === null ? null : res === 'draw' ? 'draw' : res === HUMAN ? 'p1' : 'p2', r.state.forfeit !== null,
        r.state.sides[0].score, r.state.sides[1].score, r.rewards ? JSON.stringify(r.rewards) : null],
    );
  }

  async function grantRewards(c: Client, r: MatchRow): Promise<Rewards> {
    const res = r.state.result;
    const outcome = res === 'draw' ? 'draw' : res === HUMAN ? 'win' : 'loss';
    const { rows } = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM matches WHERE player1_id=$1 AND status='finished' AND rewards IS NOT NULL
         AND (rewards->>'capped')::boolean = false AND finished_at >= date_trunc('day', now())`, [r.player1_id]);
    const capped = rows[0]!.n >= REWARDS.dailyRewardedMatches;
    const winCoins = REWARDS.winCoins[r.bot_level ?? 'normal'];
    let coins = outcome === 'win' ? winCoins : outcome === 'draw' ? Math.round(winCoins * REWARDS.drawShare) : REWARDS.lossCoins;
    let xp = REWARDS.xp[outcome];
    if (r.state.forfeit === HUMAN) { coins = 0; xp = 0; }
    if (capped) { coins = 0; xp = Math.min(xp, REWARDS.cappedXp); }
    if (coins > 0) {
      await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [r.player1_id, coins]);
      await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,'match_reward',$3)`, [r.player1_id, coins, r.id]);
    }
    const u = await c.query<{ level: number; xp: number }>('UPDATE users SET xp = xp + $2 WHERE id=$1 RETURNING level, xp', [r.player1_id, xp]);
    const newLevel = 1 + Math.floor(u.rows[0]!.xp / REWARDS.xpPerLevel);
    let levelUp: number | null = null;
    if (newLevel > u.rows[0]!.level) {
      await c.query('UPDATE users SET level=$2 WHERE id=$1', [r.player1_id, newLevel]);
      levelUp = newLevel;
    }
    return { coins, xp, capped, levelUp };
  }

  /* ---------------------------------- routes ---------------------------------- */

  app.post('/api/matches', { preHandler: authenticate }, async (req, reply) => {
    const { sport, level } = createSchema.parse(req.body);
    const uid = req.user.sub;
    const active = await app.pool.query<{ id: string }>(`SELECT id FROM matches WHERE player1_id=$1 AND status='active'`, [uid]);
    if (active.rows[0]) throw new AppError(409, 'active_match', 'Devam eden bir maçın var.', [{ code: 'match_id', message: active.rows[0].id }]);

    const deckRes = await app.pool.query('SELECT * FROM decks WHERE user_id=$1 AND sport=$2 AND is_active', [uid, sport]);
    const deck = deckRes.rows[0];
    if (!deck) throw new AppError(422, 'no_deck', 'Bu spor için aktif deste yok.');
    const { map } = await loadOwned(app.pool, app.catalog, uid);
    const issues = validateDeck({ sport, name: deck.name, formation: deck.formation, lineup: deck.lineup, tactics: deck.tactics }, (id) => map.get(id));
    if (issues.length) throw new AppError(422, 'invalid_deck', 'Aktif deste geçersiz.', issues);

    const user = await app.pool.query<{ username: string }>('SELECT username FROM users WHERE id=$1', [uid]);
    const slots = sport === 'football' ? getFormation(deck.formation)!.slots : (['ANY', 'ANY', 'ANY'] as const);
    const human: SideSetup = {
      userId: uid, name: user.rows[0]!.username, isBot: false, formation: deck.formation,
      players: (deck.lineup as string[]).map((inst, i) => ({ uid: inst, card: map.get(inst) as PlayerCard, slot: slots[i]! })),
      tactics: (deck.tactics as string[]).map((inst) => map.get(inst) as TacticCard),
    };
    const avg = human.players.reduce((s, p) => s + p.card.data.overall, 0) / human.players.length;
    const seed = randomInt(2 ** 31);
    const bot = buildBotSide(app.catalog.all(), sport, avg, level, seed ^ 0x5eed);
    const state = createMatch(sport, seed, [human, bot]);
    botMove(state, level);

    const { rows } = await app.pool.query<MatchRow>(
      `INSERT INTO matches (sport, mode, player1_id, bot_level, state, turn_deadline) VALUES ($1,'bot',$2,$3,$4,$5) RETURNING *`,
      [sport, uid, level, JSON.stringify(state), deadline()],
    ).catch((err) => {
      if (err?.code === '23505') throw new AppError(409, 'active_match', 'Devam eden bir maçın var.');
      throw err;
    });
    reply.status(201);
    return { match: dto(rows[0]!) };
  });

  app.get('/api/matches/active', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query<{ id: string }>(`SELECT id FROM matches WHERE player1_id=$1 AND status='active'`, [req.user.sub]);
    if (!rows[0]) return { match: null };
    return withTransaction(app.pool, async (c) => {
      const r = await load(c, rows[0]!.id, req.user.sub);
      if (applyTimeouts(r)) await save(c, r);
      return { match: dto(r) };
    });
  });

  app.get('/api/matches', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query(
      `SELECT id, sport, mode, bot_level, result, forfeit, score1, score2, rewards, finished_at,
              state->'sides'->1->>'name' AS opponent
       FROM matches WHERE player1_id=$1 AND status='finished' ORDER BY finished_at DESC LIMIT 20`, [req.user.sub]);
    return { matches: rows.map((r) => ({ ...r, finished_at: r.finished_at?.toISOString() })) };
  });

  app.get('/api/matches/:id', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    return withTransaction(app.pool, async (c) => {
      const r = await load(c, id, req.user.sub);
      if (applyTimeouts(r)) await save(c, r);
      return { match: dto(r) };
    });
  });

  app.post('/api/matches/:id/action', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const body = actionSchema.parse(req.body);
    return withTransaction(app.pool, async (c) => {
      const r = await load(c, id, req.user.sub);
      applyTimeouts(r);
      if (r.state.status !== 'active') { await save(c, r); throw new AppError(409, 'match_over', 'Maç bitti.'); }
      if (body.turn !== r.state.turn) { await save(c, r); throw new AppError(409, 'stale_turn', 'Bu tur zaten oynandı; ekran güncelleniyor.'); }
      try {
        submitAction(r.state, HUMAN, body.action as TurnAction);
      } catch (e) {
        throw new AppError(422, 'illegal_action', (e as Error).message);
      }
      r.consecutive_timeouts = 0;
      botMove(r.state, r.bot_level!);
      r.turn_deadline = deadline();
      await save(c, r);
      return { match: dto(r) };
    });
  });

  app.post('/api/matches/:id/forfeit', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    return withTransaction(app.pool, async (c) => {
      const r = await load(c, id, req.user.sub);
      if (r.status !== 'active') throw new AppError(409, 'match_over', 'Maç zaten bitti.');
      forfeitMatch(r.state, HUMAN);
      await save(c, r);
      return { match: dto(r) };
    });
  });
}
