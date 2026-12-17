import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { formatMinor } from '@sports-duel/shared';
import { api, ApiError } from '../lib/api';
import { useGame } from '../lib/game';
import { onPush } from '../lib/socket';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';

interface Bundle { id: string; label: string; gems: number; bonus: number; price: number; currency: string }
interface Shop { bundles: Bundle[]; payments: { provider: 'stripe' | 'sandbox'; live: boolean } | null; spending: { last30Days: number; monthlyLimit: number } }
interface Purchase { id: string; bundleId: string; gems: number; amount: number; currency: string; provider: string; status: string; createdAt: string; paidAt: string | null }

const STATUS: Record<string, string> = { pending: 'Ödeme bekleniyor', paid: 'Tamamlandı', failed: 'Başarısız', expired: 'Süresi doldu', refunded: 'İade edildi' };

export function ShopPage() {
  const [shop, setShop] = useState<Shop | null>(null);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [params] = useSearchParams();
  const returned = params.get('purchase');
  const loadProfile = useGame((s) => s.loadProfile);

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([api<Shop>('/api/shop'), api<{ purchases: Purchase[] }>('/api/shop/purchases')]);
    setShop(s); setPurchases(p.purchases);
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => onPush('wallet:update', () => { void load(); void loadProfile(); }), [load, loadProfile]);

  // Back from the payment page: the webhook may land a moment later, so poll briefly.
  const returnedPurchase = purchases.find((p) => p.id === returned);
  useEffect(() => {
    if (!returned || returnedPurchase?.status !== 'pending') return;
    const t = setInterval(() => { void load(); void loadProfile(); }, 2000);
    const stop = setTimeout(() => clearInterval(t), 60_000);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, [returned, returnedPurchase?.status, load, loadProfile]);

  async function buy(b: Bundle) {
    setBusy(b.id); setError('');
    try {
      const r = await api<{ url: string; provider: string }>('/api/shop/checkout', { method: 'POST', body: { bundleId: b.id } });
      if (r.provider === 'sandbox') {
        // Same-origin test page.
        const u = new URL(r.url);
        window.location.assign(u.pathname);
      } else {
        window.location.assign(r.url); // provider's hosted checkout page
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Ödeme başlatılamadı.');
      setBusy('');
    }
  }

  if (!shop) return <div className="page">{error ? <p className="form-error">{error}</p> : <Spinner />}</div>;
  const left = shop.spending.monthlyLimit - shop.spending.last30Days;

  return (
    <div className="page shop-page">
      <div className="page-head">
        <div>
          <h1 lang="en">Shop</h1>
          <p className="muted">Gems, gerçek parayla alınan premium para birimidir. Coin'e çevrilemez; coin de Gems'e çevrilemez.</p>
        </div>
      </div>

      {!shop.payments ? (
        <div className="notice warn"><Icon name="lock" size={16} /> Ödeme sağlayıcısı henüz yapılandırılmadı; şu an Gems satın alınamaz.</div>
      ) : !shop.payments.live ? (
        <div className="notice warn" data-testid="sandbox-notice">
          <Icon name="lock" size={16} /> <b>TEST MODU:</b> Ödemeler sahte (sandbox) sağlayıcı ile çalışır. <b>Gerçek para çekilmez</b> ve gerçek kart bilgisi istenmez.
          Canlı ödeme için sunucuda Stripe anahtarları tanımlanmalıdır.
        </div>
      ) : (
        <div className="notice"><Icon name="check" size={16} /> Ödemeler Stripe'ın güvenli ödeme sayfasında alınır; kart bilgilerin bizim sunucularımıza hiç gelmez.</div>
      )}

      {returnedPurchase && (
        <div className={`notice ${returnedPurchase.status === 'paid' ? 'ok' : ''}`} role="status">
          {returnedPurchase.status === 'paid' ? <>Ödeme tamamlandı: <b>{returnedPurchase.gems} Gems</b> hesabına eklendi.</>
            : returnedPurchase.status === 'pending' ? <>Ödemen doğrulanıyor… <Spinner label="" /></>
            : <>Satın alma: {STATUS[returnedPurchase.status]}. Hesabından para çekilmedi ise Gems de eklenmez.</>}
        </div>
      )}
      {params.get('cancelled') && <div className="notice">Ödeme iptal edildi.</div>}
      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="bundle-grid">
        {shop.bundles.map((b) => (
          <article key={b.id} className="bundle" data-bundle={b.id}>
            <Icon name="gem" size={40} />
            <h3>{b.label}</h3>
            <div className="bundle-gems">{b.gems + b.bonus}<small> Gems</small></div>
            {b.bonus > 0 ? <span className="bonus">{b.gems} + {b.bonus} bonus</span> : <span className="bonus muted">&nbsp;</span>}
            <button className="btn primary" disabled={!shop.payments || !!busy || b.price > left} onClick={() => buy(b)}>
              {busy === b.id ? 'Yönlendiriliyor…' : formatMinor(b.price, b.currency)}
            </button>
          </article>
        ))}
      </div>
      <p className="muted small">
        Fiyatlara KDV dahildir (örnek fiyatlar). Harcama sınırı: son 30 günde {formatMinor(shop.spending.last30Days)} / {formatMinor(shop.spending.monthlyLimit)}.
        Gems ile ne alınabileceğini <Link to="/packs">Paketler</Link> sayfasında olasılıklarıyla görebilirsin.
      </p>

      <h2>Satın alma geçmişi</h2>
      {purchases.length === 0 ? <p className="muted">Henüz satın alma yok.</p> : (
        <div className="table-wrap">
          <table className="history">
            <thead><tr><th>Tarih</th><th>Paket</th><th>Tutar</th><th>Durum</th></tr></thead>
            <tbody>
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td>{new Date(p.createdAt).toLocaleString('tr-TR')}</td>
                  <td>{p.gems} Gems{p.provider === 'sandbox' ? ' (test)' : ''}</td>
                  <td>{formatMinor(p.amount, p.currency)}</td>
                  <td className={`st-${p.status}`}>{STATUS[p.status] ?? p.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Development-only payment page for the sandbox provider. Nothing here touches real money. */
export function SandboxCheckoutPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ purchase: Purchase }>(`/api/shop/purchases/${id}`).then((r) => setPurchase(r.purchase)).catch((e) => setError(e.message)); }, [id]);

  async function complete(outcome: 'paid' | 'failed') {
    setBusy(true);
    try {
      await api(`/api/payments/sandbox/${id}/complete`, { method: 'POST', body: { outcome } });
      await useGame.getState().loadProfile();
      nav(`/shop?purchase=${id}`, { replace: true });
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Hata'); setBusy(false); }
  }

  return (
    <div className="page sandbox-page">
      <div className="sandbox-card">
        <div className="sandbox-stamp">TEST ÖDEMESİ</div>
        <h1>Sahte ödeme sayfası</h1>
        <p>Bu sayfa yalnızca geliştirme ortamı içindir. <b>Gerçek para çekilmez</b>, kart bilgisi istenmez. Canlı sürümde bu adımı Stripe'ın güvenli ödeme sayfası yapar.</p>
        {error && <p className="form-error">{error}</p>}
        {!purchase ? <Spinner /> : (
          <>
            <div className="sandbox-line"><span>Ürün</span><b>{purchase.gems} Gems</b></div>
            <div className="sandbox-line"><span>Tutar</span><b>{formatMinor(purchase.amount, purchase.currency)}</b></div>
            <div className="sandbox-line"><span>Durum</span><b>{STATUS[purchase.status]}</b></div>
            {purchase.status === 'pending' ? (
              <div className="row-actions">
                <button className="btn primary" disabled={busy} onClick={() => complete('paid')}>Test ödemesini onayla</button>
                <button className="btn danger" disabled={busy} onClick={() => complete('failed')}>Ödemeyi reddet</button>
              </div>
            ) : <Link className="btn" to="/shop">Mağazaya dön</Link>}
          </>
        )}
      </div>
    </div>
  );
}
