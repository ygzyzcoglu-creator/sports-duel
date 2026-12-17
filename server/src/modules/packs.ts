import { countEvent } from '../lib/metrics';
import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import {
  GEM_ONLY_SERIES, PACKS, RARITIES, chanceAtLeast, effectiveWeights, getPack, packCardCount, rollRarity,
  type CardDefinition, type Currency, type PackDef, type PackSlot, type Rarity, type Sport, type Weights,
} from '@sports-duel/shared';
import { authenticate } from './auth';
import { AppError, notFound } from '../lib/errors';
import { perUserLimit } from '../lib/rateLimit';
import { withTransaction, type Client } from '../db/pool';
import type { CardCatalog } from './catalog';

const sportSchema = z.enum(['football', 'basketball']);

/** Cards that can drop from a slot for a sport. */
function slotPool(catalog: CardCatalog, sport: Sport, slot: PackSlot) {
  return catalog.all().filter((c) => c.sport === sport && slot.series.includes(c.series)
    && (slot.pool === 'player' ? c.kind === 'player' : c.kind !== 'player'));
}

/** The weights actually used for a slot and sport: rarities with no card in the pool are removed. */
export function slotWeights(catalog: CardCatalog, sport: Sport, slot: PackSlot, weights: Weights = slot.weights) {
  const available = new Set(slotPool(catalog, sport, slot).map((c) => c.rarity as Rarity));
  return effectiveWeights(weights, available);
}

export interface PackOdds {
  slots: { label: string; count: number; weights: Weights }[];
  pity: { after: number; minRarity: Rarity; slotLabel: string; weights: Weights } | null;
  chance: { rarePlus: number; epicPlus: number; legendaryPlus: number; mythic: number };
}

export function packOdds(catalog: CardCatalog, pack: PackDef, sport: Sport): PackOdds {
  const slots = pack.slots.map((s) => ({ label: s.label, count: s.count, weights: slotWeights(catalog, sport, s) }));
  const w = (s: PackSlot) => slotWeights(catalog, sport, s);
  return {
    slots,
    pity: pack.pity ? {
      after: pack.pity.after, minRarity: pack.pity.minRarity, slotLabel: pack.slots[pack.pity.slot]!.label,
      weights: slotWeights(catalog, sport, pack.slots[pack.pity.slot]!, pack.pity.weights),
    } : null,
    chance: {
      rarePlus: chanceAtLeast(pack, 'rare', w), epicPlus: chanceAtLeast(pack, 'epic', w),
      legendaryPlus: chanceAtLeast(pack, 'legendary', w), mythic: chanceAtLeast(pack, 'mythic', w),
    },
  };
}

const atLeast = (r: Rarity, min: Rarity) => RARITIES.indexOf(r) >= RARITIES.indexOf(min);

export interface OpenResult {
  openingId: string;
  cards: { instanceId: string; card: CardDefinition; slot: string; tradable: boolean }[];
  pityUsed: boolean;
  wallet: { coins: number; gems: number };
}

/**
 * Opens a pack inside one transaction: charge, roll (crypto RNG), apply pity, grant instances, record.
 * `rng` is injectable only for tests.
 */
