import { SAFETY, flagAbuse, rankedGamesBetween } from './safety';
import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import {
  MATCH_RULES, RATING_DEFAULT, botAction, createMatch, displayRating, finish, forfeitMatch, getFormation, glicko2, submitAction,
  summarize, timeoutAction, toView, validateDeck,
  type BotLevel, type MatchState, type PlayerCard, type Rating, type Side, type SideSetup, type Sport, type TacticCard, type TurnAction,
} from '@sports-duel/shared';
import { loadOwned } from './collection';
import { AppError, notFound } from '../lib/errors';
import { withTransaction, type Client, type Queryable } from '../db/pool';

export type MatchMode = 'bot' | 'quick' | 'ranked' | 'friendly' | 'private' | 'league' | 'cup';

export interface MatchRow {
  id: string; sport: Sport; mode: MatchMode; player1_id: string; player2_id: string | null; bot_level: BotLevel | null;
  status: 'active' | 'finished'; state: MatchState; turn_deadline: Date | null; timeouts1: number; timeouts2: number;
  result: 'p1' | 'p2' | 'draw' | null; forfeit: boolean; score1: number; score2: number;
  rating_change: (RatingChange | null)[] | null; unrated_reason?: string | null; created_at: Date; finished_at: Date | null;
}
export interface Rewards { coins: number; xp: number; capped: boolean; levelUp: number | null }
export interface RatingChange { before: number; after: number }

/** Coin rewards are modest; a shared daily cap stops farming. Friendly/private matches pay no coins (no collusion farming). */
export const REWARDS = {
  winCoins: { bot: { easy: 20, normal: 35, hard: 50 }, quick: 40, ranked: 50, friendly: 0, private: 0, league: 0, cup: 0 },
  drawShare: 0.4,
  lossCoins: { bot: 10, quick: 10, ranked: 10, friendly: 0, private: 0, league: 0, cup: 0 } as Record<MatchMode, number>,
  xp: { win: 120, draw: 70, loss: 40 },
  socialXpShare: 0.5,
  dailyRewardedMatches: 12,
  /** A win by forfeit before this many turns were played pays no coins (stops two accounts farming each other). */
  minTurnsForForfeitWin: 4,
  cappedXp: 20,
  xpPerLevel: 1000,
};
const REWARDABLE: MatchMode[] = ['bot', 'quick', 'ranked'];

const sideOfRow = (r: MatchRow, uid: string): Side | null => (r.player1_id === uid ? 0 : r.player2_id === uid ? 1 : null);
const userOfSide = (r: MatchRow, s: Side) => (s === 0 ? r.player1_id : r.player2_id);
const humanSides = (r: MatchRow): Side[] => (r.player2_id ? [0, 1] : [0]);

/** Called inside the finishing transaction; returns a callback to run after commit (e.g. push notifications). */
export type FinishHook = (c: Client, r: MatchRow, abandoned: boolean) => Promise<(() => void) | null>;

export class MatchService {
  private finishHooks: FinishHook[] = [];
  private afterCommit = new Map<string, (() => void)[]>();
  onFinish(h: FinishHook) { this.finishHooks.push(h); }

  /** Matches finished as abandoned (both sides timed out) in this process; persisted via forfeit+draw. */
  private abandoned = new Set<string>();
  private sweeper: NodeJS.Timeout | null = null;

  constructor(private app: FastifyInstance) {}

  deadline() { return new Date(Date.now() + MATCH_RULES.turnSeconds * 1000); }

  /** Loads and validates a user's active deck as an engine side. */
  async humanSide(q: Queryable, uid: string, sport: Sport): Promise<SideSetup> {
    const deckRes = await q.query('SELECT * FROM decks WHERE user_id=$1 AND sport=$2 AND is_active', [uid, sport]);
    const deck = deckRes.rows[0];
    if (!deck) throw new AppError(422, 'no_deck', 'Bu spor için aktif deste yok.');
    const { map } = await loadOwned(q, this.app.catalog, uid);
    const issues = validateDeck({ sport, name: deck.name, formation: deck.formation, lineup: deck.lineup, tactics: deck.tactics }, (id) => map.get(id));
    if (issues.length) throw new AppError(422, 'invalid_deck', 'Aktif deste geçersiz.', issues);
    const user = await q.query<{ username: string }>('SELECT username FROM users WHERE id=$1', [uid]);
    const slots = sport === 'football' ? getFormation(deck.formation)!.slots : (['ANY', 'ANY', 'ANY'] as const);
    return {
      userId: uid, name: user.rows[0]!.username, isBot: false, formation: deck.formation,
      players: (deck.lineup as string[]).map((inst, i) => ({ uid: inst, card: map.get(inst) as PlayerCard, slot: slots[i]! })),
      tactics: (deck.tactics as string[]).map((inst) => map.get(inst) as TacticCard),
    };
  }

