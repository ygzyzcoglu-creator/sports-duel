import { ABILITIES } from '../cards';
import { MATCH_RULES } from './rules';
import type { MatchPlayer, MatchState, Side } from './types';

export type Situation = 'attack' | 'defense' | 'shot' | 'save';

/** Keywords from special cards played this turn, per side. */
export type TurnFlags = [Set<string>, Set<string>];

const abilityById = new Map(ABILITIES.map((a) => [a.id, a]));

export const other = (s: Side): Side => (s === 0 ? 1 : 0);
export const isLateGame = (st: MatchState) => st.turn > st.maxTurns - MATCH_RULES.lateGameTurns;
/**
 * Diminishing returns on raw card stats: each base point above/below the pivot counts STAT_COMPRESSION.
 * In-match bonuses (tactic cards, abilities) count in full, so tactics matter as much as rarity.
 */
export const STAT_PIVOT = 70;
export const STAT_COMPRESSION = 0.5;
export const compressStat = (v: number) => STAT_PIVOT + (v - STAT_PIVOT) * STAT_COMPRESSION;

export const fatigueFactor = (p: MatchPlayer) => 0.88 + 0.12 * (p.energy / 100);

/**
 * Effective value of one stat right now: base + capped buffs + capped debuffs (poison does not stack:
 * only the strongest poison on a stat counts), scaled by position fit and fatigue.
 */
export function effStat(st: MatchState, side: Side, p: MatchPlayer, key: string, sits: Situation[]): number {
  let buff = 0;
  let debuff = 0;
  let poison = 0;
  for (const e of st.effects) {
    if (e.targetSide !== side || (e.targetPlayer !== null && e.targetPlayer !== p.uid)) continue;
    const v = e.modifiers[key];
    if (!v) continue;
    if (v > 0) buff += v;
    else if (e.poison) poison = Math.min(poison, v);
    else debuff += v;
  }
  const late = isLateGame(st);
  const team = st.sides[side].players;
  const sources = [...p.abilities, ...team.filter((t) => t.uid !== p.uid && t.abilities.includes('fb-captain')).map(() => 'fb-captain')];
  for (const id of sources) {
    const ab = abilityById.get(id);
    if (!ab) continue;
    const applies = ab.situation === 'always' || (ab.situation === 'late_game' && late) || sits.includes(ab.situation as Situation);
    if (applies) buff += (ab.bonus as Record<string, number>)[key] ?? 0;
  }
  buff = Math.min(buff, MATCH_RULES.maxBuff);
  const neg = Math.max(poison + debuff, -MATCH_RULES.maxDebuff);
  return Math.max(1, (compressStat(p.stats[key] ?? 0) + buff + neg) * p.fit * fatigueFactor(p));
}

export function blend(st: MatchState, side: Side, p: MatchPlayer, weights: Record<string, number>, sits: Situation[]): number {
  let s = 0;
  let w = 0;
  for (const [k, wk] of Object.entries(weights)) {
    s += effStat(st, side, p, k, sits) * wk;
    w += wk;
  }
  return w ? s / w : 0;
}

export function findPlayer(st: MatchState, side: Side, uid: string | undefined) {
  return uid ? st.sides[side].players.find((p) => p.uid === uid) : undefined;
}

export function outfield(st: MatchState, side: Side) {
  return st.sides[side].players.filter((p) => p.slot !== 'GK');
}

export function goalkeeper(st: MatchState, side: Side) {
  return st.sides[side].players.find((p) => p.slot === 'GK');
}
