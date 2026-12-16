import type { FastifyInstance } from 'fastify';
import type { Client } from '../db/pool';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { COMPETITION_RULES, EMBLEM_ICONS, EMBLEM_SHAPES } from '@sports-duel/shared';
import { authenticate } from './auth';
import { perUserLimit } from '../lib/rateLimit';
import { AppError, notFound } from '../lib/errors';
import { withTransaction, type Queryable } from '../db/pool';
import { CompetitionService, CUP_ROUNDS, type CompetitionRow, type FixtureRow, type SeasonRow } from './competitionService';
import { INVITE_SECONDS, inviteDto, inviteSelect } from './invites';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_OWNED_COMPETITIONS = 5;
const uuidParam = z.object({ id: z.string().uuid() });
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Renk #RRGGBB biçiminde olmalı.');
const emblemSchema = z.object({ shape: z.enum(EMBLEM_SHAPES), primary: hex, secondary: hex, icon: z.enum(EMBLEM_ICONS) });
const nameSchema = z.string().trim().min(3, 'İsim en az 3 karakter olmalı.').max(40, 'İsim en fazla 40 karakter olabilir.')
  .regex(/^[\p{L}\p{N} .'\-_&]+$/u, 'İsimde yalnızca harf, rakam, boşluk ve . \' - _ & kullanılabilir.');

const createSchema = z.object({
  kind: z.enum(['league', 'cup']),
  name: nameSchema,
  sport: z.enum(['football', 'basketball']),
  emblem: emblemSchema,
  capacity: z.number().int(),
  isPublic: z.boolean().default(false),
  doubleRound: z.boolean().default(false),
  playoffSize: z.number().int().default(0),
  roundDays: z.number().int().default(2),
}).superRefine((v, ctx) => {
  const caps: readonly number[] = v.kind === 'cup' ? COMPETITION_RULES.cupCapacities : COMPETITION_RULES.capacities;
  if (!caps.includes(v.capacity)) ctx.addIssue({ code: 'custom', path: ['capacity'], message: `Katılımcı sayısı ${caps.join(', ')} olabilir.` });
  if (!(COMPETITION_RULES.roundDays as readonly number[]).includes(v.roundDays)) ctx.addIssue({ code: 'custom', path: ['roundDays'], message: 'Geçersiz tur süresi.' });
  if (v.kind === 'league' && !(COMPETITION_RULES.playoffSizes as readonly number[]).includes(v.playoffSize)) ctx.addIssue({ code: 'custom', path: ['playoffSize'], message: 'Playoff 0, 2 veya 4 kişilik olabilir.' });
  if (v.kind === 'league' && v.playoffSize >= v.capacity) ctx.addIssue({ code: 'custom', path: ['playoffSize'], message: 'Playoff, lig kontenjanından küçük olmalı.' });
});

type Role = 'owner' | 'admin' | 'member';

export async function competitionRoutes(app: FastifyInstance) {
  const svc = app.competitions;

  /* -------------------------------- helpers -------------------------------- */

  const roleOf = async (q: Queryable, compId: string, uid: string): Promise<Role | null> => {
    const { rows } = await q.query<{ role: Role }>('SELECT role FROM competition_members WHERE competition_id=$1 AND user_id=$2', [compId, uid]);
    return rows[0]?.role ?? null;
  };
  const requireAdmin = async (q: Queryable, compId: string, uid: string) => {
    const role = await roleOf(q, compId, uid);
    if (role !== 'owner' && role !== 'admin') throw new AppError(403, 'not_admin', 'Bu işlem için lig yöneticisi olmalısın.');
    return role;
  };
  const lockComp = async (c: Client, id: string) => {
    const { rows } = await c.query<CompetitionRow>('SELECT * FROM competitions WHERE id=$1 FOR UPDATE', [id]);
    if (!rows[0] || rows[0].archived) throw notFound('Lig');
    return rows[0];
  };
  const openSeason = async (q: Queryable, compId: string, lock = false) => {
    const { rows } = await q.query<SeasonRow>(
      `SELECT * FROM competition_seasons WHERE competition_id=$1 AND status <> 'finished' ${lock ? 'FOR UPDATE' : ''}`, [compId]);
    return rows[0] ?? null;
  };
  const latestSeason = async (q: Queryable, compId: string) => {
    const { rows } = await q.query<SeasonRow>('SELECT * FROM competition_seasons WHERE competition_id=$1 ORDER BY number DESC LIMIT 1', [compId]);
    return rows[0] ?? null;
  };
  /** Adds a member inside a transaction that holds the competition lock (capacity and registration re-checked). */
  const addMember = async (c: Client, comp: CompetitionRow, uid: string) => {
    if (await roleOf(c, comp.id, uid)) throw new AppError(409, 'already_member', 'Zaten bu ligin üyesisin.');
    const season = await openSeason(c, comp.id);
    if (!season || season.status !== 'registration') throw new AppError(409, 'not_registering', 'Bu sezon başladı; yeni katılımlar bir sonraki sezonu bekler.');
    const { rows } = await c.query<{ n: number }>('SELECT count(*)::int AS n FROM competition_members WHERE competition_id=$1', [comp.id]);
    if (rows[0]!.n >= comp.capacity) throw new AppError(409, 'full', 'Kontenjan dolu.');
    await c.query('INSERT INTO competition_members (competition_id, user_id) VALUES ($1,$2)', [comp.id, uid]);
    await c.query(`UPDATE competition_invites SET status='accepted' WHERE competition_id=$1 AND user_id=$2 AND status='pending'`, [comp.id, uid]);
  };
  const notifyAll = async (compId: string, extra: string[] = []) => {
    svc.notifyMembers([...(await svc.memberIds(app.pool, compId)), ...extra], compId);
  };
  const usersById = async (ids: string[]) => {
    const { rows } = await app.pool.query('SELECT id, username, avatar, level FROM users WHERE id = ANY($1)', [[...new Set(ids)]]);
    return new Map(rows.map((u) => [u.id as string, { id: u.id, username: u.username, avatar: u.avatar, level: u.level }]));
  };

  const listDto = (r: Record<string, any>) => ({
    id: r.id, kind: r.kind, name: r.name, sport: r.sport, emblem: r.emblem, capacity: r.capacity, isPublic: r.is_public,
    memberCount: r.member_count, myRole: r.my_role ?? null, owner: { id: r.owner_id, username: r.owner_name },
    season: r.season_number ? { number: r.season_number, status: r.season_status } : null,
  });
  const listSelect = `
    SELECT co.*, u.username AS owner_name,
      (SELECT count(*)::int FROM competition_members m WHERE m.competition_id = co.id) AS member_count,
      (SELECT role FROM competition_members m WHERE m.competition_id = co.id AND m.user_id = $1) AS my_role,
      s.number AS season_number, s.status AS season_status
    FROM competitions co JOIN users u ON u.id = co.owner_id
    LEFT JOIN LATERAL (SELECT number, status FROM competition_seasons cs WHERE cs.competition_id = co.id ORDER BY number DESC LIMIT 1) s ON true`;

  /* --------------------------------- list ---------------------------------- */

  app.get('/api/competitions', { preHandler: authenticate }, async (req) => {
    const { sport } = z.object({ sport: z.enum(['football', 'basketball']).optional() }).parse(req.query);
    const uid = req.user.sub;
    const sportFilter = sport ? 'AND co.sport = $2' : '';
    const args = sport ? [uid, sport] : [uid];
    const mine = await app.pool.query(
      `${listSelect} WHERE NOT co.archived AND EXISTS (SELECT 1 FROM competition_members m WHERE m.competition_id = co.id AND m.user_id = $1)
       ${sportFilter} ORDER BY co.created_at DESC`, args);
    // Public competitions still taking registrations, fullest first.
    const pub = await app.pool.query(
      `${listSelect} WHERE NOT co.archived AND co.is_public AND s.status = 'registration'
         AND NOT EXISTS (SELECT 1 FROM competition_members m WHERE m.competition_id = co.id AND m.user_id = $1) ${sportFilter}
       ORDER BY member_count DESC, co.created_at DESC LIMIT 30`, args);
    const inv = await app.pool.query(
      `SELECT i.id AS invite_id, iu.username AS invited_by_name, co.*, u.username AS owner_name,
        (SELECT count(*)::int FROM competition_members m WHERE m.competition_id = co.id) AS member_count
       FROM competition_invites i JOIN competitions co ON co.id = i.competition_id JOIN users u ON u.id = co.owner_id
       JOIN users iu ON iu.id = i.invited_by
       WHERE i.user_id = $1 AND i.status = 'pending' AND NOT co.archived ORDER BY i.created_at DESC`, [uid]);
    return {
      mine: mine.rows.map(listDto),
      public: pub.rows.map(listDto),
      invites: inv.rows.map((r) => ({ id: r.invite_id, invitedBy: r.invited_by_name, competition: listDto(r) })),
    };
  });

  /* -------------------------------- create --------------------------------- */

  app.post('/api/competitions', { preHandler: authenticate, config: perUserLimit(app, 10, '1 minute') }, async (req, reply) => {
    const body = createSchema.parse(req.body);
    const uid = req.user.sub;
    const id = await withTransaction(app.pool, async (c) => {
      await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [uid]); // serialize concurrent creates by the same user
      const { rows } = await c.query<{ n: number }>('SELECT count(*)::int AS n FROM competitions WHERE owner_id=$1 AND NOT archived', [uid]);
      if (rows[0]!.n >= MAX_OWNED_COMPETITIONS) throw new AppError(409, 'too_many', `En fazla ${MAX_OWNED_COMPETITIONS} aktif lig/kupa yönetebilirsin.`);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
        const ins = await c.query<{ id: string }>(
          `INSERT INTO competitions (kind, name, sport, emblem, owner_id, capacity, is_public, join_code, double_round, playoff_size, round_days)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (join_code) DO NOTHING RETURNING id`,
          [body.kind, body.name, body.sport, JSON.stringify(body.emblem), uid, body.capacity, body.isPublic, code,
            body.kind === 'league' && body.doubleRound, body.kind === 'league' ? body.playoffSize : 0, body.roundDays]);
        if (!ins.rows[0]) continue;
        const id = ins.rows[0].id;
        await c.query(`INSERT INTO competition_members (competition_id, user_id, role) VALUES ($1,$2,'owner')`, [id, uid]);
        await c.query(`INSERT INTO competition_seasons (competition_id, number) VALUES ($1, 1)`, [id]);
        return id;
      }
      throw new AppError(503, 'code', 'Katılım kodu üretilemedi, tekrar dene.');
    });
    reply.status(201);
    return { id };
  });

  /* -------------------------------- detail --------------------------------- */

  app.get('/api/competitions/:id', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const uid = req.user.sub;
    const comp = await svc.competition(app.pool, id);
    if (!comp || comp.archived) throw notFound('Lig');
    const myRole = await roleOf(app.pool, id, uid);
    const { rows: invRows } = await app.pool.query(
      `SELECT id FROM competition_invites WHERE competition_id=$1 AND user_id=$2 AND status='pending'`, [id, uid]);
    if (!myRole && !comp.is_public && !invRows[0]) throw notFound('Lig'); // private leagues are invisible to outsiders
    const { rows: memberRows } = await app.pool.query(
      `SELECT m.user_id, m.role, m.joined_at FROM competition_members m WHERE m.competition_id=$1 ORDER BY m.joined_at`, [id]);
    const season = (await openSeason(app.pool, id)) ?? (await latestSeason(app.pool, id));
    const fixtures = season ? await svc.fixtures(app.pool, season.id) : [];
    const { rows: history } = await app.pool.query<SeasonRow>(
      `SELECT * FROM competition_seasons WHERE competition_id=$1 AND status='finished' ORDER BY number DESC LIMIT 20`, [id]);
    const users = await usersById([
      ...memberRows.map((m) => m.user_id), ...(season?.participants ?? []),
      ...history.flatMap((h) => [h.champion_id, h.runner_up_id]).filter((x): x is string => !!x),
    ]);
    const online = await app.realtime.onlineSet(memberRows.map((m) => m.user_id));
    const isAdmin = myRole === 'owner' || myRole === 'admin';
    const cupRounds = CUP_ROUNDS(season?.participants.length ?? 2);
    const now = Date.now();
    const fixtureDto = (f: FixtureRow) => {
      const mine = f.home_id === uid || f.away_id === uid;
      return {
        id: f.id, stage: f.stage, round: f.round, slot: f.slot, label: svc.roundLabel(comp, season!, f, cupRounds),
        home: f.home_id ? users.get(f.home_id) ?? null : null, away: f.away_id ? users.get(f.away_id) ?? null : null,
        status: f.status, homeScore: f.home_score, awayScore: f.away_score, winnerId: f.winner_id, decidedBy: f.decided_by,
        deadline: f.deadline.toISOString(), matchId: f.match_id, mine,
        canChallenge: mine && f.status === 'scheduled' && !!f.away_id,
        canSettle: isAdmin && f.status === 'scheduled' && f.deadline.getTime() < now,
      };
    };
    return {
      competition: {
        id: comp.id, kind: comp.kind, name: comp.name, sport: comp.sport, emblem: comp.emblem, capacity: comp.capacity,
        isPublic: comp.is_public, doubleRound: comp.double_round, playoffSize: comp.playoff_size, roundDays: comp.round_days,
        ownerId: comp.owner_id, createdAt: comp.created_at.toISOString(),
        joinCode: myRole ? comp.join_code : null, // members may share the code; outsiders never see it
      },
      myRole,
      myInvite: invRows[0] ? { id: invRows[0].id } : null,
      members: memberRows.map((m) => ({ ...users.get(m.user_id)!, role: m.role, online: online.has(m.user_id) })),
      season: season ? {
        id: season.id, number: season.number, status: season.status,
        startedAt: season.started_at?.toISOString() ?? null, finishedAt: season.finished_at?.toISOString() ?? null,
        champion: season.champion_id ? users.get(season.champion_id) ?? null : null,
        runnerUp: season.runner_up_id ? users.get(season.runner_up_id) ?? null : null,
        participants: season.participants.map((p) => users.get(p)).filter(Boolean),
        standings: comp.kind === 'league' && season.status !== 'registration'
          ? svc.standings(season, fixtures).map((s, i) => ({ ...s, rank: i + 1, user: users.get(s.id) ?? null,
            left: !memberRows.some((m) => m.user_id === s.id) }))
          : [],
        fixtures: fixtures.map(fixtureDto),
      } : null,
      history: history.map((h) => ({
        number: h.number, finishedAt: h.finished_at?.toISOString() ?? null,
        champion: h.champion_id ? users.get(h.champion_id) ?? null : null,
        runnerUp: h.runner_up_id ? users.get(h.runner_up_id) ?? null : null,
      })),
    };
  });

  /* ---------------------------- edit / archive ----------------------------- */

  app.patch('/api/competitions/:id', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const body = z.object({ name: nameSchema.optional(), emblem: emblemSchema.optional(), isPublic: z.boolean().optional() }).parse(req.body);
    await requireAdmin(app.pool, id, req.user.sub);
    await app.pool.query(
      `UPDATE competitions SET name = coalesce($2, name), emblem = coalesce($3, emblem), is_public = coalesce($4, is_public) WHERE id=$1`,
      [id, body.name ?? null, body.emblem ? JSON.stringify(body.emblem) : null, body.isPublic ?? null]);
    await notifyAll(id);
    return { ok: true };
  });

  app.delete('/api/competitions/:id', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const members = await withTransaction(app.pool, async (c) => {
      const comp = await lockComp(c, id);
      if (comp.owner_id !== req.user.sub) throw new AppError(403, 'not_owner', 'Ligi yalnızca kurucusu kapatabilir.');
      const season = await openSeason(c, id);
      if (season && season.status !== 'registration') throw new AppError(409, 'in_progress', 'Sezon devam ederken lig kapatılamaz.');
      if (season) await c.query('DELETE FROM competition_seasons WHERE id=$1', [season.id]);
      await c.query('UPDATE competitions SET archived=true WHERE id=$1', [id]);
      await c.query(`UPDATE competition_invites SET status='cancelled' WHERE competition_id=$1 AND status='pending'`, [id]);
      return svc.memberIds(c, id);
    });
    svc.notifyMembers(members, id);
    return { ok: true };
  });

  /* --------------------------------- joining -------------------------------- */

  app.post('/api/competitions/join', { preHandler: authenticate, config: perUserLimit(app, 10, '1 minute') }, async (req) => {
    const { code } = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z2-9]{8}$/, 'Katılım kodu 8 karakter olmalı.') }).parse(req.body);
    const id = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query<{ id: string }>('SELECT id FROM competitions WHERE join_code=$1 AND NOT archived', [code]);
      if (!rows[0]) throw notFound('Lig');
      const comp = await lockComp(c, rows[0].id);
      await addMember(c, comp, req.user.sub);
      return comp.id;
    });
    await notifyAll(id);
    return { id };
  });

  app.post('/api/competitions/:id/join', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    await withTransaction(app.pool, async (c) => {
      const comp = await lockComp(c, id);
      if (!comp.is_public) throw new AppError(403, 'private', 'Bu lig davetle ya da katılım koduyla katılıma açık.');
      await addMember(c, comp, req.user.sub);
    });
    await notifyAll(id);
    return { ok: true };
  });

  app.post('/api/competitions/:id/invites', { preHandler: authenticate, config: perUserLimit(app, 30, '1 minute') }, async (req, reply) => {
    const { id } = uuidParam.parse(req.params);
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.body);
    const uid = req.user.sub;
    const inviteId = await withTransaction(app.pool, async (c) => {
      const comp = await lockComp(c, id);
      await requireAdmin(c, id, uid);
      const { rows: u } = await c.query('SELECT id FROM users WHERE id=$1', [userId]);
      if (!u[0]) throw notFound('Oyuncu');
      if (await roleOf(c, id, userId)) throw new AppError(409, 'already_member', 'Bu oyuncu zaten üye.');
      const season = await openSeason(c, comp.id);
      if (!season || season.status !== 'registration') throw new AppError(409, 'not_registering', 'Sezon başladı; davetler bir sonraki sezon için gönderilebilir.');
      const ins = await c.query<{ id: string }>(
        `INSERT INTO competition_invites (competition_id, user_id, invited_by) VALUES ($1,$2,$3) RETURNING id`, [id, userId, uid])
        .catch((err) => {
          if (err?.code === '23505') throw new AppError(409, 'invite_pending', 'Bu oyuncuya zaten bekleyen bir davet var.');
          throw err;
        });
      return ins.rows[0]!.id;
    });
    app.realtime.toUser(userId, 'competition:invite', { id: inviteId, competitionId: id });
    reply.status(201);
    return { id: inviteId };
  });

  app.post('/api/competition-invites/:id/accept', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const compId = await withTransaction(app.pool, async (c) => {
      const { rows } = await c.query(`SELECT * FROM competition_invites WHERE id=$1 AND user_id=$2 AND status='pending'`, [id, req.user.sub]);
      if (!rows[0]) throw notFound('Davet');
      const comp = await lockComp(c, rows[0].competition_id);
      await addMember(c, comp, req.user.sub);
      return comp.id;
    });
    await notifyAll(compId);
    return { id: compId };
  });

  app.post('/api/competition-invites/:id/decline', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const { rowCount } = await app.pool.query(
      `UPDATE competition_invites SET status='declined' WHERE id=$1 AND user_id=$2 AND status='pending'`, [id, req.user.sub]);
    if (!rowCount) throw notFound('Davet');
    return { ok: true };
  });

  /* --------------------------- leave / kick / roles -------------------------- */

  const removeMember = async (compId: string, target: string, actor: string) => {
    const before = await svc.memberIds(app.pool, compId);
    await withTransaction(app.pool, async (c) => {
      const comp = await lockComp(c, compId);
      const targetRole = await roleOf(c, compId, target);
      if (!targetRole) throw notFound('Üye');
      if (targetRole === 'owner') throw new AppError(409, 'owner', 'Kurucu ligden ayrılamaz; ligi kapatabilir.');
      if (target !== actor) {
        const actorRole = await requireAdmin(c, compId, actor);
        if (targetRole === 'admin' && actorRole !== 'owner') throw new AppError(403, 'not_owner', 'Yöneticileri yalnızca kurucu çıkarabilir.');
      }
      await c.query('DELETE FROM competition_members WHERE competition_id=$1 AND user_id=$2', [compId, target]);
      await svc.forfeitRemaining(c, comp, target);
    });
    svc.notifyMembers(before, compId);
  };

  app.post('/api/competitions/:id/leave', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    await removeMember(id, req.user.sub, req.user.sub);
    return { ok: true };
  });

  app.delete('/api/competitions/:id/members/:userId', { preHandler: authenticate }, async (req) => {
    const { id, userId } = z.object({ id: z.string().uuid(), userId: z.string().uuid() }).parse(req.params);
    await removeMember(id, userId, req.user.sub);
    return { ok: true };
  });

  app.put('/api/competitions/:id/members/:userId/role', { preHandler: authenticate }, async (req) => {
    const { id, userId } = z.object({ id: z.string().uuid(), userId: z.string().uuid() }).parse(req.params);
    const { role } = z.object({ role: z.enum(['admin', 'member']) }).parse(req.body);
    if ((await roleOf(app.pool, id, req.user.sub)) !== 'owner') throw new AppError(403, 'not_owner', 'Yönetici atamayı yalnızca kurucu yapabilir.');
    const { rowCount } = await app.pool.query(
      `UPDATE competition_members SET role=$3 WHERE competition_id=$1 AND user_id=$2 AND role <> 'owner'`, [id, userId, role]);
    if (!rowCount) throw notFound('Üye');
    await notifyAll(id);
    return { ok: true };
  });

  /* ------------------------------ season control ----------------------------- */

  app.post('/api/competitions/:id/start', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    await withTransaction(app.pool, async (c) => {
      const comp = await lockComp(c, id);
      await requireAdmin(c, id, req.user.sub);
      const season = await openSeason(c, id, true);
      if (!season || season.status !== 'registration') throw new AppError(409, 'not_registering', 'Başlatılacak bir sezon yok.');
      const members = await svc.memberIds(c, id);
      if (members.length < COMPETITION_RULES.minPlayers) throw new AppError(409, 'too_few', `Başlatmak için en az ${COMPETITION_RULES.minPlayers} oyuncu gerekli.`);
      if (comp.kind === 'league' && comp.playoff_size >= members.length) throw new AppError(409, 'too_few_for_playoffs', `${comp.playoff_size} kişilik playoff için en az ${comp.playoff_size + 1} oyuncu gerekli.`);
      await svc.start(c, comp, season);
    });
    await notifyAll(id);
    return { ok: true };
  });

  app.post('/api/competitions/:id/seasons', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const number = await withTransaction(app.pool, async (c) => {
      await lockComp(c, id);
      await requireAdmin(c, id, req.user.sub);
      if (await openSeason(c, id)) throw new AppError(409, 'season_open', 'Mevcut sezon bitmeden yenisi açılamaz.');
      const last = await latestSeason(c, id);
      const number = (last?.number ?? 0) + 1;
      await c.query('INSERT INTO competition_seasons (competition_id, number) VALUES ($1,$2)', [id, number]);
      return number;
    });
    await notifyAll(id);
    return { number };
  });

  /* -------------------------------- fixtures -------------------------------- */

  const fixtureContext = async (q: Queryable, fixtureId: string) => {
    const { rows } = await q.query<FixtureRow & { competition_id: string }>(
      `SELECT f.*, s.competition_id FROM fixtures f JOIN competition_seasons s ON s.id = f.season_id WHERE f.id=$1`, [fixtureId]);
    if (!rows[0]) throw notFound('Fikstür');
    const comp = await svc.competition(q, rows[0].competition_id);
    if (!comp || comp.archived) throw notFound('Lig');
    return { f: rows[0], comp };
  };

  /** Sends the opponent a match invite bound to this fixture; the match starts when they accept. */
  app.post('/api/fixtures/:id/challenge', { preHandler: authenticate, config: perUserLimit(app, 20, '1 minute') }, async (req, reply) => {
    const { id } = uuidParam.parse(req.params);
    const uid = req.user.sub;
    const { f, comp } = await fixtureContext(app.pool, id);
    if (f.home_id !== uid && f.away_id !== uid) throw new AppError(403, 'not_your_fixture', 'Bu maç senin fikstüründe değil.');
    if (f.status !== 'scheduled' || !f.away_id) throw new AppError(409, 'fixture_closed', 'Bu maç artık oynanamaz.');
    const opp = f.home_id === uid ? f.away_id : f.home_id!;
    await app.matches.assertFree(app.pool, uid, 'Senin');
    await app.matches.humanSide(app.pool, uid, comp.sport);
    if (!(await app.realtime.isOnline(opp))) throw new AppError(409, 'offline', 'Rakibin şu an çevrimiçi değil. Çevrimiçi olduğunda tekrar dene.');
    await app.pool.query(`UPDATE match_invites SET status='expired' WHERE fixture_id=$1 AND status='pending' AND expires_at < now()`, [id]);
    const ins = await app.pool.query<{ id: string }>(
      `INSERT INTO match_invites (from_user, to_user, sport, expires_at, fixture_id) VALUES ($1,$2,$3, now() + make_interval(secs => $4), $5) RETURNING id`,
      [uid, opp, comp.sport, INVITE_SECONDS, id]).catch((err) => {
      if (err?.code === '23505') throw new AppError(409, 'invite_pending', 'Bu rakibe zaten bekleyen bir davetin var.');
      throw err;
    });
    const { rows } = await app.pool.query(`${inviteSelect} WHERE i.id=$1`, [ins.rows[0]!.id]);
    const dto = inviteDto(rows[0]!);
    app.realtime.toUser(opp, 'invite', { invite: dto });
    reply.status(201);
    return { invite: dto };
  });

  /** Admin decision on an unplayed fixture after its deadline: walkover to one side, or void (league games only). */
  app.post('/api/fixtures/:id/settle', { preHandler: authenticate }, async (req) => {
    const { id } = uuidParam.parse(req.params);
    const { winnerId } = z.object({ winnerId: z.string().uuid().nullable() }).parse(req.body);
    const { comp } = await fixtureContext(app.pool, id);
    await withTransaction(app.pool, async (c) => {
      await requireAdmin(c, comp.id, req.user.sub);
      const { rows: f0 } = await c.query<FixtureRow>('SELECT season_id FROM fixtures WHERE id=$1', [id]);
      const season = (await svc.lockSeason(c, f0[0]!.season_id))!;
      const f = (await c.query<FixtureRow>('SELECT * FROM fixtures WHERE id=$1 FOR UPDATE', [id])).rows[0]!;
      if (f.status !== 'scheduled') throw new AppError(409, 'fixture_closed', 'Bu maç zaten sonuçlandı ya da oynanıyor.');
      if (f.deadline.getTime() > Date.now()) throw new AppError(409, 'before_deadline', 'Son tarih geçmeden yönetici kararı verilemez.');
      if (winnerId !== null && winnerId !== f.home_id && winnerId !== f.away_id) throw new AppError(422, 'bad_winner', 'Kazanan bu maçın oyuncularından biri olmalı.');
      if (winnerId === null && f.stage !== 'regular') throw new AppError(422, 'needs_winner', 'Eleme maçında bir kazanan seçilmeli.');
      await svc.settle(c, f, winnerId, 'admin');
      await svc.advance(c, comp, season);
    });
    await notifyAll(comp.id);
    return { ok: true };
  });
}

declare module 'fastify' {
  interface FastifyInstance {
    competitions: CompetitionService;
  }
}
