import { footballPositionFit, FOOTBALL_GK_STATS, type FootballLine } from '../football';
import type { PlayerCard, TacticCard } from '../cards';
import type { Sport } from '../sports';
import { MATCH_RULES, attackPlans, defensePlans } from './rules';
import { effStat, findPlayer, goalkeeper, isLateGame, other, outfield, type TurnFlags } from './core';
import { nextRandom, shuffleInPlace } from './rng';
import { defaultFootballKey, resolveFootball } from './football';
import { defaultBasketballKey, resolveBasketball } from './basketball';
import type {
  ActiveEffect, BookCard, MatchEvent, MatchState, MatchView, RevealedAction, Side, SideState, SideStats, TurnAction, TurnResult,
} from './types';

export interface SideSetup {
  userId: string | null;
  name: string;
  isBot: boolean;
  formation: string | null;
  /** In slot order (football: matches formation slots). */
  players: { uid: string; card: PlayerCard; slot: FootballLine | 'ANY' }[];
  tactics: TacticCard[];
}

const emptyStats = (): SideStats => ({
  attacks: 0, chances: 0, shots: 0, scores: 0, saves: 0, stops: 0, rebounds: 0, turnovers: 0,
  cardsPlayed: { attack: 0, defense: 0, poison: 0 }, momentumSpent: 0,
});

export function createMatch(sport: Sport, seed: number, setups: [SideSetup, SideSetup]): MatchState {
  const st: MatchState = {
    v: 1, sport, turn: 1, maxTurns: MATCH_RULES.turns[sport], possession: 0, rng: seed >>> 0,
    sides: [null, null] as unknown as [SideState, SideState], book: {}, effects: [], pending: [null, null], timedOut: [false, false],
    lastPossession: null, log: [], status: 'active', result: null, forfeit: null, nextId: 1,
  };
  st.sides = setups.map((s) => {
    for (const t of s.tactics) st.book[t.id] = { id: t.id, name: t.name, kind: t.kind, rarity: t.rarity, data: t.data };
    const deck = shuffleInPlace(st, s.tactics.map((t) => t.id));
    const side: SideState = {
      userId: s.userId, name: s.name, isBot: s.isBot, formation: s.formation,
      players: s.players.map(({ uid, card, slot }) => ({
        uid, cardId: card.id, name: card.name, position: card.data.position, slot,
        fit: card.sport === 'football' && slot !== 'ANY' ? footballPositionFit(slot, card.data.position, card.data.altPositions) : 1,
        overall: card.data.overall, rarity: card.rarity, stats: { ...(card.data.stats as unknown as Record<string, number>) },
        abilities: [...card.data.abilities], energy: 100,
      })),
      deck, hand: [], discard: [], momentum: MATCH_RULES.startMomentum, score: 0, stats: emptyStats(), playerStats: {},
    };
    return side;
  }) as [SideState, SideState];
  for (const side of [0, 1] as const) for (let i = 0; i < MATCH_RULES.startHand; i++) draw(st, side);
  st.possession = nextRandom(st) < 0.5 ? 0 : 1; // kick-off / jump ball
  return st;
}

function draw(st: MatchState, side: Side) {
  const s = st.sides[side];
  if (s.hand.length >= MATCH_RULES.maxHand || s.deck.length === 0) return;
  s.hand.push({ hid: `h${st.nextId++}`, cardId: s.deck.shift()! });
}

/* --------------------------------- Legality --------------------------------- */

const GK_STATS = new Set<string>(FOOTBALL_GK_STATS);

/** Why a card cannot be played right now (null = playable). Independent of the chosen plan. */
export function cardBlocker(st: MatchState, side: Side, card: BookCard, momentumLeft = st.sides[side].momentum): string | null {
  const attacking = st.possession === side;
  if (card.data.phase === 'attack' && !attacking) return 'Yalnızca hücumdayken oynanır.';
  if (card.data.phase === 'defense' && attacking) return 'Yalnızca savunmadayken oynanır.';
  if (card.data.cost > momentumLeft) return 'Yeterli momentum yok.';
  const stopped = st.lastPossession && st.lastPossession.attacker !== side && !st.lastPossession.scored;
  if ((card.data.effect === 'requires_turnover' || card.data.effect === 'requires_def_rebound') && !stopped)
    return 'Önceki rakip hücumunu durdurmuş olmalısın.';
  if (card.data.effect === 'late_game_only' && !isLateGame(st)) return `Yalnızca son ${MATCH_RULES.lateGameTurns} turda oynanır.`;
  return null;
}

