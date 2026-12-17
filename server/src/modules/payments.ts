import { countEvent } from '../lib/metrics';
import type { FastifyInstance } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { GEM_BUNDLES, MONTHLY_SPEND_LIMIT_MINOR, getBundle, type GemBundle } from '@sports-duel/shared';
import { authenticate } from './auth';
import { AppError, notFound } from '../lib/errors';
import { perUserLimit } from '../lib/rateLimit';
import { withTransaction, type Client } from '../db/pool';
import type { Config } from '../config';

/* -------------------------------------------------------------------------- */
/* Providers                                                                   */
/* -------------------------------------------------------------------------- */

export interface CheckoutRequest { purchaseId: string; bundle: GemBundle; userId: string; successUrl: string; cancelUrl: string }
export interface PaymentProvider {
  id: 'stripe' | 'sandbox';
  createCheckout(r: CheckoutRequest): Promise<{ ref: string; url: string }>;
}

/** Stripe Checkout via its REST API (no SDK needed). Gems are credited only from the signed webhook. */
export class StripeProvider implements PaymentProvider {
  readonly id = 'stripe' as const;
  constructor(private secretKey: string, private fetchImpl: typeof fetch = fetch) {}

  async createCheckout(r: CheckoutRequest) {
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': r.bundle.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(r.bundle.price),
      'line_items[0][price_data][product_data][name]': `SPORTS DUEL — ${r.bundle.gems + r.bundle.bonus} Gems`,
      client_reference_id: r.purchaseId,
      'metadata[purchase_id]': r.purchaseId,
      'payment_intent_data[metadata][purchase_id]': r.purchaseId,
      success_url: r.successUrl,
      cancel_url: r.cancelUrl,
    });
    const res = await this.fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.secretKey}`, 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': r.purchaseId },
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: { message?: string } };
    if (!res.ok || !body.id || !body.url) throw new AppError(502, 'payment_provider', 'Ödeme sağlayıcısına ulaşılamadı. Lütfen tekrar dene.');
    return { ref: body.id, url: body.url };
  }
}

/** Development-only provider: shows a clearly labelled test page; never moves money. */
export class SandboxProvider implements PaymentProvider {
  readonly id = 'sandbox' as const;
  constructor(private appOrigin: string) {}
  async createCheckout(r: CheckoutRequest) {
    return { ref: `sbx_${r.purchaseId}`, url: `${this.appOrigin}/shop/sandbox/${r.purchaseId}` };
  }
}

export function pickProvider(cfg: Config): PaymentProvider | null {
  if (cfg.payments.stripeSecretKey && cfg.payments.stripeWebhookSecret) return new StripeProvider(cfg.payments.stripeSecretKey);
  if (cfg.payments.sandbox) return new SandboxProvider(cfg.appOrigin);
  return null;
}

/**
 * Verifies a Stripe webhook signature (`Stripe-Signature: t=…,v1=…`): HMAC-SHA256 over "t.payload",
 * constant-time compare, and a timestamp tolerance against replays.
 */
export function verifyStripeSignature(payload: string, header: string | undefined, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${payload}`).digest();
  return sigs.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/* -------------------------------------------------------------------------- */
/* Settlement (shared by every provider)                                       */
/* -------------------------------------------------------------------------- */

export type Outcome = 'paid' | 'failed' | 'expired' | 'refunded';

/**
 * Applies a provider outcome to a purchase exactly once. Gems are credited on `paid` and clawed back
 * (as far as the balance allows) on `refunded`. Returns the user to notify, or null if nothing changed.
 */
