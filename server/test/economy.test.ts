import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PACKS, QUICK_SELL, dailyQuestsFor, getPack, marketFee, type Rarity } from '@sports-duel/shared';
import type { Pool } from '../src/db/pool';
import { withTransaction } from '../src/db/pool';
import { openPack } from '../src/modules/packs';
import { verifyStripeSignature } from '../src/modules/payments';
import { matchIncrements, recordQuestProgress, utcDay } from '../src/modules/progression';
import { registerUser, setupTestApp } from './helpers';

const WEBHOOK_SECRET = 'whsec_test_only';
let app: FastifyInstance;
let pool: Pool;
beforeAll(async () => {
  ({ app, pool } = await setupTestApp({
    payments: { stripeSecretKey: undefined, stripeWebhookSecret: WEBHOOK_SECRET, sandbox: true },
    appOrigin: 'http://localhost:5173',
  }));
});
afterAll(async () => { await app.close(); await pool.end(); });

type User = Awaited<ReturnType<typeof registerUser>>;
const req = (u: User | null, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...u?.auth, ...headers }, payload: payload as object });
const wallet = async (u: User) => (await pool.query('SELECT coins::int, gems::int FROM wallets WHERE user_id=$1', [u.user.id])).rows[0] as { coins: number; gems: number };
const setWallet = (u: User, coins: number, gems = 0) => pool.query('UPDATE wallets SET coins=$2, gems=$3 WHERE user_id=$1', [u.user.id, coins, gems]);
const ledgerSum = async (u: User, currency: string) =>
  Number((await pool.query('SELECT coalesce(sum(delta),0) AS s FROM wallet_ledger WHERE user_id=$1 AND currency=$2', [u.user.id, currency])).rows[0].s);

