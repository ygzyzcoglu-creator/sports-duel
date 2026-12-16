import { getFormation } from '../football';
import { blend, findPlayer, goalkeeper, other, outfield, type TurnFlags } from './core';
import { nextRandom, sigmoid } from './rng';
import type { MatchEvent, MatchPlayer, MatchState, Side, TurnAction } from './types';

/** Logit points per rating point. Tuned by the balance simulation (server/test/balance.test.ts). */
export const FOOTBALL_SCALE = 21;
/** How strongly the attack-vs-defense plan matchup matters. */
export const FOOTBALL_MATRIX_WEIGHT = 2.3;

const KEY_W: Record<string, Record<string, number>> = {
  build_up: { passing: 0.4, technique: 0.3, attack: 0.3 },
  wing: { speed: 0.45, technique: 0.3, attack: 0.25 },
  long_shot: { technique: 0.4, attack: 0.3, passing: 0.3 },
};
const SUPPORT_SHARE: Record<string, number> = { build_up: 0.45, wing: 0.3, long_shot: 0.3 };
const SUPPORT_W = { passing: 0.5, technique: 0.5 };
const DEF_W: Record<string, Record<string, number>> = {
  build_up: { defense: 0.5, physical: 0.2, speed: 0.3 },
  wing: { speed: 0.45, defense: 0.4, physical: 0.15 },
  long_shot: { defense: 0.5, physical: 0.3, speed: 0.2 },
};
const LINE_W: Record<string, number> = { DEF: 1, MID: 0.7, FWD: 0.3 };
const MATRIX: Record<string, Record<string, number>> = {
  build_up: { press: -0.35, block: 0.2, mark: 0 },
  wing: { press: 0.3, block: -0.35, mark: 0 },
  long_shot: { press: 0.15, block: 0.35, mark: 0 },
};
const BASE_CHANCE: Record<string, number> = { build_up: 0.1, wing: 0, long_shot: 0.7 };
const BASE_SHOT: Record<string, number> = { build_up: -0.1, wing: -0.25, long_shot: -1.0 };
const SHOT_W: Record<string, Record<string, number>> = {
  build_up: { shooting: 0.7, technique: 0.3 },
  wing: { shooting: 0.7, technique: 0.3 },
  long_shot: { shooting: 0.6, technique: 0.4 },
};
const GK_W = { reflex: 0.3, diving: 0.3, positioning: 0.2, handling: 0.2 };

export function defaultFootballKey(st: MatchState, side: Side, plan: string): MatchPlayer {
  return [...outfield(st, side)].sort((a, b) => blend(st, side, b, { ...KEY_W[plan], ...SHOT_W[plan] }, ['attack']) - blend(st, side, a, { ...KEY_W[plan], ...SHOT_W[plan] }, ['attack']))[0]!;
}

export interface FootballOdds {
  key: MatchPlayer;
  gk: MatchPlayer | undefined;
  topDefender: MatchPlayer;
  pOffside: number;
  pChance: number;
  pScore: number;
  markHit: boolean | null;
  freeKick: boolean;
}

export function footballOdds(st: MatchState, att: Side, a: TurnAction, d: TurnAction, flags: TurnFlags): FootballOdds {
  const def = other(att);
  const key = findPlayer(st, att, a.keyPlayer) ?? defaultFootballKey(st, att, a.plan);
  const fa = getFormation(st.sides[att].formation ?? '')?.modifiers ?? { attack: 0, defense: 0, control: 0 };
  const fd = getFormation(st.sides[def].formation ?? '')?.modifiers ?? { attack: 0, defense: 0, control: 0 };

  const supporters = outfield(st, att).filter((p) => p.uid !== key.uid);
  const support = supporters.reduce((s, p) => s + blend(st, att, p, SUPPORT_W, []), 0) / Math.max(1, supporters.length);
  const share = SUPPORT_SHARE[a.plan] ?? 0.3;
  let A = blend(st, att, key, KEY_W[a.plan]!, ['attack']) * (1 - share) + support * share;
  A *= 1 + fa.attack + (a.plan === 'build_up' ? fa.control : 0);

  let wsum = 0;
  let D = 0;
  let topDefender = outfield(st, def)[0]!;
  let topVal = -1;
  for (const p of outfield(st, def)) {
    const w = LINE_W[p.slot] ?? 0.5;
    const v = blend(st, def, p, DEF_W[a.plan]!, ['defense']);
    D += v * w;
    wsum += w;
    if (v * w > topVal) { topVal = v * w; topDefender = p; }
  }
  D = (D / wsum) * (1 + fd.defense + (d.plan === 'press' ? fd.control * 0.5 : 0));

  let markHit: boolean | null = null;
  if (d.plan === 'mark') {
    markHit = d.markTarget === key.uid;
    D += markHit ? 12 : -6;
  }

  const bias = (MATRIX[a.plan]?.[d.plan] ?? 0) * FOOTBALL_MATRIX_WEIGHT;
  let pChance = sigmoid((A - D) / FOOTBALL_SCALE + (BASE_CHANCE[a.plan] ?? 0) + bias);
  const freeKick = flags[att].has('set_piece');
  if (freeKick) pChance = 1;
  const pOffside = flags[def].has('cancel_through_ball') && a.plan === 'build_up' && !freeKick ? 0.6 : 0;

  const gk = goalkeeper(st, def);
  const S = blend(st, att, key, freeKick ? { technique: 0.6, shooting: 0.4 } : SHOT_W[a.plan]!, ['shot']);
  const G = gk ? blend(st, def, gk, GK_W, ['save']) : 30;
  let shotBase = BASE_SHOT[a.plan] ?? 0;
  if (freeKick) shotBase = -0.45;
  if (flags[att].has('long_range_shot') && a.plan === 'long_shot') shotBase += 0.3;
  const pScore = sigmoid((S - G) / FOOTBALL_SCALE + shotBase);
  return { key, gk, topDefender, pOffside, pChance, pScore, markHit, freeKick };
}

