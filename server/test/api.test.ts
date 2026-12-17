import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from '../src/db/pool';
import { registerUser, setupTestApp } from './helpers';
import { hashPassword, verifyPassword } from '../src/lib/password';

let app: FastifyInstance;
let pool: Pool;
beforeAll(async () => ({ app, pool } = await setupTestApp()));
afterAll(async () => { await app.close(); await pool.end(); });

describe('password hashing', () => {
  it('verifies correct and rejects wrong passwords', async () => {
    const h = await hashPassword('s3cret-pass');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('s3cret-pass', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
});

describe('auth', () => {
  it('registers, logs in by username or email, returns me', async () => {
    const { user } = await registerUser(app, 'alice_1');
    expect(user.username).toBe('alice_1');
    for (const login of ['alice_1', 'ALICE_1', 'alice_1@example.test']) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login, password: 'correct-horse-9' } });
      expect(res.statusCode).toBe(200);
      const me = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${res.json().token}` } });
      expect(me.json().user.id).toBe(user.id);
    }
  });
  it('rejects duplicate usernames case-insensitively', async () => {
    await registerUser(app, 'bob_dup');
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'BOB_DUP', email: 'x@example.test', password: 'password123', acceptTerms: true, ageConfirmed: true } });
    expect(res.statusCode).toBe(409);
  });
  it('rejects bad credentials and weak input', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'nobody', password: 'x' } });
    expect(bad.statusCode).toBe(401);
    const weak = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'ok_name', email: 'ok@example.test', password: 'short', acceptTerms: true, ageConfirmed: true } });
    expect(weak.statusCode).toBe(400);
  });
  it('protects routes', async () => {
    expect((await app.inject({ url: '/api/collection' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/collection', headers: { authorization: 'Bearer forged.token.value' } })).statusCode).toBe(401);
  });
});

describe('starter grant', () => {
  it('gives starter cards, coins (with ledger) and one valid active deck per sport', async () => {
    const { auth, user } = await registerUser(app);
    const col = (await app.inject({ url: '/api/collection', headers: auth })).json();
    expect(col.cards.length).toBe(16 + 14 + 13); // 11+5 players, 14 football + 13 basketball tactics
    const profile = (await app.inject({ url: '/api/profile', headers: auth })).json();
    expect(profile.wallet).toEqual({ coins: 500, gems: 0 });
    const ledger = await pool.query('SELECT sum(delta)::int AS s FROM wallet_ledger WHERE user_id=$1 AND currency=$2', [user.id, 'coins']);
    expect(ledger.rows[0].s).toBe(500);
    const decks = (await app.inject({ url: '/api/decks', headers: auth })).json().decks;
    expect(decks).toHaveLength(2);
    for (const d of decks) { expect(d.isActive).toBe(true); expect(d.valid).toBe(true); expect(d.issues).toEqual([]); }
  });
  it('never grants legends (paid_only) for free', async () => {
    const r = await pool.query(`SELECT count(*)::int n FROM user_cards uc JOIN card_definitions d ON d.id=uc.card_id WHERE d.acquisition='paid_only'`);
    expect(r.rows[0].n).toBe(0);
  });
  it('DB forbids legends that are not paid_only', async () => {
    await expect(pool.query(`UPDATE card_definitions SET acquisition='standard' WHERE series='legends'`)).rejects.toThrow();
  });
  it('DB forbids negative balances', async () => {
    await expect(pool.query(`UPDATE wallets SET coins = -1`)).rejects.toThrow();
  });
});

describe('catalog', () => {
  it('serves the catalog with a sample-data notice', async () => {
    const res = (await app.inject({ url: '/api/cards' })).json();
    expect(res.cards.length).toBe(269) // 247 base+legends+tactics, +22 Special/Limited (Aşama 5);
    expect(res.dataNotice).toMatch(/kurgusal/);
    expect(res.cards.every((c: { dataSource: string }) => c.dataSource === 'sample')).toBe(true);
  });
});

describe('decks', () => {
  it('saves a draft, refuses to activate it, and blocks unowned / foreign cards', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const decksA = (await app.inject({ url: '/api/decks?sport=football', headers: a.auth })).json().decks;
    const starter = decksA[0];

    // Draft with only 4 players is allowed but not valid
    const draft = await app.inject({ method: 'POST', url: '/api/decks', headers: a.auth, payload: { ...starter, name: 'Taslak', lineup: starter.lineup.slice(0, 4) } });
    expect(draft.statusCode).toBe(201);
    expect(draft.json().deck.valid).toBe(false);
    const act = await app.inject({ method: 'POST', url: `/api/decks/${draft.json().deck.id}/activate`, headers: a.auth });
    expect(act.statusCode).toBe(422);

    // Using another user's card instance is rejected (ownership is server-side)
    const decksB = (await app.inject({ url: '/api/decks?sport=football', headers: b.auth })).json().decks;
    const stolen = { ...starter, name: 'Hile', lineup: [...starter.lineup.slice(0, 4), decksB[0].lineup[4]] };
    const res = await app.inject({ method: 'POST', url: '/api/decks', headers: a.auth, payload: stolen });
    expect(res.statusCode).toBe(422);
    expect(res.json().issues.map((i: { code: string }) => i.code)).toContain('not_owned');

    // Cannot edit or delete another user's deck
    expect((await app.inject({ method: 'PUT', url: `/api/decks/${starter.id}`, headers: b.auth, payload: { ...starter } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/decks/${starter.id}`, headers: b.auth })).statusCode).toBe(404);
  });

  it('switches formation, activates and keeps one active deck per sport', async () => {
    const a = await registerUser(app);
    const [starter] = (await app.inject({ url: '/api/decks?sport=football', headers: a.auth })).json().decks;
    const created = await app.inject({ method: 'POST', url: '/api/decks', headers: a.auth, payload: { ...starter, name: 'Kopya' } });
    const copyId = created.json().deck.id;
    expect(created.json().deck.valid).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/api/decks/${copyId}/activate`, headers: a.auth })).statusCode).toBe(200);
    const after = (await app.inject({ url: '/api/decks?sport=football', headers: a.auth })).json().decks;
    expect(after.filter((d: { isActive: boolean }) => d.isActive).map((d: { id: string }) => d.id)).toEqual([copyId]);
    // Active deck cannot be deleted, inactive one can
    expect((await app.inject({ method: 'DELETE', url: `/api/decks/${copyId}`, headers: a.auth })).statusCode).toBe(422);
    expect((await app.inject({ method: 'DELETE', url: `/api/decks/${starter.id}`, headers: a.auth })).statusCode).toBe(200);
    // Active deck cannot be broken by an update
    const broken = await app.inject({ method: 'PUT', url: `/api/decks/${copyId}`, headers: a.auth, payload: { ...starter, name: 'X', tactics: starter.tactics.slice(0, 5) } });
    expect(broken.statusCode).toBe(422);
  });
});
