/**
 * Pure competition logic (leagues & cups): fixtures, standings, playoffs, brackets, rewards.
 * The server persists the results; everything here is deterministic and unit-tested.
 */
export type CompetitionKind = 'league' | 'cup';

export const COMPETITION_RULES = {
  minPlayers: 3,
  capacities: [4, 6, 8, 10, 12, 16] as const,
  cupCapacities: [4, 8, 16] as const,
  playoffSizes: [0, 2, 4] as const,
  roundDays: [1, 2, 3, 5, 7] as const,
  points: { win: 3, draw: 1, loss: 0 },
  /** After a round's deadline plus this grace, unplayed fixtures are settled automatically. */
  autoSettleGraceHours: 24,
  /** Coin rewards need a real field: at least this many participants. */
  minParticipantsForCoins: 4,
  /** A player is paid coins by at most this many competitions per 7 days (trophies are always awarded). */
  coinRewardsPerWeek: 2,
};

export interface FixtureLike {
  home: string; away: string | null;
  status: 'scheduled' | 'playing' | 'done' | 'walkover' | 'void';
  homeScore: number | null; awayScore: number | null;
  winner: string | null;
  stage: string;
}

/** Circle-method round robin. Returns rounds of [home, away]; with an odd count one player rests each round. */
export function roundRobin(ids: string[], double = false): [string, string][][] {
  const players: (string | null)[] = [...ids];
  if (players.length % 2) players.push(null);
  const n = players.length;
  const rounds: [string, string][][] = [];
  const rot = players.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const line = [players[0]!, ...rot];
    const games: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = line[i], b = line[n - 1 - i];
      if (a && b) games.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(games);
    rot.unshift(rot.pop()!);
  }
  if (double) return [...rounds, ...rounds.map((g) => g.map(([h, a]) => [a, h] as [string, string]))];
  return rounds;
}

export interface StandingRow {
  id: string; played: number; won: number; drawn: number; lost: number;
  scoreFor: number; scoreAgainst: number; diff: number; points: number; form: ('W' | 'D' | 'L')[];
}

/**
 * Table from regular-season fixtures. Tie-breakers: points → score difference → scored → wins → head-to-head points → id.
 * Walkovers count as 3-0 wins; a double walkover ('void') counts as a loss for both with no score.
 */
export function computeStandings(ids: string[], fixtures: FixtureLike[]): StandingRow[] {
  const rows = new Map(ids.map((id) => [id, { id, played: 0, won: 0, drawn: 0, lost: 0, scoreFor: 0, scoreAgainst: 0, diff: 0, points: 0, form: [] as StandingRow['form'] }]));
  const P = COMPETITION_RULES.points;
  const h2h = new Map<string, number>();
  const add = (id: string, res: 'W' | 'D' | 'L', f: number, a: number, opp: string | null) => {
    const r = rows.get(id);
    if (!r) return;
    r.played++; r.scoreFor += f; r.scoreAgainst += a;
    if (res === 'W') { r.won++; r.points += P.win; } else if (res === 'D') { r.drawn++; r.points += P.draw; } else r.lost++;
    r.form.push(res);
    if (opp) h2h.set(`${id}>${opp}`, (h2h.get(`${id}>${opp}`) ?? 0) + (res === 'W' ? P.win : res === 'D' ? P.draw : 0));
  };
  for (const f of fixtures) {
    if (f.stage !== 'regular' || !f.away) continue;
    if (f.status === 'void') { add(f.home, 'L', 0, 0, null); add(f.away, 'L', 0, 0, null); continue; }
    if (f.status === 'walkover') {
      const loser = f.winner === f.home ? f.away : f.home;
      add(f.winner!, 'W', 3, 0, loser); add(loser, 'L', 0, 3, f.winner);
      continue;
    }
    if (f.status !== 'done' || f.homeScore === null || f.awayScore === null) continue;
    const hs = f.homeScore, as = f.awayScore;
    add(f.home, hs > as ? 'W' : hs === as ? 'D' : 'L', hs, as, f.away);
    add(f.away, as > hs ? 'W' : hs === as ? 'D' : 'L', as, hs, f.home);
  }
  const list = [...rows.values()].map((r) => ({ ...r, diff: r.scoreFor - r.scoreAgainst, form: r.form.slice(-5) }));
  return list.sort((a, b) =>
    b.points - a.points || b.diff - a.diff || b.scoreFor - a.scoreFor || b.won - a.won
    || (h2h.get(`${b.id}>${a.id}`) ?? 0) - (h2h.get(`${a.id}>${b.id}`) ?? 0) || a.id.localeCompare(b.id));
}