export function validateAction(st: MatchState, side: Side, action: TurnAction): string | null {
  if (st.status !== 'active') return 'Maç bitti.';
  if (st.pending[side]) return 'Bu tur için hamle zaten gönderildi.';
  const attacking = st.possession === side;
  const plans = attacking ? attackPlans(st.sport) : defensePlans(st.sport);
  const plan = plans.find((p) => p.id === action.plan);
  if (!plan) return 'Geçersiz plan.';
  const opp = other(side);
  if (attacking) {
    const key = findPlayer(st, side, action.keyPlayer);
    if (!key) return 'Hücumu yönetecek oyuncuyu seç.';
    if (key.slot === 'GK') return 'Kaleci hücumu yönetemez.';
  }
  if (plan.needsTarget) {
    const t = findPlayer(st, opp, action.markTarget);
    if (!t || t.slot === 'GK') return 'Markaja alınacak rakip oyuncuyu seç.';
  }
  if (action.cards.length > MATCH_RULES.maxCardsPerTurn) return `Bir turda en fazla ${MATCH_RULES.maxCardsPerTurn} kart.`;
  const hids = new Set<string>();
  let cost = 0;
  for (const play of action.cards) {
    if (hids.has(play.hid)) return 'Aynı kart iki kez oynanamaz.';
    hids.add(play.hid);
    const hc = st.sides[side].hand.find((h) => h.hid === play.hid);
    if (!hc) return 'Kart elinde değil.';
    const card = st.book[hc.cardId]!;
    const blocker = cardBlocker(st, side, card, st.sides[side].momentum - cost);
    if (blocker) return `${card.name}: ${blocker}`;
    cost += card.data.cost;
    if (card.data.target === 'own_player') {
      const t = findPlayer(st, side, play.target);
      if (!t) return `${card.name}: hedef oyuncunu seç.`;
      const gkCard = Object.keys(card.data.modifiers).some((k) => GK_STATS.has(k));
      if (gkCard && t.slot !== 'GK') return `${card.name} yalnızca kaleciye oynanır.`;
    }
    if (card.data.target === 'opponent_player' && !findPlayer(st, opp, play.target)) return `${card.name}: rakip hedef oyuncuyu seç.`;
    if (card.data.effect === 'combo_two_players' && action.plan !== 'drive' && action.plan !== 'post')
      return `${card.name} yalnızca Penetre veya Post Oyunu ile oynanır.`;
  }
  return null;
}

/** Sensible default target for a card (used by the bot, timeouts and as UI pre-selection). */
export function defaultCardTarget(st: MatchState, side: Side, card: BookCard, keyPlayer?: string): string | undefined {
  if (card.data.target === 'own_player') {
    if (Object.keys(card.data.modifiers).some((k) => GK_STATS.has(k))) return goalkeeper(st, side)?.uid;
    if (keyPlayer) return keyPlayer;
    return [...outfield(st, side)].sort((a, b) => b.overall - a.overall)[0]?.uid;
  }
  if (card.data.target === 'opponent_player') {
    const opp = other(side);
    return [...outfield(st, opp)].sort((a, b) => b.overall - a.overall)[0]?.uid;
  }
  return undefined;
}

export function defaultKeyPlayer(st: MatchState, side: Side, plan: string) {
  return st.sport === 'football' ? defaultFootballKey(st, side, plan) : defaultBasketballKey(st, side, plan);
}

/** Move used when a player runs out of time: first plan, best player, no cards. */
export function timeoutAction(st: MatchState, side: Side): TurnAction {
  const attacking = st.possession === side;
  if (attacking) {
    const plan = attackPlans(st.sport)[0]!.id;
    return { plan, keyPlayer: defaultKeyPlayer(st, side, plan).uid, cards: [] };
  }
  return { plan: defensePlans(st.sport).find((p) => !p.needsTarget)!.id, cards: [] };
}

