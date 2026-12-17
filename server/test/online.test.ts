import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { attackPlans, defensePlans, type MatchView } from '@sports-duel/shared';
import type { Pool } from '../src/db/pool';
import { pairQueue, rankedWindow } from '../src/modules/matchmaking';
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
const req = (u: User | null, method: 'GET' | 'POST' | 'DELETE' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: u?.auth, payload: payload as object });

/** Connects a socket and records every pushed event. */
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

async function befriend(a: User, b: User) {
  expect((await req(a, 'POST', '/api/friends/request', { username: b.user.username })).statusCode).toBe(201);
  expect((await req(b, 'POST', `/api/friends/${a.user.id}/accept`)).statusCode).toBe(200);
}

function simpleMove(v: MatchView) {
  const attacking = v.possession === v.me;
  const mine = v.sides[v.me].players.filter((p) => p.slot !== 'GK');
  if (attacking) return { plan: attackPlans(v.sport)[0]!.id, keyPlayer: mine[0]!.uid, cards: [] };
  return { plan: defensePlans(v.sport)[1]!.id, cards: [] };
}

describe('sessions', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const u = await registerUser(app);
    expect(u.refresh).toBeTruthy();
    const r1 = await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { sd_refresh: u.refresh } });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().token).toBeTruthy();
    const next = r1.cookies.find((c) => c.name === 'sd_refresh')!;
    expect(next.httpOnly).toBe(true);
    expect(next.path).toBe('/api/auth');
    // replaying the old token = theft signal → whole family revoked, even the fresh token
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { sd_refresh: u.refresh } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { sd_refresh: next.value } })).statusCode).toBe(401);
  });

  it('logout revokes the session', async () => {
    const u = await registerUser(app);
    await app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { sd_refresh: u.refresh } });
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { sd_refresh: u.refresh } })).statusCode).toBe(401);
  });

  it('rejects sockets without a valid token', async () => {
    const s = connect(base, { path: '/socket.io', auth: { token: 'nope' }, transports: ['websocket'], forceNew: true });
    sockets.push(s);
    const err = await new Promise<Error>((res) => s.on('connect_error', res));
    expect(err.message).toBe('unauthorized');
  });
});

describe('friends & presence', () => {
  it('request → accept → list with online status → remove', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const bo = await online(b);
    const search = await req(a, 'GET', `/api/users/search?q=${b.user.username.slice(0, 8)}`);
    expect(search.json().users.some((x: any) => x.id === b.user.id && x.relation === 'none')).toBe(true);
    expect((await req(a, 'POST', '/api/friends/request', { username: b.user.username })).json().status).toBe('pending');
    await bo.waitFor('friends:changed');
    expect((await req(a, 'POST', '/api/friends/request', { username: b.user.username })).statusCode).toBe(409);
    expect((await req(b, 'GET', '/api/friends')).json().incoming[0].id).toBe(a.user.id);
    // a cannot accept their own request
    expect((await req(a, 'POST', `/api/friends/${b.user.id}/accept`)).statusCode).toBe(404);
    expect((await req(b, 'POST', `/api/friends/${a.user.id}/accept`)).statusCode).toBe(200);
    const list = (await req(a, 'GET', '/api/friends')).json();
    expect(list.friends).toHaveLength(1);
    expect(list.friends[0]).toMatchObject({ id: b.user.id, online: true, inMatch: false });

    const ao = await online(a);
    await bo.waitFor('presence', (d) => d.userId === a.user.id && d.online === true);
    ao.s.close();
    await bo.waitFor('presence', (d) => d.userId === a.user.id && d.online === false, 8000);

    expect((await req(a, 'DELETE', `/api/friends/${b.user.id}`)).statusCode).toBe(200);
    expect((await req(b, 'GET', '/api/friends')).json().friends).toHaveLength(0);
  }, 15000);

  it('mutual requests become a friendship', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await req(a, 'POST', '/api/friends/request', { username: b.user.username });
    expect((await req(b, 'POST', '/api/friends/request', { username: a.user.username })).json().status).toBe('accepted');
  });
});

