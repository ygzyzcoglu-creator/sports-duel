import { useEffect, useMemo, useState } from 'react';
import { attackPlans, defensePlans, type MatchEvent, type MatchView, type TurnResult, type CardDefinition } from '@sports-duel/shared';
import { GameCard } from '../GameCard';

type Step =
  | { kind: 'plans'; result: TurnResult }
  | { kind: 'card'; side: 0 | 1; card: CardDefinition; text: string }
  | { kind: 'event'; event: MatchEvent }
  | { kind: 'odds'; result: TurnResult };

const DURATION: Record<string, number> = { plans: 1500, card: 1100, odds: 1300 };
const EVENT_MS: Partial<Record<MatchEvent['type'], number>> = { score: 1900, save: 1300, block: 1200, halftime: 1600, mark: 1300 };

const BANNER: Partial<Record<MatchEvent['type'], string>> = {
  score: 'SAYI!', save: 'KURTARIŞ!', block: 'BLOK!', intercept: 'TOP KAPILDI', steal: 'TOP ÇALINDI!', miss: 'İSABETSİZ',
  offside: 'OFSAYT!', foul: 'FAUL!', rebound: 'RİBAUND', chance: 'POZİSYON!', shot: 'ŞUT!', mark: 'MARKAJ', set_piece: 'SERBEST VURUŞ',
  halftime: 'DEVRE / UZATMA', timeout: 'SÜRE DOLDU',
};

interface Props {
  results: TurnResult[];
  view: MatchView;
  catalog: Map<string, CardDefinition>;
  onStep: (playerUid: string | null) => void;
  onDone: () => void;
}

/** Plays back newly resolved turns: revealed plans, played cards, then events. Click to skip. */
export function Replay({ results, view, catalog, onStep, onDone }: Props) {
  const steps = useMemo(() => {
    const out: Step[] = [];
    for (const r of results) {
      out.push({ kind: 'plans', result: r });
      for (const e of r.events) {
        if (e.type === 'card') {
          const card = e.cardId ? catalog.get(e.cardId) : undefined;
          if (card) out.push({ kind: 'card', side: e.side, card, text: e.text });
        } else out.push({ kind: 'event', event: e });
      }
      out.push({ kind: 'odds', result: r });
    }
    return out;
  }, [results, catalog]);
  const [i, setI] = useState(0);
  const step = steps[i];

  useEffect(() => {
    if (!step) { onStep(null); onDone(); return; }
    onStep(step.kind === 'event' ? step.event.player ?? null : null);
    const ms = step.kind === 'event' ? EVENT_MS[step.event.type] ?? 950 : DURATION[step.kind]!;
    const t = setTimeout(() => setI((x) => x + 1), ms);
    return () => clearTimeout(t);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!step) return null;
  const me = view.me;
  const nameOf = (side: 0 | 1) => (side === me ? 'Sen' : view.sides[side].name);
  const player = (uid?: string) => uid && [...view.sides[0].players, ...view.sides[1].players].find((p) => p.uid === uid)?.name;

  return (
    <div className="replay" onClick={() => setI(steps.length)} role="status" aria-live="polite">
      <button className="btn ghost small replay-skip" onClick={(e) => { e.stopPropagation(); setI(steps.length); }}>Atla ⏭</button>
      {step.kind === 'plans' && (() => {
        const r = step.result;
        const att = r.attacker;
        const def = (1 - att) as 0 | 1;
        const ap = attackPlans(view.sport).find((p) => p.id === r.actions[att].plan);
        const dp = defensePlans(view.sport).find((p) => p.id === r.actions[def].plan);
        return (
          <div className="rp-plans" key={`p${r.turn}`}>
            <div className="rp-turn">TUR {r.turn}</div>
            <div className={`rp-side att ${att === me ? 'me' : 'opp'}`}>
              <small>{nameOf(att)} · HÜCUM</small>
              <b>{ap?.name}</b>
              <span>{player(r.actions[att].keyPlayer)}{r.actions[att].timedOut && ' · süre doldu'}</span>
            </div>
            <div className="rp-vs">VS</div>
            <div className={`rp-side def ${def === me ? 'me' : 'opp'}`}>
              <small>{nameOf(def)} · SAVUNMA</small>
              <b>{dp?.name}</b>
              <span>{r.actions[def].markTarget ? `Markaj: ${player(r.actions[def].markTarget)}` : ' '}{r.actions[def].timedOut && ' · süre doldu'}</span>
            </div>
          </div>
        );
      })()}
      {step.kind === 'card' && (
        <div className={`rp-card ${step.side === me ? 'me' : 'opp'}`} key={`c${i}`}>
          <small>{nameOf(step.side)} kart oynadı</small>
          <GameCard card={step.card} size="md" tilt={false} />
          <p>{step.text}</p>
        </div>
      )}
      {step.kind === 'event' && (
        <div className={`rp-event t-${step.event.type} ${step.event.side === me ? 'me' : 'opp'}`} key={`e${i}`}>
          <div className="rp-banner">{step.event.type === 'score' && view.sport === 'football' ? 'GOOOL!' : step.event.type === 'score' ? `+${step.event.points}` : BANNER[step.event.type]}</div>
          <p>{step.event.text}</p>
          {step.event.type === 'score' && <div className="burst" aria-hidden>{Array.from({ length: 14 }, (_, k) => <i key={k} style={{ '--k': k } as React.CSSProperties} />)}</div>}
        </div>
      )}
      {step.kind === 'odds' && (
        <div className="rp-odds" key={`o${i}`}>
          <div className="rp-score">{view.sides[0].name} <b>{step.result.score[0]} – {step.result.score[1]}</b> {view.sides[1].name}</div>
          <p>Bu hücumda motorun kullandığı olasılıklar: pozisyon <b>%{Math.round(step.result.odds.chance * 100)}</b> · isabet <b>%{Math.round(step.result.odds.score * 100)}</b></p>
        </div>
      )}
    </div>
  );
}
