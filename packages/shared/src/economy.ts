/**
 * SPORTS DUEL economy rules (Aşama 5). Pure data + functions shared by server and client, so the odds
 * a player reads in the shop are exactly the tables the server rolls with.
 *
 * Two currencies that never convert into each other:
 *   coins — free, earned by playing (matches, quests, achievements, seasons, competitions)
 *   gems  — premium, only from real-money purchases
 */
import type { Rarity } from './rarity';
import { RARITIES } from './rarity';
import type { Series } from './sports';

export type Currency = 'coins' | 'gems';
export type PackId = 'starter' | 'basic' | 'premium' | 'elite' | 'special' | 'limited' | 'legends';

/** Rarity weights in basis points (sum = 10 000 → 100.00 %). */
export type Weights = Partial<Record<Rarity, number>>;

export interface PackSlot {
  label: string;
  count: number;
  pool: 'player' | 'tactic';
  series: Series[];
  weights: Weights;
}

export interface PackDef {
  id: PackId;
  name: string;
  tagline: string;
  theme: PackId;
  /** Price per currency; a pack may be bought with either listed currency. */
  prices: Partial<Record<Currency, number>>;
  slots: PackSlot[];
  /** Opening limit per account (lifetime) or per day. */
  limit?: { count: number; per: 'account' | 'day' };
  /** Sale window (ISO). Outside it the pack cannot be bought. */
  window?: { from: string; to: string; label: string };
  /**
   * Bad-luck protection: after `after` consecutive openings without `minRarity` or better (any slot),
   * the slot `slot` rolls on `weights` instead. Counter is per account and pack.
   */
  pity?: { after: number; minRarity: Rarity; slot: number; weights: Weights };
}

const BASE: Series[] = ['base'];
/** Standard player slot: strong cards are rare on purpose. */
const W_STANDARD: Weights = { common: 6200, uncommon: 2500, rare: 1000, epic: 250, legendary: 45, mythic: 5 };
const W_RARE_PLUS: Weights = { rare: 7500, epic: 2000, legendary: 440, mythic: 60 };
const W_EPIC_PLUS: Weights = { epic: 8000, legendary: 1800, mythic: 200 };
const W_LEGENDARY_PLUS: Weights = { legendary: 9000, mythic: 1000 };
const W_TACTIC: Weights = { common: 6000, uncommon: 3000, rare: 1000 };
const W_TACTIC_GOOD: Weights = { uncommon: 6000, rare: 4000 };

