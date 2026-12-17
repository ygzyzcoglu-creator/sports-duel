import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RARITIES, RARITY_INFO, type CardDefinition, type Rarity, type Sport } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { useGame } from '../lib/game';
import { GameCard } from '../components/GameCard';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

type Weights = Partial<Record<Rarity, number>>;
interface PackInfo {
  id: string; name: string; tagline: string; theme: string; prices: { coins?: number; gems?: number }; cardCount: number;
  limit: { count: number; per: string; used: number } | null; window: { from: string; to: string; label: string } | null; onSale: boolean;
  pityProgress: { misses: number; after: number } | null;
  odds: {
    slots: { label: string; count: number; weights: Weights }[];
    pity: { after: number; minRarity: Rarity; slotLabel: string } | null;
    chance: { rarePlus: number; epicPlus: number; legendaryPlus: number; mythic: number };
  };
}
interface Opened { cards: { instanceId: string; card: CardDefinition; slot: string; tradable: boolean }[]; pityUsed: boolean; packId: string }

const pct = (x: number) => {
  const v = x * 100;
  return v >= 10 ? `%${v.toFixed(0)}` : v >= 1 ? `%${v.toFixed(1)}` : `%${v.toFixed(2)}`;
};
const bp = (w: number) => pct(w / 10000);
const GEM_PACKS = new Set(['special', 'limited', 'legends']);

