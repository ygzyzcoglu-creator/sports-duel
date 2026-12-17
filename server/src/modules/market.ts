import { countEvent } from '../lib/metrics';
import { SAFETY, blockedEither, flagAbuse } from './safety';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MARKET_BANDS, MARKET_RULES, QUICK_SELL, marketFee, type CardDefinition } from '@sports-duel/shared';
import { authenticate } from './auth';
import { AppError, notFound } from '../lib/errors';
import { withTransaction, type Client, type Queryable } from '../db/pool';
import { perUserLimit } from '../lib/rateLimit';

const pool = (c: CardDefinition) => (c.kind === 'player' ? 'player' : 'tactic');
export const priceBand = (c: CardDefinition): [number, number] | null => MARKET_BANDS[pool(c)][c.rarity] ?? null;
export const quickSellValue = (c: CardDefinition) => QUICK_SELL[pool(c)][c.rarity] ?? 0;

async function ledger(c: Client, userId: string, delta: number, reason: string, ref: string) {
  await c.query('UPDATE wallets SET coins = coins + $2 WHERE user_id=$1', [userId, delta]);
  await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'coins',$2,$3,$4)`, [userId, delta, reason, ref]);
}

/** True when the instance is referenced by any of the user's decks (lineup or tactic deck). */
async function inAnyDeck(q: Queryable, userId: string, instanceId: string) {
  const { rows } = await q.query(
    `SELECT 1 FROM decks WHERE user_id=$1 AND (lineup ? $2 OR tactics ? $2) LIMIT 1`, [userId, instanceId]);
  return rows.length > 0;
}

/** Locks a card the user wants to part with and checks it may leave the account. */
async function lockSellable(c: Client, userId: string, instanceId: string) {
  const { rows } = await c.query<{ card_id: string; tradable: boolean; locked: boolean }>(
    'SELECT card_id, tradable, locked FROM user_cards WHERE id=$1 AND user_id=$2 FOR UPDATE', [instanceId, userId]);
  const row = rows[0];
  if (!row) throw notFound('Kart');
  if (!row.tradable) throw new AppError(409, 'account_bound', 'Bu kart hesaba bağlı; satılamaz (başlangıç ya da Gems ile alınmış).');
  if (row.locked) throw new AppError(409, 'card_locked', 'Bu kart zaten pazarda.');
  if (await inAnyDeck(c, userId, instanceId)) throw new AppError(409, 'in_deck', 'Önce kartı destelerinden çıkar.');
  return row.card_id;
}

/** Expires overdue listings and returns the cards to their sellers. */
export async function expireListings(q: Queryable) {
  const { rows } = await q.query<{ user_card_id: string; seller_id: string }>(
    `UPDATE market_listings SET status='expired', closed_at=now() WHERE status='active' AND expires_at <= now() RETURNING user_card_id, seller_id`);
  if (rows.length) await q.query('UPDATE user_cards SET locked=false WHERE id = ANY($1)', [rows.map((r) => r.user_card_id)]);
  return rows;
}

const listingDto = (r: ListingRow, viewer: string) => ({
  id: r.id, cardId: r.card_id, price: r.price, fee: r.fee, status: r.status, seller: r.seller_name,
  mine: r.seller_id === viewer, createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString(),
});
interface ListingRow {
  id: string; card_id: string; price: number; fee: number; status: string; seller_id: string; seller_name: string;
  created_at: Date; expires_at: Date;
}

export async function marketRoutes(app: FastifyInstance) {
  const touch = (...users: string[]) => users.forEach((u) => app.realtime.toUser(u, 'wallet:update'));

  app.get('/api/market', { preHandler: authenticate }, async (req) => {
    const f = z.object({
      sport: z.enum(['football', 'basketball']).optional(),
      kind: z.enum(['player', 'attack', 'defense', 'poison']).optional(),
      rarity: z.enum(['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic']).optional(),
      q: z.string().max(40).optional(),
      sort: z.enum(['new', 'price_asc', 'price_desc']).default('new'),
    }).parse(req.query);
    await expireListings(app.pool);
    const { rows } = await app.pool.query<ListingRow>(
      `SELECT l.*, u.username AS seller_name FROM market_listings l JOIN users u ON u.id=l.seller_id
       WHERE l.status='active' ORDER BY l.created_at DESC LIMIT 500`);
    const q = f.q?.toLowerCase();
    const list = rows.filter((r) => {
      const c = app.catalog.get(r.card_id);
      return c && (!f.sport || c.sport === f.sport) && (!f.kind || c.kind === f.kind) && (!f.rarity || c.rarity === f.rarity)
        && (!q || c.name.toLowerCase().includes(q));
    });
    if (f.sort === 'price_asc') list.sort((a, b) => a.price - b.price);
    if (f.sort === 'price_desc') list.sort((a, b) => b.price - a.price);
    return { listings: list.slice(0, 100).map((r) => listingDto(r, req.user.sub)), rules: MARKET_RULES };
  });

  app.get('/api/market/mine', { preHandler: authenticate }, async (req) => {
    await expireListings(app.pool);
    const { rows } = await app.pool.query<ListingRow>(
      `SELECT l.*, u.username AS seller_name FROM market_listings l JOIN users u ON u.id=l.seller_id
       WHERE l.seller_id=$1 OR l.buyer_id=$1 ORDER BY l.created_at DESC LIMIT 50`, [req.user.sub]);
    return { listings: rows.map((r) => ({ ...listingDto(r, req.user.sub), bought: r.seller_id !== req.user.sub })) };
  });

  /** Price guidance for one card: allowed band and the last sale prices. */
  app.get('/api/market/price/:cardId', { preHandler: authenticate }, async (req) => {
    const { cardId } = z.object({ cardId: z.string() }).parse(req.params);
    const card = app.catalog.get(cardId);
    if (!card) throw notFound('Kart');
    const { rows } = await app.pool.query<{ price: number; closed_at: Date }>(
      `SELECT price, closed_at FROM market_listings WHERE card_id=$1 AND status='sold' ORDER BY closed_at DESC LIMIT 10`, [cardId]);
    return { band: priceBand(card), quickSell: quickSellValue(card), recentSales: rows.map((r) => ({ price: r.price, at: r.closed_at.toISOString() })) };
  });

  app.post('/api/market/listings', { preHandler: authenticate, config: perUserLimit(app, 20, '1 minute') }, async (req, reply) => {
    const body = z.object({ instanceId: z.string().uuid(), price: z.number().int().positive() }).parse(req.body);
    const uid = req.user.sub;
    const listing = await withTransaction(app.pool, async (c) => {
      const { rows: u } = await c.query<{ level: number }>('SELECT level FROM users WHERE id=$1', [uid]);
      if ((u[0]?.level ?? 1) < MARKET_RULES.minLevelToSell)
        throw new AppError(403, 'level_too_low', `Pazarda satış için en az ${MARKET_RULES.minLevelToSell}. seviye gerekir.`);
      const cardId = await lockSellable(c, uid, body.instanceId);
      const card = app.catalog.get(cardId)!;
      const band = priceBand(card);
      if (!band) throw new AppError(409, 'not_listable', 'Bu kart pazarda satılamaz.');
      if (body.price < band[0] || body.price > band[1])
        throw new AppError(422, 'price_out_of_band', `Fiyat ${band[0]}–${band[1]} coin arasında olmalı.`);
      const { rows: n } = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM market_listings WHERE seller_id=$1 AND status='active'`, [uid]);
      if (n[0]!.n >= MARKET_RULES.maxActiveListings)
        throw new AppError(409, 'listing_limit', `Aynı anda en fazla ${MARKET_RULES.maxActiveListings} ilan.`);
      await c.query('UPDATE user_cards SET locked=true WHERE id=$1', [body.instanceId]);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO market_listings (seller_id, user_card_id, card_id, price, fee, expires_at)
         VALUES ($1,$2,$3,$4,$5, now() + make_interval(hours => $6)) RETURNING id`,
        [uid, body.instanceId, cardId, body.price, marketFee(body.price), MARKET_RULES.listingHours]);
      return rows[0]!;
    });
    reply.status(201);
    return { listingId: listing.id, fee: marketFee(body.price) };
  });

  app.delete('/api/market/listings/:id', { preHandler: authenticate }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ user_card_id: string }>(
        `UPDATE market_listings SET status='cancelled', closed_at=now() WHERE id=$1 AND seller_id=$2 AND status='active' RETURNING user_card_id`,
        [id, req.user.sub]);
      if (!rows[0]) throw notFound('Aktif ilan');
      await c.query('UPDATE user_cards SET locked=false WHERE id=$1', [rows[0].user_card_id]);
    });
    return { ok: true };
  });

  app.post('/api/market/listings/:id/buy', { preHandler: authenticate, config: perUserLimit(app, 30, '1 minute') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const uid = req.user.sub;
    const result = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ seller_id: string; user_card_id: string; card_id: string; price: number; fee: number; status: string; expires_at: Date }>(
        'SELECT seller_id, user_card_id, card_id, price, fee, status, expires_at FROM market_listings WHERE id=$1 FOR UPDATE', [id]);
      const l = rows[0];
      if (!l || l.status !== 'active' || l.expires_at <= new Date()) throw new AppError(409, 'listing_gone', 'Bu ilan artık geçerli değil.');
      if (l.seller_id === uid) throw new AppError(409, 'own_listing', 'Kendi ilanını satın alamazsın.');
      if (await blockedEither(c, uid, l.seller_id)) throw new AppError(403, 'blocked', 'Bu satıcıdan alım yapamazsın.');
      // Funnelling coins between two accounts through overpriced listings: cap purchases per seller per day.
      const pairBuys = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM market_listings WHERE buyer_id=$1 AND seller_id=$2 AND status='sold' AND closed_at > now() - interval '1 day'`, [uid, l.seller_id]);
      if (pairBuys.rows[0]!.n >= SAFETY.marketPairPerDay) {
        // Outside this transaction: it is rolled back by the error below, the flag must persist.
        await flagAbuse(app.pool, uid, l.seller_id, 'market_pair_limit', { listing: id, price: l.price });
        throw new AppError(429, 'seller_limit', `Aynı satıcıdan günde en fazla ${SAFETY.marketPairPerDay} kart alabilirsin.`);
      }
      const { rows: w } = await c.query<{ coins: string }>('SELECT coins FROM wallets WHERE user_id=$1 FOR UPDATE', [uid]);
      if (Number(w[0]?.coins ?? 0) < l.price) throw new AppError(409, 'insufficient_funds', 'Yeterli coin yok.');
      await ledger(c, uid, -l.price, 'market_buy', id);
      await ledger(c, l.seller_id, l.price - l.fee, 'market_sale', id);
      // Ownership moves; the card stays tradable for the buyer (bought with free coins).
      const moved = await c.query(
        `UPDATE user_cards SET user_id=$2, source='market', tradable=true, locked=false, acquired_at=now() WHERE id=$1 AND user_id=$3`,
        [l.user_card_id, uid, l.seller_id]);
      if (moved.rowCount !== 1) throw new AppError(409, 'listing_gone', 'Bu ilan artık geçerli değil.');
      await c.query(`UPDATE market_listings SET status='sold', buyer_id=$2, closed_at=now() WHERE id=$1`, [id, uid]);
      return { sellerId: l.seller_id, instanceId: l.user_card_id, cardId: l.card_id, price: l.price };
    });
    touch(uid, result.sellerId);
    countEvent('market_sale');
    return { instanceId: result.instanceId, cardId: result.cardId, price: result.price };
  });

  /** Instant sale to the game for a fixed, low value (a coin sink; always below the market floor). */
  app.post('/api/collection/:id/quick-sell', { preHandler: authenticate, config: perUserLimit(app, 60, '1 minute') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const uid = req.user.sub;
    const coins = await withTransaction(app.pool, async (c) => {
      const cardId = await lockSellable(c, uid, id);
      const value = quickSellValue(app.catalog.get(cardId)!);
      await c.query('DELETE FROM user_cards WHERE id=$1', [id]);
      await ledger(c, uid, value, 'quick_sell', cardId);
      return value;
    });
    return { coins };
  });
}
