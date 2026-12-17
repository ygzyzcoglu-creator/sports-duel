import { blockedEither } from './safety';
import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from './auth';
import { areFriends } from './friends';
import { AppError, notFound } from '../lib/errors';
import { withTransaction } from '../db/pool';
import type { MatchRow } from './matchService';

const sportSchema = z.enum(['football', 'basketball']);
const uuid = z.object({ id: z.string().uuid() });
export const INVITE_SECONDS = 60;
export const ROOM_MINUTES = 15;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const inviteDto = (r: Record<string, any>) => ({
  id: r.id, sport: r.sport, status: r.status, matchId: r.match_id, expiresAt: r.expires_at.toISOString(),
  from: { id: r.from_user, username: r.from_name }, to: { id: r.to_user, username: r.to_name },
  // Set when the invite is a league/cup fixture challenge.
  fixture: r.fixture_id ? { id: r.fixture_id, competitionId: r.competition_id, competitionName: r.competition_name, kind: r.competition_kind } : null,
});
export const inviteSelect = `SELECT i.*, fu.username AS from_name, tu.username AS to_name,
    co.id AS competition_id, co.name AS competition_name, co.kind AS competition_kind
  FROM match_invites i JOIN users fu ON fu.id = i.from_user JOIN users tu ON tu.id = i.to_user
  LEFT JOIN fixtures fx ON fx.id = i.fixture_id LEFT JOIN competition_seasons cs ON cs.id = fx.season_id
  LEFT JOIN competitions co ON co.id = cs.competition_id`;