describe('packs', () => {
  it('lists every pack with transparent odds that add up', async () => {
    const u = await registerUser(app);
    for (const sport of ['football', 'basketball']) {
      const res = await req(u, 'GET', `/api/packs?sport=${sport}`);
      expect(res.statusCode).toBe(200);
      const { packs } = res.json();
      expect(packs.map((p: any) => p.id)).toEqual(PACKS.map((p) => p.id));
      for (const p of packs) for (const s of p.odds.slots) {
        expect(Object.values(s.weights as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(10000);
      }
      const legends = packs.find((p: any) => p.id === 'legends');
      expect(legends.prices).toEqual({ gems: 600 });
      expect(legends.odds.chance.legendaryPlus).toBe(1);
    }
  });

  it('charges coins, grants tradable cards, writes the ledger and history', async () => {
    const u = await registerUser(app);
    await setWallet(u, 1000);
    const before = await ledgerSum(u, 'coins');
    const res = await req(u, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'coins' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.cards).toHaveLength(5);
    expect(body.wallet.coins).toBe(700);
    expect(body.cards.every((c: any) => c.tradable && c.card.sport === 'football' && c.card.series !== 'legends')).toBe(true);
    expect((await ledgerSum(u, 'coins')) - before).toBe(-300);
    const owned = await pool.query('SELECT count(*)::int AS n FROM user_cards WHERE user_id=$1 AND source=$2 AND tradable', [u.user.id, 'pack:coins']);
    expect(owned.rows[0].n).toBe(5);
    expect((await req(u, 'GET', '/api/packs/history')).json().openings).toHaveLength(1);
  });

  it('rejects missing funds, wrong currency and gem-only packs bought with coins', async () => {
    const u = await registerUser(app);
    await setWallet(u, 100, 0);
    expect((await req(u, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'coins' })).json().error).toBe('insufficient_funds');
    expect((await req(u, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'gems' })).statusCode).toBe(422);
    await setWallet(u, 100000, 0);
    for (const id of ['legends', 'special', 'limited']) {
      const r = await req(u, 'POST', `/api/packs/${id}/open`, { sport: 'football', currency: 'coins' });
      expect(r.statusCode, id).toBe(422);
    }
    expect((await wallet(u)).coins).toBe(100000);
    expect((await req(u, 'POST', '/api/packs/nope/open', { sport: 'football', currency: 'coins' })).statusCode).toBe(404);
  });

  it('enforces the per-account Starter limit', async () => {
    const u = await registerUser(app);
    await setWallet(u, 10000);
    for (let i = 0; i < 3; i++) expect((await req(u, 'POST', '/api/packs/starter/open', { sport: 'basketball', currency: 'coins' })).statusCode).toBe(200);
    const r = await req(u, 'POST', '/api/packs/starter/open', { sport: 'basketball', currency: 'coins' });
    expect(r.json().error).toBe('limit_reached');
  });

  it('respects the Limited Edition sale window', async () => {
    const u = await registerUser(app);
    await setWallet(u, 0, 5000);
    const pack = getPack('limited')!;
    const before = new Date(new Date(pack.window!.from).getTime() - 1000);
    await expect(withTransaction(pool, (c) => openPack(c, app.catalog, u.user.id, pack, 'football', 'gems', undefined, before)))
      .rejects.toMatchObject({ code: 'not_on_sale' });
    const during = new Date(new Date(pack.window!.from).getTime() + 1000);
    const r = await withTransaction(pool, (c) => openPack(c, app.catalog, u.user.id, pack, 'football', 'gems', undefined, during));
    expect(r.cards[0]!.card.series).toBe('limited');
    expect(r.cards.every((c) => !c.tradable)).toBe(true);
  });

  it('Legends pack: only legends in the first slot, account-bound, pity guarantees a Mythic', async () => {
    const u = await registerUser(app);
    await setWallet(u, 0, 100000);
    const pack = getPack('legends')!;
    // Rolls always land on the lowest rarity: without pity the legends slot would never be Mythic.
    const lowRng = (max: number) => 0 * max;
    let pityHit = -1;
    for (let i = 0; i < pack.pity!.after; i++) {
      const r = await withTransaction(pool, (c) => openPack(c, app.catalog, u.user.id, pack, 'basketball', 'gems', lowRng));
      expect(r.cards[0]!.card.series).toBe('legends');
      expect(r.cards.every((c) => !c.tradable)).toBe(true);
      if (r.pityUsed) { pityHit = i; expect(r.cards[0]!.card.rarity).toBe('mythic'); }
      else expect(r.cards[0]!.card.rarity).toBe('legendary');
    }
    expect(pityHit).toBe(pack.pity!.after - 1);
    expect((await wallet(u)).gems).toBe(100000 - 600 * pack.pity!.after);
    const pity = await pool.query('SELECT misses FROM pack_pity WHERE user_id=$1 AND pack_id=$2', [u.user.id, 'legends']);
    expect(pity.rows[0].misses).toBe(0);
  });

  it('premium series never come from coin packs (400 Elite packs, 2400 cards)', async () => {
    const u = await registerUser(app);
    await setWallet(u, 10_000_000);
    const counts: Record<string, number> = {};
    for (let i = 0; i < 400; i++) {
      const r = await withTransaction(pool, (c) => openPack(c, app.catalog, u.user.id, getPack('elite')!, i % 2 ? 'football' : 'basketball', 'coins'));
      for (const c of r.cards) {
        expect(['legends', 'special', 'limited']).not.toContain(c.card.series);
        counts[c.card.rarity] = (counts[c.card.rarity] ?? 0) + 1;
      }
    }
    // Elite has an Epic+ slot: at least 400 Epic-or-better cards.
    expect((counts.epic ?? 0) + (counts.legendary ?? 0) + (counts.mythic ?? 0)).toBeGreaterThanOrEqual(400);
  });
});

