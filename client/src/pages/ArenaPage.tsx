import { useEffect, useState } from 'react';
import { Link, useParams, Navigate } from 'react-router-dom';
import { getFormation, SPORT_LABELS, basketballLineupStyle, BASKETBALL_STYLE_LABELS, type Sport, type BasketballPlayerCard, type CardDefinition } from '@sports-duel/shared';
import { useGame, type DeckWithIssues } from '../lib/game';
import { GameCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Spinner, ErrorBox } from '../components/Spinner';

export function ArenaPage() {
  const { sport } = useParams<{ sport: Sport }>();
  const { catalog, collection, loadCollection, loadDecks, loadCatalog } = useGame();
  const [decks, setDecks] = useState<DeckWithIssues[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    if (!sport) return;
    setError(null);
    Promise.all([loadCatalog(), loadCollection(), loadDecks(sport)]).then(([, , d]) => setDecks(d)).catch((e) => setError(e.message));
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

      <section className="mode-grid">
        {[
          { t: 'Bota Karşı', d: 'Maç motorunu dene', phase: 2 },
          { t: 'Quick Match', d: 'Hızlı eşleşme', phase: 3 },
          { t: 'Ranked Match', d: 'Lig derecesi için', phase: 3 },
          { t: 'Friendly / Private Room', d: 'Arkadaşınla oyna', phase: 3 },
        ].map((m) => (
          <div key={m.t} className="mode-tile locked" aria-disabled>
            <h3 lang="en">{m.t}</h3>
            <p>{m.d}</p>
            <span className="phase-badge"><Icon name="lock" size={12} /> Aşama {m.phase}</span>
          </div>
        ))}
      </section>
      <p className="muted small">Maç sistemi Aşama 2'de, çevrimiçi eşleştirme Aşama 3'te devreye girecek. Bu butonlar o zamana kadar bilinçli olarak devre dışı.</p>
    </div>
  );
}
