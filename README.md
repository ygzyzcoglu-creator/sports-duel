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

Ödeme (Aşama 5): `APP_ORIGIN` (ödeme dönüş adresleri için istemci adresi), `STRIPE_SECRET_KEY` ve `STRIPE_WEBHOOK_SECRET` (ikisi de verilirse gerçek Stripe Checkout kullanılır; webhook adresi `POST /api/payments/stripe/webhook`, dinlenecek olaylar: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`), `PAYMENTS_SANDBOX` (geliştirmede varsayılan açık; `false` ile kapatılır; production'da hiçbir koşulda açılmaz). Anahtar yoksa ve sandbox kapalıysa mağaza “ödeme yapılandırılmadı” der ve Gems satılmaz.

Katalog güncellendiğinde (ör. yeni Special/Limited kartları) `npm run db:seed -w server` çalıştır.

Dereceli sezon 28 gün sürer ve sunucu tarafından otomatik devredilir; elle kapatmak için: `npm run season:rollover -w server -- --force`.

Çevrimiçi modları denemek için iki ayrı tarayıcı (ya da bir gizli pencere) açıp iki hesapla giriş yap.

## Testler
```bash
npm test                                   # shared kural testleri + API entegrasyon testleri (gerçek Postgres)
npm run typecheck
node e2e/phase1.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # uçtan uca (Playwright)
node e2e/phase2.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # bota karşı tam maç (futbol + basketbol)
node e2e/phase3.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # iki oyuncu: arkadaşlık, davet, PvP, ranked, özel oda
node e2e/phase4.e2e.mjs http://localhost:5173 [ekran-görüntüsü-klasörü]   # üç oyuncu: lig kur/katıl, sezon, fikstür maçı, kupa, sıralama
npm run sim -w server -- 10000             # denge simülasyonu (maç/eşleşme sayısı)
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