  async activeMatchOf(q: Queryable, uid: string): Promise<string | null> {
    const { rows } = await q.query<{ match_id: string }>('SELECT match_id FROM active_players WHERE user_id=$1', [uid]);
    return rows[0]?.match_id ?? null;
  }

  async assertFree(q: Queryable, uid: string, who = 'Bu oyuncunun') {
    const id = await this.activeMatchOf(q, uid);
    if (id) throw new AppError(409, 'active_match', `${who} devam eden bir maçı var.`, [{ code: 'match_id', message: id }]);
  }

  /** Inserts a match and claims both players (DB-enforced: one running match per user). */
  async insert(c: Client, m: { sport: Sport; mode: MatchMode; p1: string; p2: string | null; botLevel: BotLevel | null; state: MatchState }) {
    const { rows } = await c.query<MatchRow>(
      `INSERT INTO matches (sport, mode, player1_id, player2_id, bot_level, state, turn_deadline) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [m.sport, m.mode, m.p1, m.p2, m.botLevel, JSON.stringify(m.state), this.deadline()]);
    const r = rows[0]!;
    for (const u of [m.p1, m.p2]) {
      if (!u) continue;
      await c.query('INSERT INTO active_players (user_id, match_id) VALUES ($1,$2)', [u, r.id]).catch((err) => {
        if (err?.code === '23505') throw new AppError(409, 'active_match', 'Oyunculardan birinin devam eden bir maçı var.');
        throw err;
      });
    }
    return r;
  }

  async createBot(uid: string, sport: Sport, level: BotLevel, buildBot: (avg: number, seed: number) => SideSetup) {
    return withTransaction(this.app.pool, async (c) => {
      await this.assertFree(c, uid, 'Senin');
      const human = await this.humanSide(c, uid, sport);
      const avg = human.players.reduce((s, p) => s + p.card.data.overall, 0) / human.players.length;
      const seed = randomInt(2 ** 31);
      const state = createMatch(sport, seed, [human, buildBot(avg, seed ^ 0x5eed)]);
      this.botMove(state, level);
      return this.insert(c, { sport, mode: 'bot', p1: uid, p2: null, botLevel: level, state });
    });
  }

  /** Creates a human-vs-human match inside an existing transaction. Callers notify after commit. */
  async createPvp(c: Client, sport: Sport, mode: Exclude<MatchMode, 'bot'>, a: string, b: string) {
    if (a === b) throw new AppError(422, 'self_match', 'Kendinle maç yapamazsın.');
    await this.assertFree(c, a, 'Senin');
    await this.assertFree(c, b, 'Rakibin');
    const [sa, sb] = await Promise.all([this.humanSide(c, a, sport), this.humanSide(c, b, sport)]);
    const state = createMatch(sport, randomInt(2 ** 31), [sa, sb]);
    return this.insert(c, { sport, mode, p1: a, p2: b, botLevel: null, state });
  }

  private botMove(st: MatchState, level: BotLevel) {
    if (st.status === 'active' && !st.pending[1]) submitAction(st, 1, botAction(st, 1, level));
  }

  async lock(c: Client, id: string, uid: string): Promise<{ r: MatchRow; side: Side }> {
    const { rows } = await c.query<MatchRow>('SELECT * FROM matches WHERE id=$1 AND (player1_id=$2 OR player2_id=$2) FOR UPDATE', [id, uid]);
    const r = rows[0];
    if (!r) throw notFound('Maç');
    return { r, side: sideOfRow(r, uid)! };
  }

  /** Expired turn timers: auto-move for whoever has not moved; repeated timeouts forfeit; both absent = abandoned. */
  applyTimeouts(r: MatchRow) {
    let changed = false;
    const st = r.state;
    while (r.status === 'active' && st.status === 'active' && r.turn_deadline && r.turn_deadline.getTime() < Date.now()) {
      changed = true;
      const late = humanSides(r).filter((s) => !st.pending[s]);
      for (const s of late) s === 0 ? r.timeouts1++ : r.timeouts2++;
      const out = late.filter((s) => (s === 0 ? r.timeouts1 : r.timeouts2) >= MATCH_RULES.maxTimeouts);
      if (out.length === 2) {
        finish(st, 'draw', null);
        this.abandoned.add(r.id);
        st.log.at(-1)?.events.push({ type: 'timeout', side: 0, text: 'İki oyuncu da maçı terk etti: maç sonuçsuz kaldı.' });
        break;
      }
      if (out.length === 1) {
        forfeitMatch(st, out[0]!);
        st.log.at(-1)?.events.push({ type: 'timeout', side: out[0]!, text: `${st.sides[out[0]!].name} üst üste süre aşımı yaptı: hükmen mağlubiyet.` });
        break;
      }
      for (const s of late) submitAction(st, s, timeoutAction(st, s), { timedOut: true });
      if (r.bot_level) this.botMove(st, r.bot_level);
      r.turn_deadline = new Date(r.turn_deadline.getTime() + MATCH_RULES.turnSeconds * 1000);
    }
    return changed;
  }

  /** Applies a player's move. Returns after persisting. */
  async act(c: Client, r: MatchRow, side: Side, turn: number, action: TurnAction) {
    this.applyTimeouts(r);
    if (r.state.status !== 'active') throw new AppError(409, 'match_over', 'Maç bitti.');
    if (turn !== r.state.turn) throw new AppError(409, 'stale_turn', 'Bu tur zaten oynandı; ekran güncelleniyor.');
    if (r.state.pending[side]) throw new AppError(409, 'already_submitted', 'Bu tur için hamleni zaten yaptın.');
    try {
      submitAction(r.state, side, action);
    } catch (e) {
      throw new AppError(422, 'illegal_action', (e as Error).message);
    }
    side === 0 ? (r.timeouts1 = 0) : (r.timeouts2 = 0);
    if (r.state.turn !== turn || r.state.status !== 'active') {
      if (r.bot_level) this.botMove(r.state, r.bot_level);
      r.turn_deadline = this.deadline();
    }
    await this.save(c, r);
  }

  async forfeit(c: Client, r: MatchRow, side: Side) {
    if (r.status !== 'active') throw new AppError(409, 'match_over', 'Maç zaten bitti.');
    forfeitMatch(r.state, side);
    await this.save(c, r);
  }

  async save(c: Client, r: MatchRow) {
    if (r.state.status === 'finished' && r.status === 'active') {
      r.status = 'finished';
      await c.query('DELETE FROM active_players WHERE match_id=$1', [r.id]);
      const abandoned = this.abandoned.delete(r.id);
      r.forfeit = r.state.forfeit !== null || abandoned;
      if (r.mode === 'ranked' && !abandoned) {
        const reason = await this.unratedReason(c, r);
        if (reason) r.unrated_reason = reason;
        else r.rating_change = await this.rate(c, r);
      }
      for (const s of humanSides(r)) await this.grantRewards(c, r, s, abandoned);
      for (const h of this.finishHooks) {
        const after = await h(c, r, abandoned);
        if (after) this.afterCommit.set(r.id, [...(this.afterCommit.get(r.id) ?? []), after]);
      }
    }
    const res = r.state.result;
    await c.query(
      `UPDATE matches SET state=$2, status=$3, turn_deadline=$4, timeouts1=$5, timeouts2=$6, result=$7, forfeit=$8,
         score1=$9, score2=$10, rating_change=$11, unrated_reason=$12, finished_at = CASE WHEN $3 = 'finished' THEN coalesce(finished_at, now()) END
       WHERE id=$1`,
      [r.id, JSON.stringify(r.state), r.status, r.status === 'active' ? r.turn_deadline : null, r.timeouts1, r.timeouts2,
        res === null ? null : res === 'draw' ? 'draw' : res === 0 ? 'p1' : 'p2', r.forfeit,
        r.state.sides[0].score, r.state.sides[1].score, r.rating_change ? JSON.stringify(r.rating_change) : null, r.unrated_reason ?? null]);
  }

  /** Anti-boosting: some finished ranked games are recorded but do not move ratings. */
  private async unratedReason(c: Client, r: MatchRow): Promise<string | null> {
    const n = await rankedGamesBetween(c, r.player1_id, r.player2_id!);
    if (n >= SAFETY.rankedPairPerDay) {
      await flagAbuse(c, r.player1_id, r.player2_id, 'ranked_pair_limit', { match: r.id, gamesToday: n + 1 });
      return `Aynı rakiple son 24 saatte ${SAFETY.rankedPairPerDay} dereceli maç oynandı: bu maç dereceye işlenmedi.`;
    }
    return null;
  }

  private async rate(c: Client, r: MatchRow): Promise<(RatingChange | null)[]> {
    const ids = [r.player1_id, r.player2_id!];
    await c.query(`INSERT INTO ratings (user_id, sport) SELECT unnest($1::uuid[]), $2 ON CONFLICT DO NOTHING`, [ids, r.sport]);
    const { rows } = await c.query<Rating & { user_id: string }>(
      'SELECT user_id, rating, rd, volatility FROM ratings WHERE sport=$1 AND user_id = ANY($2) ORDER BY user_id FOR UPDATE', [r.sport, ids]);
    const get = (u: string) => rows.find((x) => x.user_id === u) ?? { ...RATING_DEFAULT, user_id: u };
    const before = ids.map(get);
    const res = r.state.result;
    const changes: (RatingChange | null)[] = [];
    // Early resignation: the player who left still loses rating (no free dodging), but the winner gains nothing
    // (two accounts cannot feed each other points by resigning at once).
    const early = r.state.forfeit !== null && r.state.log.length < REWARDS.minTurnsForForfeitWin;
    for (const s of [0, 1] as Side[]) {
      if (early && r.state.forfeit !== s) { changes.push(null); continue; }
      const score = res === 'draw' ? 0.5 : res === s ? 1 : 0;
      const next = glicko2(before[s]!, before[1 - s]!, score);
      changes.push({ before: displayRating(before[s]!), after: displayRating(next) });
      await c.query(
        `UPDATE ratings SET rating=$3, rd=$4, volatility=$5, games=games+1, wins=wins+$6, losses=losses+$7, draws=draws+$8, updated_at=now()
         WHERE user_id=$1 AND sport=$2`,
        [ids[s], r.sport, next.rating, next.rd, next.volatility, score === 1 ? 1 : 0, score === 0 ? 1 : 0, score === 0.5 ? 1 : 0]);
    }
    return changes;
  }

  private async grantRewards(c: Client, r: MatchRow, side: Side, abandoned: boolean) {
    const uid = userOfSide(r, side)!;
    const res = r.state.result;
    const outcome = res === 'draw' ? 'draw' : res === side ? 'win' : 'loss';
    const rewardable = REWARDABLE.includes(r.mode) && !abandoned;
    const { rows } = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM match_rewards WHERE user_id=$1 AND rewardable AND NOT capped AND created_at >= date_trunc('day', now())`, [uid]);
    const capped = rewardable && rows[0]!.n >= REWARDS.dailyRewardedMatches;
    const win = r.mode === 'bot' ? REWARDS.winCoins.bot[r.bot_level ?? 'normal'] : REWARDS.winCoins[r.mode];
    let coins = outcome === 'win' ? win : outcome === 'draw' ? Math.round(win * REWARDS.drawShare) : REWARDS.lossCoins[r.mode];
    let xp = REWARDS.xp[outcome];
    if (!REWARDABLE.includes(r.mode)) xp = Math.round(xp * REWARDS.socialXpShare);
    if (r.state.forfeit === side || abandoned) { coins = 0; xp = 0; }
    const earlyForfeit = r.state.forfeit !== null && r.state.log.length < REWARDS.minTurnsForForfeitWin;
    if (earlyForfeit && r.state.forfeit !== side) { coins = 0; xp = Math.min(xp, REWARDS.cappedXp); }
    if (capped) { coins = 0; xp = Math.min(xp, REWARDS.cappedXp); }
    if (coins > 0) {
      await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [uid, coins]);
      await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,'match_reward',$3)`, [uid, coins, r.id]);
    }
    const u = await c.query<{ level: number; xp: number }>('UPDATE users SET xp = xp + $2 WHERE id=$1 RETURNING level, xp', [uid, xp]);
    const newLevel = 1 + Math.floor(u.rows[0]!.xp / REWARDS.xpPerLevel);
    let levelUp: number | null = null;
    if (newLevel > u.rows[0]!.level) {
      await c.query('UPDATE users SET level=$2 WHERE id=$1', [uid, newLevel]);
      levelUp = newLevel;
    }
    await c.query(
      `INSERT INTO match_rewards (match_id, user_id, coins, xp, capped, rewardable, level_up) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [r.id, uid, coins, xp, capped, rewardable, levelUp]);
  }

  /** Client view of a match for one side (never includes the opponent's hand, deck, pending move or RNG). */
  async dto(q: Queryable, r: MatchRow, side: Side) {
    let rewards: Rewards | null = null;
    if (r.status === 'finished') {
      const uid = userOfSide(r, side)!;
      const { rows } = await q.query('SELECT coins, xp, capped, level_up FROM match_rewards WHERE match_id=$1 AND user_id=$2', [r.id, uid]);
      if (rows[0]) rewards = { coins: rows[0].coins, xp: rows[0].xp, capped: rows[0].capped, levelUp: rows[0].level_up };
    }
    const oppId = userOfSide(r, (1 - side) as Side);
    let competition: { id: string; name: string; kind: string; stage: string } | null = null;
    if (r.mode === 'league' || r.mode === 'cup') {
      const { rows } = await q.query(
        `SELECT co.id, co.name, co.kind, f.stage FROM fixtures f JOIN competition_seasons s ON s.id = f.season_id
         JOIN competitions co ON co.id = s.competition_id WHERE f.match_id=$1`, [r.id]);
      competition = rows[0] ?? null;
    }
    return {
      competition,
      id: r.id, sport: r.sport, mode: r.mode, level: r.bot_level, status: r.status,
      deadline: r.status === 'active' ? r.turn_deadline?.toISOString() ?? null : null,
      serverNow: new Date().toISOString(),
      view: toView(r.state, side),
      summary: r.status === 'finished' ? summarize(r.state) : null,
      rewards,
      ratingChange: r.rating_change?.[side] ?? null,
      unratedReason: r.unrated_reason ?? null,
      opponent: oppId ? { id: oppId, online: await this.app.realtime.isOnline(oppId) } : null,
    };
  }

  /** Pushes each human player their own view. */
  async notify(r: MatchRow, event: 'match:update' | 'match:found' = 'match:update') {
    const after = this.afterCommit.get(r.id);
    this.afterCommit.delete(r.id);
    for (const fn of after ?? []) fn();
    for (const s of humanSides(r)) {
      const uid = userOfSide(r, s)!;
      this.app.realtime.toUser(uid, event, { match: await this.dto(this.app.pool, r, s) });
    }
  }

  /** Background timer: resolves expired turns even when nobody is polling (opponent left, tab closed…). */
  startSweeper(intervalMs = 1000) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const { rows } = await this.app.pool.query<{ id: string }>(
          `SELECT id FROM matches WHERE status='active' AND turn_deadline < now() ORDER BY turn_deadline LIMIT 50`);
        for (const { id } of rows) {
          const r = await withTransaction(this.app.pool, async (c) => {
            const res = await c.query<MatchRow>('SELECT * FROM matches WHERE id=$1 AND status=$2 FOR UPDATE SKIP LOCKED', [id, 'active']);
            const row = res.rows[0];
            if (!row || !this.applyTimeouts(row)) return null;
            await this.save(c, row);
            return row;
          });
          if (r) await this.notify(r);
        }
      } catch (err) {
        this.app.log.error(err, 'match sweeper');
      } finally {
        running = false;
      }
    };
    this.sweeper = setInterval(() => void tick(), intervalMs);
    this.sweeper.unref();
  }

  stop() { if (this.sweeper) clearInterval(this.sweeper); }
}
