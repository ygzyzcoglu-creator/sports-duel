import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import type { Pool } from '../src/db/pool';
import { loadConfig } from '../src/config';
import { registerUser, setupTestApp } from './helpers';

const TOKEN = 'metrics-token-for-tests-0123456789';
let app: FastifyInstance;
let pool: Pool;
beforeAll(async () => {
  ({ app, pool } = await setupTestApp({ metricsToken: TOKEN, clientDist: fileURLToPath(new URL('./fixtures/client', import.meta.url)) }));
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('operations', () => {
  it('liveness, readiness and request ids', async () => {
    expect((await app.inject('/api/health')).json()).toEqual({ ok: true });
    const ready = await app.inject('/api/ready');
    expect(ready.json()).toEqual({ ok: true });
    expect(ready.headers['x-request-id']).toMatch(/^[\w-]{8,64}$/);
    const echoed = await app.inject({ url: '/api/health', headers: { 'x-request-id': 'lb-req-12345678' } });
    expect(echoed.headers['x-request-id']).toBe('lb-req-12345678');
    const bogus = await app.inject({ url: '/api/health', headers: { 'x-request-id': 'bad id<script>' } });
    expect(bogus.headers['x-request-id']).not.toContain('<');
  });

  it('metrics need the bearer token and expose request counters and gauges', async () => {
    const u = await registerUser(app);
    await app.inject({ url: '/api/profile', headers: u.auth });
    expect((await app.inject('/api/metrics')).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/metrics', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(404);
    const m = await app.inject({ url: '/api/metrics', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(m.statusCode).toBe(200);
    expect(m.headers['content-type']).toContain('text/plain');
    expect(m.body).toContain('sd_http_requests_total{method="GET",route="/api/profile",status="200"} 1');
    expect(m.body).toContain('sd_http_request_duration_seconds_bucket{method="GET",route="/api/profile",le="+Inf"} 1');
    expect(m.body).toContain('sd_events_total{event="user_registered"}');
    expect(m.body).toMatch(/sd_matches_active \d+/);
    expect(m.body).toMatch(/sd_db_pool_total \d+/);
  });

  it('serves the web client with CSP, long-cached assets and SPA fallback; unknown API paths stay 404 JSON', async () => {
    const index = await app.inject('/');
    expect(index.statusCode).toBe(200);
    expect(index.body).toContain('<div id="root">');
    expect(index.headers['content-security-policy']).toContain("default-src 'self'");
    expect(index.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(index.headers['cache-control']).toBe('no-cache');
    const deep = await app.inject('/leagues/some-id');
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toContain('<div id="root">');
    const asset = await app.inject('/assets/app-abc123.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    const api = await app.inject('/api/nope');
    expect(api.statusCode).toBe(404);
    expect(api.json().error).toBe('not_found');
    expect((await app.inject({ method: 'POST', url: '/somewhere' })).statusCode).toBe(404);
  });

  it('production config refuses weak secrets and never enables the payment sandbox', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' } as NodeJS.ProcessEnv)).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://x', METRICS_TOKEN: 'short' } as NodeJS.ProcessEnv)).toThrow(/METRICS_TOKEN/);
    const cfg = loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://x', PAYMENTS_SANDBOX: 'true' } as NodeJS.ProcessEnv);
    expect(cfg.payments.sandbox).toBe(false);
  });

  it('playtest deployments: sandbox payments only with PLAYTEST_MODE and never with Stripe; Render origin is picked up', () => {
    const base = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://x' };
    const cfg = loadConfig({ ...base, PLAYTEST_MODE: 'true', RENDER_EXTERNAL_URL: 'https://sd.onrender.com' } as NodeJS.ProcessEnv);
    expect(cfg.payments.sandbox).toBe(true);
    expect(cfg.appOrigin).toBe('https://sd.onrender.com');
    expect(cfg.corsOrigins).toEqual(['https://sd.onrender.com']);
    expect(() => loadConfig({ ...base, PLAYTEST_MODE: 'true', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh' } as NodeJS.ProcessEnv)).toThrow(/PLAYTEST_MODE/);
    expect(loadConfig({ ...base, APP_ORIGIN: 'https://game.example', RENDER_EXTERNAL_URL: 'https://sd.onrender.com' } as NodeJS.ProcessEnv).appOrigin).toBe('https://game.example');
  });
});

describe('rate limiting', () => {
  it('limits signed-in players per account, not per shared IP', async () => {
    const t = await setupTestApp({ rateLimitPerMinute: 20 });
    try {
      const a = await registerUser(t.app);
      const b = await registerUser(t.app); // same (inject) IP as A
      const hit = (u: typeof a) => t.app.inject({ url: '/api/profile', headers: u.auth });
      for (let i = 0; i < 20; i++) expect((await hit(a)).statusCode).toBe(200);
      const limited = await hit(a);
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error).toBe('rate_limited');
      expect((await hit(b)).statusCode).toBe(200);
      // A forged token does not get its own bucket: it falls back to the IP and is rejected anyway.
      expect((await t.app.inject({ url: '/api/profile', headers: { authorization: 'Bearer forged' } })).statusCode).toBe(401);
    } finally {
      await t.app.close(); await t.pool.end();
    }
  });
});
