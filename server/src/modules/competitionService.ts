import type { FastifyInstance } from 'fastify';
import type { Client } from '../db/pool';
import { randomInt } from 'node:crypto';
import {
  COMPETITION_RULES, competitionReward, computeStandings, cupFirstRound, cupRoundName, displayRating, knockoutWinner,
  leaguePlayoffPairs, nextCupRound, roundRobin, type FixtureLike, type StandingRow,
} from '@sports-duel/shared';
import { withTransaction, type Queryable } from '../db/pool';
import { REWARDS, type MatchRow } from './matchService';

const DAY = 86_400_000;
export const SETTLED = ['done', 'walkover', 'void'] as const;

export interface CompetitionRow {
  id: string; kind: 'league' | 'cup'; name: string; sport: 'football' | 'basketball'; emblem: unknown; owner_id: string;
  capacity: number; is_public: boolean; join_code: string; double_round: boolean; playoff_size: number; round_days: number;
  archived: boolean; created_at: Date;
}
export interface SeasonRow {
  id: string; competition_id: string; number: number; status: 'registration' | 'regular' | 'playoffs' | 'finished';
  participants: string[]; started_at: Date | null; finished_at: Date | null; champion_id: string | null; runner_up_id: string | null;
}
export interface FixtureRow {
  id: string; season_id: string; stage: string; round: number; slot: number; home_id: string | null; away_id: string | null;
  status: FixtureLike['status']; match_id: string | null; home_score: number | null; away_score: number | null;
  winner_id: string | null; decided_by: string | null; deadline: Date;
}

export const toFixtureLike = (f: FixtureRow): FixtureLike => ({
  home: f.home_id ?? '', away: f.away_id, status: f.status, homeScore: f.home_score, awayScore: f.away_score, winner: f.winner_id, stage: f.stage,
});

const isSettled = (f: FixtureRow) => (SETTLED as readonly string[]).includes(f.status);

/**
 * League/cup state machine. Every mutation runs inside the caller's transaction with the season row locked,
 * so two results finishing at the same moment cannot both create the next round.
 * Methods return the member ids to notify after commit.
 */
export class CompetitionService {
  constructor(private app: FastifyInstance) {}

  async lockSeason(c: Client, seasonId: string) {
    const { rows } = await c.query<SeasonRow>('SELECT * FROM competition_seasons WHERE id=$1 FOR UPDATE', [seasonId]);
    return rows[0] ?? null;
  }

  async competition(q: Queryable, id: string) {
    const { rows } = await q.query<CompetitionRow>('SELECT * FROM competitions WHERE id=$1', [id]);
    return rows[0] ?? null;
  }

  async fixtures(q: Queryable, seasonId: string) {
    const { rows } = await q.query<FixtureRow>('SELECT * FROM fixtures WHERE season_id=$1 ORDER BY stage, round, slot', [seasonId]);
    return rows;
  }

  async memberIds(q: Queryable, competitionId: string) {
    const { rows } = await q.query<{ user_id: string }>('SELECT user_id FROM competition_members WHERE competition_id=$1', [competitionId]);
    return rows.map((r) => r.user_id);
  }

  /** Pushes a refresh hint to every member (payload carries no private data). */
  notifyMembers(ids: string[], competitionId: string) {
    for (const id of new Set(ids)) this.app.realtime.toUser(id, 'competition:update', { id: competitionId });
  }

  /* --------------------------------- start --------------------------------- */

