# SPORTS DUEL

Futbol (5'e 5) ve basketbol (3'e 3) kartlarıyla oynanan, çevrimiçi, koleksiyon ve rekabet odaklı taktik kart oyunu.

- Mimari ve tasarım kararları: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Yol haritası ve durum: [`docs/ROADMAP.md`](docs/ROADMAP.md)

> Tüm sporcular, kulüpler ve ligler **kurgusal örnek veridir**. Gerçek sporcu / marka kullanımı lisans gerektirir.

## Gereksinimler
- Node.js ≥ 22, PostgreSQL ≥ 14
- İsteğe bağlı: Redis ≥ 6 (yalnızca birden fazla sunucu örneği çalıştırılacaksa)

## Kurulum
```bash
npm install
# PostgreSQL: kullanıcı ve veritabanları
psql -U postgres -c "CREATE ROLE sportsduel LOGIN PASSWORD 'sportsduel' CREATEDB;"
createdb -U postgres -O sportsduel sportsduel
createdb -U postgres -O sportsduel sportsduel_test   # testler için

npm run db:seed        # migration + kart kataloğu (idempotent)
npm run dev:server     # API → http://localhost:3001
npm run dev:client     # Oyun → http://localhost:5173
```

Ortam değişkenleri (server): `DATABASE_URL`, `JWT_SECRET` (production'da zorunlu, ≥32 karakter), `PORT`, `CORS_ORIGINS`, `STARTER_COINS`, `REDIS_URL` (isteğe bağlı; ayarlanırsa Socket.IO Redis adapter'ı açılır ve bildirimler/çevrimiçi durumu tüm sunucu örneklerinde paylaşılır).

İşletim (Aşama 6):
- `CLIENT_DIST`: derlenmiş istemcinin klasörü; verilirse sunucu oyunu da kendisi sunar (CSP, önbellek başlıkları, SPA yönlendirmesi).
- `METRICS_TOKEN`: ≥24 karakter; verilirse `GET /api/metrics` Prometheus formatında açılır (`Authorization: Bearer …`), verilmezse 404.
- `TRUST_PROXY_HOPS`: önündeki ters vekil/yük dengeleyici sayısı (varsayılan 0). Gerçek bir vekil yokken artırma: istemciler IP'lerini taklit edip hız sınırını aşabilir.
- `RATE_LIMIT_PER_MINUTE`: genel hız sınırı (varsayılan 300/dk). Oturum açmış oyuncular hesap başına, anonim istekler IP başına sayılır.
- Sağlık uçları: `GET /api/health` (canlılık), `GET /api/ready` (veritabanı erişimi). Her yanıtta `x-request-id` vardır; gelen geçerli bir kimlik korunur ve loglara yazılır.