/** Stores a validated action. Returns the turn result when both sides have submitted. */
export function submitAction(st: MatchState, side: Side, action: TurnAction, opts: { timedOut?: boolean } = {}): TurnResult | null {
  const err = validateAction(st, side, action);
  if (err) throw new Error(err);
  st.pending[side] = structuredClone(action);
  st.timedOut[side] = !!opts.timedOut;
  return st.pending[0] && st.pending[1] ? resolveTurn(st) : null;
}

/* --------------------------------- Resolution --------------------------------- */

function playCards(st: MatchState, side: Side, action: TurnAction, flags: TurnFlags, events: MatchEvent[]): RevealedAction['cards'] {
  const s = st.sides[side];
  const opp = other(side);
  const revealed: RevealedAction['cards'] = [];
  for (const play of action.cards) {
    const idx = s.hand.findIndex((h) => h.hid === play.hid);
    const hc = s.hand.splice(idx, 1)[0]!;
    const card = st.book[hc.cardId]!;
    s.discard.push(card.id);
    s.momentum -= card.data.cost;
    s.stats.momentumSpent += card.data.cost;
    s.stats.cardsPlayed[card.kind]++;
    if (card.data.effect) flags[side].add(card.data.effect);
    let modifiers = { ...card.data.modifiers } as Record<string, number>;
    let taxed = false;
    if (card.kind === 'defense' && flags[opp].has('tax_defense_card')) {
      modifiers = Object.fromEntries(Object.entries(modifiers).map(([k, v]) => [k, Math.round(v / 2)]));
      taxed = true;
    }
    const tgtSide = card.data.target.startsWith('own') ? side : opp;
    const targetPlayer = card.data.target.endsWith('player') ? (play.target ?? null) : null;
    const eff: ActiveEffect = {
      eid: `e${st.nextId++}`, cardId: card.id, name: card.name, owner: side, targetSide: tgtSide, targetPlayer, modifiers,
      poison: card.kind === 'poison', turnsLeft: card.data.durationTurns,
    };
    st.effects.push(eff);
    if (card.data.effect === 'boost_forward_speed' && st.sport === 'football') {
      for (const p of s.players.filter((x) => x.slot === 'FWD'))
        st.effects.push({ ...eff, eid: `e${st.nextId++}`, targetPlayer: p.uid, modifiers: { speed: 3 } });
    }
    if (card.data.effect === 'energy_drain' && targetPlayer) {
      const t = findPlayer(st, tgtSide, targetPlayer);
      if (t) t.energy = Math.max(0, t.energy - 15);
    }
    const tName = targetPlayer ? findPlayer(st, tgtSide, targetPlayer)?.name : tgtSide === side ? 'takım' : 'rakip takım';
    events.push({ type: 'card', side, cardId: card.id, target: targetPlayer ?? undefined, text: `${s.name}: ${card.name} → ${tName}${taxed ? ' (Hızlı Hücum ile etkisi yarıya indi)' : ''}` });
    revealed.push({ cardId: card.id, target: play.target });
  }
  return revealed;
}

function drainEnergy(st: MatchState, att: Side, keyUid: string | undefined) {
  for (const side of [0, 1] as const) {
    for (const p of st.sides[side].players) {
      let drain = side === att ? 1 : 2;
      if (p.slot === 'GK') drain = 1;
      if (side === att && p.uid === keyUid) drain = Math.max(4, (st.sport === 'football' ? 14 : 12) - effStat(st, side, p, 'stamina', []) / 10);
      p.energy = Math.max(0, p.energy - drain);
    }
  }
}

