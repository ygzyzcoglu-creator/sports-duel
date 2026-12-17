# SPORTS DUEL — Geliştirme Yol Haritası

Durum işaretleri: ✅ bitti · 🟡 kısmi · ⬜ yapılmadı

## AŞAMA 1 — Temel, arayüz, koleksiyon ✅
- ✅ Monorepo + paylaşılan kural paketi + PostgreSQL şeması ve migration'lar
- ✅ Kurgusal kart kataloğu (futbol + basketbol oyuncuları, 41 taktik kartı, yer tutucu Efsaneler)
- ✅ Hesap oluşturma / giriş (scrypt + JWT) — *Aşama 3'ün bir parçası öne alındı, çünkü koleksiyonun sunucuda bir sahibi olmalı*
- ✅ Kayıtta sunucu tarafında başlangıç destesi + başlangıç coin'i (transaction içinde)
- ✅ Ana menü (11 bölüm), Futbol / Basketbol arena seçimi
- ✅ Koleksiyon ekranı (filtre, arama, sahip olunmayanları gösterme, kart detayı)
- ✅ Kart tasarımı: nadirliğe göre çerçeve, parıltı, holografik efekt
- ✅ Deste kurucu (diziliş saha görünümü, basketbol 3 slot, taktik kart limitleri, sunucu doğrulaması)
- ✅ Profil (seviye, cüzdan, koleksiyon özeti)
- ⬜ Arkadaşlar, Lig, Sıralama, Pazar, Paketler, Mağaza → menüde **kilitli** ve hangi aşamada geleceği yazılı