describe('payments', () => {
  const sign = (payload: string, t = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET) =>
    `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;

  it('verifies Stripe signatures with a timestamp tolerance', () => {
    const p = '{"a":1}';
    const now = 1_800_000_000;
    expect(verifyStripeSignature(p, sign(p, now), WEBHOOK_SECRET, 300, now)).toBe(true);
    expect(verifyStripeSignature(p, sign(p, now, 'other'), WEBHOOK_SECRET, 300, now)).toBe(false);
    expect(verifyStripeSignature(p + ' ', sign(p, now), WEBHOOK_SECRET, 300, now)).toBe(false);
    expect(verifyStripeSignature(p, sign(p, now - 301), WEBHOOK_SECRET, 300, now)).toBe(false);
    expect(verifyStripeSignature(p, undefined, WEBHOOK_SECRET, 300, now)).toBe(false);
  });

  it('sandbox checkout credits gems exactly once, only on the paid outcome', async () => {
    const u = await registerUser(app);
    const shop = (await req(u, 'GET', '/api/shop')).json();
    expect(shop.payments).toEqual({ provider: 'sandbox', live: false });
    const co = await req(u, 'POST', '/api/shop/checkout', { bundleId: 'gems-550' });
    expect(co.statusCode, co.body).toBe(201);
    const { purchaseId, url } = co.json();
    expect(url).toBe(`http://localhost:5173/shop/sandbox/${purchaseId}`);
    expect((await wallet(u)).gems).toBe(0); // nothing before payment

    const other = await registerUser(app);
    expect((await req(other, 'POST', `/api/payments/sandbox/${purchaseId}/complete`, { outcome: 'paid' })).statusCode).toBe(404);

    const done = await req(u, 'POST', `/api/payments/sandbox/${purchaseId}/complete`, { outcome: 'paid' });
    expect(done.json().purchase.status).toBe('paid');
    await req(u, 'POST', `/api/payments/sandbox/${purchaseId}/complete`, { outcome: 'paid' });
    expect((await wallet(u)).gems).toBe(550);
    expect(await ledgerSum(u, 'gems')).toBe(550);

    const co2 = (await req(u, 'POST', '/api/shop/checkout', { bundleId: 'gems-100' })).json();
    await req(u, 'POST', `/api/payments/sandbox/${co2.purchaseId}/complete`, { outcome: 'failed' });
    await req(u, 'POST', `/api/payments/sandbox/${co2.purchaseId}/complete`, { outcome: 'paid' }); // a failed purchase cannot be revived
    expect((await wallet(u)).gems).toBe(550);
    expect((await req(u, 'GET', '/api/shop/purchases')).json().purchases.map((p: any) => p.status)).toEqual(['failed', 'paid']);
  });

  it('Stripe webhook: bad signatures rejected, events idempotent, refunds claw back gems', async () => {
    const u = await registerUser(app);
    const { purchaseId } = (await req(u, 'POST', '/api/shop/checkout', { bundleId: 'gems-1350' })).json();
    const ref = (await pool.query('SELECT provider_ref FROM purchases WHERE id=$1', [purchaseId])).rows[0].provider_ref;
    const send = (event: object, sig?: string) => {
      const body = JSON.stringify(event);
      return app.inject({ method: 'POST', url: '/api/payments/stripe/webhook', payload: body,
        headers: { 'content-type': 'application/json', 'stripe-signature': sig ?? sign(body) } });
    };
    const completed = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: ref, payment_status: 'paid', payment_intent: 'pi_1' } } };
    expect((await send(completed, 't=1,v1=deadbeef')).statusCode).toBe(400);
    expect((await wallet(u)).gems).toBe(0);
    expect((await send(completed)).statusCode).toBe(200);
    expect((await send(completed)).statusCode).toBe(200); // retried delivery
    expect((await send({ ...completed, id: 'evt_2' })).statusCode).toBe(200); // duplicate event with a new id
    expect((await wallet(u)).gems).toBe(1350);

    await pool.query('UPDATE wallets SET gems = gems - 1000 WHERE user_id=$1', [u.user.id]); // spent most of it
    await send({ id: 'evt_3', type: 'charge.refunded', data: { object: { payment_intent: 'pi_1' } } });
    expect((await wallet(u)).gems).toBe(0);
    const p = (await pool.query('SELECT status, gems_clawed FROM purchases WHERE id=$1', [purchaseId])).rows[0];
    expect(p).toEqual({ status: 'refunded', gems_clawed: 350 });
  });

  it('enforces the monthly spending limit', async () => {
    const u = await registerUser(app);
    for (let i = 0; i < 4; i++) {
      const { purchaseId } = (await req(u, 'POST', '/api/shop/checkout', { bundleId: 'gems-2900' })).json();
      await req(u, 'POST', `/api/payments/sandbox/${purchaseId}/complete`, { outcome: 'paid' });
    }
    const r = await req(u, 'POST', '/api/shop/checkout', { bundleId: 'gems-2900' });
    expect(r.json().error).toBe('spend_limit');
    expect((await req(u, 'GET', '/api/shop')).json().spending.last30Days).toBe(4 * 74999);
  });
});