/** Friendly-match invites and private rooms. Both create the match only when the second player accepts/joins. */
export async function socialMatchRoutes(app: FastifyInstance) {
  const svc = app.matches;

  app.post('/api/invites', { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { userId, sport } = z.object({ userId: z.string().uuid(), sport: sportSchema }).parse(req.body);
    const uid = req.user.sub;
    if (!(await areFriends(app, uid, userId))) throw new AppError(403, 'not_friends', 'Yalnızca arkadaşlarını davet edebilirsin.');
    await svc.assertFree(app.pool, uid, 'Senin');
    await svc.humanSide(app.pool, uid, sport); // fail early on an invalid deck
    if (!(await app.realtime.isOnline(userId))) throw new AppError(409, 'offline', 'Arkadaşın şu an çevrimiçi değil.');
    await app.pool.query(`UPDATE match_invites SET status='expired' WHERE from_user=$1 AND to_user=$2 AND status='pending' AND expires_at < now()`, [uid, userId]);
    const ins = await app.pool.query<{ id: string }>(
      `INSERT INTO match_invites (from_user, to_user, sport, expires_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4)) RETURNING id`,
      [uid, userId, sport, INVITE_SECONDS]).catch((err) => {
      if (err?.code === '23505') throw new AppError(409, 'invite_pending', 'Bu arkadaşına zaten bekleyen bir davetin var.');
      throw err;
    });
    const { rows } = await app.pool.query(`${inviteSelect} WHERE i.id=$1`, [ins.rows[0]!.id]);
    const dto = inviteDto(rows[0]!);
    app.realtime.toUser(userId, 'invite', { invite: dto });
    reply.status(201);
    return { invite: dto };
  });

  app.get('/api/invites', { preHandler: authenticate }, async (req) => {
    const uid = req.user.sub;
    const { rows } = await app.pool.query(
      `${inviteSelect} WHERE (i.to_user=$1 OR i.from_user=$1) AND i.status='pending' AND i.expires_at > now() ORDER BY i.created_at DESC`, [uid]);
    return { incoming: rows.filter((r) => r.to_user === uid).map(inviteDto), outgoing: rows.filter((r) => r.from_user === uid).map(inviteDto) };
  });

  app.post('/api/invites/:id/accept', { preHandler: authenticate }, async (req) => {
    const { id } = uuid.parse(req.params);
    const uid = req.user.sub;
    const { match, from } = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query('SELECT * FROM match_invites WHERE id=$1 AND to_user=$2 FOR UPDATE', [id, uid]);
      const inv = rows[0];
      if (!inv) throw notFound('Davet');
      if (inv.status !== 'pending') throw new AppError(409, 'invite_closed', 'Bu davet artık geçerli değil.');
      if (inv.expires_at.getTime() < Date.now()) {
        await c.query(`UPDATE match_invites SET status='expired' WHERE id=$1`, [id]);
        throw new AppError(409, 'invite_expired', 'Davetin süresi doldu.');
      }
      let match: MatchRow;
      if (inv.fixture_id) {
        // League/cup fixture: the home player is player 1 whoever challenged; the fixture must still be open.
        const { rows: fr } = await c.query(
          `SELECT f.*, co.kind FROM fixtures f JOIN competition_seasons s ON s.id = f.season_id JOIN competitions co ON co.id = s.competition_id
           WHERE f.id=$1 FOR UPDATE OF f`, [inv.fixture_id]);
        const f = fr[0];
        if (!f || f.status !== 'scheduled') {
          await c.query(`UPDATE match_invites SET status='cancelled' WHERE id=$1`, [id]);
          throw new AppError(409, 'fixture_closed', 'Bu fikstür maçı artık oynanamaz.');
        }
        match = await svc.createPvp(c, inv.sport, f.kind, f.home_id, f.away_id);
        await c.query(`UPDATE fixtures SET status='playing', match_id=$2 WHERE id=$1`, [f.id, match.id]);
      } else {
        // The inviter is player 1 (sees their own side at the bottom like the invitee).
        match = await svc.createPvp(c, inv.sport, 'friendly', inv.from_user, uid);
      }
      await c.query(`UPDATE match_invites SET status='accepted', match_id=$2 WHERE id=$1`, [id, match.id]);
      await c.query('DELETE FROM mm_queue WHERE user_id = ANY($1)', [[inv.from_user, uid]]);
      return { match, from: inv.from_user as string };
    });
    app.realtime.toUser(from, 'invite:update', { id, status: 'accepted', matchId: match.id });
    await svc.notify(match, 'match:found');
    return { matchId: match.id };
  });

  for (const action of ['decline', 'cancel'] as const) {
    app.post(`/api/invites/:id/${action}`, { preHandler: authenticate }, async (req) => {
      const { id } = uuid.parse(req.params);
      const uid = req.user.sub;
      const col = action === 'decline' ? 'to_user' : 'from_user';
      const { rows } = await app.pool.query(
        `UPDATE match_invites SET status=$3 WHERE id=$1 AND ${col}=$2 AND status='pending' RETURNING from_user, to_user`,
        [id, uid, action === 'decline' ? 'declined' : 'cancelled']);
      if (!rows[0]) throw notFound('Davet');
      const other = action === 'decline' ? rows[0].from_user : rows[0].to_user;
      app.realtime.toUser(other, 'invite:update', { id, status: action === 'decline' ? 'declined' : 'cancelled' });
      return { ok: true };
    });
  }

  /* ------------------------------ private rooms ------------------------------ */

  const roomDto = (r: Record<string, any>) => ({
    code: r.code, sport: r.sport, status: r.status, matchId: r.match_id, expiresAt: r.expires_at.toISOString(),
  });

  app.post('/api/rooms', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { sport } = z.object({ sport: sportSchema }).parse(req.body);
    const uid = req.user.sub;
    await svc.assertFree(app.pool, uid, 'Senin');
    await svc.humanSide(app.pool, uid, sport);
    const room = await withTransaction(app.pool, async (c) => {
      await c.query(`UPDATE private_rooms SET status='closed' WHERE host_id=$1 AND status='open'`, [uid]);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from({ length: 6 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join('');
        const { rows } = await c.query(
          `INSERT INTO private_rooms (code, host_id, sport, expires_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4))
           ON CONFLICT (code) DO NOTHING RETURNING *`, [code, uid, sport, ROOM_MINUTES]);
        if (rows[0]) return rows[0];
      }
      throw new AppError(503, 'room_code', 'Oda kodu üretilemedi, tekrar dene.');
    });
    reply.status(201);
    return { room: roomDto(room) };
  });

  app.get('/api/rooms/mine', { preHandler: authenticate }, async (req) => {
    const { rows } = await app.pool.query(
      `SELECT * FROM private_rooms WHERE host_id=$1 AND status='open' AND expires_at > now()`, [req.user.sub]);
    return { room: rows[0] ? roomDto(rows[0]) : null };
  });

  app.delete('/api/rooms/:code', { preHandler: authenticate }, async (req) => {
    const { code } = z.object({ code: z.string().toUpperCase() }).parse(req.params);
    const { rowCount } = await app.pool.query(`UPDATE private_rooms SET status='closed' WHERE code=$1 AND host_id=$2 AND status='open'`, [code, req.user.sub]);
    if (!rowCount) throw notFound('Oda');
    return { ok: true };
  });

  // Tight limit: room codes must not be guessable by brute force (32^6 ≈ 1.07e9 codes).
  app.post('/api/rooms/:code/join', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { code } = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z2-9]{6}$/, 'Oda kodu 6 karakter olmalı.') }).parse(req.params);
    const uid = req.user.sub;
    const match = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query('SELECT * FROM private_rooms WHERE code=$1 FOR UPDATE', [code]);
      const room = rows[0];
      if (!room || room.status !== 'open' || room.expires_at.getTime() < Date.now()) throw notFound('Açık oda');
      if (room.host_id === uid) throw new AppError(422, 'own_room', 'Kendi odana katılamazsın; kodu arkadaşınla paylaş.');
      if (await blockedEither(c, room.host_id, uid)) throw notFound('Açık oda');
      const match: MatchRow = await svc.createPvp(c, room.sport, 'private', room.host_id, uid);
      await c.query(`UPDATE private_rooms SET status='started', match_id=$2 WHERE code=$1`, [code, match.id]);
      await c.query('DELETE FROM mm_queue WHERE user_id = ANY($1)', [[room.host_id, uid]]);
      return match;
    });
    await svc.notify(match, 'match:found');
    return { matchId: match.id };
  });
}
