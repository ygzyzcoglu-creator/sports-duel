// Runtime request schemas (zod). A separate entry point so the web client does not ship the validator:
// import from '@sports-duel/shared/schemas' on the server only.
import { z } from 'zod';
import { DECK_RULES, type DeckInput } from './deckRules';

export const deckInputSchema: z.ZodType<DeckInput> = z.object({
  sport: z.enum(['football', 'basketball']),
  name: z.string().trim().min(1).max(32),
  formation: z.string().max(32).nullable(),
  lineup: z.array(z.string().uuid()).max(5),
  tactics: z.array(z.string().uuid()).max(DECK_RULES.tacticDeckSize),
});
