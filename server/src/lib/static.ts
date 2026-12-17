import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';

/**
 * Serves the built web client from this process (single-container deployment).
 * Hashed assets are cached for a year; index.html and the service worker are always revalidated.
 * Unknown non-API paths fall back to index.html for client-side routing.
 */
export async function serveClient(app: FastifyInstance, dir: string) {
  const root = resolve(dir);
  await app.register(fastifyStatic, {
    root, wildcard: false, index: false,
    setHeaders: (res, path) => {
      if (path.includes('/assets/')) res.header('cache-control', 'public, max-age=31536000, immutable');
      else res.header('cache-control', 'no-cache');
    },
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api/') || req.url.startsWith('/socket.io')) {
      return reply.status(404).send({ error: 'not_found', message: 'Bulunamadı.' });
    }
    reply.header('cache-control', 'no-cache');
    return reply.sendFile('index.html');
  });
}
