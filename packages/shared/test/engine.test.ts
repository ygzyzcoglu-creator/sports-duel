import { describe, expect, it } from 'vitest';
import {
  botAction, createMatch, effStat, MATCH_RULES, submitAction, toView, validateAction, timeoutAction,
  type MatchState, type Side,
} from '../src';
import { bbSide, fbSide } from './fixtures';

function playOut(st: MatchState, levels: [string, string] = ['normal', 'normal']) {
  let guard = 0;
  while (st.status === 'active' && guard++ < 100) {
    for (const side of [0, 1] as Side[]) {
      if (st.status !== 'active' || st.pending[side]) continue;
      submitAction(st, side, botAction(st, side, levels[side] as never));
    }
  }
  return st;
}

describe('match engine', () => {
  it('is deterministic for the same seed and moves', () => {
    const a = playOut(createMatch('football', 42, [fbSide(70, 'A'), fbSide(70, 'B')]));
    const b = playOut(createMatch('football', 42, [fbSide(70, 'A'), fbSide(70, 'B')]));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = playOut(createMatch('football', 43, [fbSide(70, 'A'), fbSide(70, 'B')]));
    expect(JSON.stringify(c.log)).not.toBe(JSON.stringify(a.log));
  });

  it('plays a full football match with consistent bookkeeping', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const st = playOut(createMatch('football', seed, [fbSide(68, 'A'), fbSide(72, 'B')]));
      expect(st.status).toBe('finished');
      expect(st.log).toHaveLength(MATCH_RULES.turns.football);
      for (const side of [0, 1] as const) {
        const s = st.sides[side];
        const goalsFromEvents = st.log.flatMap((r) => r.events).filter((e) => e.type === 'score' && e.side === side).reduce((x, e) => x + (e.points ?? 0), 0);
        expect(s.score).toBe(goalsFromEvents);
        expect(s.momentum).toBeGreaterThanOrEqual(0);
        expect(s.momentum).toBeLessThanOrEqual(MATCH_RULES.maxMomentum);
        expect(s.hand.length).toBeLessThanOrEqual(MATCH_RULES.maxHand);
        expect(s.hand.length + s.deck.length + s.discard.length).toBe(12);
      }
      // possession alternates
      st.log.forEach((r, i) => i > 0 && expect(r.attacker).not.toBe(st.log[i - 1]!.attacker));
    }
  });

  it('basketball ties go to extra possessions', () => {
    let sawOvertime = false;
    for (let seed = 1; seed <= 60; seed++) {
      const st = playOut(createMatch('basketball', seed, [bbSide(70, 'A'), bbSide(70, 'B')]));
      expect(st.status).toBe('finished');
      if (st.log.length > MATCH_RULES.turns.basketball) sawOvertime = true;
      if (st.result === 'draw') expect(st.log.length).toBe(MATCH_RULES.turns.basketball + 4);
    }
    expect(sawOvertime).toBe(true);
  });
});

describe('action validation', () => {
  const fresh = () => createMatch('football', 7, [fbSide(70, 'A'), fbSide(70, 'B')]);

  it('requires a key player when attacking and rejects the goalkeeper', () => {
    const st = fresh();
    const att = st.possession;
    expect(validateAction(st, att, { plan: 'wing', cards: [] })).toMatch(/oyuncuyu seç/);
    expect(validateAction(st, att, { plan: 'wing', keyPlayer: `${att === 0 ? 'A' : 'B'}0`, cards: [] })).toMatch(/Kaleci/);
    expect(validateAction(st, att, { plan: 'press', keyPlayer: `${att === 0 ? 'A' : 'B'}4`, cards: [] })).toMatch(/Geçersiz plan/);
  });

  it('enforces card phase, momentum, targets and one submission per turn', () => {
    const st = fresh();
    const att = st.possession;
    const def = (1 - att) as Side;
    const pre = att === 0 ? 'A' : 'B';
    const attackCard = st.sides[def].hand.find((h) => st.book[h.cardId]!.kind === 'attack');
    if (attackCard) expect(validateAction(st, def, { plan: 'block', cards: [{ hid: attackCard.hid, target: 'x' }] })).toMatch(/hücumdayken/);
    expect(validateAction(st, def, { plan: 'mark', cards: [] })).toMatch(/Markaja/);
    st.sides[att].momentum = 0;
    const any = st.sides[att].hand[0]!;
    expect(validateAction(st, att, { plan: 'wing', keyPlayer: `${pre}4`, cards: [{ hid: any.hid, target: `${pre}4` }] })).toMatch(/momentum|savunmadayken/);
    submitAction(st, att, timeoutAction(st, att));
    expect(validateAction(st, att, timeoutAction(st, att))).toMatch(/zaten/);
  });
});

describe('effects', () => {
  it('poison does not stack on the same stat; buffs are capped', () => {
    const st = createMatch('football', 1, [fbSide(70, 'A'), fbSide(70, 'B')]);
    const p = st.sides[1].players[4]!;
    const base = effStat(st, 1, p, 'shooting', []);
    const mk = (mods: Record<string, number>, poison: boolean) => ({ eid: Math.random().toString(), cardId: 'x', name: 'x', owner: 0 as Side, targetSide: 1 as Side, targetPlayer: p.uid, modifiers: mods, poison, turnsLeft: 1 });
    st.effects.push(mk({ shooting: -7 }, true), mk({ shooting: -5 }, true));
    expect(base - effStat(st, 1, p, 'shooting', [])).toBeCloseTo(7 * p.fit * (0.88 + 0.12 * p.energy / 100), 5);
    st.effects = [mk({ shooting: 10 }, false), mk({ shooting: 10 }, false)];
    expect(effStat(st, 1, p, 'shooting', []) - base).toBeCloseTo(MATCH_RULES.maxBuff * p.fit, 5);
  });
});

describe('views', () => {
  it('never leak the opponent hand, deck order or RNG state', () => {
    const st = createMatch('football', 99, [fbSide(70, 'A'), fbSide(70, 'B')]);
    const v = toView(st, 0);
    const json = JSON.stringify(v);
    expect(json).not.toContain('"rng"');
    for (const h of st.sides[1].hand) expect(json).not.toContain(h.hid);
    expect(json).not.toContain('"deck"');
    expect(v.sides[1].handCount).toBe(st.sides[1].hand.length);
    expect(v.hand).toEqual(st.sides[0].hand);
  });
});