export async function settlePurchase(c: Client, where: { id?: string; providerRef?: string; paymentRef?: string }, outcome: Outcome, paymentRef?: string) {
  const { rows } = await c.query(
    `SELECT * FROM purchases WHERE ${where.id ? 'id=$1' : where.providerRef ? 'provider_ref=$1' : 'payment_ref=$1'} FOR UPDATE`,
    [where.id ?? where.providerRef ?? where.paymentRef]);
  const p = rows[0];
  if (!p) return null;
  if (outcome === 'paid') {
    if (p.status !== 'pending' && p.status !== 'expired') return null; // already handled (webhooks retry)
    await c.query(`UPDATE purchases SET status='paid', paid_at=now(), payment_ref=coalesce($2, payment_ref) WHERE id=$1`, [p.id, paymentRef ?? null]);
    await c.query('UPDATE wallets SET gems = gems + $2 WHERE user_id=$1', [p.user_id, p.gems]);
    await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'gems',$2,'gem_purchase',$3)`, [p.user_id, p.gems, p.id]);
    countEvent(`purchase_paid:${p.provider}`);
    return p.user_id as string;
  }
  if (outcome === 'refunded') {
    if (p.status !== 'paid') return null;
    const { rows: w } = await c.query<{ gems: number }>('SELECT gems FROM wallets WHERE user_id=$1 FOR UPDATE', [p.user_id]);
    const claw = Math.min(w[0]!.gems, p.gems);
    await c.query(`UPDATE purchases SET status='refunded', refunded_at=now(), gems_clawed=$2 WHERE id=$1`, [p.id, claw]);
    countEvent(`purchase_refunded:${p.provider}`);
    if (claw > 0) {
      await c.query('UPDATE wallets SET gems = gems - $2 WHERE user_id=$1', [p.user_id, claw]);
      await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason, ref) VALUES ($1,'gems',$2,'gem_refund',$3)`, [p.user_id, -claw, p.id]);
    }
    return p.user_id as string;
  }
  if (p.status !== 'pending') return null;
  await c.query('UPDATE purchases SET status=$2 WHERE id=$1', [p.id, outcome]);
  return p.user_id as string;
}

