import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  attackPlans, defensePlans, getFormation, MATCH_RULES, FOOTBALL_GK_STATS,
  type CardPlay, type MatchPlayer, type TacticCard, type TurnResult,
} from '@sports-duel/shared';
import { matchApi, LEVEL_LABELS, type MatchDto } from '../lib/match';
import { useGame } from '../lib/game';
import { ApiError } from '../lib/api';
import { GameCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Spinner, ErrorBox } from '../components/Spinner';
import { PlayerToken } from '../components/match/PlayerToken';
import { Replay } from '../components/match/Replay';
import { EndScreen } from '../components/match/EndScreen';

const GK_STATS = new Set<string>(FOOTBALL_GK_STATS);

export function MatchPage() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { catalog, loadCatalog } = useGame();
  const [match, setMatch] = useState<MatchDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replay, setReplay] = useState<{ results: TurnResult[]; next: MatchDto } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // move being composed
  const [plan, setPlan] = useState<string | null>(null);
  const [keyPlayer, setKeyPlayer] = useState<string | null>(null);
  const [markTarget, setMarkTarget] = useState<string | null>(null);
  const [cards, setCards] = useState<CardPlay[]>([]);
  const [targeting, setTargeting] = useState<{ hid: string; side: 0 | 1 } | null>(null);
  const [now, setNow] = useState(Date.now());
  const clockOffset = useRef(0);
  const refreshing = useRef(false);

  /** Accepts a fresh server state; animates turns resolved since what is on screen. */
  const accept = useCallback((next: MatchDto) => {
    clockOffset.current = new Date(next.serverNow).getTime() - Date.now();
    setMatch((prev) => {
      const seen = prev?.view.log.length ?? next.view.log.length;
      const fresh = next.view.log.slice(seen);
      if (prev && fresh.length) {
        setReplay({ results: fresh, next });
        return prev;
      }
      return next;
    });
  }, []);

  const load = useCallback(() => {
    if (!id) return;
    setError(null);
    Promise.all([loadCatalog(), matchApi.get(id)]).then(([, r]) => accept(r.match)).catch((e) => setError(e.message));
  }, [id, loadCatalog, accept]);
  useEffect(load, [load]);

  // reset the composer at every new turn
  const turnKey = match ? `${match.view.turn}-${match.status}` : '';
  useEffect(() => {
    if (!match) return;
    const v = match.view;
    const attacking = v.possession === v.me;
    setPlan(attacking ? attackPlans(v.sport)[0]!.id : defensePlans(v.sport)[0]!.id);
    const mine = v.sides[v.me].players.filter((p) => p.slot !== 'GK');
    setKeyPlayer(attacking ? [...mine].sort((a, b) => b.overall - a.overall)[0]!.uid : null);
    setMarkTarget(null);
    setCards([]);
    setTargeting(null);
  }, [turnKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // turn clock; at zero ask the server (it auto-plays the turn)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const remaining = match?.deadline ? Math.max(0, Math.ceil((new Date(match.deadline).getTime() - (now + clockOffset.current)) / 1000)) : null;
  useEffect(() => {
    if (remaining === 0 && match?.status === 'active' && !replay && !refreshing.current) {
      refreshing.current = true;
      setTimeout(() => matchApi.get(match.id).then((r) => accept(r.match)).catch(() => {}).finally(() => { refreshing.current = false; }), 600);
    }
  }, [remaining, match, replay, accept]);

  if (error) return <ErrorBox error={error} retry={load} />;
  if (!match || !catalog.size) return <Spinner label="Maç yükleniyor…" />;

  const v = match.view;
  const me = v.me;
  const opp = (1 - me) as 0 | 1;
  const attacking = v.possession === me;
  const plans = attacking ? attackPlans(v.sport) : defensePlans(v.sport);
  const planInfo = plans.find((p) => p.id === plan);
  const mySide = v.sides[me];
  const oppSide = v.sides[opp];
  const handCards = v.hand.map((h) => ({ h, card: catalog.get(h.cardId) as TacticCard | undefined })).filter((x) => x.card);
  const cost = cards.reduce((s, c) => s + ((catalog.get(v.hand.find((h) => h.hid === c.hid)?.cardId ?? '') as TacticCard | undefined)?.data.cost ?? 0), 0);
  const waiting = v.submitted[me];
  const active = match.status === 'active' && !waiting;

  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(null), 3000); };

  const toggleCard = (hid: string, card: TacticCard) => {
    if (!active) return;
    if (cards.some((c) => c.hid === hid)) { setCards(cards.filter((c) => c.hid !== hid)); return; }
    const blocker = v.canPlay[hid];
    if (blocker) return flash(`${card.name}: ${blocker}`);
    if (cards.length >= MATCH_RULES.maxCardsPerTurn) return flash(`Bir turda en fazla ${MATCH_RULES.maxCardsPerTurn} kart.`);
    if (cost + card.data.cost > mySide.momentum) return flash('Yeterli momentum yok.');
    if (card.data.target === 'own_player') {
      if (Object.keys(card.data.modifiers).some((k) => GK_STATS.has(k))) {
        const gk = mySide.players.find((p) => p.slot === 'GK');
        return setCards([...cards, { hid, target: gk?.uid }]);
      }
      if (attacking && keyPlayer) return setCards([...cards, { hid, target: keyPlayer }]);
      return setTargeting({ hid, side: me });
    }
    if (card.data.target === 'opponent_player') return setTargeting({ hid, side: opp });
    setCards([...cards, { hid }]);
  };

  const clickPlayer = (side: 0 | 1, p: MatchPlayer) => {
    if (!active) return;
    if (targeting && targeting.side === side) {
      setCards([...cards, { hid: targeting.hid, target: p.uid }]);
      setTargeting(null);
      return;
    }
    if (side === me && attacking && p.slot !== 'GK') {
      setKeyPlayer(p.uid);
      // own_player cards follow the ball carrier
      setCards(cards.map((c) => {
        const card = catalog.get(v.hand.find((h) => h.hid === c.hid)?.cardId ?? '') as TacticCard | undefined;
        return card?.data.target === 'own_player' && !Object.keys(card.data.modifiers).some((k) => GK_STATS.has(k)) ? { ...c, target: p.uid } : c;
      }));
    }
    if (side === opp && !attacking && planInfo?.needsTarget && p.slot !== 'GK') setMarkTarget(p.uid);
  };

  const submit = async () => {
    if (!plan) return;
    if (planInfo?.needsTarget && !markTarget) return flash('Markaja alınacak rakip oyuncuya tıkla.');
    setBusy(true);
    try {
      const r = await matchApi.act(match.id, v.turn, { plan, keyPlayer: keyPlayer ?? undefined, markTarget: markTarget ?? undefined, cards });
      accept(r.match);
    } catch (e) {
      const err = e as ApiError;
      flash(err.message);
      if (err.status === 409) load();
    } finally {
      setBusy(false);
    }
  };

  const forfeit = async () => {
    if (!confirm('Teslim olursan maç mağlubiyet sayılır ve ödül verilmez. Emin misin?')) return;
    try { accept((await matchApi.forfeit(match.id)).match); } catch (e) { flash((e as Error).message); }
  };

  const rematch = async () => {
    setBusy(true);
    try {
      const r = await matchApi.start(match.sport, match.level ?? 'normal');
      setMatch(null);
      nav(`/match/${r.match.id}`, { replace: true });
    } catch (e) { flash((e as Error).message); } finally { setBusy(false); }
  };

  const formation = mySide.formation ? getFormation(mySide.formation) : undefined;
  const oppFormation = oppSide.formation ? getFormation(oppSide.formation) : undefined;
  const tokenRow = (side: 0 | 1) => {
    const s = v.sides[side];
    const ordered = v.sport === 'football' ? [...s.players].sort((a, b) => order(a.slot) - order(b.slot)) : s.players;
    return (
      <div className={`token-row ${side === me ? 'mine' : 'theirs'}`}>
        {(side === me ? ordered : [...ordered].reverse()).map((p) => (
          <PlayerToken key={p.uid} player={p} effects={v.effects} side={side}
            selected={side === me && attacking && keyPlayer === p.uid}
            marked={side === opp && markTarget === p.uid}
            targetable={!!targeting && targeting.side === side}
            highlight={highlight === p.uid}
            dim={!!targeting && targeting.side !== side}
            label={side === me && attacking && keyPlayer === p.uid ? 'TOP' : side === opp && markTarget === p.uid ? 'MARKAJ' : undefined}
            onClick={active ? () => clickPlayer(side, p) : undefined} />
        ))}
      </div>
    );
  };

  return (
    <div className={`match ${v.sport}`}>
      <header className="scoreboard">
        <div className={`sb-side me ${attacking ? 'has-ball' : ''}`}>
          <span className="sb-name">{mySide.name}</span>
          <Momentum value={mySide.momentum} />
        </div>
        <div className="sb-center">
          <div className="sb-score"><b>{mySide.score}</b><span>–</span><b>{oppSide.score}</b></div>
          <div className="sb-meta">
            Tur {Math.min(v.turn, v.maxTurns)}/{v.maxTurns}
            {match.level && <> · Bot: {LEVEL_LABELS[match.level]}</>}
          </div>
          {match.status === 'active' && remaining !== null && (
            <div className={`sb-timer ${remaining <= 10 ? 'low' : ''}`}><Icon name="star" size={12} /> {remaining} sn</div>
          )}
        </div>
        <div className={`sb-side opp ${!attacking ? 'has-ball' : ''}`}>
          <span className="sb-name">{oppSide.name}</span>
          <Momentum value={oppSide.momentum} />
        </div>
      </header>

      <div className="match-grid">
        <div className="match-main">
        <section className={`pitch ${v.sport}`}>
          <div className="pitch-label opp">{oppSide.name} {oppFormation && `· ${oppFormation.code}`} · elde {oppSide.handCount} kart</div>
          {tokenRow(opp)}
          <div className="pitch-mid">
            <span className={`possession ${attacking ? 'me' : 'opp'}`}>
              <Icon name={v.sport} size={16} /> {attacking ? 'HÜCUM SENDE' : 'SAVUNMADASIN'}
            </span>
          </div>
          {tokenRow(me)}
          <div className="pitch-label me">{mySide.name} {formation && `· ${formation.code} ${formation.name}`}</div>
        </section>
        <section className="hand" aria-label="Elindeki kartlar">
          <div className="hand-head"><b>Elin</b> <span className="muted small">Destede {mySide.deckCount} kart · tıkla ve oyna</span></div>
          <div className="hand-cards">
            {handCards.map(({ h, card }) => {
              const chosen = cards.find((c) => c.hid === h.hid);
              const blocked = !!v.canPlay[h.hid];
              const tName = chosen?.target ? [...mySide.players, ...oppSide.players].find((p) => p.uid === chosen.target)?.name : undefined;
              return (
                <div key={h.hid} className={`hand-card ${chosen ? 'chosen' : ''} ${blocked ? 'blocked' : ''}`} title={v.canPlay[h.hid] ?? card!.data.description}>
                  <GameCard card={card!} size="sm" onClick={() => toggleCard(h.hid, card!)} selected={!!chosen} badge={chosen ? (tName ? `→ ${tName}` : 'Seçildi') : undefined} />
                </div>
              );
            })}
            {handCards.length === 0 && <p className="muted">Elinde kart yok.</p>}
          </div>
        </section>
        </div>

        <aside className="panel action-panel">
          {match.status === 'finished' ? <p className="muted">Maç bitti.</p> : waiting ? (
            <div className="waiting"><div className="spinner" /> Rakip bekleniyor…</div>
          ) : (
            <>
              <h2>{attacking ? 'Hücum Planı' : 'Savunma Planı'}</h2>
              <div className="plans">
                {plans.map((p) => (
                  <button key={p.id} className={`plan ${plan === p.id ? 'active' : ''}`} onClick={() => { setPlan(p.id); if (!p.needsTarget) setMarkTarget(null); }}>
                    <b>{p.name}{p.points ? ` · ${p.points} sayı` : ''}</b>
                    <span>{p.description}</span>
                    <small>{p.hint}</small>
                  </button>
                ))}
              </div>
              <p className="hint">
                {targeting ? <b className="targeting">Kart için hedef seç: {targeting.side === me ? 'kendi oyuncuna' : 'rakip oyuncuya'} tıkla. <button className="link" onClick={() => setTargeting(null)}>İptal</button></b>
                  : attacking ? 'Topu taşıyacak oyuncuyu seçmek için kendi oyuncuna tıkla.'
                  : planInfo?.needsTarget ? (markTarget ? 'Markaj hedefi seçildi.' : 'Markaja alınacak rakip oyuncuya tıkla.') : 'Rakibin planını tahmin et; doğru savunma büyük fark yaratır.'}
              </p>
              <div className="composer">
                <span>Kartlar: {cards.length}/{MATCH_RULES.maxCardsPerTurn}</span>
                <span>Momentum: {cost}/{mySide.momentum}</span>
              </div>
              <div className="actions">
                <button className="btn primary big" onClick={submit} disabled={busy || !!targeting}>{busy ? 'Gönderiliyor…' : 'Hamleyi Onayla'}</button>
              </div>
            </>
          )}
          <button className="btn ghost danger small forfeit" onClick={forfeit} disabled={match.status !== 'active'}>Teslim ol</button>
          <MatchLog view={v} />
        </aside>
      </div>


      {replay && (
        <Replay results={replay.results} view={replay.next.view} catalog={catalog} onStep={setHighlight}
          onDone={() => { const next = replay.next; setReplay(null); setMatch(next); }} />
      )}
      {!replay && match.status === 'finished' && <EndScreen match={match} onRematch={rematch} busy={busy} />}
      {toast && <div className="toast err" role="status">{toast}</div>}
    </div>
  );
}

