import type { FastifyInstance } from 'fastify';

/**
 * Route config for a per-user rate limit. Rate limiting runs before authentication,
 * so the bearer token is verified here only to derive the key; anonymous/invalid requests fall back to the IP.
 */
export function perUserLimit(app: FastifyInstance, max: number, timeWindow: string) {
  return {
    rateLimit: {
      max, timeWindow,
      keyGenerator: (req: { headers: Record<string, unknown>; ip: string }) => {
        const h = req.headers.authorization;
        if (typeof h === 'string' && h.startsWith('Bearer ')) {
          try { return `u:${app.jwt.verify<{ sub: string }>(h.slice(7)).sub}`; } catch { /* fall through */ }
        }
        return `ip:${req.ip}`;
      },
    },
  };
}