describe('friendly invites and PvP play', () => {
  it('only friends who are online can be invited; accepting starts a match for both', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const stranger = await registerUser(app);
    expect((await req(a, 'POST', '/api/invites', { userId: stranger.user.id, sport: 'football' })).statusCode).toBe(403);
    await befriend(a, b);
    expect((await req(a, 'POST', '/api/invites', { userId: b.user.id, sport: 'football' })).statusCode).toBe(409); // b offline

    const ao = await online(a);
    const bo = await online(b);
    const inv = await req(a, 'POST', '/api/invites', { userId: b.user.id, sport: 'football' });
    expect(inv.statusCode).toBe(201);
    const pushed = await bo.waitFor('invite');
    expect(pushed.invite.from.username).toBe(a.user.username);
    // a third party cannot accept it
    expect((await req(stranger, 'POST', `/api/invites/${pushed.invite.id}/accept`)).statusCode).toBe(404);
    const acc = await req(b, 'POST', `/api/invites/${pushed.invite.id}/accept`);
    expect(acc.statusCode).toBe(200);
    const matchId = acc.json().matchId;
    const foundA = await ao.waitFor('match:found');
    await bo.waitFor('match:found');
    expect(foundA.match.id).toBe(matchId);
    expect(foundA.match.mode).toBe('friendly');
    expect(foundA.match.view.me).toBe(0);
    expect(JSON.stringify(foundA.match)).not.toContain('"rng"');

    // one running match per user: neither can start a bot match now
    expect((await req(b, 'POST', '/api/matches', { sport: 'basketball', level: 'easy' })).statusCode).toBe(409);

    // --- play the whole match ---
    let turnsPlayed = 0;
    for (let guard = 0; guard < 40; guard++) {
      const va = (await req(a, 'GET', `/api/matches/${matchId}`)).json().match;
      if (va.status === 'finished') break;
      const vb = (await req(b, 'GET', `/api/matches/${matchId}`)).json().match;
      expect(vb.view.me).toBe(1);
      expect(vb.view.turn).toBe(va.view.turn);
      // first move: turn stays, opponent sees "submitted" but not the move
      const r1 = await req(a, 'POST', `/api/matches/${matchId}/action`, { turn: va.view.turn, action: simpleMove(va.view) });
      expect(r1.statusCode).toBe(200);
      expect(r1.json().match.view.turn).toBe(va.view.turn);
      expect((await req(a, 'POST', `/api/matches/${matchId}/action`, { turn: va.view.turn, action: simpleMove(va.view) })).statusCode).toBe(409);
      const vbNow = (await req(b, 'GET', `/api/matches/${matchId}`)).json().match;
      expect(vbNow.view.submitted).toEqual([true, false]);
      expect(JSON.stringify(vbNow)).not.toContain('"pending"');
      // second move resolves the turn; a gets a push with the result
      const before = ao.events.filter((e) => e.event === 'match:update').length;
      const r2 = await req(b, 'POST', `/api/matches/${matchId}/action`, { turn: vb.view.turn, action: simpleMove(vb.view) });
      expect(r2.statusCode).toBe(200);
      turnsPlayed++;
      expect(r2.json().match.view.log.length).toBe(turnsPlayed);
      await ao.waitFor('match:update', () => ao.events.filter((e) => e.event === 'match:update').length > before);
    }
    expect(turnsPlayed).toBe(12);
    const endA = (await req(a, 'GET', `/api/matches/${matchId}`)).json().match;
    const endB = (await req(b, 'GET', `/api/matches/${matchId}`)).json().match;
    expect(endA.status).toBe('finished');
    expect(endA.rewards.coins).toBe(0); // friendly: no coin farming between friends
    expect(endB.rewards.coins).toBe(0);
    expect(endA.ratingChange).toBeNull();
    const hist = (await req(b, 'GET', '/api/matches')).json().matches[0];
    expect(hist).toMatchObject({ id: matchId, mode: 'friendly', opponent: a.user.username });
    // both free again
    expect((await req(b, 'GET', '/api/matches/active')).json().match).toBeNull();
  }, 30000);
});

