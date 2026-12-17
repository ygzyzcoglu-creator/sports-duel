import { useEffect, useState } from 'react';
import { Link, useParams, Navigate, useNavigate } from 'react-router-dom';
import { getFormation, SPORT_LABELS, basketballLineupStyle, BASKETBALL_STYLE_LABELS, type Sport, type BasketballPlayerCard, type CardDefinition, type BotLevel } from '@sports-duel/shared';
import { matchApi, LEVEL_HINTS, LEVEL_LABELS, type MatchDto } from '../lib/match';
import { ApiError } from '../lib/api';
import { useGame, type DeckWithIssues } from '../lib/game';
import { GameCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Spinner, ErrorBox } from '../components/Spinner';

export function ArenaPage() {
  const { sport } = useParams<{ sport: Sport }>();
  const { catalog, collection, loadCollection, loadDecks, loadCatalog } = useGame();
  const [decks, setDecks] = useState<DeckWithIssues[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ongoing, setOngoing] = useState<MatchDto | null>(null);
  const [starting, setStarting] = useState<BotLevel | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const nav = useNavigate();

  const load = () => {
    if (!sport) return;
    setError(null);
    Promise.all([loadCatalog(), loadCollection(), loadDecks(sport), matchApi.active()])
      .then(([, , d, a]) => { setDecks(d); setOngoing(a.match?.status === 'active' ? a.match : null); })
      .catch((e) => setError(e.message));
  };

  const startBot = async (level: BotLevel) => {
    if (!sport) return;
    setStarting(level);
    setStartError(null);
    try {
      const r = await matchApi.start(sport, level);
      nav(`/match/${r.match.id}`);
    } catch (e) {
      const err = e as ApiError;
      const existing = err.code === 'active_match' ? err.issues?.find((i) => i.code === 'match_id')?.message : undefined;
      if (existing) nav(`/match/${existing}`);
      else setStartError(err.message);
    } finally {
      setStarting(null);
    }
  };
  useEffect(load, [sport]); // eslint-disable-line react-hooks/exhaustive-deps

  if (sport !== 'football' && sport !== 'basketball') return <Navigate to="/" />;
  if (error) return <ErrorBox error={error} retry={load} />;
  if (!decks) return <Spinner />;

  const active = decks.find((d) => d.isActive);
  const byInstance = new Map(collection.map((c) => [c.instanceId, catalog.get(c.cardId)]));
  const lineup = (active?.lineup ?? []).map((id) => byInstance.get(id)).filter(Boolean) as CardDefinition[];
  const formation = active?.formation ? getFormation(active.formation) : undefined;
  const avgOvr = lineup.length ? Math.round(lineup.reduce((s, c) => s + (c.kind === 'player' ? c.data.overall : 0), 0) / lineup.length) : 0;

  return (
    <div className={`arena-page ${sport}`}>
      <div className="arena-header">
        <Icon name={sport} size={44} />
        <div>
          <h1 lang="en">{SPORT_LABELS[sport]} Arena</h1>
          <p className="muted">{sport === 'football' ? '5\'e 5 · 1 kaleci + 4 saha oyuncusu · sıra tabanlı' : '3\'e 3 · serbest kadro · sıra tabanlı'}</p>
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>Aktif Deste: {active?.name ?? '—'}</h2>
          <div className="chips">
            {formation && <span className="chip">{formation.code} · {formation.name}</span>}
            {sport === 'basketball' && lineup.length === 3 && <span className="chip">{BASKETBALL_STYLE_LABELS[basketballLineupStyle((lineup as BasketballPlayerCard[]).map((c) => c.data))]}</span>}
            <span className="chip">Ort. OVR {avgOvr}</span>
            <span className="chip">{active?.tactics.length ?? 0} taktik kartı</span>
          </div>
        </div>
        <div className="lineup-row">
          {lineup.map((c, i) => <GameCard key={i} card={c} size="sm" />)}
        </div>
        <div className="actions">
          <Link className="btn primary" to={`/decks/${sport}`}>Desteleri Düzenle</Link>
          <Link className="btn" to={`/collection?sport=${sport}`}>Koleksiyon</Link>
        </div>
      </section>

      {ongoing && (
        <section className="panel resume-banner">
          <div>
            <b>Devam eden bir maçın var</b>
            <p className="muted small">{SPORT_LABELS[ongoing.sport]} · {ongoing.view.sides[ongoing.view.me].score}–{ongoing.view.sides[1 - ongoing.view.me]!.score} · Tur {ongoing.view.turn}/{ongoing.view.maxTurns}. Aynı anda tek maç oynanabilir.</p>
          </div>
          <Link className="btn primary" to={`/match/${ongoing.id}`}>Maça Dön</Link>
        </section>
      )}

      <section className="mode-grid">
        <div className="mode-tile bot-tile">
          <h3>Bota Karşı</h3>
          <p>Sunucu tarafında hesaplanan maç. Zorluk seç:</p>
          <div className="level-buttons">
            {(['easy', 'normal', 'hard'] as BotLevel[]).map((l) => (
              <button key={l} title={LEVEL_HINTS[l]} className={`btn ${l === 'normal' ? 'primary' : ''}`} disabled={!!starting || !!ongoing || (active?.issues.length ?? 1) > 0} onClick={() => startBot(l)}>
                {starting === l ? 'Başlıyor…' : LEVEL_LABELS[l]}
              </button>
            ))}
          </div>
          <p className="muted small level-hint"><b>Zor:</b> {LEVEL_HINTS.hard}</p>
          {active && active.issues.length > 0 && <p className="err small">Aktif deste geçersiz: {active.issues[0]!.message}</p>}
          {startError && <p className="err small">{startError}</p>}
        </div>
        {[
          { t: 'Quick Match', d: 'Hızlı eşleşme · gerçek rakip', to: `/online?sport=${sport}` },
          { t: 'Ranked Match', d: 'Glicko-2 derecesi için', to: `/online?sport=${sport}` },
          { t: 'Friendly / Private Room', d: 'Arkadaşınla ya da oda koduyla', to: `/online?sport=${sport}` },
        ].map((m) => (
          <Link key={m.t} className="mode-tile live" to={m.to}>
            <h3 lang="en">{m.t}</h3>
            <p>{m.d}</p>
            <span className="btn small">Online Battle →</span>
          </Link>
        ))}
      </section>
      <p className="muted small">Bot maçları gerçek maç motoruyla sunucuda oynanır; ödüller günde {12} maçla sınırlıdır. Çevrimiçi modlar gerçek oyuncularla oynanır; rakip bulunamazsa bota düşülmez.</p>
    </div>
  );
}
