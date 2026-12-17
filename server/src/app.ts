
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import { ZodError } from 'zod';
import type { Config } from './config';
import type { Pool } from './db/pool';
import { AppError } from './lib/errors';
import { CardCatalog, catalogRoutes } from './modules/catalog';
import { authRoutes } from './modules/auth';
import { collectionRoutes } from './modules/collection';
import { deckRoutes } from './modules/decks';
import { profileRoutes } from './modules/profile';
import { matchRoutes } from './modules/matches';
import { MatchService } from './modules/matchService';
import { friendRoutes } from './modules/friends';
import { socialMatchRoutes } from './modules/invites';
import { matchmakingRoutes } from './modules/matchmaking';
import { competitionRoutes } from './modules/competitions';
import { CompetitionService } from './modules/competitionService';
import { rankingRoutes, rolloverRankedSeason } from './modules/rankings';
import { packRoutes } from './modules/packs';
import { paymentRoutes } from './modules/payments';
import { progressionRoutes, recordQuestProgress } from './modules/progression';
import { marketRoutes, expireListings } from './modules/market';
import { safetyRoutes } from './modules/safety';
import { countEvent, registerMetrics } from './lib/metrics';
import { serveClient } from './lib/static';
import { Realtime } from './realtime';
import { SESSION } from './modules/auth';

declare module 'fastify' {
  interface FastifyInstance {
    pool: Pool; config: Config; catalog: CardCatalog; realtime: Realtime; matches: MatchService;
    runMatcher: () => Promise<unknown[]>;
  }
}

export async function buildApp(opts: { config: Config; pool: Pool; logger?: boolean; background?: boolean }): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false, bodyLimit: 64 * 1024, trustProxy: (_addr: string, hop: number) => hop < opts.config.trustProxyHops,
    // Correlate logs with client reports: accept a sane upstream id (load balancer) or generate one; echoed back.
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
  });
  app.addHook('onRequest', async (req, reply) => {
    if (!/^[\w-]{8,64}$/.test(req.id)) req.id = randomUUID();
    reply.header('x-request-id', req.id);
  });
  const catalog = new CardCatalog(opts.pool);
  await catalog.reload();
  app.decorate('pool', opts.pool);
  app.decorate('config', opts.config);
  app.decorate('catalog', catalog);
  app.decorate('realtime', new Realtime());
  app.decorate('matches', new MatchService(app));
  app.decorate('competitions', new CompetitionService(app));
  app.matches.onFinish((c, r, abandoned) => app.competitions.onMatchFinished(c, r, abandoned));
  app.matches.onFinish(async (c, r, abandoned) => {
    await recordQuestProgress(c, r, abandoned);
    return () => countEvent(`match_finished:${r.mode}`);
  });

  // CSP: only our own origin. Inline style attributes are used by React components (rarity colours, bars).
  await app.register(helmet, {
    contentSecurityPolicy: opts.config.clientDist ? {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'"], connectSrc: ["'self'", 'wss:', 'ws:'], frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'self'"],
        formAction: ["'self'", 'https://checkout.stripe.com'], manifestSrc: ["'self'"], workerSrc: ["'self'"],
      },
    } : false,
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cors, { origin: opts.config.corsOrigins, credentials: true });
  await app.register(cookie);
  await app.register(jwt, { secret: opts.config.jwtSecret, sign: { expiresIn: SESSION.accessTtl } });
  // Signed-in players are limited per account, anonymous requests per IP: many players can share
  // one address (mobile carrier NAT, a school, a café) and must not throttle each other.
  await app.register(rateLimit, {
    max: opts.config.rateLimitPerMinute, timeWindow: '1 minute',
    keyGenerator: (req) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith('Bearer ')) {
        try { return `u:${app.jwt.verify<{ sub: string }>(auth.slice(7)).sub}`; } catch { /* fall back to the IP */ }
      }
      return `ip:${req.ip}`;
    },
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof ZodError)
      return reply.status(400).send({ error: 'validation', message: err.issues[0]?.message ?? 'Geçersiz istek.', issues: err.issues.map((i) => ({ code: i.path.join('.'), message: i.message })) });
    if (err instanceof AppError) return reply.status(err.status).send({ error: err.code, message: err.message, issues: err.issues });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'rate_limited', message: 'Çok fazla istek. Lütfen biraz bekleyin.' });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: 'bad_request', message: err.message });
    req.log.error(err);
    return reply.status(500).send({ error: 'internal', message: 'Sunucu hatası.' });
  });

  // Liveness (process up) and readiness (database reachable) for the orchestrator / load balancer.
  app.get('/api/health', { config: { rateLimit: false } }, async () => ({ ok: true }));
  app.get('/api/ready', { config: { rateLimit: false } }, async (_req, reply) => {
    try {
      await app.pool.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false });
    }
  });
  registerMetrics(app, opts.config.metricsToken);
  await app.register(catalogRoutes);
  await app.register(authRoutes);
  await app.register(collectionRoutes);
  await app.register(deckRoutes);
  await app.register(profileRoutes);
  await app.register(matchRoutes);
  await app.register(friendRoutes);
  await app.register(socialMatchRoutes);
  await app.register(matchmakingRoutes);
  await app.register(competitionRoutes);
  await app.register(rankingRoutes);
  await app.register(packRoutes);
  await app.register(paymentRoutes);
  await app.register(progressionRoutes);
  await app.register(marketRoutes);
  await app.register(safetyRoutes);

  if (opts.config.clientDist) await serveClient(app, opts.config.clientDist);

  await app.realtime.attach(app, opts.config.redisUrl);
  if (opts.background !== false) {
    app.addHook('onReady', async () => app.matches.startSweeper());
    // Slow jobs, once a minute: ranked season rollover and league/cup auto-settle of overdue fixtures.
    let slow: NodeJS.Timeout | null = null;
    app.addHook('onReady', async () => {
      slow = setInterval(() => {
        rolloverRankedSeason(app).catch((err) => app.log.error({ err }, 'ranked rollover failed'));
        app.competitions.autoSettle().catch((err) => app.log.error({ err }, 'auto-settle failed'));
        expireListings(app.pool).catch((err) => app.log.error({ err }, 'market expiry failed'));
      }, 60_000);
      slow.unref();
    });
    app.addHook('onClose', async () => { if (slow) clearInterval(slow); });
  }
  app.addHook('onClose', async () => app.matches.stop());
  return app;
}