export async function openPack(c: Client, catalog: CardCatalog, userId: string, pack: PackDef, sport: Sport, currency: Currency,
  rng: (max: number) => number = randomInt, now = new Date()): Promise<OpenResult> {
  const price = pack.prices[currency];
  if (price === undefined) throw new AppError(422, 'wrong_currency', `${pack.name} ${currency === 'gems' ? 'Gems' : 'coin'} ile satılmıyor.`);
  // Defence in depth: premium series can only ever be paid for with gems, whatever the pack table says.
  if (currency !== 'gems' && pack.slots.some((s) => s.series.some((x) => GEM_ONLY_SERIES.includes(x)))) {
    throw new AppError(422, 'gems_only', 'Bu paket yalnızca Gems ile açılabilir.');
  }
  if (pack.window && (now < new Date(pack.window.from) || now >= new Date(pack.window.to))) {
    throw new AppError(409, 'not_on_sale', `${pack.name} şu an satışta değil.`);
  }
  const { rows: w } = await c.query<{ coins: number; gems: number }>('SELECT coins, gems FROM wallets WHERE user_id=$1 FOR UPDATE', [userId]);
  if (!w[0]) throw notFound('Cüzdan');
  if (pack.limit) {
    const since = pack.limit.per === 'day' ? `AND created_at >= date_trunc('day', now())` : '';
    const { rows } = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pack_openings WHERE user_id=$1 AND pack_id=$2 ${since}`, [userId, pack.id]);
    if (rows[0]!.n >= pack.limit.count) throw new AppError(409, 'limit_reached', `${pack.name} için ${pack.limit.per === 'day' ? 'günlük' : 'hesap'} sınırına (${pack.limit.count}) ulaştın.`);
  }
  if (Number(w[0][currency]) < price) throw new AppError(409, 'insufficient_funds', currency === 'gems' ? 'Yeterli Gems yok.' : 'Yeterli coin yok.');
  if (price > 0) {
    await c.query(`UPDATE wallets SET ${currency} = ${currency} - $2 WHERE user_id=$1`, [userId, price]);
    await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,$2,$3,'pack_purchase',$4)`, [userId, currency, -price, pack.id]);
  }

  let pityUsed = false;
  let misses = 0;
  if (pack.pity) {
    await c.query('INSERT INTO pack_pity (user_id, pack_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, pack.id]);
    misses = (await c.query<{ misses: number }>('SELECT misses FROM pack_pity WHERE user_id=$1 AND pack_id=$2 FOR UPDATE', [userId, pack.id])).rows[0]!.misses;
  }

  const drawn: { card: CardDefinition; slot: string }[] = [];
  pack.slots.forEach((slot, si) => {
    const pool = slotPool(catalog, sport, slot);
    for (let k = 0; k < slot.count; k++) {
      let weights = slotWeights(catalog, sport, slot);
      // Pity replaces the first card of the protected slot on the opening that reaches the threshold.
      if (pack.pity && pack.pity.slot === si && k === 0 && misses + 1 >= pack.pity.after) {
        const pw = slotWeights(catalog, sport, slot, pack.pity.weights);
        if (Object.keys(pw).length) { weights = pw; pityUsed = true; }
      }
      const rarity = rollRarity(weights, rng(10_000));
      const candidates = pool.filter((x) => x.rarity === rarity);
      const card = candidates[rng(candidates.length)]!;
      drawn.push({ card, slot: slot.label });
    }
  });

  const tradable = currency === 'coins';
  const source = `pack:${currency}`;
  const cards: OpenResult['cards'] = [];
  for (const d of drawn) {
    if (d.card.acquisition === 'paid_only' && currency !== 'gems') throw new Error(`paid_only card ${d.card.id} from ${currency}`);
    const { rows } = await c.query<{ id: string }>(
      'INSERT INTO user_cards (user_id, card_id, source, tradable) VALUES ($1,$2,$3,$4) RETURNING id', [userId, d.card.id, source, tradable]);
    cards.push({ instanceId: rows[0]!.id, card: d.card, slot: d.slot, tradable });
  }
  if (pack.pity) {
    const hit = drawn.some((d) => atLeast(d.card.rarity as Rarity, pack.pity!.minRarity));
    await c.query('UPDATE pack_pity SET misses=$3 WHERE user_id=$1 AND pack_id=$2', [userId, pack.id, hit ? 0 : misses + 1]);
  }
  const { rows: op } = await c.query<{ id: string }>(
    `INSERT INTO pack_openings (user_id, pack_id, sport, currency, price, cards, pity_used) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [userId, pack.id, sport, currency, price,
      JSON.stringify(cards.map((x) => ({ instanceId: x.instanceId, cardId: x.card.id, rarity: x.card.rarity, slot: x.slot }))), pityUsed]);
  const wallet = (await c.query<{ coins: number; gems: number }>('SELECT coins::float8 AS coins, gems::float8 AS gems FROM wallets WHERE user_id=$1', [userId])).rows[0]!;
  return { openingId: op[0]!.id, cards, pityUsed, wallet };
}

export async function packRoutes(app: FastifyInstance) {
  app.get('/api/packs', { preHandler: authenticate }, async (req) => {
    const { sport } = z.object({ sport: sportSchema.default('football') }).parse(req.query);
    const uid = req.user.sub;
    const [counts, pity] = await Promise.all([
      app.pool.query<{ pack_id: string; total: number; today: number }>(
        `SELECT pack_id, count(*)::int AS total, count(*) FILTER (WHERE created_at >= date_trunc('day', now()))::int AS today
         FROM pack_openings WHERE user_id=$1 GROUP BY pack_id`, [uid]),
      app.pool.query<{ pack_id: string; misses: number }>('SELECT pack_id, misses FROM pack_pity WHERE user_id=$1', [uid]),
    ]);
    const now = new Date();
    return {
      sport,
      packs: PACKS.map((p) => {
        const opened = counts.rows.find((r) => r.pack_id === p.id);
        const used = p.limit ? (p.limit.per === 'day' ? opened?.today ?? 0 : opened?.total ?? 0) : null;
        const onSale = !p.window || (now >= new Date(p.window.from) && now < new Date(p.window.to));
        return {
          id: p.id, name: p.name, tagline: p.tagline, theme: p.theme, prices: p.prices, cardCount: packCardCount(p),
          limit: p.limit ? { ...p.limit, used } : null, window: p.window ?? null, onSale,
          pityProgress: p.pity ? { misses: pity.rows.find((r) => r.pack_id === p.id)?.misses ?? 0, after: p.pity.after } : null,
          odds: app.catalog.memo(`odds:${p.id}:${sport}`, () => packOdds(app.catalog, p, sport)),
        };
      }),
    };
  });

  app.post('/api/packs/:id/open', { preHandler: authenticate, config: perUserLimit(app, 30, '1 minute') }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const { sport, currency } = z.object({ sport: sportSchema, currency: z.enum(['coins', 'gems']) }).parse(req.body);
    const pack = getPack(id);
    if (!pack) throw notFound('Paket');
    const result = await withTransaction(app.pool, (c) => openPack(c, app.catalog, req.user.sub, pack, sport, currency));
    countEvent(`pack_opened:${pack.id}:${currency}`);
    return result;
  });

  app.get('/api/packs/history', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query(
      `SELECT id, pack_id, sport, currency, price, cards, pity_used, created_at FROM pack_openings WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30`, [req.user.sub]);
    return { openings: rows.map((r) => ({ id: r.id, packId: r.pack_id, sport: r.sport, currency: r.currency, price: r.price, cards: r.cards, pityUsed: r.pity_used, at: r.created_at.toISOString() })) };
  });
}

