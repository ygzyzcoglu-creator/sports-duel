import {
  DECK_RULES, FORMATIONS, FOOTBALL_POSITION_LINE, getFormation,
  type BotLevel, type CardDefinition, type PlayerCard, type SideSetup, type Sport, type TacticCard,
} from '@sports-duel/shared';
import { mulberry32, type Rng } from '../seed/rng';

const OVR_OFFSET: Record<BotLevel, number> = { easy: -5, normal: 0, hard: 3 };
export const BOT_NAMES: Record<Sport, Record<BotLevel, string>> = {
  football: { easy: 'Antrenman XI (Bot)', normal: 'Sentetik FC (Bot)', hard: 'Algoritma United (Bot)' },
  basketball: { easy: 'Antrenman Beşlisi (Bot)', normal: 'Robo Hoops (Bot)', hard: 'Neural Ballers (Bot)' },
};

/**
 * Builds a bot squad around the human's average overall (± difficulty offset) from the regular card
 * pool. Legends are never used by bots. Deterministic for a given seed.
 */
export function buildBotSide(cards: CardDefinition[], sport: Sport, userAvgOvr: number, level: BotLevel, seed: number): SideSetup {
  const rng = mulberry32(seed);
  const target = userAvgOvr + OVR_OFFSET[level];
  const pool = cards.filter((c): c is PlayerCard => c.kind === 'player' && c.sport === sport && (c.series === 'base' || c.series === 'starter'));
  const used = new Set<string>();
  const pick = (cands: PlayerCard[]) => {
    for (let tol = 2; tol < 40; tol += 2) {
      const near = cands.filter((p) => !used.has(p.id) && Math.abs(p.data.overall - target) <= tol);
      if (near.length) {
        const p = near[Math.floor(rng() * near.length)]!;
        used.add(p.id);
        return p;
      }
    }
    throw new Error('Bot squad could not be built');
  };
  const tactics = botTactics(rng, cards, sport, level);
  if (sport === 'football') {
    const formation = FORMATIONS[Math.floor(rng() * FORMATIONS.length)]!.id;
    const slots = getFormation(formation)!.slots;
    return {
      userId: null, name: BOT_NAMES[sport][level], isBot: true, formation, tactics,
      players: slots.map((slot, i) => ({
        uid: `bot-${i}`, slot,
        card: pick(pool.filter((p) => p.sport === 'football' && FOOTBALL_POSITION_LINE[p.data.position] === slot)),
      })),
    };
  }
  const positions = [['PG', 'SG'], ['SF', 'PF'], ['C', 'PF']];
  return {
    userId: null, name: BOT_NAMES[sport][level], isBot: true, formation: null, tactics,
    players: positions.map((ps, i) => ({ uid: `bot-${i}`, slot: 'ANY' as const, card: pick(pool.filter((p) => ps.includes(p.data.position))) })),
  };
}

function botTactics(rng: Rng, cards: CardDefinition[], sport: Sport, level: BotLevel): TacticCard[] {
  const allowed = level === 'hard' ? ['common', 'uncommon', 'rare'] : level === 'normal' ? ['common', 'uncommon'] : ['common'];
  const pool = cards.filter((c): c is TacticCard => c.kind !== 'player' && c.sport === sport && allowed.includes(c.rarity) && (c.series === 'base' || c.series === 'starter'));
  const out: TacticCard[] = [];
  const want = { attack: 5, defense: 5, poison: 2 } as const;
  for (const kind of ['attack', 'defense', 'poison'] as const) {
    const opts = pool.filter((c) => c.kind === kind);
    const copies = new Map<string, number>();
    for (let guard = 0; out.filter((c) => c.kind === kind).length < want[kind] && guard < 300; guard++) {
      const c = opts[Math.floor(rng() * opts.length)];
      if (!c || (copies.get(c.id) ?? 0) >= DECK_RULES.maxCopies[kind]) continue;
      copies.set(c.id, (copies.get(c.id) ?? 0) + 1);
      out.push(c);
    }
  }
  return out;
}