/** Records a provider event id; returns false if it was already processed. */
async function firstTime(c: Client, provider: string, eventId: string, type: string) {
  const { rowCount } = await c.query(
    'INSERT INTO payment_events (provider, event_id, type) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [provider, eventId, type]);
  return rowCount === 1;
}

/* -------------------------------------------------------------------------- */
/* Routes                                                                      */
/* -------------------------------------------------------------------------- */

const purchaseDto = (p: Record<string, any>) => ({
  id: p.id, bundleId: p.bundle_id, gems: p.gems, amount: p.amount, currency: p.currency, provider: p.provider,
  status: p.status, createdAt: p.created_at.toISOString(), paidAt: p.paid_at?.toISOString() ?? null,
});

export async function paymentRoutes(app: FastifyInstance, opts: { provider?: PaymentProvider | null } = {}) {
  const provider = opts.provider !== undefined ? opts.provider : pickProvider(app.config);
  const notifyWallet = (uid: string | null) => { if (uid) app.realtime.toUser(uid, 'wallet:update', {}); };

  app.get('/api/shop', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query<{ spent: number }>(
      `SELECT coalesce(sum(amount),0)::int AS spent FROM purchases WHERE user_id=$1 AND status='paid' AND paid_at > now() - interval '30 days'`, [req.user.sub]);
    return {
      bundles: GEM_BUNDLES,
      payments: provider ? { provider: provider.id, live: provider.id === 'stripe' } : null,
      spending: { last30Days: rows[0]!.spent, monthlyLimit: MONTHLY_SPEND_LIMIT_MINOR },
    };
  });

  app.get('/api/shop/purchases', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query('SELECT * FROM purchases WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30', [req.user.sub]);
    return { purchases: rows.map(purchaseDto) };
  });

  app.get('/api/shop/purchases/:id', { preHandler: authenticate }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { rows } = await app.pool.query('SELECT * FROM purchases WHERE id=$1 AND user_id=$2', [id, req.user.sub]);
    if (!rows[0]) throw notFound('Satın alma');
    return { purchase: purchaseDto(rows[0]) };
  });

  app.post('/api/shop/checkout', { preHandler: authenticate, config: perUserLimit(app, 10, '1 minute') }, async (req, reply) => {
    const { bundleId } = z.object({ bundleId: z.string() }).parse(req.body);
    const bundle = getBundle(bundleId);
    if (!bundle) throw notFound('Gem paketi');
    if (!provider) throw new AppError(503, 'payments_unavailable', 'Ödeme sistemi henüz yapılandırılmadı; şu an Gems satın alınamaz.');
    const uid = req.user.sub;
    const purchase = await withTransaction(app.pool, async (c) => {
      await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [uid]); // serialise a user's checkouts for the limit check
      const { rows } = await c.query<{ spent: number }>(
        `SELECT coalesce(sum(amount),0)::int AS spent FROM purchases WHERE user_id=$1
           AND (status='paid' AND paid_at > now() - interval '30 days' OR status='pending' AND created_at > now() - interval '1 hour')`, [uid]);
      if (rows[0]!.spent + bundle.price > MONTHLY_SPEND_LIMIT_MINOR) {
        throw new AppError(409, 'spend_limit', 'Aylık harcama sınırına ulaştın. Bu sınır oyuncuları korumak içindir.');
      }
      const ins = await c.query(
        `INSERT INTO purchases (user_id, bundle_id, gems, amount, currency, provider) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [uid, bundle.id, bundle.gems + bundle.bonus, bundle.price, bundle.currency, provider.id]);
      return ins.rows[0]!;
    });
    const session = await provider.createCheckout({
      purchaseId: purchase.id, bundle, userId: uid,
      successUrl: `${app.config.appOrigin}/shop?purchase=${purchase.id}`, cancelUrl: `${app.config.appOrigin}/shop?cancelled=${purchase.id}`,
    }).catch(async (err) => {
      await app.pool.query(`UPDATE purchases SET status='failed' WHERE id=$1`, [purchase.id]);
      throw err;
    });
    await app.pool.query('UPDATE purchases SET provider_ref=$2 WHERE id=$1', [purchase.id, session.ref]);
    reply.status(201);
    return { purchaseId: purchase.id, url: session.url, provider: provider.id };
  });

  // Stripe webhook: needs the raw body for the signature, so it lives in its own plugin scope.
  if (app.config.payments.stripeWebhookSecret) {
    const secret = app.config.payments.stripeWebhookSecret;
    await app.register(async (scope) => {
      scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
      scope.post('/api/payments/stripe/webhook', { config: { rateLimit: false } }, async (req, reply) => {
        const raw = req.body as string;
        if (!verifyStripeSignature(raw, req.headers['stripe-signature'] as string | undefined, secret)) {
          return reply.status(400).send({ error: 'bad_signature', message: 'Geçersiz imza.' });
        }
        const event = JSON.parse(raw) as { id: string; type: string; data: { object: Record<string, any> } };
        const obj = event.data.object;
        const uid = await withTransaction(app.pool, async (c) => {
          if (!(await firstTime(c, 'stripe', event.id, event.type))) return null;
          switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
              return obj.payment_status === 'paid' ? settlePurchase(c, { providerRef: obj.id }, 'paid', obj.payment_intent ?? undefined) : null;
            case 'checkout.session.async_payment_failed': return settlePurchase(c, { providerRef: obj.id }, 'failed');
            case 'checkout.session.expired': return settlePurchase(c, { providerRef: obj.id }, 'expired');
            case 'charge.refunded': return obj.payment_intent ? settlePurchase(c, { paymentRef: obj.payment_intent }, 'refunded') : null;
            default: return null;
          }
        });
        notifyWallet(uid);
        return { received: true };
      });
    });
  }

  // Sandbox: the purchase owner confirms or cancels on a page that clearly says no money moves.
  if (provider?.id === 'sandbox') {
    app.post('/api/payments/sandbox/:id/complete', { preHandler: authenticate }, async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const { outcome } = z.object({ outcome: z.enum(['paid', 'failed']) }).parse(req.body);
      const uid = await withTransaction(app.pool, async (c) => {
        const { rows } = await c.query(`SELECT user_id, provider FROM purchases WHERE id=$1`, [id]);
        if (!rows[0] || rows[0].user_id !== req.user.sub || rows[0].provider !== 'sandbox') throw notFound('Satın alma');
        if (!(await firstTime(c, 'sandbox', `${id}:${outcome}`, outcome))) return null;
        return settlePurchase(c, { id }, outcome, `sbx_pay_${id}`);
      });
      notifyWallet(uid);
      const { rows } = await app.pool.query('SELECT * FROM purchases WHERE id=$1', [id]);
      return { purchase: purchaseDto(rows[0]) };
    });
  }
}
