import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from '../src/db/pool';
import { withTransaction } from '../src/db/pool';
import { SAFETY } from '../src/modules/safety';
import { registerUser, setupTestApp } from './helpers';

let app: FastifyInstance;
let pool: Pool;
beforeAll(async () => { ({ app, pool } = await setupTestApp()); });
afterAll(async () => { await app.close(); await pool.end(); });
beforeEach(async () => { await pool.query('DELETE FROM mm_queue'); });

type User = Awaited<ReturnType<typeof registerUser>>;
const req = (u: User | null, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, cookies?: Record<string, string>) =>
  app.inject({ method, url, headers: u?.auth, payload: payload as object, cookies });
const login = (loginName: string, password: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: loginName, password } });

describe('registration consent and login lockout', () => {
  it('requires accepting the terms and the minimum age; stores the terms version', async () => {
    const base = { username: 'consent_x', email: 'consent_x@example.test', password: 'correct-horse-9' };
    expect((await app.inject({ method: 'POST', url: '/api/auth/register', payload: base })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...base, acceptTerms: true, ageConfirmed: false } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...base, acceptTerms: true, ageConfirmed: true } });
    expect(ok.statusCode).toBe(201);
    const row = (await pool.query('SELECT terms_version, terms_accepted_at FROM users WHERE username=$1', ['consent_x'])).rows[0];
    expect(row.terms_version).toBe('2026-12');
    expect(row.terms_accepted_at).toBeInstanceOf(Date);
  });

  it('locks the account after repeated wrong passwords, even with the right one', async () => {
    const u = await registerUser(app);
    for (let i = 0; i < SAFETY.maxFailedLogins; i++) expect((await login(u.user.username, 'wrong-password')).statusCode).toBe(401);
    const locked = await login(u.user.username, 'correct-horse-9');
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error).toBe('account_locked');
    await pool.query('UPDATE users SET locked_until = now() - interval \'1 second\' WHERE id=$1', [u.user.id]);
    expect((await login(u.user.username, 'correct-horse-9')).statusCode).toBe(200);
    expect((await pool.query('SELECT failed_logins FROM users WHERE id=$1', [u.user.id])).rows[0].failed_logins).toBe(0);
  });
});