export function PacksPage() {
  const [sport, setSport] = useState<Sport>('football');
  const [packs, setPacks] = useState<PackInfo[] | null>(null);
  const [error, setError] = useState('');
  const [oddsFor, setOddsFor] = useState<PackInfo | null>(null);
  const [busy, setBusy] = useState('');
  const [opened, setOpened] = useState<Opened | null>(null);
  const wallet = useGame((s) => s.profile?.wallet);
  const loadProfile = useGame((s) => s.loadProfile);

  const load = useCallback(() => {
    api<{ packs: PackInfo[] }>(`/api/packs?sport=${sport}`).then((r) => setPacks(r.packs)).catch((e) => setError(e.message));
  }, [sport]);
  useEffect(() => { setPacks(null); load(); }, [load]);

  async function open(pack: PackInfo, currency: 'coins' | 'gems') {
    setBusy(`${pack.id}:${currency}`); setError('');
    try {
      const r = await api<Opened>(`/api/packs/${pack.id}/open`, { method: 'POST', body: { sport, currency } });
      setOpened({ ...r, packId: pack.id });
      await loadProfile();
      load();
      void useGame.getState().loadCollection();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Paket açılamadı.');
    } finally { setBusy(''); }
  }

  return (
    <div className="page packs-page">
      <div className="page-head">
        <div>
          <h1 lang="en">Packs</h1>
          <p className="muted">Her paketin içeriği ve olasılıkları satın almadan önce açıkça gösterilir. Sonuçlar sunucuda kriptografik rastgelelikle belirlenir.</p>
        </div>
        <div className="seg" role="group" aria-label="Spor">
          {(['football', 'basketball'] as Sport[]).map((s) => (
            <button key={s} className={sport === s ? 'active' : ''} onClick={() => setSport(s)}>
              <Icon name={s} size={16} /> {s === 'football' ? 'Futbol' : 'Basketbol'}
            </button>
          ))}
        </div>
      </div>

      <div className="economy-note">
        <Icon name="coin" size={16} /> <b>Coin</b> maç, görev ve başarımlardan kazanılır.
        <span className="sep" />
        <Icon name="gem" size={16} /> <b>Gems</b> yalnızca gerçek parayla alınır; Legends, Special ve Limited serileri yalnızca Gems paketlerinden çıkar.
        Gems ile açılan kartlar hesaba bağlıdır (pazarda satılamaz).
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {!packs ? <Spinner /> : (
        <div className="pack-grid">
          {packs.map((p) => (
            <article key={p.id} className={`pack-tile theme-${p.theme} ${p.onSale ? '' : 'off-sale'}`} data-pack={p.id}>
              <div className="pack-art">
                <div className="pack-foil"><Icon name={GEM_PACKS.has(p.id) ? 'star' : 'pack'} size={42} /></div>
                <span className="pack-count">{p.cardCount} kart</span>
              </div>
              <h3 lang="en">{p.name}</h3>
              <p className="muted small">{p.tagline}</p>
              <ul className="pack-chances">
                <li><span>Rare+</span><b>{pct(p.odds.chance.rarePlus)}</b></li>
                <li><span>Epic+</span><b>{pct(p.odds.chance.epicPlus)}</b></li>
                <li><span>Legendary+</span><b>{pct(p.odds.chance.legendaryPlus)}</b></li>
                <li><span>Mythic</span><b>{pct(p.odds.chance.mythic)}</b></li>
              </ul>
              {p.pityProgress && (
                <div className="pity" title="Şans garantisi: bu kadar pakette istenen nadirlik çıkmazsa sıradaki pakette garanti edilir.">
                  <div className="pity-bar"><span style={{ width: `${(p.pityProgress.misses / p.pityProgress.after) * 100}%` }} /></div>
                  <small>Garanti: {p.pityProgress.misses}/{p.pityProgress.after} · {RARITY_INFO[p.odds.pity!.minRarity].label}+</small>
                </div>
              )}
              {p.limit && <small className="muted">Sınır: {p.limit.used}/{p.limit.count} {p.limit.per === 'day' ? '(günlük)' : '(hesap başına)'}</small>}
              {p.window && <small className={p.onSale ? 'ok' : 'muted'}>{p.window.label}: {new Date(p.window.from).toLocaleDateString('tr-TR')} – {new Date(p.window.to).toLocaleDateString('tr-TR')}{p.onSale ? '' : ' · şu an satışta değil'}</small>}
              <div className="pack-actions">
                {p.prices.coins !== undefined && (
                  <button className="btn" disabled={!!busy || !p.onSale || (wallet ? wallet.coins < p.prices.coins : false)} onClick={() => open(p, 'coins')}>
                    {busy === `${p.id}:coins` ? '…' : <><Icon name="coin" size={14} /> {p.prices.coins}</>}
                  </button>
                )}
                {p.prices.gems !== undefined && (
                  <button className="btn gem" disabled={!!busy || !p.onSale || (wallet ? wallet.gems < p.prices.gems : false)} onClick={() => open(p, 'gems')}>
                    {busy === `${p.id}:gems` ? '…' : <><Icon name="gem" size={14} /> {p.prices.gems}</>}
                  </button>
                )}
                <button className="btn ghost" onClick={() => setOddsFor(p)}>Olasılıklar</button>
              </div>
            </article>
          ))}
        </div>
      )}
      <p className="muted small">Gems yetmiyor mu? <Link to="/shop">Mağaza</Link> · Kart satmak ister misin? <Link to="/market">Pazar</Link></p>

      {oddsFor && <OddsModal pack={oddsFor} onClose={() => setOddsFor(null)} />}
      {opened && <PackOpening opened={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

function OddsModal({ pack, onClose }: { pack: PackInfo; onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal odds-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label={`${pack.name} olasılıkları`}>
        <button className="icon-btn modal-close" onClick={onClose} aria-label="Kapat"><Icon name="close" /></button>
        <h2 lang="en">{pack.name}</h2>
        <p className="muted small">Her satır bir kart yuvası. Yüzdeler o yuvadaki her kart için geçerlidir; bu sporda kartı olmayan nadirlikler tablodan çıkarılır.</p>
        <div className="table-wrap">
          <table className="history odds-table">
            <thead><tr><th>Yuva</th>{RARITIES.map((r) => <th key={r} style={{ color: RARITY_INFO[r].color }}>{RARITY_INFO[r].label}</th>)}</tr></thead>
            <tbody>
              {pack.odds.slots.map((s) => (
                <tr key={s.label}>
                  <td>{s.count}× {s.label}</td>
                  {RARITIES.map((r) => <td key={r}>{s.weights[r] ? bp(s.weights[r]!) : '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="odds-summary">
          <li>Pakette en az bir Epic+: <b>{pct(pack.odds.chance.epicPlus)}</b></li>
          <li>Pakette en az bir Legendary+: <b>{pct(pack.odds.chance.legendaryPlus)}</b></li>
          <li>Pakette en az bir Mythic: <b>{pct(pack.odds.chance.mythic)}</b></li>
          {pack.odds.pity && <li>Şans garantisi: üst üste {pack.odds.pity.after} pakette {RARITY_INFO[pack.odds.pity.minRarity].label}+ çıkmazsa, sonraki paketin “{pack.odds.pity.slotLabel}” yuvası en az {RARITY_INFO[pack.odds.pity.minRarity].label} olur.</li>}
        </ul>
      </div>
    </div>
  );
}

const RANK = (r: string) => RARITIES.indexOf(r as Rarity);

/** Opening sequence: cards arrive face down, best card last; Legendary+ and Legends get a longer reveal. */
function PackOpening({ opened, onClose }: { opened: Opened; onClose: () => void }) {
  const order = [...opened.cards].sort((a, b) => RANK(a.card.rarity) - RANK(b.card.rarity));
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const best = order[order.length - 1]!;
  const cinematic = opened.packId === 'legends' ? 'legends' : RANK(best.card.rarity) >= RANK('mythic') ? 'mythic' : RANK(best.card.rarity) >= RANK('legendary') ? 'legendary' : '';
  const [intro, setIntro] = useState(!!cinematic);
  useEffect(() => { if (!intro) return; const t = setTimeout(() => setIntro(false), 1800); return () => clearTimeout(t); }, [intro]);
  const all = revealed.size === order.length;
  const flip = (i: number) => setRevealed((s) => new Set(s).add(i));

  return (
    <div className={`modal-backdrop opening ${cinematic ? `cine-${cinematic}` : ''}`}>
      <div className="opening-stage" role="dialog" aria-modal aria-label="Paket açılışı">
        {intro ? (
          <div className="opening-intro" onClick={() => setIntro(false)}>
            <div className="intro-burst" />
            <div className="intro-text" lang="en">{cinematic === 'legends' ? 'LEGENDS' : cinematic === 'mythic' ? 'MYTHIC PULL' : 'LEGENDARY PULL'}</div>
          </div>
        ) : (
          <>
            <h2>{opened.pityUsed ? 'Şans garantisi devreye girdi!' : 'Paket açıldı'}</h2>
            <div className="opening-cards">
              {order.map((c, i) => (
                <button key={c.instanceId} className={`flip ${revealed.has(i) ? 'up' : ''} r-${c.card.rarity}`} onClick={() => flip(i)}
                  aria-label={revealed.has(i) ? c.card.name : `Kartı çevir (${i + 1})`} style={{ animationDelay: `${i * 90}ms` }}>
                  <div className="flip-inner">
                    <div className="flip-back"><span lang="en">SD</span></div>
                    <div className="flip-front">
                      <GameCard card={c.card} size="sm" tilt={false} />
                      <span className={`bound-tag ${c.tradable ? 'trade' : ''}`}>{c.tradable ? 'Takas edilebilir' : 'Hesaba bağlı'}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
            <div className="opening-actions">
              {!all && <button className="btn" onClick={() => setRevealed(new Set(order.map((_, i) => i)))}>Hepsini çevir</button>}
              {all && <button className="btn primary" onClick={onClose}>Tamam</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