describe('matchmaking', () => {
  it('pairs by rating window that widens with waiting time', () => {
    const t = Date.now();
    const row = (id: string, rating: number, waited: number, mode: 'quick' | 'ranked' = 'ranked') =>
      ({ user_id: id, sport: 'football' as const, mode, rating, enqueued_at: new Date(t - waited * 1000) });
    expect(pairQueue([row('a', 1500, 0), row('b', 1900, 0)], t)).toHaveLength(0);
    expect(pairQueue([row('a', 1500, 20), row('b', 1900, 0)], t)).toHaveLength(1);
    expect(rankedWindow(0)).toBe(150);
    expect(rankedWindow(1000)).toBe(700);
    // closest rating wins
    const p = pairQueue([row('a', 1500, 5), row('far', 1640, 1), row('near', 1520, 1)], t);
    expect(p[0]!.map((x) => x.user_id).sort()).toEqual(['a', 'near']);
    // quick ignores rating, modes never mix
    expect(pairQueue([row('a', 1000, 0, 'quick'), row('b', 2500, 0, 'quick')], t)).toHaveLength(1);
    expect(pairQueue([row('a', 1500, 0, 'quick'), row('b', 1500, 0)], t)).toHaveLength(0);
  });

  it('ranked: two queued players are matched, forfeit updates Glicko-2 ratings', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const ao = await online(a);
    const bo = await online(b);
    const j1 = await req(a, 'POST', '/api/matchmaking/join', { sport: 'basketball', mode: 'ranked' });
    expect(j1.json().status).toBe('queued');
    expect((await req(a, 'GET', '/api/matchmaking/status')).json()).toMatchObject({ queued: true, mode: 'ranked', waiting: 1 });
    const j2 = await req(b, 'POST', '/api/matchmaking/join', { sport: 'basketball', mode: 'ranked' });
    expect(j2.json().status).toBe('matched');
    const id = j2.json().matchId;
    expect((await ao.waitFor('match:found')).match.id).toBe(id);
    await bo.waitFor('match:found');
    expect((await req(a, 'GET', '/api/matchmaking/status')).json()).toMatchObject({ queued: false, matchId: id });

    const f = await req(b, 'POST', `/api/matches/${id}/forfeit`);
    expect(f.json().match.status).toBe('finished');
    const endA = (await req(a, 'GET', `/api/matches/${id}`)).json().match;
    expect(endA.view.result).toBe(0);
    expect(endA.ratingChange).toBeNull(); // early resignation: the winner gains nothing (anti-boosting)
    expect(f.json().match.ratingChange.after).toBeLessThan(f.json().match.ratingChange.before);
    expect(f.json().match.rewards.coins).toBe(0); // forfeiting pays nothing
    expect(endA.rewards.coins).toBe(0); // forfeit before any real play: no coins for the winner either (anti-farming)
    const prof = (await req(a, 'GET', '/api/profile')).json();
    expect(prof.ratings.basketball).toBeNull(); // winner's rating untouched by an early resignation
    const profB = (await req(b, 'GET', '/api/profile')).json();
    expect(profB.ratings.basketball).toMatchObject({ games: 1, losses: 1, placement: true, tier: 'placement' });
    expect(profB.ratings.football).toBeNull();
    // b gets a push that the match ended
    await ao.waitFor('match:update', (d) => d.match.status === 'finished');
  }, 15000);

  it('leaving the queue and disconnecting remove the entry', async () => {
    const a = await registerUser(app);
    const ao = await online(a);
    await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' });
    await req(a, 'POST', '/api/matchmaking/leave');
    expect((await req(a, 'GET', '/api/matchmaking/status')).json().queued).toBe(false);
    await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' });
    ao.s.close();
    await new Promise((r) => setTimeout(r, 5500));
    expect((await req(a, 'GET', '/api/matchmaking/status')).json().queued).toBe(false);
  }, 15000);
});

