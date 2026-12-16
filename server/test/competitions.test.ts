import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { attackPlans, defensePlans, PLACEMENT_GAMES, type MatchView } from '@sports-duel/shared';
import type { Pool } from '../src/db/pool';
import { rolloverRankedSeason } from '../src/modules/rankings';
import { registerUser, setupTestApp } from './helpers';

let app: FastifyInstance;
let pool: Pool;
let base: string;
const sockets: Socket[] = [];
beforeAll(async () => {
  ({ app, pool } = await setupTestApp());
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
afterAll(async () => { for (const s of sockets) s.close(); await app.close(); await pool.end(); });

type User = Awaited<ReturnType<typeof registerUser>>;
const req = (u: User | null, method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: u?.auth, payload: payload as object });
const emblem = { shape: 'shield', primary: '#22d3ee', secondary: '#0f172a', icon: 'ball' };

async function online(u: User) {
  const s = connect(base, { path: '/socket.io', auth: { token: u.token }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  const events: { event: string; data: any }[] = [];
  s.onAny((event, data) => events.push({ event, data }));
  await new Promise<void>((res, rej) => { s.on('connect', () => res()); s.on('connect_error', rej); });
  const waitFor = async (event: string, pred: (d: any) => boolean = () => true, ms = 4000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = events.find((e) => e.event === event && pred(e.data));
      if (hit) return hit.data;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no ${event} event`);
  };
  return { s, events, waitFor };
}

function simpleMove(v: MatchView) {
  const mine = v.sides[v.me].players.filter((p) => p.slot !== 'GK');
  if (v.possession === v.me) return { plan: attackPlans(v.sport)[0]!.id, keyPlayer: mine[0]!.uid, cards: [] };
  return { plan: defensePlans(v.sport)[1]!.id, cards: [] };
}

async function createComp(owner: User, body: Record<string, unknown>) {
  const res = await req(owner, 'POST', '/api/competitions', { emblem, sport: 'football', ...body });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id as string;
}
const detail = async (u: User, id: string) => (await req(u, 'GET', `/api/competitions/${id}`)).json();

/** Challenges, accepts and plays a fixture: 'full' plays every turn, 'forfeit' plays 4 turns and the loser resigns. */
async function playFixture(fixtureId: string, challenger: User, opponent: User, how: 'full' | 'forfeit', loser?: User) {
  const ch = await req(challenger, 'POST', `/api/fixtures/${fixtureId}/challenge`);
  expect(ch.statusCode, ch.body).toBe(201);
  expect(ch.json().invite.fixture.id).toBe(fixtureId);
  const acc = await req(opponent, 'POST', `/api/invites/${ch.json().invite.id}/accept`);
  expect(acc.statusCode, acc.body).toBe(200);
  const id = acc.json().matchId as string;
  const players = [challenger, opponent];
  for (let t = 0; t < (how === 'full' ? 40 : 4); t++) {
    const first = (await req(players[0]!, 'GET', `/api/matches/${id}`)).json().match;
    if (first.status === 'finished') break;
    for (const u of players) {
      const v = (await req(u, 'GET', `/api/matches/${id}`)).json().match.view;
      expect((await req(u, 'POST', `/api/matches/${id}/action`, { turn: v.turn, action: simpleMove(v) })).statusCode).toBe(200);
    }
  }
  if (how === 'forfeit') expect((await req(loser!, 'POST', `/api/matches/${id}/forfeit`)).statusCode).toBe(200);
  return (await req(challenger, 'GET', `/api/matches/${id}`)).json().match;
}

describe('competition management', () => {
  it('validates, joins by code / public / invite, hides private leagues, enforces capacity', async () => {
    const owner = await registerUser(app);
    const [a, b, c, d] = [await registerUser(app), await registerUser(app), await registerUser(app), await registerUser(app)];
    expect((await req(owner, 'POST', '/api/competitions', { kind: 'league', name: 'X', sport: 'football', emblem, capacity: 4 })).statusCode).toBe(400);
    expect((await req(owner, 'POST', '/api/competitions', { kind: 'cup', name: 'Kupa', sport: 'football', emblem, capacity: 6 })).statusCode).toBe(400);
    expect((await req(owner, 'POST', '/api/competitions', { kind: 'league', name: 'Lig', sport: 'football', emblem, capacity: 4, playoffSize: 4 })).statusCode).toBe(400);
    const id = await createComp(owner, { kind: 'league', name: 'Cuma Ligi', capacity: 4 });

    // private: outsiders get 404 and no join code; members see the code
    expect((await req(a, 'GET', `/api/competitions/${id}`)).statusCode).toBe(404);
    expect((await req(a, 'POST', `/api/competitions/${id}/join`)).statusCode).toBe(403);
    const code = (await detail(owner, id)).competition.joinCode as string;
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    expect((await req(a, 'POST', '/api/competitions/join', { code: code.toLowerCase() })).statusCode).toBe(200);
    expect((await req(a, 'POST', '/api/competitions/join', { code })).statusCode).toBe(409); // already member

    // only admins invite; invitee sees it in their list and can view the league
    expect((await req(a, 'POST', `/api/competitions/${id}/invites`, { userId: b.user.id })).statusCode).toBe(403);
    const bo = await online(b);
    expect((await req(owner, 'POST', `/api/competitions/${id}/invites`, { userId: b.user.id })).statusCode).toBe(201);
    expect((await req(owner, 'POST', `/api/competitions/${id}/invites`, { userId: b.user.id })).statusCode).toBe(409);
    await bo.waitFor('competition:invite', (p) => p.competitionId === id);
    const list = (await req(b, 'GET', '/api/competitions')).json();
    expect(list.invites[0].competition.name).toBe('Cuma Ligi');
    expect((await detail(b, id)).myInvite).not.toBeNull();
    expect((await req(b, 'POST', `/api/competition-invites/${list.invites[0].id}/accept`)).statusCode).toBe(200);

    // owner promotes a to admin; admin can now invite
    expect((await req(a, 'PUT', `/api/competitions/${id}/members/${b.user.id}/role`, { role: 'admin' })).statusCode).toBe(403);
    expect((await req(owner, 'PUT', `/api/competitions/${id}/members/${a.user.id}/role`, { role: 'admin' })).statusCode).toBe(200);
    expect((await req(owner, 'PATCH', `/api/competitions/${id}`, { isPublic: true })).statusCode).toBe(200);

    // public now: listed for outsiders, join directly; capacity 4 stops the 5th
    const pub = (await req(c, 'GET', '/api/competitions?sport=football')).json().public;
    expect(pub.some((x: any) => x.id === id)).toBe(true);
    expect((await req(c, 'POST', `/api/competitions/${id}/join`)).statusCode).toBe(200);
    const full = await req(d, 'POST', `/api/competitions/${id}/join`);
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toBe('full');

    // owner cannot leave; members can; admins can't kick admins
    expect((await req(owner, 'POST', `/api/competitions/${id}/leave`)).statusCode).toBe(409);
    expect((await req(c, 'POST', `/api/competitions/${id}/leave`)).statusCode).toBe(200);
    expect((await detail(owner, id)).members).toHaveLength(3);
    // archive (no season running)
    expect((await req(a, 'DELETE', `/api/competitions/${id}`)).statusCode).toBe(403);
    expect((await req(owner, 'DELETE', `/api/competitions/${id}`)).statusCode).toBe(200);
    expect((await req(owner, 'GET', `/api/competitions/${id}`)).statusCode).toBe(404);
  });

  it('limits how many competitions one player runs', async () => {
    const owner = await registerUser(app);
    for (let i = 0; i < 5; i++) await createComp(owner, { kind: 'league', name: `Lig ${i}`, capacity: 4 });
    const res = await req(owner, 'POST', '/api/competitions', { kind: 'league', name: 'Lig 6', sport: 'football', emblem, capacity: 4 });
    expect(res.statusCode).toBe(409);
  });
});

describe('league season', () => {
  it('fixtures → played/forfeit/admin results → standings → final → champion rewards', async () => {
    const users = [await registerUser(app), await registerUser(app), await registerUser(app), await registerUser(app)];
    const [owner] = users;
    const id = await createComp(owner!, { kind: 'league', name: 'Pazar Ligi', capacity: 4, playoffSize: 2, roundDays: 1 });
    const code = (await detail(owner!, id)).competition.joinCode;
    for (const u of users.slice(1, 3)) expect((await req(u, 'POST', '/api/competitions/join', { code })).statusCode).toBe(200);
    // non-admin cannot start; 3 players are not enough for a 2-player playoff? (3 > 2, allowed) — add the 4th anyway
    expect((await req(users[1]!, 'POST', `/api/competitions/${id}/start`)).statusCode).toBe(403);
    expect((await req(users[3]!, 'POST', '/api/competitions/join', { code })).statusCode).toBe(200);
    const conns = await Promise.all(users.map(online));
    expect((await req(owner!, 'POST', `/api/competitions/${id}/start`)).statusCode).toBe(200);
    await conns[1]!.waitFor('competition:update', (p) => p.id === id);
    // late joiners wait for the next season
    const late = await registerUser(app);
    expect((await req(late, 'POST', '/api/competitions/join', { code })).statusCode).toBe(409);

    let d = await detail(owner!, id);
    expect(d.season.status).toBe('regular');
    expect(d.season.fixtures).toHaveLength(6); // 4 players single round robin
    expect(new Set(d.season.fixtures.map((f: any) => f.round))).toEqual(new Set([1, 2, 3]));
    expect(d.season.standings).toHaveLength(4);
    const byId = new Map(users.map((u) => [u.user.id, u]));
    const fx = d.season.fixtures as any[];

    // 1) a fully played match
    const f1 = fx[0];
    const home1 = byId.get(f1.home.id)!, away1 = byId.get(f1.away.id)!;
    // outsiders cannot challenge
    expect((await req(late, 'POST', `/api/fixtures/${f1.id}/challenge`)).statusCode).toBe(403);
    const m1 = await playFixture(f1.id, away1, home1, 'full');
    expect(m1.mode).toBe('league');
    expect(m1.view.me).toBe(1); // challenger was the away player → player 2
    expect(m1.rewards.coins).toBe(0); // league games pay no coins…
    expect(m1.ratingChange).toBeNull(); // …and are unrated
    d = await detail(owner!, id);
    const r1 = d.season.fixtures.find((f: any) => f.id === f1.id);
    expect(r1.status).toBe('done');
    expect([r1.homeScore, r1.awayScore]).toEqual([m1.view.sides[0].score, m1.view.sides[1].score]);
    expect(d.season.standings.reduce((t: number, s: any) => t + s.played, 0)).toBe(2);
    expect((await req(home1, 'POST', `/api/fixtures/${f1.id}/challenge`)).statusCode).toBe(409); // already played

    // 2) two fixtures decided by a resignation after real play
    for (const f of fx.slice(1, 3)) {
      const h = byId.get(f.home.id)!, a = byId.get(f.away.id)!;
      await playFixture(f.id, h, a, 'forfeit', a);
    }
    d = await detail(owner!, id);
    for (const f of fx.slice(1, 3)) {
      const now = d.season.fixtures.find((x: any) => x.id === f.id);
      expect(now).toMatchObject({ status: 'walkover', decidedBy: 'forfeit', winnerId: f.home.id });
    }

    // 3) the rest: admin decides after the deadline (not before)
    const rest = fx.slice(3);
    expect((await req(owner!, 'POST', `/api/fixtures/${rest[0].id}/settle`, { winnerId: rest[0].home.id })).statusCode).toBe(409);
    await pool.query(`UPDATE fixtures SET deadline = now() - interval '1 hour' WHERE id = ANY($1)`, [rest.map((f: any) => f.id)]);
    expect((await req(users[1]!, 'POST', `/api/fixtures/${rest[0].id}/settle`, { winnerId: rest[0].home.id })).statusCode).toBe(403);
    expect((await req(owner!, 'POST', `/api/fixtures/${rest[0].id}/settle`, { winnerId: late.user.id })).statusCode).toBe(422);
    expect((await req(owner!, 'POST', `/api/fixtures/${rest[0].id}/settle`, { winnerId: rest[0].home.id })).statusCode).toBe(200);
    expect((await req(owner!, 'POST', `/api/fixtures/${rest[1].id}/settle`, { winnerId: null })).statusCode).toBe(200); // void
    expect((await req(owner!, 'POST', `/api/fixtures/${rest[2].id}/settle`, { winnerId: rest[2].away.id })).statusCode).toBe(200);

    // regular season over → final between the top two, higher seed at home
    d = await detail(owner!, id);
    expect(d.season.status).toBe('playoffs');
    const final = d.season.fixtures.find((f: any) => f.stage === 'final');
    expect(final.label).toBe('Final');
    expect([final.home.id, final.away.id]).toEqual([d.season.standings[0].id, d.season.standings[1].id]);
    const walletsBefore = await pool.query('SELECT user_id, coins FROM wallets WHERE user_id = ANY($1)', [[final.home.id, final.away.id]]);

    const fh = byId.get(final.home.id)!, fa = byId.get(final.away.id)!;
    await playFixture(final.id, fh, fa, 'forfeit', fa);
    d = await detail(owner!, id);
    expect(d.season.status).toBe('finished');
    expect(d.season.champion.id).toBe(fh.user.id);
    expect(d.season.runnerUp.id).toBe(fa.user.id);
    expect(d.history[0]).toMatchObject({ number: 1, champion: { id: fh.user.id } });

    // 4 players, 3 of 6 regular games played → rewards paid: champion 150, runner-up 75
    const after = await pool.query('SELECT user_id, coins FROM wallets WHERE user_id = ANY($1)', [[fh.user.id, fa.user.id]]);
    const delta = (uid: string) => after.rows.find((r) => r.user_id === uid)!.coins - walletsBefore.rows.find((r) => r.user_id === uid)!.coins;
    expect(delta(fh.user.id)).toBe(150);
    expect(delta(fa.user.id)).toBe(75);
    const trophies = (await req(late, 'GET', `/api/players/${fh.user.username}`)).json().trophies;
    expect(trophies[0]).toMatchObject({ kind: 'league_champion', title: 'Pazar Ligi' });

    // a new season can be opened; it starts in registration with the same members
    expect((await req(owner!, 'POST', `/api/competitions/${id}/seasons`)).statusCode).toBe(200);
    expect((await req(owner!, 'POST', `/api/competitions/${id}/seasons`)).statusCode).toBe(409);
    d = await detail(owner!, id);
    expect(d.season).toMatchObject({ number: 2, status: 'registration' });
    expect((await req(late, 'POST', '/api/competitions/join', { code })).json().error).toBe('full'); // still 4/4 members
  }, 60000);

  it('a player who leaves mid-season gives walkovers in their remaining games', async () => {
    const users = [await registerUser(app), await registerUser(app), await registerUser(app)];
    const id = await createComp(users[0]!, { kind: 'league', name: 'Kısa Lig', capacity: 4 });
    const code = (await detail(users[0]!, id)).competition.joinCode;
    for (const u of users.slice(1)) await req(u, 'POST', '/api/competitions/join', { code });
    expect((await req(users[0]!, 'POST', `/api/competitions/${id}/start`)).statusCode).toBe(200);
    expect((await req(users[2]!, 'POST', `/api/competitions/${id}/leave`)).statusCode).toBe(200);
    const d = await detail(users[0]!, id);
    const theirs = d.season.fixtures.filter((f: any) => f.home.id === users[2]!.user.id || f.away.id === users[2]!.user.id);
    expect(theirs).toHaveLength(2);
    for (const f of theirs) expect(f).toMatchObject({ status: 'walkover', decidedBy: 'left' });
    expect(d.season.standings.find((s: any) => s.id === users[2]!.user.id).left).toBe(true);
    // 3 players → no coins at the end; finish the last game via auto-settle (void) and check the season closes
    await pool.query(`UPDATE fixtures SET deadline = now() - interval '2 days' WHERE status='scheduled'`);
    await app.competitions.autoSettle();
    const end = await detail(users[0]!, id);
    expect(end.season.status).toBe('finished');
    expect(end.season.fixtures.find((f: any) => f.decidedBy === 'auto').status).toBe('void');
  });
});

describe('cup', () => {
  it('seeds by rating, gives byes to top seeds, auto-settles to the better seed', async () => {
    const users = [await registerUser(app), await registerUser(app), await registerUser(app)];
    // users[2] is the strongest by rating → seed 1 → bye
    await pool.query(`INSERT INTO ratings (user_id, sport, rating, rd, games) VALUES ($1,'football',1800,60,10), ($2,'football',1600,60,10)`,
      [users[2]!.user.id, users[1]!.user.id]);
    const id = await createComp(users[0]!, { kind: 'cup', name: 'Kış Kupası', capacity: 4, roundDays: 1 });
    const code = (await detail(users[0]!, id)).competition.joinCode;
    for (const u of users.slice(1)) await req(u, 'POST', '/api/competitions/join', { code });
    expect((await req(users[0]!, 'POST', `/api/competitions/${id}/start`)).statusCode).toBe(200);
    let d = await detail(users[0]!, id);
    expect(d.season.participants.map((p: any) => p.id)).toEqual([users[2]!.user.id, users[1]!.user.id, users[0]!.user.id]);
    expect(d.season.standings).toEqual([]);
    const r1 = d.season.fixtures.filter((f: any) => f.round === 1);
    expect(r1).toHaveLength(2);
    expect(r1.find((f: any) => f.away === null)).toMatchObject({ status: 'walkover', decidedBy: 'bye', winnerId: users[2]!.user.id, label: 'Yarı Final' });
    const semi = r1.find((f: any) => f.away !== null);
    expect([semi.home.id, semi.away.id]).toEqual([users[1]!.user.id, users[0]!.user.id]); // seed 2 hosts seed 3
    expect(semi.canChallenge).toBe(true);

    // nobody plays: after deadline + grace the better seed advances, then the final is created
    await pool.query(`UPDATE fixtures SET deadline = now() - interval '25 hours' WHERE id=$1`, [semi.id]);
    await app.competitions.autoSettle();
    d = await detail(users[0]!, id);
    const final = d.season.fixtures.find((f: any) => f.round === 2);
    expect(final).toMatchObject({ label: 'Final', status: 'scheduled' });
    expect(new Set([final.home.id, final.away.id])).toEqual(new Set([users[2]!.user.id, users[1]!.user.id]));
    await pool.query(`UPDATE fixtures SET deadline = now() - interval '25 hours' WHERE id=$1`, [final.id]);
    await app.competitions.autoSettle();
    d = await detail(users[0]!, id);
    expect(d.season.status).toBe('finished');
    expect(d.season.champion.id).toBe(users[2]!.user.id); // seed 1
    const t = await pool.query(`SELECT kind, coins FROM user_trophies WHERE user_id=$1`, [users[2]!.user.id]);
    expect(t.rows).toEqual([{ kind: 'cup_winner', coins: 0 }]); // 3 players and no games played → trophy only
  });
});

describe('ranked seasons & rankings', () => {
  it('rankings list placed players; rollover archives, pays, soft-resets and opens the next season', async () => {
    const [p1, p2, p3, p4] = [await registerUser(app), await registerUser(app), await registerUser(app), await registerUser(app)];
    await pool.query('DELETE FROM ratings'); // isolate from other tests
    await pool.query(
      `INSERT INTO ratings (user_id, sport, rating, rd, games, wins) VALUES
        ($1,'basketball',2100,50,20,15), ($2,'basketball',1700,60,12,8), ($3,'basketball',1500,80,6,3), ($4,'basketball',1900,60,${PLACEMENT_GAMES - 1},4)`,
      [p1.user.id, p2.user.id, p3.user.id, p4.user.id]);
    const r = (await req(p4, 'GET', '/api/rankings?sport=basketball')).json();
    expect(r.season.name).toMatch(/^Sezon \d+$/);
    expect(r.entries.map((e: any) => e.user.id)).toEqual([p1.user.id, p2.user.id, p3.user.id]); // p4 still in placement
    expect(r.entries[0]).toMatchObject({ rank: 1, tier: 'champion', display: 2100 - 100 + 350 });
    expect(r.me).toBeNull();
    expect(r.placement).toEqual({ games: PLACEMENT_GAMES - 1, needed: PLACEMENT_GAMES });

    // friends scope only shows friends + me
    await req(p3, 'POST', '/api/friends/request', { username: p2.user.username });
    await req(p2, 'POST', `/api/friends/${p3.user.id}/accept`);
    const fr = (await req(p3, 'GET', '/api/rankings?sport=basketball&scope=friends')).json();
    expect(fr.entries.map((e: any) => e.user.id)).toEqual([p2.user.id, p3.user.id]);
    expect(fr.me).toMatchObject({ rank: 2 });

    const before = await pool.query('SELECT user_id, coins FROM wallets WHERE user_id = ANY($1)', [[p1.user.id, p2.user.id, p3.user.id, p4.user.id]]);
    expect(await rolloverRankedSeason(app)).toBeNull(); // not due yet
    const out = await rolloverRankedSeason(app, { force: true });
    expect(out!.next.id).toBe(out!.closed.id + 1);
    const after = await pool.query('SELECT user_id, coins FROM wallets WHERE user_id = ANY($1)', [[p1.user.id, p2.user.id, p3.user.id, p4.user.id]]);
    const delta = (u: User) => after.rows.find((x) => x.user_id === u.user.id)!.coins - before.rows.find((x) => x.user_id === u.user.id)!.coins;
    expect(delta(p1)).toBe(500 + 300); // champion tier + 1st place
    expect(delta(p2)).toBe(400 + 200); // display 1700−120+350 = 1930 → diamond, 2nd place
    expect(delta(p3)).toBe(300 + 100); // 1690 → platinum, 3rd place
    expect(delta(p4)).toBe(0); // unplaced players get nothing
    const res = (await pool.query('SELECT user_id, rank, tier FROM ranked_season_results WHERE season_id=$1 ORDER BY rank', [out!.closed.id])).rows;
    expect(res.map((x) => x.user_id)).toEqual([p1.user.id, p2.user.id, p3.user.id]);

    // soft reset: halfway to 1500, rd ≥ 200, placement restarts
    const rt = (await pool.query(`SELECT user_id, rating, rd, games FROM ratings WHERE user_id=$1`, [p1.user.id])).rows[0];
    expect(rt).toMatchObject({ rating: 1800, rd: 200, games: 0 });
    const hist = (await req(p1, 'GET', '/api/rankings/history?sport=basketball')).json();
    expect(hist.seasons[0].podium.map((x: any) => x.user.username)).toEqual([p1.user.username, p2.user.username, p3.user.username]);
    const prof = (await req(p2, 'GET', `/api/players/${p1.user.username}`)).json();
    expect(prof.trophies.some((t: any) => t.kind === 'ranked_season')).toBe(true);
    expect(prof.seasons[0]).toMatchObject({ rank: 1, sport: 'basketball' });
    expect((await req(p1, 'GET', '/api/rankings?sport=basketball')).json().entries).toEqual([]); // fresh season
  });

  it('public profiles show online matches and relation, but no bot games or presence to strangers', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await req(a, 'POST', '/api/matches', { sport: 'basketball', level: 'easy' });
    const active = (await req(a, 'GET', '/api/matches/active')).json().match;
    await req(a, 'POST', `/api/matches/${active.id}/forfeit`);
    const p = (await req(b, 'GET', `/api/players/${a.user.username.toUpperCase()}`)).json();
    expect(p).toMatchObject({ relation: 'none', online: null, recent: [], stats: { played: 0 } });
    expect(JSON.stringify(p)).not.toContain('coins');
    expect((await req(b, 'GET', '/api/players/nobody_here_zz')).statusCode).toBe(404);
    expect((await req(a, 'GET', `/api/players/${a.user.username}`)).json().relation).toBe('self');
  });
});
