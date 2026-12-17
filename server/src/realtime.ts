import { accountStatus, isBanned } from './modules/safety';
import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';

/**
 * Server → client push channel. Clients never send game actions over the socket:
 * every state change goes through the REST API (validated, transactional), and the
 * socket only tells the affected users that something changed. This keeps the
 * attack surface small and lets any instance serve any request.
 *
 * Multi-instance: with REDIS_URL set, the Socket.IO Redis adapter fans events out
 * across instances, and presence (fetchSockets) sees sockets on every instance.
 */
export type PushEvent =
  | 'presence' | 'friends:changed' | 'invite' | 'invite:update' | 'match:found' | 'match:update' | 'room:update' | 'queue:update' | 'competition:update' | 'competition:invite' | 'wallet:update';

export interface PresenceHooks {
  online(userId: string): Promise<void> | void;
  offline(userId: string): Promise<void> | void;
}

const OFFLINE_GRACE_MS = 4000;

export class Realtime {
  io: Server | null = null;
  private hooks: PresenceHooks[] = [];
  private offlineTimers = new Map<string, NodeJS.Timeout>();

  onPresence(h: PresenceHooks) { this.hooks.push(h); }

  async attach(app: FastifyInstance, redisUrl?: string) {
    const io = new Server(app.server, {
      path: '/socket.io',
      cors: { origin: app.config.corsOrigins, credentials: true },
      serveClient: false,
      pingInterval: 20000,
      pingTimeout: 20000,
    });
    if (redisUrl) {
      const { createClient } = await import('redis');
      const { createAdapter } = await import('@socket.io/redis-adapter');
      const pub = createClient({ url: redisUrl });
      const sub = pub.duplicate();
      await Promise.all([pub.connect(), sub.connect()]);
      io.adapter(createAdapter(pub, sub));
      app.addHook('onClose', async () => { await Promise.allSettled([pub.quit(), sub.quit()]); });
      app.log.info('realtime: redis adapter enabled');
    }

    io.use(async (socket, next) => {
      const token = (socket.handshake.auth as { token?: unknown })?.token;
      if (typeof token !== 'string') return next(new Error('unauthorized'));
      let uid: string;
      try {
        uid = app.jwt.verify<{ sub: string }>(token).sub;
      } catch {
        return next(new Error('unauthorized'));
      }
      // Banned or deleted accounts cannot open a realtime connection either.
      const s = await accountStatus(app.pool, uid).catch(() => null);
      if (!s || s.deleted || isBanned(s)) return next(new Error('forbidden'));
      socket.data.userId = uid;
      next();
    });

    io.on('connection', (socket: Socket) => {
      const uid = socket.data.userId as string;
      void socket.join(`user:${uid}`);
      const pending = this.offlineTimers.get(uid);
      if (pending) { clearTimeout(pending); this.offlineTimers.delete(uid); }
      void this.count(uid).then((n) => { if (n === 1) this.fire('online', uid); });

      socket.on('disconnect', () => {
        // Short grace period so a page reload does not flash "offline" to friends or drop the queue entry.
        clearTimeout(this.offlineTimers.get(uid));
        this.offlineTimers.set(uid, setTimeout(() => {
          this.offlineTimers.delete(uid);
          void this.count(uid).then((n) => { if (n === 0) this.fire('offline', uid); });
        }, OFFLINE_GRACE_MS));
      });
    });

    app.addHook('onClose', async () => {
      for (const t of this.offlineTimers.values()) clearTimeout(t);
      this.offlineTimers.clear();
      await new Promise<void>((r) => io.close(() => r()));
    });
    this.io = io;
  }

  private fire(kind: 'online' | 'offline', uid: string) {
    for (const h of this.hooks) Promise.resolve(h[kind](uid)).catch(() => {});
  }

  private async count(uid: string) {
    if (!this.io) return 0;
    return (await this.io.in(`user:${uid}`).fetchSockets()).length;
  }

  /** Closes every socket of a user (ban, account deletion), on all instances. */
  disconnectUser(userId: string) {
    this.io?.in(`user:${userId}`).disconnectSockets(true);
  }

  toUser(userId: string, event: PushEvent, payload: unknown = {}) {
    this.io?.to(`user:${userId}`).emit(event, payload);
  }

  async isOnline(userId: string) {
    return (await this.count(userId)) > 0;
  }

  async onlineSet(userIds: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    if (!this.io || userIds.length === 0) return out;
    const sockets = await this.io.in(userIds.map((u) => `user:${u}`)).fetchSockets();
    for (const s of sockets) out.add(s.data.userId as string);
    return out;
  }
}