Ödeme (Aşama 5): `APP_ORIGIN` (ödeme dönüş adresleri için istemci adresi), `STRIPE_SECRET_KEY` ve `STRIPE_WEBHOOK_SECRET` (ikisi de verilirse gerçek Stripe Checkout kullanılır; webhook adresi `POST /api/payments/stripe/webhook`, dinlenecek olaylar: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`), `PAYMENTS_SANDBOX` (geliştirmede varsayılan açık; `false` ile kapatılır; production'da hiçbir koşulda açılmaz). Anahtar yoksa ve sandbox kapalıysa mağaza “ödeme yapılandırılmadı” der ve Gems satılmaz.

Katalog güncellendiğinde (ör. yeni Special/Limited kartları) `npm run db:seed -w server` çalıştır.

Dereceli sezon 28 gün sürer ve sunucu tarafından otomatik devredilir; elle kapatmak için: `npm run season:rollover -w server -- --force`.

Çevrimiçi modları denemek için iki ayrı tarayıcı (ya da bir gizli pencere) açıp iki hesapla giriş yap.

Moderatör ve yönetici yetkisi API'den verilemez; yalnızca veritabanına erişimi olan biri verebilir (her değişiklik `moderation_log`'a yazılır):
```bash
npm run grant-role -w server -- <kullanıcı-adı> moderator     # player | moderator | admin
```
Moderasyon paneli: `/admin` (şikâyet kuyruğu, uyar / 7 gün / kalıcı askıya alma, otomatik hile sinyalleri).

## Production / Docker
Tek imaj: sunucu hem API'yi ve gerçek zamanlı bağlantıyı hem de derlenmiş oyunu sunar. Migration'lar açılışta uygulanır.
```bash
cp .env.example .env          # POSTGRES_PASSWORD, JWT_SECRET (openssl rand -base64 48) ve APP_ORIGIN'i doldur
docker compose up --build     # PostgreSQL 16 + Redis 7 + oyun → http://localhost:8080
docker compose exec app node dist/grant-role.js <kullanıcı-adı> moderator
```
Docker'sız: `npm run build` → `server/dist` + `client/dist`; ardından `node server/dist/seed.js` (migration + katalog) ve `CLIENT_DIST=$PWD/client/dist NODE_ENV=production node server/dist/index.js`.

TLS'i araya giren bir kurumsal vekilin arkasında imaj derlerken vekilin CA'sı imaja gömülmeden verilebilir: `docker build --secret id=extra_ca,src=/yol/ca.crt .`

Production derlemesi kurulabilir bir PWA'dır (manifest + service worker). Service worker yalnızca içerik özetli dosyaları ve çevrimdışı sayfasını önbelleğe alır; API, soketler ve oyun verisi hiçbir zaman önbelleğe alınmaz.

CI: `.github/workflows/ci.yml`; her push/PR'da bağımlılık denetimi, tip kontrolü, testler (Postgres servisiyle), derleme ve Docker imajı.

## Kapalı test sürümü (Render)

Oyunu bir internet adresinde denemek için depoda `render.yaml` hazır:

1. [render.com](https://render.com)'da hesap aç ve GitHub hesabını bağla.
2. **New → Blueprint** → bu depoyu seç → **Apply**. Render veritabanını ve oyunu birlikte kurar (ilk kurulum ~5–10 dk).
3. Kurulum bitince verilen `https://…onrender.com` adresini aç ve hesap oluştur.

Bu sürümde `PLAYTEST_MODE=true`: mağaza **test ödeme sayfası** kullanır, gerçek para çekilmez. Gerçek yayında bu
satır kaldırılır ve Stripe anahtarları eklenir (ikisi birlikte verilirse sunucu başlamaz).
Ücretsiz planda sunucu ~15 dk ziyaretçi olmazsa uyur (ilk açılış ~1 dk sürer) ve ücretsiz veritabanı 30 gün sonra silinir.

## Testler
```bash
npm test                                   # shared kural testleri + API entegrasyon testleri (gerçek Postgres)
npm run typecheck
node e2e/phase1.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # uçtan uca (Playwright)
node e2e/phase2.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # bota karşı tam maç (futbol + basketbol)
node e2e/phase3.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # iki oyuncu: arkadaşlık, davet, PvP, ranked, özel oda
node e2e/phase4.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # üç oyuncu: lig kur/katıl, sezon, fikstür maçı, kupa, sıralama
node e2e/phase5.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # paketler, sandbox Gems ödemesi, Legends, görevler, pazar
node e2e/phase6.e2e.mjs http://localhost:5173 http://localhost:8080 [klasör]  # onay, yasal sayfalar, şikâyet/engel, ban, veri indirme/silme, PWA (2. adres: production, "-" ile atlanır)
npm run sim -w server -- 10000             # denge simülasyonu (maç/eşleşme sayısı)
npm run bench:bots -w server -- 2000       # bot seviyeleri ve insan benzeri oyuncu tiplerine karşı güç ölçümü
```

Yük testleri (production derlemesine, geçici bir veritabanıyla ve yüksek `RATE_LIMIT_PER_MINUTE` ile; hesaplar oluşturur):
```bash
node scripts/loadtest.mjs http://localhost:3101 40 10 50             # okuma uçları: oyuncu, süre (sn), bağlantı
npx tsx scripts/loadtest-matches.ts http://localhost:3101 50 2        # eş zamanlı tam bot maçları: oyuncu, oyuncu başına maç
```

## Proje yapısı
```
packages/shared   Oyun kuralları (istemci + sunucu ortak): nadirlik, dizilişler, OVR formülleri, deste doğrulama
server            Fastify API + Socket.IO, PostgreSQL migration'ları, kart kataloğu seed'i, kimlik doğrulama, eşleştirme
client            React + Vite arayüzü
e2e               Uçtan uca tarayıcı testleri
docs              Mimari ve yol haritası
```

Kurgusal oyuncu havuzunu yeniden üretmek için: `npm run catalog:generate -w server` (deterministik; kart kimlikleri sabit kalır).
