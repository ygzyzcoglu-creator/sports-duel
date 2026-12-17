/**
 * Generates the FICTIONAL sample player pool into server/data/players.sample.json.
 * Run once (`npm run catalog:generate -w server`); the JSON is committed so card ids stay stable.
 * Real athletes are only added through a licensed PlayerDataProvider.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ABILITIES, BASKETBALL_STATS, FOOTBALL_GK_STATS, FOOTBALL_OUTFIELD_STATS, FOOTBALL_POSITION_LINE, RARITY_INFO,
  basketballOverall, clamp, footballOverall,
  type BasketballPosition, type BasketballPlayerCard, type FootballPlayerCard, type FootballPosition, type Rarity,
} from '@sports-duel/shared';
import { mulberry32, pick, randInt, type Rng } from './rng';
import { BASKETBALL_LEAGUES, FIRST_NAMES, KIT_COLORS, LAST_NAMES, NATIONS, FOOTBALL_LEAGUES } from './names';

type Profile = Record<string, number>; // relative strength per stat, ~ -1..+1

const FB_PROFILES: Record<FootballPosition, Profile> = {
  GK: { attack: -1.6, defense: -0.6, speed: -0.8, technique: -0.8, physical: 0, passing: -0.3, shooting: -1.6, stamina: -0.4, reflex: 0.2, positioning: 0.1, handling: 0, diving: 0.1 },
  CB: { attack: -0.9, defense: 0.4, speed: -0.2, technique: -0.4, physical: 0.4, passing: -0.1, shooting: -0.9, stamina: 0 },
  LB: { attack: -0.2, defense: 0.2, speed: 0.3, technique: -0.1, physical: -0.1, passing: 0.1, shooting: -0.6, stamina: 0.3 },
  RB: { attack: -0.2, defense: 0.2, speed: 0.3, technique: -0.1, physical: -0.1, passing: 0.1, shooting: -0.6, stamina: 0.3 },
  CDM: { attack: -0.4, defense: 0.2, speed: -0.2, technique: 0, physical: 0.2, passing: 0.2, shooting: -0.4, stamina: 0.3 },
  CM: { attack: -0.1, defense: -0.1, speed: -0.1, technique: 0.2, physical: -0.1, passing: 0.3, shooting: -0.1, stamina: 0.3 },
  CAM: { attack: 0.2, defense: -0.8, speed: 0, technique: 0.3, physical: -0.4, passing: 0.3, shooting: 0.1, stamina: 0 },
  LW: { attack: 0.2, defense: -0.9, speed: 0.4, technique: 0.3, physical: -0.4, passing: 0, shooting: 0, stamina: 0 },
  RW: { attack: 0.2, defense: -0.9, speed: 0.4, technique: 0.3, physical: -0.4, passing: 0, shooting: 0, stamina: 0 },
  ST: { attack: 0.3, defense: -1.1, speed: 0.1, technique: 0.1, physical: 0.1, passing: -0.3, shooting: 0.35, stamina: -0.1 },
};
const FB_ALTS: Record<FootballPosition, FootballPosition[]> = {
  GK: [], CB: ['CDM', 'RB', 'LB'], LB: ['RB', 'LW', 'CB'], RB: ['LB', 'RW', 'CB'], CDM: ['CM', 'CB'], CM: ['CDM', 'CAM'],
  CAM: ['CM', 'ST', 'LW'], LW: ['RW', 'CAM', 'ST'], RW: ['LW', 'CAM', 'ST'], ST: ['CAM', 'LW', 'RW'],
};
const BB_PROFILES: Record<BasketballPosition, Profile> = {
  PG: { attack: 0.1, defense: -0.2, shooting: 0.1, threePoint: 0.2, midRange: 0, finishing: -0.2, passing: 0.4, ballHandling: 0.4, rebounding: -0.8, speed: 0.35, physical: -0.6, stamina: 0.1 },
  SG: { attack: 0.2, defense: -0.1, shooting: 0.35, threePoint: 0.35, midRange: 0.2, finishing: -0.1, passing: 0, ballHandling: 0.1, rebounding: -0.6, speed: 0.2, physical: -0.4, stamina: 0.1 },
  SF: { attack: 0.15, defense: 0.1, shooting: 0.1, threePoint: 0, midRange: 0.1, finishing: 0.15, passing: -0.1, ballHandling: -0.1, rebounding: -0.1, speed: 0.1, physical: 0, stamina: 0.1 },
  PF: { attack: 0, defense: 0.15, shooting: -0.2, threePoint: -0.4, midRange: 0, finishing: 0.25, passing: -0.3, ballHandling: -0.4, rebounding: 0.3, speed: -0.2, physical: 0.3, stamina: 0 },
  C: { attack: -0.1, defense: 0.3, shooting: -0.5, threePoint: -0.9, midRange: -0.3, finishing: 0.3, passing: -0.4, ballHandling: -0.8, rebounding: 0.45, speed: -0.5, physical: 0.45, stamina: -0.1 },
};
const BB_ALTS: Record<BasketballPosition, BasketballPosition[]> = { PG: ['SG'], SG: ['PG', 'SF'], SF: ['SG', 'PF'], PF: ['SF', 'C'], C: ['PF'] };

/** Generates stats around a profile, then nudges until the computed overall hits the target. */
function fitStats(rng: Rng, keys: readonly string[], profile: Profile, target: number, ovr: (s: Record<string, number>) => number) {
  const spread = 18;
  const s: Record<string, number> = {};
  for (const k of keys) s[k] = target + (profile[k] ?? 0) * spread + (rng() - 0.5) * 10;
  for (let i = 0; i < 12; i++) {
    const rounded = Object.fromEntries(keys.map((k) => [k, clamp(Math.round(s[k]!), 20, 99)]));
    const delta = target - ovr(rounded);
    if (delta === 0) return rounded;
    for (const k of keys) s[k]! += delta;
  }
  return Object.fromEntries(keys.map((k) => [k, clamp(Math.round(s[k]!), 20, 99)]));
}