export const PACKS: PackDef[] = [
  {
    id: 'starter', name: 'Starter Pack', theme: 'starter', tagline: 'Yeni başlayanlar için ucuz takviye — hesap başına 3 adet.',
    prices: { coins: 100 }, limit: { count: 3, per: 'account' },
    slots: [
      { label: 'Oyuncu', count: 4, pool: 'player', series: BASE, weights: { common: 7000, uncommon: 2500, rare: 500 } },
      { label: 'Taktik kartı', count: 2, pool: 'tactic', series: BASE, weights: W_TACTIC },
    ],
  },
  {
    id: 'basic', name: 'Basic Pack', theme: 'basic', tagline: 'Maç kazanarak kazandığın coin ile.',
    prices: { coins: 300 },
    slots: [
      { label: 'Oyuncu', count: 4, pool: 'player', series: BASE, weights: W_STANDARD },
      { label: 'Taktik kartı', count: 1, pool: 'tactic', series: BASE, weights: W_TACTIC },
    ],
  },
  {
    id: 'premium', name: 'Premium Pack', theme: 'premium', tagline: 'En az bir Rare ya da üstü oyuncu garantili.',
    prices: { coins: 900, gems: 90 },
    slots: [
      { label: 'Oyuncu', count: 4, pool: 'player', series: BASE, weights: W_STANDARD },
      { label: 'Rare+ oyuncu', count: 1, pool: 'player', series: BASE, weights: W_RARE_PLUS },
      { label: 'Taktik kartı (Uncommon+)', count: 1, pool: 'tactic', series: BASE, weights: W_TACTIC_GOOD },
    ],
    pity: { after: 30, minRarity: 'legendary', slot: 1, weights: W_LEGENDARY_PLUS },
  },
  {
    id: 'elite', name: 'Elite Pack', theme: 'elite', tagline: 'Rare+ ve Epic+ oyuncu garantili.',
    prices: { coins: 2400, gems: 240 },
    slots: [
      { label: 'Oyuncu', count: 3, pool: 'player', series: BASE, weights: W_STANDARD },
      { label: 'Rare+ oyuncu', count: 1, pool: 'player', series: BASE, weights: W_RARE_PLUS },
      { label: 'Epic+ oyuncu', count: 1, pool: 'player', series: BASE, weights: W_EPIC_PLUS },
      { label: 'Taktik kartı (Uncommon+)', count: 1, pool: 'tactic', series: BASE, weights: W_TACTIC_GOOD },
    ],
    pity: { after: 15, minRarity: 'legendary', slot: 2, weights: W_LEGENDARY_PLUS },
  },
  {
    id: 'special', name: 'Special Player Pack', theme: 'special', tagline: 'Yalnızca bu pakette bulunan Special serisi oyuncular.',
    prices: { gems: 300 },
    slots: [
      { label: 'Special serisi oyuncu', count: 1, pool: 'player', series: ['special'], weights: { epic: 6500, legendary: 3000, mythic: 500 } },
      { label: 'Rare+ oyuncu', count: 3, pool: 'player', series: BASE, weights: W_RARE_PLUS },
    ],
    pity: { after: 10, minRarity: 'legendary', slot: 0, weights: W_LEGENDARY_PLUS },
  },
  {
    id: 'limited', name: 'Limited Edition Pack', theme: 'limited', tagline: 'Sınırlı süre satışta; sezona özel kartlar. Hesap başına 10 adet.',
    prices: { gems: 350 }, limit: { count: 10, per: 'account' },
    window: { from: '2026-12-01T00:00:00Z', to: '2027-02-01T00:00:00Z', label: 'Kış 2026' },
    slots: [
      { label: 'Limited Edition oyuncu', count: 1, pool: 'player', series: ['limited'], weights: { epic: 7000, legendary: 3000 } },
      { label: 'Rare+ oyuncu', count: 3, pool: 'player', series: BASE, weights: W_RARE_PLUS },
    ],
  },
  {
    id: 'legends', name: 'Legends Pack', theme: 'legends', tagline: 'Efsaneler serisi — yalnızca Gems ile. Her pakette 1 Efsane.',
    prices: { gems: 600 },
    slots: [
      { label: 'Efsane', count: 1, pool: 'player', series: ['legends'], weights: { legendary: 8500, mythic: 1500 } },
      { label: 'Rare+ oyuncu', count: 3, pool: 'player', series: BASE, weights: W_RARE_PLUS },
    ],
    pity: { after: 8, minRarity: 'mythic', slot: 0, weights: { mythic: 10000 } },
  },
];

export const getPack = (id: string) => PACKS.find((p) => p.id === id);
export const packCardCount = (p: PackDef) => p.slots.reduce((n, s) => n + s.count, 0);

/** Series that may only ever come from gems (real money). Enforced on the server and checked below. */
export const GEM_ONLY_SERIES: Series[] = ['legends', 'special', 'limited'];

/** Static guarantees: free-currency packs never contain premium series, and every weight table sums to 100 %. */
export function validatePacks(packs = PACKS): string[] {
  const errs: string[] = [];
  for (const p of packs) {
    const series = p.slots.flatMap((s) => s.series);
    if (p.prices.coins !== undefined && series.some((s) => GEM_ONLY_SERIES.includes(s))) errs.push(`${p.id}: coin-priced pack contains gem-only series`);
    for (const s of p.slots) if (sum(s.weights) !== 10_000) errs.push(`${p.id}/${s.label}: weights sum to ${sum(s.weights)}`);
    if (p.pity && sum(p.pity.weights) !== 10_000) errs.push(`${p.id}: pity weights`);
    if (p.pity && !p.slots[p.pity.slot]) errs.push(`${p.id}: pity slot`);
  }
  return errs;
}
const sum = (w: Weights) => Object.values(w).reduce((a, b) => a + (b ?? 0), 0);

/**
 * Weights after dropping rarities that have no card in the pool for this sport, renormalised to 10 000.
 * The shop publishes exactly these numbers per sport.
 */