const order = (slot: string) => ({ GK: 0, DEF: 1, MID: 2, FWD: 3, ANY: 0 })[slot] ?? 0;

function Momentum({ value }: { value: number }) {
  return (
    <div className="momentum" title={`Momentum ${value}/${MATCH_RULES.maxMomentum}`}>
      {Array.from({ length: MATCH_RULES.maxMomentum }, (_, i) => <i key={i} className={i < value ? 'on' : ''} />)}
    </div>
  );
}

function MatchLog({ view }: { view: MatchDto['view'] }) {
  const items = [...view.log].reverse().slice(0, 8);
  return (
    <div className="match-log">
      <h3>Maç Akışı</h3>
      {items.length === 0 && <p className="muted small">Henüz oynanan tur yok. {view.possession === view.me ? 'Hücumla başlıyorsun.' : 'Rakip hücumla başlıyor.'}</p>}
      {items.map((r) => (
        <div key={r.turn} className="log-turn">
          <b>Tur {r.turn}</b> <span className="muted">({r.attacker === view.me ? 'senin hücumun' : 'rakip hücumu'})</span>
          <ul>{r.events.filter((e) => e.type !== 'shot' && e.type !== 'chance').map((e, k) => <li key={k} className={`ev-${e.type}`}>{e.text}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}