  /** Freezes the participants (seeded), generates the fixtures and opens the season. */
  async start(c: Client, comp: CompetitionRow, season: SeasonRow) {
    const members = await this.memberIds(c, comp.id);
    let seeded: string[];
    if (comp.kind === 'cup') {
      // Cups are seeded by the current rating in this sport so favourites meet late; ties broken randomly.
      const { rows } = await c.query<{ user_id: string; rating: number; rd: number }>(
        'SELECT user_id, rating, rd FROM ratings WHERE sport=$1 AND user_id = ANY($2)', [comp.sport, members]);
      const score = new Map(rows.map((r) => [r.user_id, displayRating(r)]));
      seeded = shuffle(members).sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0));
    } else {
      seeded = shuffle(members);
    }
    const now = Date.now();
    await c.query(`UPDATE competition_seasons SET status='regular', participants=$2, started_at=now() WHERE id=$1`, [season.id, seeded]);
    season.status = 'regular';
    season.participants = seeded;
    if (comp.kind === 'league') {
      const rounds = roundRobin(seeded, comp.double_round);
      for (const [ri, games] of rounds.entries()) {
        for (const [slot, [h, a]] of games.entries()) {
          await this.insertFixture(c, season.id, 'regular', ri + 1, slot, h, a, new Date(now + (ri + 1) * comp.round_days * DAY));
        }
      }
    } else {
      await this.createCupRound(c, comp, season, 1, cupFirstRound(seeded));
      await this.advance(c, comp, season); // byes may complete round 1 only if every pair was a bye (not possible with ≥3), harmless
    }
  }

  private async insertFixture(c: Client, seasonId: string, stage: string, round: number, slot: number,
    home: string, away: string | null, deadline: Date) {
    await c.query(
      `INSERT INTO fixtures (season_id, stage, round, slot, home_id, away_id, deadline) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [seasonId, stage, round, slot, home, away, deadline]);
  }

  private async createCupRound(c: Client, comp: CompetitionRow, season: SeasonRow, round: number, pairs: [string, string | null][]) {
    const deadline = new Date(Date.now() + comp.round_days * DAY);
    const members = new Set(await this.memberIds(c, comp.id));
    for (const [slot, [h, a]] of pairs.entries()) {
      await this.insertFixture(c, season.id, 'cup', round, slot, h, a, deadline);
      if (!a) await c.query(
        `UPDATE fixtures SET status='walkover', winner_id=$2, decided_by='bye' WHERE season_id=$1 AND stage='cup' AND round=$3 AND slot=$4`,
        [season.id, h, round, slot]);
      else await this.walkoverIfLeft(c, season.id, 'cup', round, slot, h, a, members);
    }
  }

  /** A player who left the competition forfeits fixtures created after they left. */
  private async walkoverIfLeft(c: Client, seasonId: string, stage: string, round: number, slot: number,
    h: string, a: string, members: Set<string>) {
    const hIn = members.has(h), aIn = members.has(a);
    if (hIn && aIn) return;
    const winner = hIn ? h : aIn ? a : h; // both gone: home advances so the bracket can finish
    await c.query(
      `UPDATE fixtures SET status='walkover', winner_id=$5, decided_by='left' WHERE season_id=$1 AND stage=$2 AND round=$3 AND slot=$4`,
      [seasonId, stage, round, slot, winner]);
  }

  /* -------------------------------- results -------------------------------- */

  /** Match-finish hook: records the result on the fixture the match was played for and advances the competition. */
  async onMatchFinished(c: Client, r: MatchRow, abandoned: boolean): Promise<(() => void) | null> {
    if (r.mode !== 'league' && r.mode !== 'cup') return null;
    const { rows } = await c.query<FixtureRow>('SELECT * FROM fixtures WHERE match_id=$1', [r.id]);
    const f0 = rows[0];
    if (!f0) return null;
    const season = (await this.lockSeason(c, f0.season_id))!;
    const f = (await c.query<FixtureRow>('SELECT * FROM fixtures WHERE id=$1 FOR UPDATE', [f0.id])).rows[0]!;
    if (f.status !== 'playing' || f.match_id !== r.id) return null;
    const comp = (await this.competition(c, season.competition_id))!;
    if (abandoned) {
      // Both players went silent: nothing is decided, the fixture can be played again before its deadline.
      await c.query(`UPDATE fixtures SET status='scheduled', match_id=NULL WHERE id=$1`, [f.id]);
    } else {
      // player1 of a fixture match is always the home player.
      const hs = r.state.sides[0].score, as = r.state.sides[1].score;
      if (r.state.forfeit !== null) {
        const winner = r.state.forfeit === 0 ? f.away_id : f.home_id;
        // A forfeit before real play counts as a walkover but not as a "played" game for reward purposes.
        const early = r.state.log.length < REWARDS.minTurnsForForfeitWin;
        await c.query(`UPDATE fixtures SET status='walkover', winner_id=$2, decided_by=$5, home_score=$3, away_score=$4 WHERE id=$1`,
          [f.id, winner, hs, as, early ? 'forfeit_early' : 'forfeit']);
      } else if (f.stage === 'regular') {
        const winner = hs > as ? f.home_id : as > hs ? f.away_id : null;
        await c.query(`UPDATE fixtures SET status='done', winner_id=$2, decided_by='match', home_score=$3, away_score=$4 WHERE id=$1`,
          [f.id, winner, hs, as]);
      } else {
        const chances = (s: 0 | 1) => Object.values(r.state.sides[s].playerStats).reduce((t, p) => t + p.shots, 0);
        const better = this.betterSeed(season, f);
        const winner = knockoutWinner(f.home_id!, f.away_id!, hs, as, chances(0), chances(1), better);
        await c.query(`UPDATE fixtures SET status='done', winner_id=$2, decided_by=$5, home_score=$3, away_score=$4 WHERE id=$1`,
          [f.id, winner, hs, as, hs === as ? 'tiebreak' : 'match']);
      }
      await this.advance(c, comp, season);
    }
    const members = await this.memberIds(c, comp.id);
    return () => this.notifyMembers(members, comp.id);
  }

  /** Home is the higher seed in league playoffs; in cups the original seed order decides. */
  betterSeed(season: SeasonRow, f: FixtureRow): string {
    if (f.stage !== 'cup') return f.home_id!;
    const ih = season.participants.indexOf(f.home_id!), ia = season.participants.indexOf(f.away_id!);
    return ia !== -1 && (ih === -1 || ia < ih) ? f.away_id! : f.home_id!;
  }

  /** Settles a fixture without a match (admin decision, auto-settle, player left). */
  async settle(c: Client, f: FixtureRow, winner: string | null, decidedBy: 'admin' | 'auto' | 'left') {
    if (winner === null) {
      if (f.stage !== 'regular') throw new Error('knockout fixtures need a winner');
      await c.query(`UPDATE fixtures SET status='void', winner_id=NULL, decided_by=$2 WHERE id=$1`, [f.id, decidedBy]);
    } else {
      await c.query(`UPDATE fixtures SET status='walkover', winner_id=$2, decided_by=$3 WHERE id=$1`, [f.id, winner, decidedBy]);
    }
  }

  /**
   * Moves the season forward as far as the settled fixtures allow:
   * league regular → (playoffs →) finished, cup round n → round n+1 → finished.
   */
  async advance(c: Client, comp: CompetitionRow, season: SeasonRow): Promise<void> {
    if (season.status === 'finished' || season.status === 'registration') return;
    const all = await this.fixtures(c, season.id);
    if (comp.kind === 'league') {
      const regular = all.filter((f) => f.stage === 'regular');
      if (season.status === 'regular') {
        if (!regular.every(isSettled)) return;
        const table = computeStandings(season.participants, regular.map(toFixtureLike));
        const order = table.map((t) => t.id);
        const size = comp.playoff_size;
        if (size && order.length >= size) {
          const pairs = leaguePlayoffPairs(order, size);
          const stage = size === 2 ? 'final' : 'semi';
          const deadline = new Date(Date.now() + comp.round_days * DAY);
          const members = new Set(await this.memberIds(c, comp.id));
          for (const [slot, [h, a]] of pairs.entries()) {
            await this.insertFixture(c, season.id, stage, 1, slot, h, a, deadline);
            await this.walkoverIfLeft(c, season.id, stage, 1, slot, h, a, members);
          }
          await c.query(`UPDATE competition_seasons SET status='playoffs' WHERE id=$1`, [season.id]);
          season.status = 'playoffs';
          return this.advance(c, comp, season);
        }
        return this.finish(c, comp, season, order[0] ?? null, order[1] ?? null, regular);
      }
      // playoffs
      const semis = all.filter((f) => f.stage === 'semi');
      const final = all.find((f) => f.stage === 'final');
      if (!final) {
        if (!semis.length || !semis.every(isSettled)) return;
        const [a, b] = semis.sort((x, y) => x.slot - y.slot).map((f) => f.winner_id!);
        // The winner of the 1v4 semi hosts the final.
        await this.insertFixture(c, season.id, 'final', 2, 0, a!, b!, new Date(Date.now() + comp.round_days * DAY));
        await this.walkoverIfLeft(c, season.id, 'final', 2, 0, a!, b!, new Set(await this.memberIds(c, comp.id)));
        return this.advance(c, comp, season);
      }
      if (!isSettled(final)) return;
      const loser = final.winner_id === final.home_id ? final.away_id : final.home_id;
      return this.finish(c, comp, season, final.winner_id, loser, regular);
    }
    // cup
    const cup = all.filter((f) => f.stage === 'cup');
    const round = Math.max(...cup.map((f) => f.round));
    const current = cup.filter((f) => f.round === round).sort((x, y) => x.slot - y.slot);
    if (!current.every(isSettled)) return;
    const winners = current.map((f) => f.winner_id!);
    if (winners.length === 1) {
      const f = current[0]!;
      return this.finish(c, comp, season, f.winner_id, f.winner_id === f.home_id ? f.away_id : f.home_id, cup);
    }
    await this.createCupRound(c, comp, season, round + 1, nextCupRound(winners));
    return this.advance(c, comp, season);
  }

  /**
   * Closes the season: trophies for the top two, coins only when the field was real
   * (≥ minParticipantsForCoins players, at least half the fixtures actually played) and within the weekly cap.
   */
  private async finish(c: Client, comp: CompetitionRow, season: SeasonRow, champion: string | null, runnerUp: string | null,
    decisive: FixtureRow[]) {
    await c.query(`UPDATE competition_seasons SET status='finished', finished_at=now(), champion_id=$2, runner_up_id=$3 WHERE id=$1`,
      [season.id, champion, runnerUp]);
    season.status = 'finished';
    const n = season.participants.length;
    const contested = decisive.filter((f) => f.away_id !== null);
    const played = contested.filter((f) => f.status === 'done' || (f.status === 'walkover' && f.decided_by === 'forfeit')).length;
    const genuine = contested.length > 0 && played * 2 >= contested.length;
    const kindLabel = comp.kind === 'league' ? 'Lig' : 'Kupa';
    for (const [uid, place] of [[champion, 1], [runnerUp, 2]] as const) {
      if (!uid) continue;
      let coins = genuine ? competitionReward(n, place) : 0;
      if (coins > 0) {
        const { rows } = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM user_trophies WHERE user_id=$1 AND coins > 0 AND kind <> 'ranked_season' AND created_at > now() - interval '7 days'`, [uid]);
        if (rows[0]!.n >= COMPETITION_RULES.coinRewardsPerWeek) coins = 0;
      }
      const kind = comp.kind === 'league' ? (place === 1 ? 'league_champion' : 'league_runner_up') : (place === 1 ? 'cup_winner' : 'cup_runner_up');
      await c.query(
        `INSERT INTO user_trophies (user_id, kind, title, detail, competition_id, coins) VALUES ($1,$2,$3,$4,$5,$6)`,
        [uid, kind, comp.name, `${kindLabel} · Sezon ${season.number} · ${place === 1 ? 'Şampiyon' : 'İkinci'} · ${n} oyuncu`, comp.id, coins]);
      if (coins > 0) {
        await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [uid, coins]);
        await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,'competition_reward',$3)`,
          [uid, coins, season.id]);
      }
    }
  }

  /** A member who leaves (or is removed) mid-season gives walkovers in every fixture they still had to play. */
  async forfeitRemaining(c: Client, comp: CompetitionRow, userId: string) {
    const { rows } = await c.query<SeasonRow>(
      `SELECT * FROM competition_seasons WHERE competition_id=$1 AND status IN ('regular','playoffs') FOR UPDATE`, [comp.id]);
    const season = rows[0];
    if (!season || !season.participants.includes(userId)) return;
    const { rows: open } = await c.query<FixtureRow>(
      `SELECT * FROM fixtures WHERE season_id=$1 AND status='scheduled' AND (home_id=$2 OR away_id=$2) FOR UPDATE`, [season.id, userId]);
    for (const f of open) await this.settle(c, f, f.home_id === userId ? f.away_id : f.home_id, 'left');
    await this.advance(c, comp, season);
  }

  /* ------------------------------ auto-settle ------------------------------ */

  /**
   * Fixtures still unplayed a grace period after their deadline are settled so a season can never stall:
   * league games are void (no points for either), knockout games go to the better seed.
   */
  async autoSettle(now = new Date()) {
    const cutoff = new Date(now.getTime() - COMPETITION_RULES.autoSettleGraceHours * 3_600_000);
    const { rows } = await this.app.pool.query<{ season_id: string }>(
      `SELECT DISTINCT season_id FROM fixtures WHERE status='scheduled' AND deadline < $1`, [cutoff]);
    for (const { season_id } of rows) {
      const notify = await withTransaction(this.app.pool, async (c) => {
        const season = await this.lockSeason(c, season_id);
        if (!season || season.status === 'finished') return null;
        const comp = (await this.competition(c, season.competition_id))!;
        const { rows: due } = await c.query<FixtureRow>(
          `SELECT * FROM fixtures WHERE season_id=$1 AND status='scheduled' AND deadline < $2 FOR UPDATE`, [season_id, cutoff]);
        for (const f of due) await this.settle(c, f, f.stage === 'regular' ? null : this.betterSeed(season, f), 'auto');
        await this.advance(c, comp, season);
        return { ids: await this.memberIds(c, comp.id), id: comp.id };
      });
      if (notify) this.notifyMembers(notify.ids, notify.id);
    }
  }

  /* --------------------------------- views --------------------------------- */

  standings(season: SeasonRow, fixtures: FixtureRow[]): StandingRow[] {
    return computeStandings(season.participants, fixtures.filter((f) => f.stage === 'regular').map(toFixtureLike));
  }

  roundLabel(comp: CompetitionRow, season: SeasonRow, f: FixtureRow, cupRounds: number) {
    if (f.stage === 'regular') return `${f.round}. Hafta`;
    if (f.stage === 'semi') return 'Yarı Final';
    if (f.stage === 'final') return 'Final';
    // Cup: players left at this round = 2^(rounds - round + 1)
    return cupRoundName(2 ** (cupRounds - f.round + 1));
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export const CUP_ROUNDS = (participants: number) => Math.log2(Math.max(2, 2 ** Math.ceil(Math.log2(Math.max(2, participants)))));
