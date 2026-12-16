import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { attackPlans, defensePlans, MATCH_RULES, type MatchView } from '@sports-duel/shared';
import type { Pool } from '../src/db/pool';
import { registerUser, setupTestApp } from './helpers';

let app: FastifyInstance;
let pool: Pool;
beforeAll(async () => ({ app, pool } = await setupTestApp()));
afterAll(async () => { await app.close(); await pool.end(); });

type Auth = { authorization: string };
const start = (auth: Auth, sport = 'football', level = 'normal') =>
  app.inject({ method: 'POST', url: '/api/matches', headers: auth, payload: { sport, level } });

/** A simple legal move derived only from what the client can see. */
function simpleMove(v: MatchView) {
  const attacking = v.possession === v.me;
  const mine = v.sides[v.me].players.filter((p) => p.slot !== 'GK');
  if (attacking) return { plan: attackPlans(v.sport)[1]!.id, keyPlayer: mine[mine.length - 1]!.uid, cards: [] };
  return { plan: defensePlans(v.sport)[0]!.id, cards: [] };
}

describe('bot matches', () => {
  it('creates a match without leaking hidden information', async () => {
    const { auth } = await registerUser(app);
    const res = await start(auth);
    expect(res.statusCode).toBe(201);
    const body = res.body;
    expect(body).not.toContain('"rng"');
    expect(body).not.toContain('"deck"');
    const m = res.json().match;
    expect(m.view.hand.length).toBe(MATCH_RULES.startHand);
    expect(m.view.sides[1].isBot).toBe(true);
    expect(m.view.sides[1].handCount).toBe(MATCH_RULES.startHand);
    // bot already decided; its move is hidden until resolution
    expect(m.view.submitted[1]).toBe(true);
    expect(body).not.toMatch(/"pending"/);
    // only one active match
    const again = await start(auth, 'basketball');
    expect(again.statusCode).toBe(409);
    expect(again.json().issues[0].message).toBe(m.id);
  });

  it('rejects illegal and stale moves', async () => {
    const { auth } = await registerUser(app);
    const m = (await start(auth)).json().match;
    const bad = await app.inject({ method: 'POST', url: `/api/matches/${m.id}/action`, headers: auth, payload: { turn: m.view.turn, action: { plan: 'teleport', cards: [] } } });
    expect(bad.statusCode).toBe(422);
    const fake = await app.inject({ method: 'POST', url: `/api/matches/${m.id}/action`, headers: auth, payload: { turn: m.view.turn, action: { ...simpleMove(m.view), cards: [{ hid: 'h999' }] } } });
    expect(fake.statusCode).toBe(422);
    const ok = await app.inject({ method: 'POST', url: `/api/matches/${m.id}/action`, headers: auth, payload: { turn: m.view.turn, action: simpleMove(m.view) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().match.view.turn).toBe(2);
    expect(ok.json().match.view.log).toHaveLength(1);
    const stale = await app.inject({ method: 'POST', url: `/api/matches/${m.id}/action`, headers: auth, payload: { turn: 1, action: simpleMove(m.view) } });
    expect(stale.statusCode).toBe(409);
  });

  it('plays a full match to the end and pays rewards once', async () => {
    const { auth, user } = await registerUser(app);
    let m = (await start(auth, 'basketball', 'easy')).json().match;
    let guard = 0;
    while (m.status === 'active' && guard++ < 40) {
      const res = await app.inject({ method: 'POST', url: `/api/matches/${m.id}/action`, headers: auth, payload: { turn: m.view.turn, action: simpleMove(m.view) } });
      expect(res.statusCode).toBe(200);
      m = res.json().match;
    }
    expect(m.status).toBe('finished');
    expect(m.summary.score).toEqual([m.view.sides[0].score, m.view.sides[1].score]);
    expect(m.rewards.xp).toBeGreaterThan(0);
    const wallet = (await pool.query('SELECT coins FROM wallets WHERE user_id=$1', [user.id])).rows[0].coins;
    expect(wallet).toBe(500 + m.rewards.coins);
    const ledger = (await pool.query(`SELECT count(*)::int n FROM wallet_ledger WHERE user_id=$1 AND reason='match_reward'`, [user.id])).rows[0].n;
    expect(ledger).toBe(m.rewards.coins > 0 ? 1 : 0);
    // re-reading a finished match does not pay again
    await app.inject({ url: `/api/matches/${m.id}`, headers: auth });
    expect((await pool.query('SELECT coins FROM wallets WHERE user_id=$1', [user.id])).rows[0].coins).toBe(wallet);
    const profile = (await app.inject({ url: '/api/profile', headers: auth })).json();
    expect(profile.stats.matchesPlayed).toBe(1);
    const history = (await app.inject({ url: '/api/matches', headers: auth })).json().matches;
    expect(history).toHaveLength(1);
  });

  it('auto-plays timed-out turns and forfeits after repeated timeouts', async () => {
    const { auth } = await registerUser(app);
    const m = (await start(auth)).json().match;
    await pool.query(`UPDATE matches SET turn_deadline = now() - interval '1 second' WHERE id=$1`, [m.id]);
    const one = (await app.inject({ url: `/api/matches/${m.id}`, headers: auth })).json().match;
    expect(one.view.turn).toBe(2);
    expect(one.view.log[0].actions[0].timedOut).toBe(true);
    await pool.query(`UPDATE matches SET turn_deadline = now() - interval '200 seconds' WHERE id=$1`, [m.id]);
    const gone = (await app.inject({ url: `/api/matches/${m.id}`, headers: auth })).json().match;
    expect(gone.status).toBe('finished');
    expect(gone.view.forfeit).toBe(0);
    expect(gone.rewards.coins).toBe(0);
  });

  it('forfeit ends the match with no coins; other users cannot see it', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const m = (await start(a.auth, 'basketball')).json().match;
    expect((await app.inject({ url: `/api/matches/${m.id}`, headers: b.auth })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/matches/${m.id}/forfeit`, headers: b.auth })).statusCode).toBe(404);
    const f = (await app.inject({ method: 'POST', url: `/api/matches/${m.id}/forfeit`, headers: a.auth })).json().match;
    expect(f.status).toBe('finished');
    expect(f.view.result).toBe(1);
    expect(f.rewards.coins).toBe(0);
    // a new match can be started afterwards
    expect((await start(a.auth)).statusCode).toBe(201);
  });
});