/** League playoffs from the final table: 2 → final 1v2; 4 → semis 1v4, 2v3 (higher seed at home). */
export function leaguePlayoffPairs(ranked: string[], size: number): [string, string][] {
  if (size === 2 && ranked.length >= 2) return [[ranked[0]!, ranked[1]!]];
  if (size === 4 && ranked.length >= 4) return [[ranked[0]!, ranked[3]!], [ranked[1]!, ranked[2]!]];
  return [];
}

export const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

/** Standard bracket order so seeds 1 and 2 can only meet in the final (1,8,4,5,2,7,3,6 for 8). */
export function bracketOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order;
}

/** First cup round from seeded players (index 0 = seed 1). Missing opponents are byes (null). */
export function cupFirstRound(seeded: string[]): [string, string | null][] {
  const size = nextPow2(seeded.length);
  const order = bracketOrder(size);
  const pairs: [string, string | null][] = [];
  for (let i = 0; i < size; i += 2) {
    const a = seeded[order[i]! - 1] ?? null;
    const b = seeded[order[i + 1]! - 1] ?? null;
    if (a) pairs.push([a, b]);
    else if (b) pairs.push([b, null]);
  }
  return pairs;
}

/** Pairs the winners of a finished round in bracket order: (w0,w1), (w2,w3)… */
export function nextCupRound(winners: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < winners.length; i += 2) out.push([winners[i]!, winners[i + 1]!]);
  return out;
}

export const cupRoundName = (playersLeft: number) =>
  playersLeft <= 2 ? 'Final' : playersLeft <= 4 ? 'Yarı Final' : playersLeft <= 8 ? 'Çeyrek Final' : `Son ${playersLeft}`;

/**
 * Knockout games need a winner. If the match is drawn: more chances created, then the better seed advances.
 * (Shown to players before the match.)
 */
export function knockoutWinner(home: string, away: string, homeScore: number, awayScore: number,
  homeChances: number, awayChances: number, betterSeed: string): string {
  if (homeScore !== awayScore) return homeScore > awayScore ? home : away;
  if (homeChances !== awayChances) return homeChances > awayChances ? home : away;
  return betterSeed;
}

/** Coins for the top two; scales with field size. */
export function competitionReward(participants: number, place: 1 | 2): number {
  if (participants < COMPETITION_RULES.minParticipantsForCoins) return 0;
  const champion = Math.min(400, 50 + participants * 25);
  return place === 1 ? champion : Math.round(champion / 2);
}

/* ------------------------------- emblems -------------------------------- */

export const EMBLEM_SHAPES = ['shield', 'circle', 'hexagon', 'diamond', 'star'] as const;
export const EMBLEM_ICONS = ['ball', 'hoop', 'crown', 'bolt', 'flame', 'wing', 'star', 'none'] as const;
export interface Emblem { shape: (typeof EMBLEM_SHAPES)[number]; primary: string; secondary: string; icon: (typeof EMBLEM_ICONS)[number] }
export const DEFAULT_EMBLEM: Emblem = { shape: 'shield', primary: '#22d3ee', secondary: '#0f172a', icon: 'ball' };

/* ---------------------------- ranked seasons ---------------------------- */

export const RANKED_SEASON = {
  lengthDays: 28,
  /** Ratings move halfway back to 1500 at a new season, uncertainty grows, placement restarts. */
  softResetShare: 0.5,
  resetRd: 200,
  rewardsByTier: { bronze: 50, silver: 100, gold: 200, platinum: 300, diamond: 400, champion: 500 } as Record<string, number>,
  topThreeBonus: [300, 200, 100],
};
