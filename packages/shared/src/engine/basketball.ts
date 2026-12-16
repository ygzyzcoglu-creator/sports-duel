import { blend, findPlayer, other, type TurnFlags } from './core';
import { nextRandom, sigmoid } from './rng';
import type { MatchEvent, MatchPlayer, MatchState, Side, TurnAction } from './types';
import type { Resolution } from './football';

export const BASKETBALL_SCALE = 21;
export const BASKETBALL_MATRIX_WEIGHT = 1.6;
export const BASKETBALL_POINTS: Record<string, number> = { three: 2, mid: 1, drive: 1, post: 1 };

const KEY_W: Record<string, Record<string, number>> = {
  three: { ballHandling: 0.4, speed: 0.2, passing: 0.4 },
  mid: { ballHandling: 0.4, midRange: 0.2, attack: 0.4 },
  drive: { speed: 0.4, ballHandling: 0.4, attack: 0.2 },
  post: { physical: 0.5, attack: 0.3, finishing: 0.2 },
};
const SHOT_W: Record<string, Record<string, number>> = {
  three: { threePoint: 0.7, shooting: 0.3 },
  mid: { midRange: 0.7, shooting: 0.3 },
  drive: { finishing: 0.6, speed: 0.2, ballHandling: 0.2 },
  post: { finishing: 0.5, physical: 0.5 },
};
const SHOT_BASE: Record<string, number> = { three: -0.4, mid: 0.1, drive: 0.25, post: 0.15 };
const INSIDE = new Set(['drive', 'post']);
const MATRIX: Record<string, Record<string, number>> = {
  three: { perimeter: -0.45, paint: 0.35, balanced: 0 },
  mid: { perimeter: -0.1, paint: 0.15, balanced: -0.1 },
  drive: { perimeter: 0.3, paint: -0.4, balanced: 0 },
  post: { perimeter: 0.35, paint: -0.45, balanced: 0 },
};

export function defaultBasketballKey(st: MatchState, side: Side, plan: string): MatchPlayer {
  const w = { ...KEY_W[plan], ...SHOT_W[plan] };
  return [...st.sides[side].players].sort((a, b) => blend(st, side, b, w, ['attack']) - blend(st, side, a, w, ['attack']))[0]!;
}

export interface BasketballOdds {
  key: MatchPlayer;
  topDefender: MatchPlayer;
  pSteal: number;
  pChance: number;
  pScore: number;
  pOreb: number;
  pPutback: number;
  points: number;
  rebounder: MatchPlayer;
}

export function basketballOdds(st: MatchState, att: Side, a: TurnAction, d: TurnAction, flags: TurnFlags): BasketballOdds {
  const def = other(att);
  const key = findPlayer(st, att, a.keyPlayer) ?? defaultBasketballKey(st, att, a.plan);
  const inside = INSIDE.has(a.plan);
  const others = st.sides[att].players.filter((p) => p.uid !== key.uid);
  const support = others.reduce((s, p) => s + blend(st, att, p, { passing: 0.6, attack: 0.4 }, []), 0) / Math.max(1, others.length);
  const A = blend(st, att, key, KEY_W[a.plan]!, ['attack']) * 0.75 + support * 0.25;

  const defW = inside ? { defense: 0.5, physical: 0.3, speed: 0.2 } : { defense: 0.5, speed: 0.3, physical: 0.2 };
  const defVals = st.sides[def].players.map((p) => ({ p, v: blend(st, def, p, defW, ['defense']) })).sort((x, y) => y.v - x.v);
  const best = defVals[0]!;
  const avg = defVals.reduce((s, x) => s + x.v, 0) / defVals.length;
  const D = best.v * 0.4 + avg * 0.6;
  const bias = (MATRIX[a.plan]?.[d.plan] ?? 0) * BASKETBALL_MATRIX_WEIGHT;
  const pChance = sigmoid((A - D) / BASKETBALL_SCALE + 0.9 + bias);
  const pSteal = flags[def].has('turnover_chance') ? 0.18 : 0;

  let S = blend(st, att, key, SHOT_W[a.plan]!, ['shot']);
  if (flags[att].has('block_resist')) S += 4;
  if (flags[def].has('leave_open_man')) {
    const doubled = st.effects.some((e) => e.owner === def && e.targetPlayer === key.uid && e.cardId.endsWith('double-team'));
    if (!doubled) S += 5;
  }
  const contestW: Record<string, number> = inside ? { defense: 0.7, physical: 0.3 } : { defense: 0.7, speed: 0.3 };
  const contests = st.sides[def].players.map((p) => blend(st, def, p, contestW, ['defense'])).sort((x, y) => y - x);
  const C = contests[0]! * 0.6 + (contests.reduce((s, x) => s + x, 0) / contests.length) * 0.4;
  const pScore = sigmoid((S - C) / BASKETBALL_SCALE + (SHOT_BASE[a.plan] ?? 0) + bias * 0.5);

  const reb = (side: Side) => st.sides[side].players.reduce((s, p) => s + blend(st, side, p, { rebounding: 0.7, physical: 0.3 }, []), 0) / st.sides[side].players.length;
  const pOreb = sigmoid((reb(att) - reb(def) - (d.plan === 'paint' ? 5 : 0)) / BASKETBALL_SCALE - 0.85);
  const rebounder = [...st.sides[att].players].sort((x, y) => blend(st, att, y, { rebounding: 1 }, []) - blend(st, att, x, { rebounding: 1 }, []))[0]!;
  const pPutback = sigmoid((blend(st, att, rebounder, { finishing: 0.6, physical: 0.4 }, ['shot']) - C) / BASKETBALL_SCALE - 0.1);
  return { key, topDefender: best.p, pSteal, pChance, pScore, pOreb, pPutback, points: BASKETBALL_POINTS[a.plan] ?? 1, rebounder };
}

