import { z } from 'zod';
import type { CardDefinition } from './cards';
import type { Sport, TacticKind } from './sports';
import { FOOTBALL_POSITION_LINE, getFormation } from './football';

export const DECK_RULES = {
  tacticDeckSize: 12,
  maxPerKind: { attack: 6, defense: 6, poison: 3 } as Record<TacticKind, number>,
  maxCopies: { attack: 2, defense: 2, poison: 1 } as Record<TacticKind, number>,
  /** Poison safety caps — enforced by data validation and by the match engine. */
  poison: { maxStatPenalty: 15, maxDurationTurns: 2 },
  lineupSize: { football: 5, basketball: 3 } as Record<Sport, number>,
} as const;

export const deckInputSchema = z.object({
  sport: z.enum(['football', 'basketball']),
  name: z.string().trim().min(1).max(32),
  formation: z.string().max(32).nullable(),
  /** Player card instance ids, one per slot (index = slot). */
  lineup: z.array(z.string().uuid()).max(5),
  /** Tactic card instance ids. */
  tactics: z.array(z.string().uuid()).max(DECK_RULES.tacticDeckSize),
});
export type DeckInput = z.infer<typeof deckInputSchema>;

export interface DeckIssue {
  code: string;
  message: string;
}

/**
 * Validates a deck against the rules. `resolve` maps an owned instance id to its card definition
 * (returns undefined when the user does not own that instance). Pure: used by both client & server.
 */
export function validateDeck(
  deck: DeckInput,
  resolve: (instanceId: string) => CardDefinition | undefined,
): DeckIssue[] {
  const issues: DeckIssue[] = [];
  const seen = new Set<string>();
  const add = (code: string, message: string) => issues.push({ code, message });

  for (const id of [...deck.lineup, ...deck.tactics]) {
    if (seen.has(id)) add('duplicate_instance', 'Aynı kart örneği iki kez kullanılamaz.');
    seen.add(id);
  }

  // Lineup
  const expected = DECK_RULES.lineupSize[deck.sport];
  if (deck.lineup.length !== expected) add('lineup_size', `Kadroda tam ${expected} oyuncu olmalı.`);

  let slots: readonly string[] | undefined;
  if (deck.sport === 'football') {
    const formation = deck.formation ? getFormation(deck.formation) : undefined;
    if (!formation) add('formation', 'Geçerli bir diziliş seçilmeli.');
    slots = formation?.slots;
  } else if (deck.formation !== null) {
    add('formation', 'Basketbolda diziliş kullanılmaz.');
  }

  const playerDefIds = new Set<string>();
  deck.lineup.forEach((instanceId, i) => {
    const card = resolve(instanceId);
    if (!card) return add('not_owned', `Slot ${i + 1}: kart koleksiyonunda bulunamadı.`);
    if (card.sport !== deck.sport) return add('wrong_sport', `${card.name} bu sporda kullanılamaz.`);
    if (card.kind !== 'player') return add('not_player', `${card.name} bir oyuncu kartı değil.`);
    if (playerDefIds.has(card.id)) add('duplicate_player', `${card.name} kadroda iki kez yer alamaz.`);
    playerDefIds.add(card.id);
    if (card.sport === 'football' && slots) {
      const slot = slots[i];
      const isGk = FOOTBALL_POSITION_LINE[card.data.position] === 'GK';
      if (slot === 'GK' && !isGk) add('gk_slot', 'Kaleci slotuna yalnızca kaleci yerleştirilebilir.');
      if (slot !== 'GK' && isGk) add('gk_outfield', 'Kaleciler saha oyuncusu slotunda kullanılamaz.');
    }
  });

  // Tactics
  if (deck.tactics.length !== DECK_RULES.tacticDeckSize)
    add('tactic_size', `Taktik destesi tam ${DECK_RULES.tacticDeckSize} kart olmalı.`);
  const perKind: Record<TacticKind, number> = { attack: 0, defense: 0, poison: 0 };
  const copies = new Map<string, number>();
  for (const instanceId of deck.tactics) {
    const card = resolve(instanceId);
    if (!card) { add('not_owned', 'Taktik kartı koleksiyonunda bulunamadı.'); continue; }
    if (card.sport !== deck.sport) { add('wrong_sport', `${card.name} bu sporda kullanılamaz.`); continue; }
    if (card.kind === 'player') { add('not_tactic', `${card.name} bir taktik kartı değil.`); continue; }
    perKind[card.kind]++;
    const n = (copies.get(card.id) ?? 0) + 1;
    copies.set(card.id, n);
    if (n === DECK_RULES.maxCopies[card.kind] + 1)
      add('max_copies', `${card.name} en fazla ${DECK_RULES.maxCopies[card.kind]} kopya olabilir.`);
  }
  for (const kind of ['attack', 'defense', 'poison'] as const) {
    if (perKind[kind] > DECK_RULES.maxPerKind[kind])
      add('max_kind', `En fazla ${DECK_RULES.maxPerKind[kind]} ${kind} kartı eklenebilir.`);
  }
  return issues;
}
