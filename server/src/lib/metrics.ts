import type { FastifyInstance } from 'fastify';
import { timingSafeEqual } from 'node:crypto';

/**
 * Minimal Prometheus exposition (no extra dependency): request counters and latency histogram per route,
 * plus gauges sampled at scrape time. Scraped at GET /api/metrics with `Authorization: Bearer <METRICS_TOKEN>`.
 */
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

interface Hist { counts: number[]; sum: number; count: number }
const requests = new Map<string, number>();
const latency = new Map<string, Hist>();
const counters = new Map<string, number>();

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${k}="${esc(v)}"`).join(',')}}`;

/** Business counters (packs opened, purchases settled, ...). */
export function countEvent(name: string, by = 1) { counters.set(name, (counters.get(name) ?? 0) + by); }

export function observeRequest(method: string, route: string, status: number, seconds: number) {
  const key = labels({ method, route, status: String(status) });
  requests.set(key, (requests.get(key) ?? 0) + 1);
  const lk = labels({ method, route });
  const h = latency.get(lk) ?? { counts: BUCKETS.map(() => 0), sum: 0, count: 0 };
  BUCKETS.forEach((b, i) => { if (seconds <= b) h.counts[i]!++; });
  h.sum += seconds; h.count++;
  latency.set(lk, h);
}

export function renderMetrics(gauges: Record<string, number>) {
  const out: string[] = [];
  out.push('# HELP sd_http_requests_total HTTP requests by route and status.', '# TYPE sd_http_requests_total counter');
  for (const [k, v] of requests) out.push(`sd_http_requests_total${k} ${v}`);
  out.push('# HELP sd_http_request_duration_seconds HTTP request latency.', '# TYPE sd_http_request_duration_seconds histogram');
  for (const [k, h] of latency) {
    const base = k.slice(1, -1);
    BUCKETS.forEach((b, i) => out.push(`sd_http_request_duration_seconds_bucket{${base},le="${b}"} ${h.counts[i]}`));
    out.push(`sd_http_request_duration_seconds_bucket{${base},le="+Inf"} ${h.count}`);
    out.push(`sd_http_request_duration_seconds_sum{${base}} ${h.sum.toFixed(6)}`, `sd_http_request_duration_seconds_count{${base}} ${h.count}`);
  }
  out.push('# HELP sd_events_total Game and economy events.', '# TYPE sd_events_total counter');
  for (const [k, v] of counters) out.push(`sd_events_total${labels({ event: k })} ${v}`);
  for (const [name, v] of Object.entries(gauges)) out.push(`# TYPE ${name} gauge`, `${name} ${v}`);
  return out.join('\n') + '\n';
}

export function registerMetrics(app: FastifyInstance, token: string | undefined) {
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url ?? 'unmatched';
    if (route === '/api/metrics') return;
    observeRequest(req.method, route, reply.statusCode, reply.elapsedTime / 1000);
  });

  app.get('/api/metrics', { config: { rateLimit: false } }, async (req, reply) => {
    // Disabled unless a token is configured; constant-time comparison.
    const given = Buffer.from(String(req.headers.authorization ?? ''));
    const want = Buffer.from(`Bearer ${token ?? ''}`);
    if (!token || given.length !== want.length || !timingSafeEqual(given, want)) return reply.status(404).send({ error: 'not_found', message: 'Bulunamadı.' });
    const [q, m] = await Promise.all([
      app.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM mm_queue'),
      app.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM matches WHERE status='active'`),
    ]);
    const mem = process.memoryUsage();
    reply.type('text/plain; version=0.0.4');
    return renderMetrics({
      sd_matchmaking_queue: q.rows[0]!.n,
      sd_matches_active: m.rows[0]!.n,
      sd_sockets_connected: app.realtime.io?.engine.clientsCount ?? 0,
      sd_db_pool_total: app.pool.totalCount,
      sd_db_pool_idle: app.pool.idleCount,
      sd_db_pool_waiting: app.pool.waitingCount,
      sd_process_resident_bytes: mem.rss,
      sd_process_heap_used_bytes: mem.heapUsed,
      sd_process_uptime_seconds: Math.round(process.uptime()),
    });
  });
}
