import {
  FOOTBALL_POSITION_LINE, DECK_RULES, getFormation, validateDeck,
  type CardDefinition, type DeckInput, type Sport, type TacticKind,
} from '@sports-duel/shared';
import type { Client } from '../db/pool';
import type { CardCatalog } from './catalog';
import { STARTER_TACTICS } from '../seed/tacticCards';
import { AppError } from '../lib/errors';

interface Instance { id: string; card: CardDefinition }

/** Picks the strongest valid deck from a set of owned instances. Used for starter decks. */
export function autoBuildDeck(sport: Sport, owned: Instance[], formationId = 'block'): DeckInput {
  const players = owned.filter((o) => o.card.sport === sport && o.card.kind === 'player')
    .sort((a, b) => (b.card as { data: { overall: number } }).data.overall - (a.card as { data: { overall: number } }).data.overall);
  const used = new Set<string>();
  const usedDefs = new Set<string>();
  const lineup: string[] = [];

  const take = (pred: (c: CardDefinition) => boolean) => {
    const p = players.find((o) => !used.has(o.id) && !usedDefs.has(o.card.id) && pred(o.card));
    if (p) { used.add(p.id); usedDefs.add(p.card.id); lineup.push(p.id); }
  };

  if (sport === 'football') {
    const formation = getFormation(formationId)!;
    for (const slot of formation.slots) {
      const before = lineup.length;
      take((c) => c.sport === 'football' && c.kind === 'player' && FOOTBALL_POSITION_LINE[c.data.position] === slot);
      if (lineup.length === before && slot !== 'GK')
        take((c) => c.sport === 'football' && c.kind === 'player' && FOOTBALL_POSITION_LINE[c.data.position] !== 'GK');
    }
  } else {
    for (let i = 0; i < DECK_RULES.lineupSize.basketball; i++) take(() => true);
  }

  const targets: Record<TacticKind, number> = { attack: 5, defense: 5, poison: 2 };
  const tactics: string[] = [];
  const copies = new Map<string, number>();
  for (const kind of ['attack', 'defense', 'poison'] as const) {
    for (const o of owned) {
      if (targets[kind] === 0) break;
      if (o.card.sport !== sport || o.card.kind !== kind) continue;
      const n = copies.get(o.card.id) ?? 0;
      if (n >= DECK_RULES.maxCopies[kind]) continue;
      copies.set(o.card.id, n + 1);
      tactics.push(o.id);
      targets[kind]--;
    }
  }
  return { sport, name: sport === 'football' ? 'Başlangıç XI' : 'Başlangıç Beşlisi', formation: sport === 'football' ? formationId : null, lineup, tactics };
}

/** Grants starter cards + coins and creates one active, valid deck per sport. Runs in the caller's transaction. */
export async function grantStarterPack(c: Client, catalog: CardCatalog, userId: string, starterCoins: number) {
  const starterIds: string[] = catalog.all().filter((card) => card.acquisition === 'starter').map((card) => card.id);
  for (const [id, n] of Object.entries(STARTER_TACTICS)) for (let i = 0; i < n; i++) starterIds.push(id);

  const owned: Instance[] = [];
  for (const cardId of starterIds) {
    const card = catalog.get(cardId);
    if (!card) throw new AppError(500, 'catalog_missing', `Starter card ${cardId} missing from catalog`);
    if (card.acquisition === 'paid_only') throw new AppError(500, 'paid_only', 'Paid-only cards cannot be granted for free');
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO user_cards (user_id, card_id, source) VALUES ($1, $2, 'starter') RETURNING id`, [userId, cardId]);
    owned.push({ id: rows[0]!.id, card });
  }

  await c.query('INSERT INTO wallets (user_id, coins, gems) VALUES ($1, $2, 0)', [userId, starterCoins]);
  await c.query(`INSERT INTO wallet_ledger (user_id, currency, delta, reason) VALUES ($1, 'coins', $2, 'starter_grant')`, [userId, starterCoins]);

  const byId = new Map(owned.map((o) => [o.id, o.card]));
  for (const sport of ['football', 'basketball'] as const) {
    const deck = autoBuildDeck(sport, owned);
    const issues = validateDeck(deck, (id) => byId.get(id));
    if (issues.length) throw new AppError(500, 'starter_invalid', `Starter ${sport} deck invalid: ${issues.map((i) => i.code).join(',')}`);
    await c.query(
      `INSERT INTO decks (user_id, sport, name, formation, lineup, tactics, is_active) VALUES ($1,$2,$3,$4,$5,$6,true)`,
      [userId, sport, deck.name, deck.formation, JSON.stringify(deck.lineup), JSON.stringify(deck.tactics)],
    );
  }
}