## AŞAMA 2 — Maç sistemi ✅ (bota karşı)
- ✅ Deterministik maç motoru (`shared/engine`): tohumlu RNG (sunucuda saklanır, istemciye gitmez), tur günlüğü, aynı tohum + aynı hamleler = aynı maç
- ✅ Futbol 5'e 5: 12 tur (devre arası enerji yenileme), hücum planı (Paslaşarak / Kanat / Uzaktan) ↔ savunma planı (Pres / Derin Blok / Adam Markajı) taş-kağıt-makas matrisi; diziliş, pozisyon uyumu, enerji, kaleci istatistikleri
- ✅ Basketbol 3'e 3: 16 tur (+uzatma), şut tercihi (Dış 2 sayı / Orta / Penetre / Post — 3x3 puanlaması), savunma (Çevre / Boyalı alan / Dengeli), top çalma, ribaund
- ✅ Momentum enerjisi; Attack / Defense / Poison kart çözümleme; Poison: −15 tavanı, üst üste binmez, en fazla 2 tur; buff tavanı +20; özel kart etkileri (ofsayt tuzağı, faul → serbest vuruş, kontra/ribaund koşulları, son dakika kartları…)
- ✅ Eşzamanlı gizli hamle: iki taraf da gönderince tur çözülür, sonra iki tarafın planı + kartları açılır
- ✅ Bota karşı maç (Kolay / Normal / Zor), sunucu tarafında çözülür; 45 sn hamle süresi (süre dolunca otomatik hamle, 3 kez üst üste → hükmen), teslim olma
- ✅ Maç animasyonları (plan VS ekranı, kart oynama, GOL/SAYI/KURTARIŞ/BLOK banner'ları), maç sonu istatistik ekranı + MVP, profil maç geçmişi
- ✅ Ödüller (sunucu): galibiyet 20/35/50 coin (zorluğa göre), günlük 12 ödüllü maç sınırı, XP + seviye
- ✅ **Denge simülasyonu** (`npm run sim -w server -- 10000`), sonuçlar `ARCHITECTURE.md §8`
- 🟡 Bot zorlukları arasındaki fark küçük (Zor ≈ Normal); daha akıllı "Zor" bot sonraki iterasyon
- ⬜ Gerçek oyuncuya karşı maç → Aşama 3 (motor buna hazır: iki taraf da insan olabilir)

## AŞAMA 3 — Çevrimiçi ✅
- ✅ Socket.IO (yalnızca sunucu→istemci bildirim), isteğe bağlı Redis adapter (iki örnekle doğrulandı)
- ✅ 15 dk erişim belirteci + httpOnly refresh cookie, rotasyon ve yeniden kullanım tespiti, sunucu tarafı çıkış
- ✅ Quick Match ve Ranked Match (PostgreSQL kuyruğu, derece aralığı bekledikçe genişler; Glicko-2, 5 maçlık yerleştirme)
- ✅ Arkadaşlık: arama, istek / kabul / reddet / çıkar, canlı çevrimiçi durumu ve "maçta" durumu
- ✅ Dostluk maçı daveti (60 sn, yalnızca çevrimiçi arkadaşlara), her ekranda açılan davet bildirimi
- ✅ Private Room (6 karakterlik kod, 15 dk geçerli)
- ✅ İnsan vs insan maç: gizli eşzamanlı hamle, rakip durumu, tur zamanlayıcısı sunucuda (sayfa kapalı olsa bile), yeniden bağlanma, terk = hükmen
- ✅ Profil fotoğrafı yükleme, derece kartları, PvP maç geçmişi; oyuncu başına tek aktif maç DB seviyesinde
- ✅ Kötüye kullanım önlemleri: dostluk maçları coin vermez, erken teslimde kazanana coin yok, hamle uçlarında kullanıcı başına hız sınırı
- ✅ Başka oyuncunun herkese açık profil sayfası (Aşama 4'te eklendi)
- ⬜ Maç içi sohbet / emote (moderasyon gerektirdiği için bilinçli olarak eklenmedi)
- ⬜ Engelleme / şikâyet sistemi (Aşama 6 güvenlik paketi)

## AŞAMA 4 — Rekabet ✅
- ✅ Kullanıcı ligleri: isim, hazır parçalardan logo (şekil + simge + 2 renk; yükleme yok → lisanssız logo riski yok), kapasite 4–16, herkese açık / davetli, katılım kodu
- ✅ Davet sistemi (herhangi bir oyuncuya, arkadaş listesinden tek tıkla), kurucu / yönetici / üye rolleri, üye çıkarma, yönetici atama
- ✅ Fikstür (tek / çift devre, round robin), tur son tarihleri, puan tablosu (3-1-0, averaj, ikili maç), form
- ✅ Playoff (ilk 2 → final, ilk 4 → yarı final + final), sezon sistemi (yeni sezon, geçmiş şampiyonlar)
- ✅ Kupa (tek eleme): reytinge göre seribaşı, üst seribaşlarına bay, beraberlikte pozisyon üstünlüğü → seribaşı
- ✅ Fikstür maçı = gerçek PvP maç: "Maçı Başlat" → rakibe davet → sonuç fikstüre otomatik işlenir
- ✅ Oynanmayan maçlar: son tarihten sonra yönetici kararı; +24 saat sonra otomatik (ligde iki tarafa mağlubiyet, elemede üst seribaşı)
- ✅ Şampiyonluk ödülleri: trofe + coin (≥4 oyuncu, maçların ≥%50'si gerçekten oynanmış, oyuncu başına haftada en fazla 2)
- ✅ Dereceli sezonlar (28 gün): sezon sonu kademe ödülü + ilk 3 bonusu + trofe, yumuşak sıfırlama, geçmiş sezon podyumları
- ✅ Sıralama tablosu (spor bazlı, genel / arkadaşlar), herkese açık oyuncu profili (trofeler, sezonlar, son çevrimiçi maçlar)
- ⬜ Büyük herkese açık turnuvalar (otomatik kayıt, çok turlu takvim, giriş ücreti/ödül havuzu) — altyapı hazır; ekonomi Aşama 5 ile birlikte
- ⬜ Çift eleme / İsviçre sistemi turnuva formatları
- ⬜ Lig içi duyuru / sohbet (moderasyon gerektirir)

## AŞAMA 5 — Ekonomi ✅
- ✅ 7 paket (Starter, Basic, Premium, Elite, Special Player, Limited Edition, Legends); yuva bazlı olasılık tabloları `/api/packs` ve arayüzde yayımlanır
- ✅ Sunucuda kriptografik RNG (`crypto.randomInt`) ile tek işlemde paket açma; pity (şans garantisi) sayacı; hesap/sezon sınırı ve satış penceresi
- ✅ Coins / Gems ayrımı: Gems yalnızca gerçek para; Gems ile açılan kartlar hesaba bağlı (pazara çıkmaz)
- ✅ Günlük görevler (kullanıcıya özgü 3 görev), sezon görevleri, 12 başarım — ilerleme sunucuda maç sonucundan hesaplanır
- ✅ Mağaza: Stripe Checkout + imzalı webhook (idempotent, iade = Gems geri alımı), aylık harcama sınırı; geliştirme için açıkça etiketli sandbox sağlayıcı (production'da kapalı)
- ✅ Legends serisi (kurgusal arketipler, lisans tamamlanana dek) + özel altın açılış animasyonu; Special ve Limited serileri
- ✅ Kart pazarı: yalnızca coin, %5 ücret, fiyat bantları, ilan sınırı, seviye şartı; hızlı satış (pazar tabanının altında sabit değer)
- ⏳ Mobil IAP makbuz doğrulama (App Store / Google Play) — mobil uygulama paketlenince
- ⏳ Gerçek Stripe hesabıyla canlı ödeme testi (anahtar ve api.stripe.com erişimi gerekiyor)
- ⏳ Turnuva giriş ücreti / ödül havuzu (Aşama 4'ten devreden)

## AŞAMA 6 — Yayına hazırlık ✅ (altyapı hazır; ticari yayın için açık işler aşağıda)
- [x] Güvenlik: oturum açarken hesap kilitleme (5 hatalı deneme → 15 dk), askıya alma/silme anında devreye girer (erişim belirteci, refresh cookie, soket)
- [x] Moderasyon: engelleme, şikâyet (günde 10), moderatör paneli (uyar / 7 gün / kalıcı), yetki yalnızca CLI ile, işlem günlüğü
- [x] Hile önleme: aynı ranked çifti günde en fazla 3 dereceli maç (eşleştirici bu çifti ayrıca kaçınır), erken teslimde yalnızca teslim olanın derecesi değişir, aynı satıcıdan günde 5 pazar alımı, otomatik sinyaller
- [x] KVKK/GDPR: kayıtta yaş (13+) ve koşul onayı (sürümüyle saklanır), verilerimi indir (JSON), hesap silme (anonimleştirme; satın alma/defter kayıtları yasal saklama için kalır)
- [x] Yasal metinler: Kullanım Koşulları, Gizlilik/KVKK, Topluluk Kuralları, olasılık açıklaması (paket tanımlarından otomatik üretilir) — **TASLAK, hukuk incelemesi gerekli**
- [x] Performans: rota bazlı kod bölme (ilk JS ≈ 426 → 250 kB, gzip ≈ 83 kB), zod istemci paketinden çıktı, yalnızca Latin font alt kümeleri, katalog yanıtı tek sefer serileştirilir + ETag, olasılık tabloları önbellekte
- [x] Hız sınırı oturum açmış oyuncuda hesap başına (aynı NAT arkasındaki oyuncular birbirini engellemez); vekil güveni açık ayar
- [x] Gözlemlenebilirlik: `/api/health`, `/api/ready`, Prometheus `/api/metrics` (token ile), `x-request-id`, iş sayaçları (kayıt, paket, ödeme, pazar, maç)
- [x] PWA: manifest, ikonlar, service worker (yalnızca statik dosyalar + çevrimdışı sayfası)
- [x] Docker imajı (çok aşamalı, root olmayan kullanıcı, healthcheck), docker-compose (Postgres + Redis + oyun), GitHub Actions CI
- [x] Yük testi betikleri ve ölçümler (ARCHITECTURE §11)
- [ ] Gerçek Stripe hesabıyla uçtan uca ödeme testi; App Store / Google Play uygulama içi satın alma
- [ ] Capacitor ile mağaza uygulamaları (PWA hazır)
- [ ] Staging ortamı, alan adı + TLS, görsel CDN, yedekleme/geri yükleme provası, log/metrik panoları ve alarm kuralları
- [ ] Yasal metinlerin hukukçu tarafından son hali; mesafeli satış sözleşmesi, ön bilgilendirme formu, VERBİS kaydı gerekiyorsa
- [ ] Dağıtık izleme (trace) — şimdilik istek kimliği ile log korelasyonu var
- [x] Zor bot: denge stratejisi + rakip modeli + kart değerlendirmesi (ARCHITECTURE §8.1)
- [ ] Önceki aşamalardan: Legends lisanslı değil (kurgusal)