describe('quests and achievements', () => {
  it('match progress advances quests; claims pay once', async () => {
    const u = await registerUser(app);
    const daily = dailyQuestsFor(u.user.id, utcDay());
    const fakeMatch: any = {
      id: 'x', mode: 'ranked', sport: 'football', player1_id: u.user.id, player2_id: null,
      state: { result: 0, forfeit: null, log: new Array(10).fill({}),
        sides: [{ score: 4, stats: { cardsPlayed: { attack: 3, defense: 2, poison: 1 } } }, { score: 1, stats: { cardsPlayed: { attack: 0, defense: 0, poison: 0 } } }] },
    };
    expect(matchIncrements(fakeMatch, 0)).toMatchObject({ wins: 1, tactics_played: 6, scored: 4, ranked_wins: 1, online_played: 1 });
    for (let i = 0; i < 25; i++) await withTransaction(pool, (c) => recordQuestProgress(c, fakeMatch, false));
    await withTransaction(pool, (c) => recordQuestProgress(c, fakeMatch, true)); // abandoned: no progress

    const q = (await req(u, 'GET', '/api/quests')).json();
    expect(q.daily.map((x: any) => x.id)).toEqual(daily.map((d) => d.id));
    const s10 = q.season.quests.find((x: any) => x.id === 's-ranked-10');
    expect(s10).toMatchObject({ progress: 10, target: 10, claimed: false });
    const coins0 = (await wallet(u)).coins;
    expect((await req(u, 'POST', '/api/quests/s-ranked-10/claim')).json().coins).toBe(300);
    expect((await req(u, 'POST', '/api/quests/s-ranked-10/claim')).json().error).toBe('already_claimed');
    expect((await req(u, 'POST', '/api/quests/s-competition-5/claim')).json().error).toBe('not_complete');
    expect((await wallet(u)).coins).toBe(coins0 + 300);
  });

  it('achievements are computed on the server and claimed once', async () => {
    const u = await registerUser(app);
    let a = (await req(u, 'GET', '/api/achievements')).json().achievements;
    expect(a.find((x: any) => x.id === 'packs-10')).toMatchObject({ progress: 0, claimed: false });
    expect((await req(u, 'POST', '/api/achievements/packs-10/claim')).json().error).toBe('not_complete');
    await setWallet(u, 10000);
    for (let i = 0; i < 10; i++) await req(u, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'coins' });
    a = (await req(u, 'GET', '/api/achievements')).json().achievements;
    expect(a.find((x: any) => x.id === 'packs-10').progress).toBe(10);
    const c0 = (await wallet(u)).coins;
    expect((await req(u, 'POST', '/api/achievements/packs-10/claim')).statusCode).toBe(200);
    expect((await req(u, 'POST', '/api/achievements/packs-10/claim')).statusCode).toBe(409);
    expect((await wallet(u)).coins).toBe(c0 + 100);
  });
});