export function resolveTurn(st: MatchState): TurnResult {
  const att = st.possession;
  const def = other(att);
  const a = st.pending[att]!;
  const d = st.pending[def]!;
  const events: MatchEvent[] = [];
  const flags: TurnFlags = [new Set(), new Set()];

  // Attacker's cards resolve first, so "tax" effects can hit the defender's cards.
  const aCards = playCards(st, att, a, flags, events);
  const dCards = playCards(st, def, d, flags, events);

  const res = st.sport === 'football'
    ? resolveFootball(st, att, a, d, flags, events)
    : resolveBasketball(st, att, a, d, flags, events);
  drainEnergy(st, att, a.keyPlayer);

  const actions = [null, null] as unknown as [RevealedAction, RevealedAction];
  actions[att] = { plan: a.plan, keyPlayer: a.keyPlayer, cards: aCards, timedOut: st.timedOut[att] || undefined };
  actions[def] = { plan: d.plan, markTarget: d.markTarget, cards: dCards, timedOut: st.timedOut[def] || undefined };

  const result: TurnResult = {
    turn: st.turn, attacker: att, actions, events,
    odds: { chance: Math.round(res.chance * 100) / 100, score: Math.round(res.score * 100) / 100 },
    score: [st.sides[0].score, st.sides[1].score],
  };
  st.log.push(result);
  st.lastPossession = { attacker: att, scored: res.scored };

  // End of turn bookkeeping
  for (const e of st.effects) e.turnsLeft--;
  st.effects = st.effects.filter((e) => e.turnsLeft > 0);
  st.pending = [null, null];
  st.timedOut = [false, false];
  st.turn++;
  st.possession = def;

  if (st.sport === 'football' && st.turn === st.maxTurns / 2 + 1) {
    for (const s of st.sides) for (const p of s.players) p.energy = Math.min(100, p.energy + 12);
    events.push({ type: 'halftime', side: att, text: 'Devre arası: oyuncular biraz nefeslendi (+12 enerji).' });
  }
  if (st.turn > st.maxTurns) {
    const [s0, s1] = [st.sides[0].score, st.sides[1].score];
    // Basketball cannot end level: up to two extra possession pairs, then it is a draw.
    if (st.sport === 'basketball' && s0 === s1 && st.maxTurns < MATCH_RULES.turns.basketball + 4) {
      st.maxTurns += 2;
      events.push({ type: 'halftime', side: att, text: 'Eşitlik! Uzatma: her takıma bir hücum daha.' });
    } else {
      finish(st, s0 === s1 ? 'draw' : s0 > s1 ? 0 : 1);
      return result;
    }
  }
  for (const s of st.sides) s.momentum = Math.min(MATCH_RULES.maxMomentum, s.momentum + MATCH_RULES.momentumPerTurn);
  draw(st, 0);
  draw(st, 1);
  return result;
}

export function finish(st: MatchState, result: Side | 'draw', forfeit: Side | null = null) {
  st.status = 'finished';
  st.result = result;
  st.forfeit = forfeit;
  st.pending = [null, null];
}

export function forfeitMatch(st: MatchState, loser: Side) {
  finish(st, other(loser), loser);
}

/* --------------------------------- Views --------------------------------- */

export function toView(st: MatchState, me: Side): MatchView {
  const pub = (s: SideState) => ({
    name: s.name, isBot: s.isBot, formation: s.formation, players: s.players, momentum: s.momentum, score: s.score,
    handCount: s.hand.length, deckCount: s.deck.length, stats: s.stats, playerStats: s.playerStats,
  });
  const canPlay: Record<string, string | null> = {};
  for (const h of st.sides[me].hand) canPlay[h.hid] = st.status === 'active' ? cardBlocker(st, me, st.book[h.cardId]!) : 'Maç bitti.';
  return {
    me, sport: st.sport, turn: st.turn, maxTurns: st.maxTurns, possession: st.possession, status: st.status,
    result: st.result, forfeit: st.forfeit, sides: [pub(st.sides[0]), pub(st.sides[1])], hand: st.sides[me].hand,
    effects: st.effects, submitted: [!!st.pending[0], !!st.pending[1]], log: st.log, canPlay,
  };
}

export interface MatchSummary {
  result: Side | 'draw';
  score: [number, number];
  mvp: { side: Side; uid: string; name: string; scores: number; stops: number } | null;
}

export function summarize(st: MatchState): MatchSummary {
  let mvp: MatchSummary['mvp'] = null;
  let best = -1;
  for (const side of [0, 1] as const) {
    for (const [uid, s] of Object.entries(st.sides[side].playerStats)) {
      const val = s.scores * 3 + s.stops * 1.5 + s.shots * 0.3 + (st.result === side ? 0.5 : 0);
      if (val > best) {
        best = val;
        mvp = { side, uid, name: st.sides[side].players.find((p) => p.uid === uid)?.name ?? '?', scores: s.scores, stops: s.stops };
      }
    }
  }
  return { result: st.result ?? 'draw', score: [st.sides[0].score, st.sides[1].score], mvp };
}