describe('blocking', () => {
  it('ends the friendship, stops requests, hides from search and from matchmaking', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    await req(a, 'POST', '/api/friends/request', { username: b.user.username });
    await req(b, 'POST', `/api/friends/${a.user.id}/accept`);
    expect((await req(a, 'GET', '/api/friends')).json().friends).toHaveLength(1);

    expect((await req(a, 'POST', '/api/blocks', { username: b.user.username })).statusCode).toBe(201);
    expect((await req(a, 'GET', '/api/friends')).json().friends).toHaveLength(0);
    expect((await req(b, 'POST', '/api/friends/request', { username: a.user.username })).json().error).toBe('blocked');
    const search = (await req(b, 'GET', `/api/users/search?q=${a.user.username.slice(0, 8)}`)).json().users;
    expect(search.some((x: any) => x.id === a.user.id)).toBe(false);

    expect((await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' })).json().status).toBe('queued');
    expect((await req(b, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' })).json().status).toBe('queued');

    expect((await req(a, 'GET', '/api/blocks')).json().blocks.map((x: any) => x.id)).toEqual([b.user.id]);
    expect((await req(a, 'DELETE', `/api/blocks/${b.user.id}`)).statusCode).toBe(200);
    // Unblocked: re-joining now pairs them.
    expect((await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'quick' })).json().status).toBe('matched');
  });
});

describe('reports and moderation', () => {
  it('players report, moderators ban; a ban cuts off tokens, login and refresh', async () => {
    const reporter = await registerUser(app);
    const target = await registerUser(app);
    const mod = await registerUser(app);
    const r1 = await req(reporter, 'POST', '/api/reports', { username: target.user.username, reason: 'harassment', detail: 'rude' });
    expect(r1.statusCode).toBe(201);
    // A second report from the same person updates the open one.
    await req(reporter, 'POST', '/api/reports', { username: target.user.username, reason: 'cheating' });
    expect((await pool.query('SELECT reason FROM reports WHERE target_id=$1', [target.user.id])).rows).toEqual([{ reason: 'cheating' }]);
    expect((await req(reporter, 'POST', '/api/reports', { username: reporter.user.username, reason: 'other' })).statusCode).toBe(422);

    // Not a moderator yet.
    expect((await req(mod, 'GET', '/api/admin/reports')).statusCode).toBe(403);
    await pool.query(`UPDATE users SET role='moderator' WHERE id=$1`, [mod.user.id]);
    const { forgetStatus } = await import('../src/modules/safety');
    forgetStatus(mod.user.id);
    const list = (await req(mod, 'GET', '/api/admin/reports')).json().reports;
    const rep = list.find((x: any) => x.targetId === target.user.id);
    expect(rep).toMatchObject({ reason: 'cheating', reporter: reporter.user.username });

    // A moderator cannot be banned through a report.
    await req(target, 'POST', '/api/reports', { username: mod.user.username, reason: 'other' });
    const modReport = (await req(mod, 'GET', '/api/admin/reports')).json().reports.find((x: any) => x.targetId === mod.user.id);
    expect((await req(mod, 'POST', `/api/admin/reports/${modReport.id}/resolve`, { action: 'ban' })).statusCode).toBe(409);

    expect((await req(target, 'GET', '/api/profile')).statusCode).toBe(200);
    const res = await req(mod, 'POST', `/api/admin/reports/${rep.id}/resolve`, { action: 'ban', days: 7, note: 'test' });
    expect(res.statusCode, res.body).toBe(200);
    const blocked = await req(target, 'GET', '/api/profile');
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error).toBe('banned');
    expect((await login(target.user.username, 'correct-horse-9')).json().error).toBe('banned');
    expect((await req(null, 'POST', '/api/auth/refresh', undefined, { sd_refresh: target.refresh })).statusCode).toBe(401);
    expect((await pool.query('SELECT action FROM moderation_log WHERE target_id=$1', [target.user.id])).rows).toEqual([{ action: 'ban' }]);
    expect((await req(mod, 'POST', `/api/admin/reports/${rep.id}/resolve`, { action: 'dismiss' })).statusCode).toBe(409);
  });
});

describe('anti-boosting', () => {
  it('ranked: the same pair rates at most N games a day; the matcher then avoids them and extra games are unrated', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const ranked = async () => {
      const m = await withTransaction(pool, (c) => app.matches.createPvp(c, 'football', 'ranked', a.user.id, b.user.id));
      // Play 4 real turns' worth by marking the log, then resign: a normal rated result.
      return (await req(b, 'POST', `/api/matches/${m.id}/forfeit`)).json().match;
    };
    // Make the resignations count as "after real play" so both ratings move.
    const { REWARDS } = await import('../src/modules/matchService');
    const old = REWARDS.minTurnsForForfeitWin;
    REWARDS.minTurnsForForfeitWin = 0;
    try {
      for (let i = 0; i < SAFETY.rankedPairPerDay; i++) expect((await ranked()).ratingChange).not.toBeNull();
      expect((await req(a, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'ranked' })).json().status).toBe('queued');
      expect((await req(b, 'POST', '/api/matchmaking/join', { sport: 'football', mode: 'ranked' })).json().status).toBe('queued');
      await pool.query('DELETE FROM mm_queue');
      const extra = await ranked();
      expect(extra.ratingChange).toBeNull();
      expect(extra.unratedReason).toMatch(/dereceye işlenmedi/);
    } finally { REWARDS.minTurnsForForfeitWin = old; }
    const flags = await pool.query(`SELECT kind FROM abuse_flags WHERE user_id=$1`, [a.user.id]);
    expect(flags.rows).toEqual([{ kind: 'ranked_pair_limit' }]);
  });

  it('market: purchases from the same seller are capped per day and flagged', async () => {
    const seller = await registerUser(app);
    const buyer = await registerUser(app);
    await pool.query('UPDATE users SET level=5 WHERE id=$1', [seller.user.id]);
    await pool.query('UPDATE wallets SET coins=100000 WHERE user_id = ANY($1)', [[seller.user.id, buyer.user.id]]);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = (await req(seller, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'coins' })).json();
      ids.push(...r.cards.filter((c: any) => c.card.kind === 'player').map((c: any) => c.instanceId));
    }
    const listings: string[] = [];
    for (const instanceId of ids.slice(0, SAFETY.marketPairPerDay + 1)) {
      const card = (await pool.query('SELECT card_id FROM user_cards WHERE id=$1', [instanceId])).rows[0].card_id;
      const band = (await req(seller, 'GET', `/api/market/price/${card}`)).json().band;
      listings.push((await req(seller, 'POST', '/api/market/listings', { instanceId, price: band[0] })).json().listingId);
    }
    for (let i = 0; i < SAFETY.marketPairPerDay; i++) expect((await req(buyer, 'POST', `/api/market/listings/${listings[i]}/buy`)).statusCode).toBe(200);
    const over = await req(buyer, 'POST', `/api/market/listings/${listings[SAFETY.marketPairPerDay]}/buy`);
    expect(over.json().error).toBe('seller_limit');
    expect((await pool.query(`SELECT kind FROM abuse_flags WHERE user_id=$1`, [buyer.user.id])).rows).toEqual([{ kind: 'market_pair_limit' }]);
  });
});

