import { useCallback, useEffect, useMemo, useState } from 'react';
import { MARKET_RULES, RARITIES, RARITY_INFO, marketFee, type CardDefinition, type Rarity, type Sport } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { useGame } from '../lib/game';
import { GameCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

interface Listing { id: string; cardId: string; price: number; fee: number; status: string; seller: string; mine: boolean; createdAt: string; expiresAt: string; bought?: boolean }
interface PriceInfo { band: [number, number] | null; quickSell: number; recentSales: { price: number; at: string }[] }

type Tab = 'browse' | 'sell' | 'mine';
const STATUS: Record<string, string> = { active: 'Satışta', sold: 'Satıldı', cancelled: 'İptal', expired: 'Süresi doldu' };

export function MarketPage() {
  const [tab, setTab] = useState<Tab>('browse');
  const { catalog, loadCatalog, profile } = useGame();
  useEffect(() => { void loadCatalog(); }, [loadCatalog]);
  const level = profile?.user.level ?? 1;
  return (
    <div className="page market-page">
      <div className="page-head">
        <div>
          <h1 lang="en">Card Market</h1>
          <p className="muted">Oyuncular arası alım-satım yalnızca <b>coin</b> ile yapılır. Satıcıdan %{MARKET_RULES.feePercent} işlem ücreti kesilir.
            Gems ile açılan ve başlangıç kartları hesaba bağlıdır; pazara çıkmaz.</p>
        </div>
        <div className="seg" role="group" aria-label="Pazar bölümü">
          <button className={tab === 'browse' ? 'active' : ''} onClick={() => setTab('browse')}>İlanlar</button>
          <button className={tab === 'sell' ? 'active' : ''} onClick={() => setTab('sell')}>Sat</button>
          <button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>İlanlarım</button>
        </div>
      </div>
      {!catalog.size ? <Spinner /> : tab === 'browse' ? <Browse catalog={catalog} /> : tab === 'sell' ? <Sell catalog={catalog} level={level} /> : <Mine catalog={catalog} />}
    </div>
  );
}

function Browse({ catalog }: { catalog: Map<string, CardDefinition> }) {
  const [sport, setSport] = useState<Sport | ''>('');
  const [rarity, setRarity] = useState<Rarity | ''>('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('new');
  const [list, setList] = useState<Listing[] | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const coins = useGame((s) => s.profile?.wallet.coins ?? 0);

  const load = useCallback(() => {
    const p = new URLSearchParams({ sort });
    if (sport) p.set('sport', sport);
    if (rarity) p.set('rarity', rarity);
    if (q.trim()) p.set('q', q.trim());
    api<{ listings: Listing[] }>(`/api/market?${p}`).then((r) => setList(r.listings)).catch((e) => setMsg(e.message));
  }, [sport, rarity, q, sort]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  async function buy(l: Listing) {
    setBusy(l.id); setMsg('');
    try {
      await api(`/api/market/listings/${l.id}/buy`, { method: 'POST' });
      setMsg(`${catalog.get(l.cardId)?.name} satın alındı ve koleksiyonuna eklendi.`);
      await useGame.getState().loadProfile();
      void useGame.getState().loadCollection();
      load();
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Satın alınamadı.'); }
    finally { setBusy(''); }
  }

  return (
    <>
      <div className="market-filters">
        <select value={sport} onChange={(e) => setSport(e.target.value as Sport | '')} aria-label="Spor">
          <option value="">Tüm sporlar</option><option value="football">Futbol</option><option value="basketball">Basketbol</option>
        </select>
        <select value={rarity} onChange={(e) => setRarity(e.target.value as Rarity | '')} aria-label="Nadirlik">
          <option value="">Tüm nadirlikler</option>
          {RARITIES.map((r) => <option key={r} value={r}>{RARITY_INFO[r].label}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sıralama">
          <option value="new">En yeni</option><option value="price_asc">Fiyat ↑</option><option value="price_desc">Fiyat ↓</option>
        </select>
        <input placeholder="Kart ara…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Kart ara" />
      </div>
      {msg && <p className="notice" role="status">{msg}</p>}
      {!list ? <Spinner /> : list.length === 0 ? <p className="muted">Bu filtrelerle aktif ilan yok.</p> : (
        <div className="card-grid small">
          {list.map((l) => {
            const card = catalog.get(l.cardId);
            if (!card) return null;
            return (
              <div key={l.id} className="listing" data-listing={l.id}>
                <GameCard card={card} size="sm" />
                <div className="listing-info">
                  <span className="price"><Icon name="coin" size={14} /> {l.price}</span>
                  <small className="muted">{l.mine ? 'Senin ilanın' : `Satıcı: ${l.seller}`}</small>
                </div>
                {!l.mine && <button className="btn small primary" disabled={!!busy || coins < l.price} onClick={() => buy(l)}>{busy === l.id ? '…' : 'Satın al'}</button>}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function Sell({ catalog, level }: { catalog: Map<string, CardDefinition>; level: number }) {
  const { collection, loadCollection } = useGame();
  const [pick, setPick] = useState<{ instanceId: string; card: CardDefinition } | null>(null);
  const [price, setPrice] = useState(0);
  const [info, setInfo] = useState<PriceInfo | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadCollection(); }, [loadCollection]);

  const sellable = useMemo(() => collection.filter((c) => c.tradable && !c.locked)
    .map((c) => ({ instanceId: c.instanceId, card: catalog.get(c.cardId)! })).filter((x) => x.card)
    .sort((a, b) => RARITIES.indexOf(b.card.rarity) - RARITIES.indexOf(a.card.rarity)), [collection, catalog]);

  async function choose(x: { instanceId: string; card: CardDefinition }) {
    setPick(x); setMsg(''); setInfo(null);
    const r = await api<PriceInfo>(`/api/market/price/${x.card.id}`);
    setInfo(r);
    setPrice(r.recentSales[0]?.price ?? r.band?.[0] ?? 0);
  }

  async function list() {
    if (!pick) return;
    setBusy(true); setMsg('');
    try {
      await api('/api/market/listings', { method: 'POST', body: { instanceId: pick.instanceId, price } });
      setMsg(`${pick.card.name} ${price} coin'e pazara çıkarıldı.`);
      setPick(null); await loadCollection();
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'İlan oluşturulamadı.'); }
    finally { setBusy(false); }
  }

  async function quickSell() {
    if (!pick || !info) return;
    if (!window.confirm(`${pick.card.name} kartını oyuna ${info.quickSell} coin karşılığı satmak istiyor musun? Kart koleksiyonundan silinir.`)) return;
    setBusy(true); setMsg('');
    try {
      const r = await api<{ coins: number }>(`/api/collection/${pick.instanceId}/quick-sell`, { method: 'POST' });
      setMsg(`Hızlı satış: +${r.coins} coin.`);
      setPick(null); await loadCollection(); await useGame.getState().loadProfile();
    } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Satılamadı.'); }
    finally { setBusy(false); }
  }

  return (
    <>
      {level < MARKET_RULES.minLevelToSell && (
        <div className="notice warn"><Icon name="lock" size={16} /> Pazarda ilan vermek için {MARKET_RULES.minLevelToSell}. seviye gerekir (şu an {level}). Hızlı satış her seviyede açık.</div>
      )}
      {msg && <p className="notice" role="status">{msg}</p>}
      {pick && (
        <div className="sell-panel">
          <GameCard card={pick.card} size="sm" />
          <div className="sell-form">
            <h3>{pick.card.name}</h3>
            {!info ? <Spinner /> : (
              <>
                <label className="form-field">
                  <span>Fiyat (coin) · izin verilen: {info.band?.[0]}–{info.band?.[1]}</span>
                  <input type="number" min={info.band?.[0]} max={info.band?.[1]} value={price} onChange={(e) => setPrice(Number(e.target.value))} aria-label="Fiyat" />
                </label>
                <p className="small muted">İşlem ücreti: {price > 0 ? marketFee(price) : 0} · Eline geçecek: <b>{price > 0 ? price - marketFee(price) : 0}</b> coin · İlan süresi {MARKET_RULES.listingHours} saat</p>
                <p className="small muted">Son satışlar: {info.recentSales.length ? info.recentSales.map((s) => s.price).join(', ') : 'yok'}</p>
                <div className="row-actions">
                  <button className="btn primary" disabled={busy || level < MARKET_RULES.minLevelToSell || !info.band || price < info.band[0] || price > info.band[1]} onClick={list}>Pazara çıkar</button>
                  <button className="btn" disabled={busy} onClick={quickSell}>Hızlı sat ({info.quickSell} coin)</button>
                  <button className="btn ghost" onClick={() => setPick(null)}>Vazgeç</button>
                </div>
                <p className="small muted">Destelerinde kullandığın kartlar satılamaz; önce desteden çıkar.</p>
              </>
            )}
          </div>
        </div>
      )}
      <h3>Satılabilir kartların ({sellable.length})</h3>
      {sellable.length === 0 ? <p className="muted">Satılabilir kartın yok. Coin ile açtığın paketlerden ve pazardan aldığın kartlar satılabilir.</p> : (
        <div className="card-grid small">
          {sellable.map((x) => <GameCard key={x.instanceId} card={x.card} size="sm" selected={pick?.instanceId === x.instanceId} onClick={() => choose(x)} />)}
        </div>
      )}
    </>
  );
}

function Mine({ catalog }: { catalog: Map<string, CardDefinition> }) {
  const [list, setList] = useState<Listing[] | null>(null);
  const load = useCallback(() => { api<{ listings: Listing[] }>('/api/market/mine').then((r) => setList(r.listings)); }, []);
  useEffect(load, [load]);
  async function cancel(id: string) {
    await api(`/api/market/listings/${id}`, { method: 'DELETE' });
    void useGame.getState().loadCollection();
    load();
  }
  if (!list) return <Spinner />;
  if (!list.length) return <p className="muted">Henüz ilanın ya da pazardan alımın yok.</p>;
  return (
    <div className="table-wrap">
      <table className="history">
        <thead><tr><th>Kart</th><th>Fiyat</th><th>Durum</th><th>Bitiş</th><th /></tr></thead>
        <tbody>
          {list.map((l) => (
            <tr key={l.id}>
              <td>{catalog.get(l.cardId)?.name ?? l.cardId}</td>
              <td>{l.price}{!l.bought && l.status === 'sold' ? ` (−${l.fee} ücret)` : ''}</td>
              <td>{l.bought ? 'Satın aldın' : STATUS[l.status]}</td>
              <td>{new Date(l.expiresAt).toLocaleString('tr-TR')}</td>
              <td>{!l.bought && l.status === 'active' && <button className="btn small danger" onClick={() => cancel(l.id)}>İptal</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