export function effectiveWeights(weights: Weights, available: ReadonlySet<Rarity>): Weights {
  const kept = RARITIES.filter((r) => (weights[r] ?? 0) > 0 && available.has(r));
  const total = kept.reduce((a, r) => a + weights[r]!, 0);
  if (!total) return {};
  const out: Weights = {};
  let acc = 0;
  kept.forEach((r, i) => {
    const v = i === kept.length - 1 ? 10_000 - acc : Math.round((weights[r]! / total) * 10_000);
    out[r] = v;
    acc += v;
  });
  return out;
}

/** Picks a rarity with a uniform integer roll in [0, 10 000). */
export function rollRarity(weights: Weights, roll: number): Rarity {
  let acc = 0;
  for (const r of RARITIES) {
    acc += weights[r] ?? 0;
    if (roll < acc) return r;
  }
  throw new Error('empty weight table');
}

/** Chance (0–1) that one pack contains at least one card of `min` rarity or better (before pity). */
export function chanceAtLeast(pack: PackDef, min: Rarity, weightsFor: (slot: PackSlot) => Weights = (s) => s.weights): number {
  const idx = RARITIES.indexOf(min);
  let none = 1;
  for (const s of pack.slots) {
    const w = weightsFor(s);
    const p = RARITIES.slice(idx).reduce((a, r) => a + (w[r] ?? 0), 0) / 10_000;
    none *= (1 - p) ** s.count;
  }
  return 1 - none;
}

/* --------------------------------- gems ---------------------------------- */

export interface GemBundle { id: string; gems: number; bonus: number; price: number; currency: 'TRY'; label: string }
/** Example prices (minor units, incl. VAT). Final prices are a business decision before launch. */
export const GEM_BUNDLES: GemBundle[] = [
  { id: 'gems-100', gems: 100, bonus: 0, price: 3999, currency: 'TRY', label: 'Avuç' },
  { id: 'gems-550', gems: 500, bonus: 50, price: 18999, currency: 'TRY', label: 'Kese' },
  { id: 'gems-1350', gems: 1200, bonus: 150, price: 37999, currency: 'TRY', label: 'Sandık' },
  { id: 'gems-2900', gems: 2500, bonus: 400, price: 74999, currency: 'TRY', label: 'Hazine' },
];
export const getBundle = (id: string) => GEM_BUNDLES.find((b) => b.id === id);
/** Spending protection: no account can buy more than this many gems (in TRY minor units) per 30 days. */
export const MONTHLY_SPEND_LIMIT_MINOR = 300_000;

/* ------------------------- duplicates & the market ------------------------ */

type ValueTable = { player: Record<Rarity, number>; tactic: Partial<Record<Rarity, number>> };

/** Coins for instantly selling a tradable card back to the game (a coin sink with a floor). */
export const QUICK_SELL: ValueTable = {
  player: { common: 5, uncommon: 12, rare: 35, epic: 90, legendary: 220, mythic: 500 },
  tactic: { common: 3, uncommon: 8, rare: 20 },
};

/** Allowed listing prices: blocks absurd prices used to move coins between accounts. */
export const MARKET_BANDS: { player: Record<Rarity, [number, number]>; tactic: Partial<Record<Rarity, [number, number]>> } = {
  player: { common: [10, 500], uncommon: [25, 1000], rare: [60, 3000], epic: [150, 8000], legendary: [400, 20000], mythic: [1000, 50000] },
  tactic: { common: [5, 300], uncommon: [15, 600], rare: [40, 1500] },
};

export const MARKET_RULES = {
  feePercent: 5,
  maxActiveListings: 10,
  listingHours: 72,
  minLevelToSell: 3,
};
export const marketFee = (price: number) => Math.max(1, Math.floor((price * MARKET_RULES.feePercent) / 100));

/** Only cards obtained with free coins (or bought on the market) can be traded or quick-sold. */
export const TRADABLE_SOURCES = ['pack:coins', 'market'] as const;
export const isTradableSource = (source: string) => (TRADABLE_SOURCES as readonly string[]).includes(source);

/* ------------------------------ quests ---------------------------------- */

export type QuestMetric = 'wins' | 'online_played' | 'football_played' | 'basketball_played' | 'tactics_played' | 'scored' | 'ranked_wins' | 'ranked_played' | 'competition_played';
export interface QuestDef { id: string; period: 'daily' | 'season'; title: string; metric: QuestMetric; target: number; coins: number }