export interface Resolution { scored: boolean; chance: number; score: number }

export function resolveFootball(st: MatchState, att: Side, a: TurnAction, d: TurnAction, flags: TurnFlags, events: MatchEvent[]): Resolution {
  const def = other(att);
  const o = footballOdds(st, att, a, d, flags);
  const A = st.sides[att];
  const D = st.sides[def];
  const ps = (side: Side, uid: string) => (st.sides[side].playerStats[uid] ??= { scores: 0, shots: 0, stops: 0, assists: 0 });
  A.stats.attacks++;
  a.keyPlayer = o.key.uid;

  if (o.markHit !== null) {
    events.push({ type: 'mark', side: def, player: d.markTarget, text: o.markHit ? `${D.name} doğru oyuncuyu markaja aldı: ${o.key.name}!` : `${D.name} yanlış oyuncuyu markaladı; ${o.key.name} boşta.` });
  }
  if (o.freeKick) events.push({ type: 'set_piece', side: att, player: o.key.uid, text: `Serbest vuruş! Topun başında ${o.key.name}.` });

  const shoot = (base: 'open' | 'freekick') => {
    A.stats.shots++;
    ps(att, o.key.uid).shots++;
    events.push({ type: 'shot', side: att, player: o.key.uid, text: base === 'freekick' ? `${o.key.name} serbest vuruşu kullanıyor…` : `${o.key.name} şutunu çekiyor…` });
    const pScore = base === 'freekick' && !o.freeKick ? Math.max(0.05, o.pScore * 0.75) : o.pScore;
    if (nextRandom(st) < pScore) {
      A.score += 1;
      A.stats.scores++;
      ps(att, o.key.uid).scores++;
      events.push({ type: 'score', side: att, player: o.key.uid, points: 1, text: `GOOOL! ${o.key.name} ağları sarstı!` });
      return true;
    }
    if (o.gk && nextRandom(st) < 0.6) {
      D.stats.saves++;
      ps(def, o.gk.uid).stops++;
      events.push({ type: 'save', side: def, player: o.gk.uid, text: `${o.gk.name} müthiş bir kurtarış yaptı!` });
    } else {
      events.push({ type: 'miss', side: att, player: o.key.uid, text: `${o.key.name} topu dışarı gönderdi.` });
    }
    return false;
  };

  const odds = { chance: o.pChance * (1 - o.pOffside), score: o.pScore };
  if (o.pOffside && nextRandom(st) < o.pOffside) {
    D.stats.stops++;
    events.push({ type: 'offside', side: def, text: `Ofsayt tuzağı işledi! ${A.name} atağı bayrakla bitti.` });
    return { scored: false, ...odds };
  }
  if (nextRandom(st) < o.pChance) {
    A.stats.chances++;
    if (!o.freeKick) events.push({ type: 'chance', side: att, player: o.key.uid, text: `${o.key.name} pozisyona girdi!` });
    return { scored: shoot(o.freeKick ? 'freekick' : 'open'), ...odds };
  }
  if (flags[def].has('foul_risk') && nextRandom(st) < 0.2) {
    events.push({ type: 'foul', side: def, player: o.topDefender.uid, text: `${o.topDefender.name} kayarak müdahalede faul yaptı! Serbest vuruş.` });
    return { scored: shoot('freekick'), ...odds };
  }
  D.stats.stops++;
  ps(def, o.topDefender.uid).stops++;
  events.push({ type: 'intercept', side: def, player: o.topDefender.uid, text: `${o.topDefender.name} atağı kesti.` });
  return { scored: false, ...odds };
}