export function resolveBasketball(st: MatchState, att: Side, a: TurnAction, d: TurnAction, flags: TurnFlags, events: MatchEvent[]): Resolution {
  const def = other(att);
  const o = basketballOdds(st, att, a, d, flags);
  const odds = { chance: o.pChance * (1 - o.pSteal), score: o.pScore };
  const done = (scored: boolean): Resolution => ({ scored, ...odds });
  const A = st.sides[att];
  const D = st.sides[def];
  const ps = (side: Side, uid: string) => (st.sides[side].playerStats[uid] ??= { scores: 0, shots: 0, stops: 0, assists: 0 });
  A.stats.attacks++;
  a.keyPlayer = o.key.uid;

  if (o.pSteal && nextRandom(st) < o.pSteal) {
    A.stats.turnovers++;
    D.stats.stops++;
    ps(def, o.topDefender.uid).stops++;
    events.push({ type: 'steal', side: def, player: o.topDefender.uid, text: `${o.topDefender.name} topu çaldı!` });
    return done(false);
  }
  if (nextRandom(st) >= o.pChance) {
    A.stats.turnovers++;
    D.stats.stops++;
    ps(def, o.topDefender.uid).stops++;
    events.push({ type: 'intercept', side: def, player: o.topDefender.uid, text: `${o.topDefender.name} hücumu durdurdu, şut bile çıkmadı.` });
    return done(false);
  }
  A.stats.chances++;
  const shotText: Record<string, string> = { three: 'yay dışından şut!', mid: 'orta mesafeden pull-up!', drive: 'potaya penetre ediyor!', post: 'postta sırtını dönüp bitiriyor!' };
  const shoot = (shooter: MatchPlayer, p: number, points: number, text: string) => {
    A.stats.shots++;
    ps(att, shooter.uid).shots++;
    events.push({ type: 'shot', side: att, player: shooter.uid, text });
    if (nextRandom(st) < p) {
      A.score += points;
      A.stats.scores += points;
      ps(att, shooter.uid).scores += points;
      events.push({ type: 'score', side: att, player: shooter.uid, points, text: points === 2 ? `${shooter.name} yay dışından buldu! +2` : `${shooter.name} sayıyı yazdı! +1` });
      return true;
    }
    return false;
  };
  if (shoot(o.key, o.pScore, o.points, `${o.key.name} ${shotText[a.plan]}`)) return done(true);
  if (INSIDE.has(a.plan) && nextRandom(st) < 0.45) {
    D.stats.stops++;
    ps(def, o.topDefender.uid).stops++;
    events.push({ type: 'block', side: def, player: o.topDefender.uid, text: `${o.topDefender.name} BLOK!` });
  } else {
    events.push({ type: 'miss', side: att, player: o.key.uid, text: `Çemberden döndü.` });
  }
  if (nextRandom(st) < o.pOreb) {
    A.stats.rebounds++;
    events.push({ type: 'rebound', side: att, player: o.rebounder.uid, text: `${o.rebounder.name} hücum ribaundunu aldı!` });
    return done(shoot(o.rebounder, o.pPutback, 1, `${o.rebounder.name} ikinci şans…`));
  }
  D.stats.rebounds++;
  const dReb = [...D.players].sort((x, y) => y.stats.rebounding! - x.stats.rebounding!)[0]!;
  events.push({ type: 'rebound', side: def, player: dReb.uid, text: `${dReb.name} savunma ribaundunu topladı.` });
  return done(false);
}