export const QUESTS: QuestDef[] = [
  { id: 'd-win-2', period: 'daily', title: '2 maç kazan', metric: 'wins', target: 2, coins: 60 },
  { id: 'd-online-3', period: 'daily', title: '3 çevrimiçi maç oyna', metric: 'online_played', target: 3, coins: 70 },
  { id: 'd-football-2', period: 'daily', title: '2 futbol maçı oyna', metric: 'football_played', target: 2, coins: 40 },
  { id: 'd-basketball-2', period: 'daily', title: '2 basketbol maçı oyna', metric: 'basketball_played', target: 2, coins: 40 },
  { id: 'd-tactics-6', period: 'daily', title: 'Maçlarda 6 taktik kartı oyna', metric: 'tactics_played', target: 6, coins: 50 },
  { id: 'd-score-6', period: 'daily', title: 'Toplam 6 gol / sayı at', metric: 'scored', target: 6, coins: 50 },
  { id: 'd-ranked-win', period: 'daily', title: '1 Ranked maç kazan', metric: 'ranked_wins', target: 1, coins: 80 },
  { id: 's-ranked-10', period: 'season', title: 'Bu sezon 10 Ranked maç oyna', metric: 'ranked_played', target: 10, coins: 300 },
  { id: 's-wins-20', period: 'season', title: 'Bu sezon 20 maç kazan', metric: 'wins', target: 20, coins: 400 },
  { id: 's-competition-5', period: 'season', title: 'Bu sezon 5 lig / kupa maçı oyna', metric: 'competition_played', target: 5, coins: 250 },
];
export const DAILY_QUEST_COUNT = 3;

/** Deterministic pick of today's daily quests for a user (same answer on every server instance). */
export function dailyQuestsFor(userId: string, day: string): QuestDef[] {
  const daily = QUESTS.filter((q) => q.period === 'daily');
  let h = 2166136261;
  for (const ch of `${userId}:${day}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const picked: QuestDef[] = [];
  const pool = [...daily];
  while (picked.length < DAILY_QUEST_COUNT && pool.length) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    picked.push(pool.splice(h % pool.length, 1)[0]!);
  }
  return picked;
}

/* ---------------------------- achievements ------------------------------- */

export type AchievementMetric = 'wins' | 'online_wins' | 'unique_cards' | 'packs_opened' | 'titles' | 'best_rating' | 'market_sales' | 'level';
export interface AchievementDef { id: string; title: string; description: string; metric: AchievementMetric; target: number; coins: number }

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-win', title: 'İlk Zafer', description: 'İlk maçını kazan.', metric: 'wins', target: 1, coins: 50 },
  { id: 'wins-25', title: 'Deneyimli', description: '25 maç kazan.', metric: 'wins', target: 25, coins: 200 },
  { id: 'wins-100', title: 'Usta', description: '100 maç kazan.', metric: 'wins', target: 100, coins: 500 },
  { id: 'online-wins-10', title: 'Çevrimiçi Savaşçı', description: 'Gerçek rakiplere karşı 10 maç kazan.', metric: 'online_wins', target: 10, coins: 200 },
  { id: 'collector-50', title: 'Koleksiyoncu', description: '50 farklı kart topla.', metric: 'unique_cards', target: 50, coins: 150 },
  { id: 'collector-120', title: 'Arşivci', description: '120 farklı kart topla.', metric: 'unique_cards', target: 120, coins: 400 },
  { id: 'packs-10', title: 'Paket Avcısı', description: '10 paket aç.', metric: 'packs_opened', target: 10, coins: 100 },
  { id: 'title-1', title: 'Şampiyon', description: 'Bir lig ya da kupa kazan.', metric: 'titles', target: 1, coins: 300 },
  { id: 'rating-1400', title: 'Altın Lig', description: 'Ranked\'de Altın kademeye (1400) ulaş.', metric: 'best_rating', target: 1400, coins: 200 },
  { id: 'rating-1800', title: 'Elmas Lig', description: 'Ranked\'de Elmas kademeye (1800) ulaş.', metric: 'best_rating', target: 1800, coins: 500 },
  { id: 'market-1', title: 'Tüccar', description: 'Pazarda ilk kartını sat.', metric: 'market_sales', target: 1, coins: 50 },
  { id: 'level-10', title: 'Kıdemli', description: '10. seviyeye ulaş.', metric: 'level', target: 10, coins: 300 },
];

export const formatMinor = (minor: number, currency = 'TRY') =>
  new Intl.NumberFormat('tr-TR', { style: 'currency', currency }).format(minor / 100);