function abilitiesFor(rng: Rng, sport: 'football' | 'basketball', rarity: Rarity, preferred: string[]): string[] {
  const n = RARITY_INFO[rarity].abilitySlots;
  const pool = ABILITIES.filter((a) => a.sport === sport).map((a) => a.id);
  const ordered = [...preferred.filter((p) => pool.includes(p)), ...pool.sort(() => rng() - 0.5)];
  return [...new Set(ordered)].slice(0, n);
}

const FB_PREFERRED: Record<string, string[]> = {
  GK: ['fb-cat', 'fb-commander'], DEF: ['fb-rock', 'fb-interceptor', 'fb-captain'], MID: ['fb-playmaker', 'fb-engine'], FWD: ['fb-clinical', 'fb-rocket', 'fb-dribbler'],
};
const BB_PREFERRED: Record<BasketballPosition, string[]> = {
  PG: ['bb-floor-general', 'bb-handles'], SG: ['bb-sniper', 'bb-clutch'], SF: ['bb-slasher', 'bb-pest'], PF: ['bb-glass-cleaner', 'bb-slasher'], C: ['bb-rim-protector', 'bb-glass-cleaner'],
};

function uniqueNamer(rng: Rng) {
  const used = new Set<string>();
  return () => {
    for (;;) {
      const n = `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`;
      if (!used.has(n)) { used.add(n); return n; }
    }
  };
}

function clubPicker(rng: Rng, leagues: Record<string, string[]>) {
  const entries = Object.entries(leagues);
  return () => {
    const [league, clubs] = pick(rng, entries);
    return { league, club: pick(rng, clubs) };
  };
}

function kitFor(club: string) {
  let h = 0;
  for (const ch of club) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return KIT_COLORS[h % KIT_COLORS.length]!;
}

const FB_COUNTS: Record<Rarity, number> = { common: 40, uncommon: 30, rare: 20, epic: 12, legendary: 6, mythic: 3 };
const BB_COUNTS: Record<Rarity, number> = { common: 25, uncommon: 18, rare: 12, epic: 8, legendary: 4, mythic: 2 };
const FB_POS_CYCLE: FootballPosition[] = ['GK', 'CB', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'CM', 'LW', 'RW', 'ST', 'ST'];
const BB_POS_CYCLE: BasketballPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];

type Line = 'starter' | 'base' | 'special' | 'limited';
const ACQ = { starter: 'starter', base: 'standard', special: 'premium', limited: 'premium' } as const;

