import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { validateDeck, type DeckDto, type DeckInput } from '@sports-duel/shared';
import { deckInputSchema } from '@sports-duel/shared/schemas';
import { authenticate } from './auth';
import { loadOwned } from './collection';
import { AppError, notFound } from '../lib/errors';
import { withTransaction } from '../db/pool';

interface DeckRow {
  id: string; sport: 'football' | 'basketball'; name: string; formation: string | null;
  lineup: string[]; tactics: string[]; is_active: boolean; updated_at: Date;
}

const MAX_DECKS_PER_SPORT = 10;
const idParam = z.object({ id: z.string().uuid() });
const sportQuery = z.object({ sport: z.enum(['football', 'basketball']).optional() });

/** Ownership / sport errors are hard failures; incomplete decks may be saved as drafts. */
const HARD_ISSUES = new Set(['not_owned', 'wrong_sport', 'duplicate_instance', 'not_player', 'not_tactic']);

export async function deckRoutes(app: FastifyInstance) {
  const toDto = (r: DeckRow, valid: boolean): DeckDto => ({
    id: r.id, sport: r.sport, name: r.name, formation: r.formation, lineup: r.lineup, tactics: r.tactics,
    isActive: r.is_active, valid, updatedAt: r.updated_at.toISOString(),
  });

  async function check(userId: string, deck: DeckInput) {
    const { map } = await loadOwned(app.pool, app.catalog, userId);
    return validateDeck(deck, (id) => map.get(id));
  }

  app.get('/api/decks', { preHandler: authenticate }, async (req) => {
    const { sport } = sportQuery.parse(req.query);
    const { rows } = await app.pool.query<DeckRow>(
      `SELECT * FROM decks WHERE user_id=$1 AND ($2::text IS NULL OR sport=$2) ORDER BY is_active DESC, updated_at DESC`,
      [req.user.sub, sport ?? null]);
    const { map } = await loadOwned(app.pool, app.catalog, req.user.sub);
    return {
      decks: rows.map((r) => {
        const issues = validateDeck({ sport: r.sport, name: r.name, formation: r.formation, lineup: r.lineup, tactics: r.tactics }, (id) => map.get(id));
        return { ...toDto(r, issues.length === 0), issues };
      }),
    };
  });

  app.post('/api/decks', { preHandler: authenticate }, async (req, reply) => {
    const deck = deckInputSchema.parse(req.body);
    const issues = await check(req.user.sub, deck);
    const hard = issues.filter((i) => HARD_ISSUES.has(i.code));
    if (hard.length) throw new AppError(422, 'invalid_deck', 'Deste kaydedilemedi.', hard);
    const { rows: count } = await app.pool.query('SELECT count(*)::int AS n FROM decks WHERE user_id=$1 AND sport=$2', [req.user.sub, deck.sport]);
    if (count[0].n >= MAX_DECKS_PER_SPORT) throw new AppError(422, 'deck_limit', `Her spor için en fazla ${MAX_DECKS_PER_SPORT} deste.`);
    const { rows } = await app.pool.query<DeckRow>(
      `INSERT INTO decks (user_id, sport, name, formation, lineup, tactics) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.sub, deck.sport, deck.name, deck.formation, JSON.stringify(deck.lineup), JSON.stringify(deck.tactics)]);
    reply.status(201);
    return { deck: toDto(rows[0]!, issues.length === 0), issues };
  });

  app.put('/api/decks/:id', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const deck = deckInputSchema.parse(req.body);
    const existing = await app.pool.query<DeckRow>('SELECT * FROM decks WHERE id=$1 AND user_id=$2', [id, req.user.sub]);
    const current = existing.rows[0];
    if (!current) throw notFound('Deste');
    if (current.sport !== deck.sport) throw new AppError(422, 'sport_change', 'Destenin sporu değiştirilemez.');
    const issues = await check(req.user.sub, deck);
    const hard = issues.filter((i) => HARD_ISSUES.has(i.code));
    if (hard.length) throw new AppError(422, 'invalid_deck', 'Deste kaydedilemedi.', hard);
    // An active deck must always stay playable.
    if (current.is_active && issues.length)
      throw new AppError(422, 'active_deck_invalid', 'Aktif deste geçerli olmalı. Önce eksikleri tamamlayın.', issues);
    const { rows } = await app.pool.query<DeckRow>(
      `UPDATE decks SET name=$3, formation=$4, lineup=$5, tactics=$6, updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *`,
      [id, req.user.sub, deck.name, deck.formation, JSON.stringify(deck.lineup), JSON.stringify(deck.tactics)]);
    return { deck: toDto(rows[0]!, issues.length === 0), issues };
  });

  app.post('/api/decks/:id/activate', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rows } = await app.pool.query<DeckRow>('SELECT * FROM decks WHERE id=$1 AND user_id=$2', [id, req.user.sub]);
    const r = rows[0];
    if (!r) throw notFound('Deste');
    const issues = await check(req.user.sub, { sport: r.sport, name: r.name, formation: r.formation, lineup: r.lineup, tactics: r.tactics });
    if (issues.length) throw new AppError(422, 'invalid_deck', 'Geçersiz deste aktif yapılamaz.', issues);
    await withTransaction(app.pool, async (c) => {
      await c.query('UPDATE decks SET is_active=false WHERE user_id=$1 AND sport=$2 AND is_active', [req.user.sub, r.sport]);
      await c.query('UPDATE decks SET is_active=true WHERE id=$1', [id]);
    });
    return { ok: true };
  });

  app.delete('/api/decks/:id', { preHandler: authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { rows } = await app.pool.query<DeckRow>('SELECT is_active FROM decks WHERE id=$1 AND user_id=$2', [id, req.user.sub]);
    if (!rows[0]) throw notFound('Deste');
    if (rows[0].is_active) throw new AppError(422, 'active_deck', 'Aktif deste silinemez; önce başka bir desteyi aktif yapın.');
    await app.pool.query('DELETE FROM decks WHERE id=$1 AND user_id=$2', [id, req.user.sub]);
    return { ok: true };
  });
}