describe('market and quick sell', () => {
  async function tradableCard(u: User) {
    await setWallet(u, 5000);
    const r = (await req(u, 'POST', '/api/packs/basic/open', { sport: 'football', currency: 'coins' })).json();
    const c = r.cards.find((x: any) => x.card.kind === 'player');
    return { instanceId: c.instanceId as string, card: c.card as { id: string; rarity: Rarity } };
  }

  it('lists, buys with a 5% fee and transfers ownership', async () => {
    const seller = await registerUser(app);
    const buyer = await registerUser(app);
    const { instanceId, card } = await tradableCard(seller);
    const price = (await req(seller, 'GET', `/api/market/price/${card.id}`)).json().band[0] + 10;

    expect((await req(seller, 'POST', '/api/market/listings', { instanceId, price })).json().error).toBe('level_too_low');
    await pool.query('UPDATE users SET level=5 WHERE id=$1', [seller.user.id]);
    expect((await req(seller, 'POST', '/api/market/listings', { instanceId, price: 999999 })).json().error).toBe('price_out_of_band');
    const l = await req(seller, 'POST', '/api/market/listings', { instanceId, price });
    expect(l.statusCode, l.body).toBe(201);
    const { listingId } = l.json();
    expect((await req(seller, 'POST', '/api/market/listings', { instanceId, price })).json().error).toBe('card_locked');
    // A listed card is out of the collection's usable set.
    expect((await req(seller, 'GET', '/api/collection')).json().cards.find((c: any) => c.instanceId === instanceId).locked).toBe(true);

    expect((await req(seller, 'POST', `/api/market/listings/${listingId}/buy`)).json().error).toBe('own_listing');
    const listed = (await req(buyer, 'GET', '/api/market?sort=price_asc')).json().listings;
    expect(listed.some((x: any) => x.id === listingId)).toBe(true);

    await setWallet(buyer, 1000);
    const s0 = (await wallet(seller)).coins;
    const b = await req(buyer, 'POST', `/api/market/listings/${listingId}/buy`);
    expect(b.statusCode, b.body).toBe(200);
    expect((await wallet(buyer)).coins).toBe(1000 - price);
    expect((await wallet(seller)).coins).toBe(s0 + price - marketFee(price));
    const own = await pool.query('SELECT user_id, source, tradable, locked FROM user_cards WHERE id=$1', [instanceId]);
    expect(own.rows[0]).toEqual({ user_id: buyer.user.id, source: 'market', tradable: true, locked: false });
    expect((await req(buyer, 'POST', `/api/market/listings/${listingId}/buy`)).json().error).toBe('listing_gone');
  });

  it('account-bound and deck cards cannot leave; cancel returns the card', async () => {
    const u = await registerUser(app);
    await pool.query('UPDATE users SET level=5 WHERE id=$1', [u.user.id]);
    const starter = (await pool.query(`SELECT id FROM user_cards WHERE user_id=$1 AND source='starter' LIMIT 1`, [u.user.id])).rows[0].id;
    expect((await req(u, 'POST', '/api/market/listings', { instanceId: starter, price: 100 })).json().error).toBe('account_bound');
    expect((await req(u, 'POST', `/api/collection/${starter}/quick-sell`)).json().error).toBe('account_bound');

    const { instanceId, card } = await tradableCard(u);
    const deck = (await pool.query('SELECT id FROM decks WHERE user_id=$1 LIMIT 1', [u.user.id])).rows[0];
    await pool.query(`UPDATE decks SET lineup = lineup || to_jsonb($2::text) WHERE id=$1`, [deck.id, instanceId]);
    expect((await req(u, 'POST', '/api/market/listings', { instanceId, price: 500 })).json().error).toBe('in_deck');
    await pool.query(`UPDATE decks SET lineup = lineup - $2::text WHERE id=$1`, [deck.id, instanceId]);

    const price = (await req(u, 'GET', `/api/market/price/${card.id}`)).json().band[0];
    const { listingId } = (await req(u, 'POST', '/api/market/listings', { instanceId, price })).json();
    expect((await req(u, 'DELETE', `/api/market/listings/${listingId}`)).statusCode).toBe(200);
    expect((await pool.query('SELECT locked FROM user_cards WHERE id=$1', [instanceId])).rows[0].locked).toBe(false);

    const c0 = (await wallet(u)).coins;
    const qs = await req(u, 'POST', `/api/collection/${instanceId}/quick-sell`);
    expect(qs.json().coins).toBe(QUICK_SELL.player[card.rarity]);
    expect((await wallet(u)).coins).toBe(c0 + QUICK_SELL.player[card.rarity]!);
    expect((await pool.query('SELECT 1 FROM user_cards WHERE id=$1', [instanceId])).rowCount).toBe(0);
  });

  it('quick-sell value is always below the market floor', async () => {
    const { MARKET_BANDS } = await import('@sports-duel/shared');
    for (const pool of ['player', 'tactic'] as const)
      for (const [r, [lo]] of Object.entries(MARKET_BANDS[pool])) expect(QUICK_SELL[pool][r as Rarity]!).toBeLessThan(lo);
  });
});
