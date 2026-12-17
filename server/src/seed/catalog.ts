import { readFileSync } from 'node:fs';
import { resource } from '../lib/resources';
import { DECK_RULES, RARITY_INFO, type CardDefinition, type PlayerCard } from '@sports-duel/shared';
import { ALL_TACTICS } from './tacticCards';
import { LEGEND_CARDS } from './legends';

export function loadSamplePlayers(): PlayerCard[] {
  return JSON.parse(readFileSync(resource(import.meta.url, '../../data/players.sample.json', '../data/players.sample.json'), 'utf8'));
}

/** Full card catalog that seeds `card_definitions`. */
export function buildCatalog(): CardDefinition[] {
  const cards: CardDefinition[] = [...loadSamplePlayers(), ...LEGEND_CARDS, ...ALL_TACTICS];
  assertCatalog(cards);
  return cards;
}

/** Data-level balance guards: these must hold before anything reaches the database. */
export function assertCatalog(cards: CardDefinition[]) {
  const ids = new Set<string>();
  for (const c of cards) {
    if (ids.has(c.id)) throw new Error(`Duplicate card id ${c.id}`);
    ids.add(c.id);
    if (c.kind === 'poison') {
      for (const [k, v] of Object.entries(c.data.modifiers)) {
        if (v! > 0) throw new Error(`Poison ${c.id} must not buff (${k})`);
        if (-v! > DECK_RULES.poison.maxStatPenalty) throw new Error(`Poison ${c.id} exceeds penalty cap`);
      }
      if (c.data.durationTurns > DECK_RULES.poison.maxDurationTurns) throw new Error(`Poison ${c.id} too long`);
    }
    if (c.series === 'legends' && c.acquisition !== 'paid_only') throw new Error(`Legend ${c.id} must be paid_only`);
    if ((c.series === 'special' || c.series === 'limited') && c.acquisition !== 'premium') throw new Error(`${c.id} must be premium`);
    if (c.kind === 'player') {
      // No pay-to-win: premium/legend cards stay inside their rarity's overall band like everyone else.
      // Legends may sit anywhere up to the Mythic ceiling, never above it.
      const [lo, hi] = c.series === 'legends' ? [RARITY_INFO.legendary.ovrBand[0], RARITY_INFO.mythic.ovrBand[1]] : RARITY_INFO[c.rarity].ovrBand;
      if (c.data.overall < lo - 2 || c.data.overall > hi) throw new Error(`${c.id} overall ${c.data.overall} outside ${c.rarity} band`);
    }
  }
}
