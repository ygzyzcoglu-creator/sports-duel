import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RARITIES, RARITY_INFO, rarityTier, type CardDefinition, type CardKind, type Sport } from '@sports-duel/shared';
import { useGame, ownedCounts } from '../lib/game';
import { GameCard } from '../components/GameCard';
import { CardDetail } from '../components/CardDetail';
import { Spinner, ErrorBox } from '../components/Spinner';
import { Icon } from '../components/Icon';

type Sort = 'ovr' | 'rarity' | 'name';
const KINDS: (CardKind | 'all')[] = ['all', 'player', 'attack', 'defense', 'poison'];
const KIND_TEXT: Record<string, string> = { all: 'Tümü', player: 'Oyuncular', attack: 'Attack', defense: 'Defense', poison: 'Poison' };

const ovr = (c: CardDefinition) => (c.kind === 'player' ? c.data.overall : 0);

export function CollectionPage() {
  const [params, setParams] = useSearchParams();
  const sport = (params.get('sport') === 'basketball' ? 'basketball' : 'football') as Sport;
  const { catalog, collection, loadCatalog, loadCollection, dataNotice } = useGame();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<CardKind | 'all'>('all');
  const [rarity, setRarity] = useState<string>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('rarity');
  const [showAll, setShowAll] = useState(false);
  const [detail, setDetail] = useState<CardDefinition | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([loadCatalog(), loadCollection()]).catch((e) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => ownedCounts(collection), [collection]);
  const sportCards = useMemo(() => [...catalog.values()].filter((c) => c.sport === sport), [catalog, sport]);
  const ownedUnique = sportCards.filter((c) => counts.has(c.id)).length;

  const list = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('tr');
    return sportCards
      .filter((c) => (showAll || counts.has(c.id))
        && (kind === 'all' || c.kind === kind)
        && (rarity === 'all' || c.rarity === rarity)
        && (!needle || c.name.toLocaleLowerCase('tr').includes(needle)
          || (c.kind === 'player' && (c.data.club.toLocaleLowerCase('tr').includes(needle) || c.data.position.toLowerCase() === needle))))
      .sort((a, b) => {
        if (sort === 'name') return a.name.localeCompare(b.name, 'tr');
        if (sort === 'ovr') return ovr(b) - ovr(a) || rarityTier(b.rarity) - rarityTier(a.rarity);
        return rarityTier(b.rarity) - rarityTier(a.rarity) || ovr(b) - ovr(a);
      });
  }, [sportCards, counts, showAll, kind, rarity, q, sort]);

  if (error) return <ErrorBox error={error} retry={load} />;
  if (loading && !catalog.size) return <Spinner />;

  return (
    <div className="collection">
      <div className="page-head">
        <h1 lang="en">My Collection</h1>
        <div className="seg">
          {(['football', 'basketball'] as const).map((s) => (
            <button key={s} lang="en" className={sport === s ? 'active' : ''} onClick={() => setParams({ sport: s })}>
              <Icon name={s} size={16} /> {s === 'football' ? 'Football' : 'Basketball'}
            </button>
          ))}
        </div>
      </div>
      <div className="progress-line">
        <span>{ownedUnique} / {sportCards.length} farklı kart</span>
        <div className="bar"><i style={{ width: `${(ownedUnique / Math.max(1, sportCards.length)) * 100}%` }} /></div>
      </div>
      <div className="filters">
        <div className="chips">
          {KINDS.map((k) => <button key={k} className={`chip ${kind === k ? 'active' : ''}`} onClick={() => setKind(k)}>{KIND_TEXT[k]}</button>)}
        </div>
        <div className="filter-row">
          <input className="search" placeholder="İsim, kulüp veya pozisyon ara…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Ara" />
          <select value={rarity} onChange={(e) => setRarity(e.target.value)} aria-label="Nadirlik">
            <option value="all">Tüm nadirlikler</option>
            {RARITIES.map((r) => <option key={r} value={r}>{RARITY_INFO[r].label}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sırala">
            <option value="rarity">Sırala: Nadirlik</option>
            <option value="ovr">Sırala: Overall</option>
            <option value="name">Sırala: İsim</option>
          </select>
          <label className="toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Tüm kataloğu göster</label>
        </div>
      </div>
      {list.length === 0 ? <p className="muted empty">Bu filtrelerle kart bulunamadı.</p> : (
        <div className="card-grid">
          {list.map((c) => <GameCard key={c.id} card={c} size="md" count={counts.get(c.id)} owned={counts.has(c.id)} onClick={() => setDetail(c)} />)}
        </div>
      )}
      <p className="data-notice">{dataNotice}</p>
      {detail && <CardDetail card={detail} owned={counts.get(detail.id) ?? 0} instances={collection.filter((c) => c.cardId === detail.id)} onClose={() => setDetail(null)} />}
    </div>
  );
}
