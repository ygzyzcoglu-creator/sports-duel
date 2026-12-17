import { Link, useParams } from 'react-router-dom';
import { GEM_BUNDLES, MARKET_RULES, PACKS, RARITIES, RARITY_INFO, formatMinor } from '@sports-duel/shared';

/**
 * Legal and transparency texts. They are DRAFTS written for the product as built; before launch they must be
 * reviewed by a lawyer (KVKK, GDPR, consumer law, app store rules) and the operator's details filled in.
 */
const TERMS_VERSION = '2026-12';
const DRAFT = (
  <div className="notice warn" role="note">
    <b>TASLAK METİN.</b> Bu metin ürünün mevcut işleyişine göre hazırlandı; yayından önce bir hukuk danışmanı tarafından gözden
    geçirilmeli ve şirket bilgileriyle tamamlanmalıdır. Köşeli parantez içindeki alanlar doldurulmamıştır.
  </div>
);

const DOCS: Record<string, { title: string; body: JSX.Element }> = {
  terms: {
    title: 'Kullanım Koşulları',
    body: (
      <>
        {DRAFT}
        <p className="muted small">Sürüm {TERMS_VERSION}. Hizmet sağlayıcı: [ŞİRKET UNVANI, ADRES, MERSİS NO].</p>
        <h2>1. Hesap</h2>
        <p>Kayıt için en az 13 yaşında olmalısın. 18 yaşından küçüksen gerçek parayla alım yapmadan önce veli veya vasinin onayını almalısın.
          Hesabını başkasıyla paylaşamaz, devredemez ya da satamazsın. Giriş bilgilerinin güvenliğinden sen sorumlusun.</p>
        <h2>2. Oyun içi para birimleri ve kartlar</h2>
        <p><b>Coin</b> oynayarak kazanılır, gerçek parayla satın alınamaz. <b>Gems</b> yalnızca gerçek parayla alınır. Coin ve Gems birbirine,
          gerçek paraya ya da başka bir değere dönüştürülemez; hesap dışına aktarılamaz. Kartlar ve para birimleri oyunu kullanma lisansıdır; mülkiyet hakkı vermez.</p>
        <p>Gems ile açılan kartlar ve başlangıç kartları hesaba bağlıdır. Coin ile açılan kartlar yalnızca oyun içi pazarda, coin karşılığı takas edilebilir.
          Oyun dışında kart, hesap veya para birimi alım-satımı yasaktır.</p>
        <h2>3. Satın alımlar ve cayma hakkı</h2>
        <p>Fiyatlar KDV dahil gösterilir. Ödemeler ödeme kuruluşu (Stripe) üzerinden alınır; kart bilgilerin bizim sunucularımıza ulaşmaz.
          Dijital içerik anında ifa edildiğinden, satın almada açık onayınla cayma hakkı sona erer [mevzuata göre hukuk danışmanı ile netleştirilecek].
          Hatalı veya yetkisiz işlemler için [destek adresi] üzerinden başvurabilirsin. İade edilen bir alımda, verilen Gems hesaptan geri alınır.</p>
        <p>Harcama sınırı: son 30 günde en fazla {formatMinor(300000)}.</p>
        <h2>4. Paketler ve olasılıklar</h2>
        <p>Her paketin içeriği ve olasılıkları satın almadan önce gösterilir: <Link to="/legal/odds">Olasılık açıklaması</Link>.
          Sonuçlar sunucuda rastgele belirlenir; bir paketten belirli bir kartın çıkacağı garanti edilmez (şans garantisi bulunan paketlerde açıklanan durum hariç).</p>
        <h2>5. Adil oyun</h2>
        <p>Hile, otomasyon (bot), hata istismarı, derece veya coin aktarımı amaçlı anlaşmalı maç, hakaret ve taciz yasaktır.
          <Link to="/legal/rules"> Topluluk kuralları</Link>na aykırı davranış hesabın geçici ya da kalıcı askıya alınmasına yol açabilir.</p>
        <h2>6. Gerçek sporcular ve veriler</h2>
        <p>Oyundaki oyuncu, kulüp ve lig adları <b>kurgusal örnek veridir</b>. Gerçek sporculara, kulüplere veya liglere ait isim, görsel ve marka
          kullanılmaz; ileride kullanılırsa ilgili lisanslar alınarak kullanılacaktır.</p>
        <h2>7. Hesabın kapatılması</h2>
        <p>Hesabını Profil sayfasından istediğin zaman silebilirsin. Silinen hesaptaki kartlar ve para birimleri geri getirilemez.</p>
        <h2>8. Değişiklikler</h2>
        <p>Koşullar değişirse sürüm numarası güncellenir ve önemli değişiklikler oyunda duyurulur.</p>
      </>
    ),
  },
  privacy: {
    title: 'Gizlilik Politikası ve KVKK Aydınlatma Metni',
    body: (
      <>
        {DRAFT}
        <p className="muted small">Veri sorumlusu: [ŞİRKET UNVANI, ADRES]. İletişim: [KVKK BAŞVURU ADRESİ].</p>
        <h2>İşlenen veriler</h2>
        <ul>
          <li><b>Hesap:</b> kullanıcı adı, e-posta, parola özeti (parolanın kendisi saklanmaz), isteğe bağlı profil fotoğrafı, kayıt ve onay tarihi.</li>
          <li><b>Oyun:</b> kartlar, desteler, maçlar, derece, görevler, lig ve arkadaşlık kayıtları, paket açılışları, pazar işlemleri.</li>
          <li><b>Ödeme:</b> satın alınan paket, tutar, durum ve ödeme kuruluşunun işlem numarası. Kart bilgileri ödeme kuruluşunda kalır, bize gelmez.</li>
          <li><b>Güvenlik:</b> başarısız giriş sayısı, oturum anahtarlarının özetleri, şikâyet ve moderasyon kayıtları, otomatik hile sinyalleri, sunucu kayıtları (IP adresi dahil).</li>
        </ul>
        <h2>Amaçlar ve hukuki sebepler</h2>
        <p>Sözleşmenin kurulması ve ifası (hesap, oyun, satın alma), hukuki yükümlülükler (muhasebe kayıtları), meşru menfaat (güvenlik, hile önleme, hizmeti iyileştirme).
          Pazarlama amaçlı işlem yapılmaz.</p>
        <h2>Aktarım</h2>
        <p>Ödeme için Stripe'a, barındırma için [BARINDIRMA SAĞLAYICISI, ÜLKE]'ye aktarım yapılır. Yurt dışı aktarımın hukuki dayanağı: [doldurulacak].</p>
        <h2>Saklama süresi</h2>
        <p>Hesap verileri hesap silinene kadar saklanır. Hesap silindiğinde kişisel veriler silinir; satın alma ve hesap hareketi kayıtları yasal saklama süresi boyunca
          kimliksizleştirilmiş olarak tutulur.</p>
        <h2>Hakların</h2>
        <p>KVKK m.11 ve GDPR kapsamındaki haklarını kullanabilirsin. Uygulamada doğrudan yapabileceklerin:</p>
        <ul>
          <li><b>Verilerini indir:</b> Profil → “Verilerimi indir” (JSON).</li>
          <li><b>Hesabını sil:</b> Profil → “Hesabı sil”.</li>
          <li>Diğer talepler için [KVKK BAŞVURU ADRESİ].</li>
        </ul>
        <h2>Çerezler</h2>
        <p>Yalnızca oturumu sürdürmek için zorunlu bir çerez (<code>sd_refresh</code>, httpOnly) kullanılır. Reklam veya izleme çerezi kullanılmaz.</p>
      </>
    ),
  },
  rules: {
    title: 'Topluluk Kuralları',
    body: (
      <>
        <ul>
          <li>Rakiplerine saygılı ol. Hakaret, taciz, nefret söylemi ve uygunsuz kullanıcı adları yasaktır.</li>
          <li>Hile, bot, hata istismarı ve otomasyon yasaktır.</li>
          <li>Derece veya coin kazandırmak için anlaşmalı maç (kasma) yasaktır. Aynı rakiple günde en fazla {3} dereceli maç dereceye işlenir;
            erken teslimde kazanan taraf derece kazanmaz.</li>
          <li>Pazarı hesaplar arasında coin taşımak için kullanmak yasaktır. Aynı satıcıdan günde en fazla 5 kart alınabilir; fiyatlar nadirlik bantlarıyla sınırlıdır
            ve satıcıdan %{MARKET_RULES.feePercent} ücret kesilir.</li>
          <li>Kural ihlallerini oyuncu profilindeki <b>Şikâyet et</b> düğmesiyle bildir. İstemediğin biriyle karşılaşmamak için <b>Engelle</b>: engellediğin
            kişi sana arkadaşlık isteği ya da davet gönderemez, eşleştirmede karşına çıkmaz.</li>
          <li>Şikâyetler moderatörler tarafından incelenir; yaptırımlar uyarı, geçici ya da kalıcı askıya almadır. Moderatör işlemleri kayıt altındadır.</li>
        </ul>
      </>
    ),
  },
  odds: {
    title: 'Paket Olasılıkları',
    body: (
      <>
        <p>Olasılıklar her kart yuvası için ayrı uygulanır. Aşağıdaki tablolar paket tanımındaki ağırlıklardır. Bir sporda bir nadirlikte kart yoksa
          o nadirliğin payı diğerlerine orantılı dağıtılır; spora göre kesin değerler <Link to="/packs">Paketler</Link> sayfasındaki “Olasılıklar” düğmesinde gösterilir.
          Sonuçlar sunucuda kriptografik rastgele sayı üreteciyle belirlenir ve her açılış kaydedilir.</p>
        {PACKS.map((p) => (
          <section key={p.id} className="panel legal-pack">
            <h3 lang="en">{p.name}</h3>
            <p className="muted small">
              Fiyat: {[p.prices.coins !== undefined && `${p.prices.coins} coin`, p.prices.gems !== undefined && `${p.prices.gems} Gems`].filter(Boolean).join(' veya ')}
              {p.limit ? ` · Sınır: ${p.limit.count} (${p.limit.per === 'day' ? 'günlük' : 'hesap başına'})` : ''}
              {p.window ? ` · Satış: ${new Date(p.window.from).toLocaleDateString('tr-TR')} – ${new Date(p.window.to).toLocaleDateString('tr-TR')}` : ''}
            </p>
            <div className="table-wrap">
              <table className="history odds-table">
                <thead><tr><th>Yuva</th>{RARITIES.map((r) => <th key={r} style={{ color: RARITY_INFO[r].color }}>{RARITY_INFO[r].label}</th>)}</tr></thead>
                <tbody>
                  {p.slots.map((s) => (
                    <tr key={s.label}>
                      <td>{s.count}× {s.label}</td>
                      {RARITIES.map((r) => <td key={r}>{s.weights[r] ? `%${(s.weights[r]! / 100).toFixed(2)}` : '—'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {p.pity && <p className="small">Şans garantisi: üst üste {p.pity.after} pakette {RARITY_INFO[p.pity.minRarity].label}+ çıkmazsa sonraki pakette garanti.</p>}
          </section>
        ))}
        <h2>Gems fiyatları</h2>
        <ul>{GEM_BUNDLES.map((b) => <li key={b.id}>{b.gems + b.bonus} Gems — {formatMinor(b.price, b.currency)}</li>)}</ul>
      </>
    ),
  },
};

export function LegalPage() {
  const { doc = 'terms' } = useParams();
  const d = DOCS[doc] ?? DOCS.terms!;
  return (
    <div className="page legal-page">
      <nav className="legal-nav" aria-label="Yasal metinler">
        <Link to="/legal/terms">Kullanım Koşulları</Link>
        <Link to="/legal/privacy">Gizlilik / KVKK</Link>
        <Link to="/legal/rules">Topluluk Kuralları</Link>
        <Link to="/legal/odds">Paket Olasılıkları</Link>
      </nav>
      <h1>{d.title}</h1>
      {d.body}
      <p><Link to="/">← Ana sayfa</Link></p>
    </div>
  );
}