describe('privacy: data export and account deletion', () => {
  it('exports personal data and anonymises the account on deletion', async () => {
    const u = await registerUser(app);
    const friend = await registerUser(app);
    await req(u, 'POST', '/api/friends/request', { username: friend.user.username });
    const exp = await req(u, 'GET', '/api/profile/export');
    expect(exp.headers['content-disposition']).toContain('attachment');
    const data = exp.json();
    expect(data.user.email).toBe(`${u.user.username}@example.test`);
    expect(data.cards.length).toBeGreaterThan(10);
    expect(data.friends).toHaveLength(1);
    for (const k of ['ledger', 'decks', 'matches', 'purchases', 'packOpenings', 'marketListings']) expect(data).toHaveProperty(k);

    expect((await req(u, 'POST', '/api/profile/delete', { password: 'nope', confirm: 'HESABIMI SIL' })).statusCode).toBe(401);
    expect((await req(u, 'POST', '/api/profile/delete', { password: 'correct-horse-9', confirm: 'yes' })).statusCode).toBe(400);
    expect((await req(u, 'POST', '/api/profile/delete', { password: 'correct-horse-9', confirm: 'HESABIMI SIL' })).statusCode).toBe(200);

    const row = (await pool.query('SELECT username, email, deleted_at FROM users WHERE id=$1', [u.user.id])).rows[0];
    expect(row.username).toMatch(/^deleted_/);
    expect(row.email).toMatch(/@deleted\.invalid$/);
    expect(row.deleted_at).toBeInstanceOf(Date);
    expect((await pool.query('SELECT 1 FROM friendships WHERE user_lo=$1 OR user_hi=$1', [u.user.id])).rowCount).toBe(0);
    expect((await req(u, 'GET', '/api/profile')).statusCode).toBe(401);
    expect((await req(friend, 'GET', `/api/players/${row.username}`)).statusCode).toBe(404);
    expect((await login(`${u.user.username}@example.test`, 'correct-horse-9')).statusCode).toBe(401);
    expect((await req(null, 'POST', '/api/auth/refresh', undefined, { sd_refresh: u.refresh })).statusCode).toBe(401);
    // The username is free again.
    expect((await app.inject({ method: 'POST', url: '/api/auth/register', payload: {
      username: u.user.username, email: 'new@example.test', password: 'correct-horse-9', acceptTerms: true, ageConfirmed: true } })).statusCode).toBe(201);
  });
});