describe('forfeit rewards', () => {
  it('a forfeit after real play pays the winner normally', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' });
    const id = (await req(b, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' })).json().matchId;
    for (let t = 0; t < 4; t++) {
      for (const u of [a, b]) {
        const v = (await req(u, 'GET', `/api/matches/${id}`)).json().match.view;
        expect((await req(u, 'POST', `/api/matches/${id}/action`, { turn: v.turn, action: simpleMove(v) })).statusCode).toBe(200);
      }
    }
    await req(b, 'POST', `/api/matches/${id}/forfeit`);
    const endA = (await req(a, 'GET', `/api/matches/${id}`)).json().match;
    expect(endA.mode).toBe('quick');
    expect(endA.rewards.coins).toBe(40);
    expect(endA.ratingChange).toBeNull(); // quick match is unrated
  });
});

describe('private rooms', () => {
  it('host creates a code, a guest joins it', async () => {
    const host = await registerUser(app);
    const guest = await registerUser(app);
    const ho = await online(host);
    const room = (await req(host, 'POST', '/api/rooms', { sport: 'football' })).json().room;
    expect(room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect((await req(host, 'GET', '/api/rooms/mine')).json().room.code).toBe(room.code);
    expect((await req(host, 'POST', `/api/rooms/${room.code}/join`)).statusCode).toBe(422);
    expect((await req(guest, 'POST', '/api/rooms/AAAAAA/join')).statusCode).toBe(404);
    const j = await req(guest, 'POST', `/api/rooms/${room.code.toLowerCase()}/join`);
    expect(j.statusCode).toBe(200);
    const found = await ho.waitFor('match:found');
    expect(found.match).toMatchObject({ id: j.json().matchId, mode: 'private' });
    expect((await req(guest, 'POST', `/api/rooms/${room.code}/join`)).statusCode).toBe(404); // room used up
  });
});

describe('turn timer', () => {
  it('auto-moves for an absent player and forfeits after repeated timeouts', async () => {
    const host = await registerUser(app);
    const guest = await registerUser(app);
    const code = (await req(host, 'POST', '/api/rooms', { sport: 'basketball' })).json().room.code;
    const id = (await req(guest, 'POST', `/api/rooms/${code}/join`)).json().matchId;
    for (let i = 0; i < 3; i++) {
      const v = (await req(host, 'GET', `/api/matches/${id}`)).json().match;
      await req(host, 'POST', `/api/matches/${id}/action`, { turn: v.view.turn, action: simpleMove(v.view) });
      await pool.query(`UPDATE matches SET turn_deadline = now() - interval '1 second' WHERE id=$1`, [id]);
      const after = (await req(host, 'GET', `/api/matches/${id}`)).json().match;
      if (i < 2) {
        expect(after.status).toBe('active');
        expect(after.view.log.at(-1).actions[1].timedOut).toBe(true);
      } else {
        expect(after.status).toBe('finished');
        expect(after.view.forfeit).toBe(1);
        expect(after.view.result).toBe(0);
      }
    }
  });
});

describe('avatar upload', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  it('accepts a real image, rejects disguised files', async () => {
    const u = await registerUser(app);
    const ok = await req(u, 'PUT', '/api/profile/avatar', { image: `data:image/png;base64,${png.toString('base64')}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().avatar).toMatch(/^upload:/);
    const img = await app.inject({ url: `/api/users/${u.user.id}/avatar` });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.equals(png)).toBe(true);
    const fake = Buffer.from('<svg onload=alert(1)>').toString('base64');
    expect((await req(u, 'PUT', '/api/profile/avatar', { image: `data:image/png;base64,${fake}` })).statusCode).toBe(422);
    expect((await req(u, 'DELETE', '/api/profile/avatar')).json().avatar).toBe('default');
  });
});