export function generatePlayers(seed = 20261216) {
  const rng = mulberry32(seed);
  const name = uniqueNamer(rng);
  const fbClub = clubPicker(rng, FOOTBALL_LEAGUES);
  const bbClub = clubPicker(rng, BASKETBALL_LEAGUES);
  const cards: (FootballPlayerCard | BasketballPlayerCard)[] = [];

  const football = (id: string, position: FootballPosition, rarity: Rarity, target: number, series: Line) => {
    const line = FOOTBALL_POSITION_LINE[position];
    const keys = position === 'GK' ? [...FOOTBALL_OUTFIELD_STATS, ...FOOTBALL_GK_STATS] : [...FOOTBALL_OUTFIELD_STATS];
    const stats = fitStats(rng, keys, FB_PROFILES[position], target, (s) => footballOverall(line, s));
    const { league, club } = fbClub();
    const alts = FB_ALTS[position].filter(() => rng() < 0.6).slice(0, 2);
    cards.push({
      id, sport: 'football', kind: 'player', name: name(), rarity,
      series, acquisition: ACQ[series],
      dataSource: 'sample', requiresLicense: false,
      data: {
        position, altPositions: alts, club, league, nation: pick(rng, NATIONS),
        overall: footballOverall(line, stats), stats: stats as never,
        abilities: abilitiesFor(rng, 'football', rarity, FB_PREFERRED[line]!),
        art: { seed: randInt(rng, 1, 1e6), skin: randInt(rng, 0, 5), hair: randInt(rng, 0, 5), kit: kitFor(club) },
      },
    });
  };

  const basketball = (id: string, position: BasketballPosition, rarity: Rarity, target: number, series: Line) => {
    const stats = fitStats(rng, BASKETBALL_STATS, BB_PROFILES[position], target, (s) => basketballOverall(position, s as never));
    const { league, club } = bbClub();
    cards.push({
      id, sport: 'basketball', kind: 'player', name: name(), rarity,
      series, acquisition: ACQ[series],
      dataSource: 'sample', requiresLicense: false,
      data: {
        position, altPositions: BB_ALTS[position].filter(() => rng() < 0.7), club, league, nation: pick(rng, NATIONS),
        overall: basketballOverall(position, stats as never), stats: stats as never,
        abilities: abilitiesFor(rng, 'basketball', rarity, BB_PREFERRED[position]),
        art: { seed: randInt(rng, 1, 1e6), skin: randInt(rng, 0, 5), hair: randInt(rng, 0, 5), kit: kitFor(club) },
      },
    });
  };

  // Starter squads: competitive but modest (common → rare), enough for every formation.
  const fbStarter: [FootballPosition, Rarity, number][] = [
    ['GK', 'uncommon', 66], ['GK', 'common', 61], ['CB', 'uncommon', 66], ['CB', 'common', 62], ['RB', 'common', 61],
    ['CDM', 'common', 62], ['CM', 'rare', 69], ['CAM', 'common', 61], ['ST', 'rare', 70], ['LW', 'uncommon', 65], ['ST', 'common', 61],
  ];
  fbStarter.forEach(([p, r, t], i) => football(`fb-st-${String(i + 1).padStart(2, '0')}`, p, r, t, 'starter'));
  const bbStarter: [BasketballPosition, Rarity, number][] = [
    ['PG', 'uncommon', 66], ['SG', 'common', 62], ['SF', 'rare', 69], ['PF', 'common', 62], ['C', 'uncommon', 65],
  ];
  bbStarter.forEach(([p, r, t], i) => basketball(`bb-st-${String(i + 1).padStart(2, '0')}`, p, r, t, 'starter'));

  let n = 0;
  for (const [rarity, count] of Object.entries(FB_COUNTS) as [Rarity, number][]) {
    const [lo, hi] = RARITY_INFO[rarity].ovrBand;
    for (let i = 0; i < count; i++) football(`fb-${String(++n).padStart(4, '0')}`, FB_POS_CYCLE[n % FB_POS_CYCLE.length]!, rarity, randInt(rng, lo, hi), 'base');
  }
  n = 0;
  for (const [rarity, count] of Object.entries(BB_COUNTS) as [Rarity, number][]) {
    const [lo, hi] = RARITY_INFO[rarity].ovrBand;
    for (let i = 0; i < count; i++) basketball(`bb-${String(++n).padStart(4, '0')}`, BB_POS_CYCLE[n % BB_POS_CYCLE.length]!, rarity, randInt(rng, lo, hi), 'base');
  }

  // Premium series (Aşama 5): only in gem packs. Same rarity bands as the base set — collection value, not extra power.
  // Generated after the base set so existing card ids and stats never change.
  const extra = (prefix: string, series: Line, fb: [FootballPosition, Rarity][], bb: [BasketballPosition, Rarity][]) => {
    fb.forEach(([p, r], i) => { const [lo, hi] = RARITY_INFO[r].ovrBand; football(`fb-${prefix}-${String(i + 1).padStart(2, '0')}`, p, r, randInt(rng, lo, hi), series); });
    bb.forEach(([p, r], i) => { const [lo, hi] = RARITY_INFO[r].ovrBand; basketball(`bb-${prefix}-${String(i + 1).padStart(2, '0')}`, p, r, randInt(rng, lo, hi), series); });
  };
  extra('sp', 'special',
    [['ST', 'epic'], ['CM', 'epic'], ['CB', 'epic'], ['GK', 'epic'], ['LW', 'legendary'], ['CAM', 'legendary'], ['ST', 'mythic']],
    [['PG', 'epic'], ['SF', 'epic'], ['C', 'epic'], ['SG', 'legendary'], ['PF', 'legendary'], ['SF', 'mythic']]);
  extra('lim', 'limited',
    [['RW', 'epic'], ['CDM', 'epic'], ['GK', 'epic'], ['ST', 'legendary'], ['CB', 'legendary']],
    [['SG', 'epic'], ['PF', 'epic'], ['PG', 'legendary'], ['C', 'legendary']]);
  return cards;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../data/players.sample.json', import.meta.url);
  const cards = generatePlayers();
  writeFileSync(out, JSON.stringify(cards, null, 1) + '\n');
  console.log(`Wrote ${cards.length} fictional player cards → ${fileURLToPath(out)}`);
}
