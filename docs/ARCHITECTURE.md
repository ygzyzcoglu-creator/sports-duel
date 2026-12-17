# SPORTS DUEL — Oyun Mimarisi

> Durum: **Aşama 1–3 tamamlandı.** Bu belge projenin "yaşayan" mimari kaydıdır; her aşamada güncellenir.

## 1. Teknoloji yığını ve gerekçeleri

| Katman | Seçim | Neden |
|---|---|---|
| Dil | **TypeScript** (her yerde) | Kart kuralları, deste doğrulama ve maç motoru istemci ile sunucu arasında **aynı kodla** paylaşılır. Tip güvenliği, ekonomi/kart sahipliği hatalarını derleme anında yakalar. |
| Monorepo | **npm workspaces** | `packages/shared`, `server`, `client` tek depo; ek araç gerektirmez. |
| Sunucu | **Node 22 + Fastify 5** | Yüksek performanslı, şema doğrulamalı, eklenti ekosistemi (JWT, rate-limit, helmet, CORS). |
| Gerçek zamanlı | **Socket.IO** | Yalnızca sunucu → istemci bildirimleri (bkz. §9); yeniden bağlanma; Redis adapter ile yatay ölçekleme. |
| Veritabanı | **PostgreSQL 16** | İlişkisel bütünlük (kart sahipliği, cüzdan defteri) + JSONB (esnek kart istatistikleri). Transaction'lar paket açma / satın alma için zorunlu. |
| Sorgu katmanı | **`pg` + elle yazılmış SQL migration'lar** | Ek binary indirmesi yok, SQL tam kontrol altında, migration'lar sürümlenir. |
| Önbellek / yayın | **Redis** (isteğe bağlı) | Socket.IO adapter: çok örnekli kurulumda bildirim ve çevrimiçi durumu paylaşımı. Eşleştirme kuyruğu Redis'te değil PostgreSQL'de tutulur (bkz. §9). |
| Doğrulama | **Zod** | Aynı şemalar hem istemci formlarında hem API girişinde kullanılır. |
| Kimlik | **scrypt** (Node yerleşik) parola hash + **JWT** erişim belirteci | Native derleme gerektirmez; scrypt bellek-zor bir KDF'dir. |
| İstemci | **React 18 + Vite** | Hızlı geliştirme, mobil + masaüstü web; ileride Capacitor ile mağaza uygulamasına sarılabilir. |
| Durum yönetimi | **Zustand** | Küçük, basit, oturum ve kullanıcı durumu için yeterli. |
| Testler | **Vitest** (birim + gerçek Postgres entegrasyon), **Playwright** (uçtan uca) | |
| Ödeme | **Stripe** (Aşama 5) — sunucu tarafı webhook doğrulamalı | Kart verisi bizim sunucumuza hiç dokunmaz; mobil mağaza sürümünde Apple/Google IAP makbuz doğrulaması. |

## 2. Üst düzey mimari

```
┌──────────────┐  HTTPS (REST)   ┌──────────────────────────┐     ┌──────────────┐
│  React SPA   │ ──────────────▶ │  Fastify API (stateless) │ ──▶ │ PostgreSQL   │
│  (web/mobil) │ ◀── WebSocket ─▶│  + Socket.IO (bildirim)  │     │ (kalıcı veri)│
└──────────────┘                 │  + Maç motoru (shared)   │ ──▶ │ Redis (ops.) │
                                 └──────────────────────────┘     │ (kuyruk/oda) │
                                          ▲                       └──────────────┘
                                          │ adapter
                                 ┌──────────────────────────┐
                                 │ PlayerDataProvider       │  ← lisanslı veri sağlayıcı
                                 │ (Sample / Lisanslı API)  │    bağlandığında değişir
                                 └──────────────────────────┘
```

**Sunucu otoritesi ilkesi:** İstemci hiçbir zaman "sonuç" göndermez; yalnızca **niyet** gönderir (ör. "bu kartı oyna", "bu paketi aç"). Kart sahipliği, paket sonuçları, maç sonuçları ve bakiyeler yalnızca sunucuda hesaplanır ve yazılır.

### Paylaşılan paket (`packages/shared`)
Saf, yan etkisiz TypeScript:
- `sports.ts` — spor türleri, pozisyonlar
- `rarity.ts` — nadirlik seviyeleri, OVR bantları, yetenek slotları
- `football.ts` / `basketball.ts` — istatistik şemaları, **OVR hesaplama formülleri**, dizilişler
- `tacticCards.ts` — Attack / Defense / Poison kart efekt modeli
- `deckRules.ts` — deste doğrulama (sunucu ve istemci aynı kuralı çalıştırır)
- (Aşama 2) `engine/` — deterministik, tohumlu RNG kullanan maç motoru

## 3. Veritabanı şeması (Aşama 6 itibarıyla)

```
users            (id uuid PK, username UQ, email UQ, password_hash, avatar, level, xp, created_at)
wallets          (user_id PK→users, coins BIGINT ≥0, gems BIGINT ≥0)          -- iki ayrı ekonomi
wallet_ledger    (id, user_id, currency 'coins'|'gems', delta, reason, ref, created_at)  -- denetim izi
card_definitions (id text PK, sport, kind, name, rarity, series, acquisition, data JSONB,
                  data_source, requires_license, active, version, updated_at)
user_cards       (id uuid PK, user_id, card_id→card_definitions, source, acquired_at, locked)
                 -- her kart bir "örnek" (instance): ileride pazar/takas için tekil kimlik
decks            (id uuid PK, user_id, sport, name, formation, lineup JSONB, tactics JSONB,
                  is_active, updated_at)                                       -- spor başına 1 aktif deste
matches          (id uuid PK, sport, mode bot|quick|ranked|friendly|private|league|cup, player1_id, player2_id NULL=bot,
                  bot_level, status, state JSONB -- tam motor durumu (RNG dahil; istemciye asla gönderilmez)
                  turn_deadline, timeouts1, timeouts2, result 'p1'|'p2'|'draw', forfeit,
                  score1, score2, rating_change JSONB, created_at, finished_at)
active_players   (user_id PK, match_id)       -- kullanıcı başına tek çalışan maç (DB seviyesinde zorunlu)
match_rewards    (match_id, user_id, coins, xp, capped, rewardable, level_up)   -- oyuncu başına ödül
refresh_tokens   (id, user_id, family, token_hash UQ, expires_at, revoked_at)   -- yalnızca sha256 saklanır
user_avatars     (user_id PK, mime, data bytea ≤256KB)
friendships      (user_lo, user_hi PK, requester, status pending|accepted)    -- çift başına tek satır
ratings          (user_id, sport PK, rating, rd, volatility, games, wins, losses, draws)  -- Glicko-2
mm_queue         (user_id PK, sport, mode quick|ranked, rating, enqueued_at)
match_invites    (id, from_user, to_user, sport, status, match_id, expires_at, fixture_id NULL)
private_rooms    (code PK [A-Z2-9]{6}, host_id, sport, status, match_id, expires_at)
competitions     (id, kind league|cup, name, sport, emblem JSONB, owner_id, capacity, is_public, join_code UQ,
                  double_round, playoff_size 0|2|4, round_days, archived)
competition_members (competition_id, user_id PK, role owner|admin|member)
competition_invites (id, competition_id, user_id, invited_by, status)          -- tek bekleyen davet
competition_seasons (id, competition_id, number, status registration|regular|playoffs|finished,
                  participants uuid[] -- başlangıçta dondurulur, seribaşı sırası; champion_id, runner_up_id)
                  -- yarışma başına en fazla 1 açık sezon (kısmi UNIQUE index)
fixtures         (id, season_id, stage regular|semi|final|cup, round, slot, home_id, away_id NULL=bay,
                  status scheduled|playing|done|walkover|void, match_id, scores, winner_id, decided_by, deadline)
user_trophies    (id, user_id, kind, title, detail, competition_id, coins)
ranked_seasons   (id serial, name, starts_at, ends_at, status active|closed)  -- tek aktif sezon
ranked_season_results (season_id, user_id, sport PK, rank, display, tier, games, wins, coins)
user_cards.tradable (bool)  -- yalnızca coin paketi / pazar kaynaklı kartlar true
pack_openings    (id, user_id, pack_id, sport, currency, price, cards jsonb, pity_used, created_at)
pack_pity        (user_id, pack_id PK, misses)
purchases        (id, user_id, bundle_id, gems, amount, currency, provider stripe|sandbox, provider_ref UNIQUE, payment_ref,
                  status pending|paid|failed|expired|refunded, gems_clawed, paid_at, refunded_at)
payment_events   (provider, event_id PK, type)          -- webhook idempotency
user_quests      (user_id, quest_id, period_key PK, progress, claimed_at)
user_achievements(user_id, achievement_id PK, coins, claimed_at)
market_listings  (id, seller_id, user_card_id, card_id, price, fee, status active|sold|cancelled|expired, buyer_id, expires_at, closed_at)
                  -- kart başına tek aktif ilan (kısmi unique index)
users +=          role player|moderator|admin, banned_until, ban_reason, failed_logins, locked_until,
                  terms_version, terms_accepted_at, deleted_at                 -- Aşama 6
user_blocks      (blocker_id, blocked_id PK, created_at)
reports          (id, reporter_id, target_id, match_id, reason, detail, status open|actioned|dismissed,
                  resolved_by, resolution)                -- reporter+hedef başına tek açık şikâyet
abuse_flags      (id, user_id, other_id, kind, detail JSONB, reviewed)  -- otomatik sinyaller
moderation_log   (id, moderator_id NULL=CLI, target_id, action, detail JSONB)
matches.unrated_reason                                    -- dereceye işlenmeyen ranked maçın sebebi
schema_migrations(version, applied_at)
```

Paket tanımları veritabanında değil, sürümlenen kodda (`economy.ts`): her değişiklik incelemeden ve testten geçer, yayımlanan olasılıklarla açılış mantığı aynı kaynaktan gelir.

**Kritik kurallar (DB seviyesinde):**
- `wallets.coins/gems` için `CHECK (>= 0)` — eksi bakiye imkânsız.
- Her bakiye değişimi `wallet_ledger`'a aynı transaction içinde yazılır.
- `card_definitions.acquisition = 'paid_only'` olan kartlar (Efsaneler) ücretsiz kaynaklardan **verilemez** — servis katmanı kontrol eder ve test edilir.

## 4. Oyun tasarımı kararları

### 4.1 Futbol 5'e 5 ve dizilişler
İstenen format **1 kaleci + 4 saha oyuncusu** (5 kişi). Ancak önerilen diziliş adları (1-2-2-1, 1-3-1-1, 1-2-1-2) toplamda **6** oyuncu ediyor. 5'e 5 kuralı iki kez açıkça belirtildiği için korunmuş, dizilişler aynı **taktik niyetle** 4 saha oyuncusuna uyarlanmıştır:

| Kod | Ad | Slotlar | Etki (Aşama 2 motoruna girdi) |
|---|---|---|---|
| `1-2-1-1` | Savunma Bloğu | KL, DEF, DEF, OS, FV | Savunma +8%, hücum −5% |
| `1-1-2-1` | Orta Saha Kontrolü | KL, DEF, OS, OS, FV | Top kontrolü/inisiyatif +10% |
| `1-1-1-2` | Çift Forvet | KL, DEF, OS, FV, FV | Gol şansı +8%, savunma −6% |

Dizilişler `shared/football.ts` içinde veri olarak tanımlı; 6 kişilik format istenirse tek dosyadan değiştirilebilir.

### 4.2 Pozisyon uyumu
Her oyuncunun ana pozisyonu + alternatif pozisyonları vardır. Slot uyumu: ana pozisyon %100, alternatif %92, ilgisiz %75, kaleci slotuna kaleci olmayan %40 (ve tersi). Bu çarpan efektif güce uygulanır — "en yüksek OVR'yi diz" yerine doğru yerleşim ödüllendirilir.

### 4.3 Nadirlik ve denge
| Nadirlik | OVR bandı | Yetenek slotu | Not |
|---|---|---|---|
| Common | 55–66 | 0 | |
| Uncommon | 60–70 | 1 (küçük) | |
| Rare | 66–75 | 1 | |
| Epic | 72–81 | 1 | |
| Legendary | 78–87 | 2 | |
| Mythic | 84–91 | 2 (+imza) | |

Bantlar **kasıtlı olarak örtüşür**. Aşama 2 motorunda istatistik avantajı **azalan getiri** eğrisiyle (logistic) sonuca yansıyacak; Attack/Defense/Poison kartları, diziliş ve pozisyon uyumu toplam etkinin ~%50'sini oluşturacak. Hedef: 10 OVR fark ≈ %62–65 kazanma şansı, üst düzey nadir kartlar avantaj sağlar ama garanti etmez. Bu hedef simülasyon testleriyle doğrulanacak.

### 4.4 Taktik kartları
Her kartın: `cost` (Momentum enerjisi), `phase` (attack/defense/any), `target`, `modifiers` (istatistik ± değerleri), `durationTurns`. Poison kartları:
- Destede en fazla **3** adet; aynı kart en fazla **1** kopya
- Etki üst sınırı: tek istatistikte **−15**; süre en fazla **2** tur
- Aynı oyuncuya üst üste binmez (en güçlü olan geçerli)

### 4.5 Deste kuralları (`shared/deckRules.ts`)
- Futbol: 5 oyuncu (diziliş slotları), Basketbol: 3 oyuncu
- Taktik destesi: tam **12** kart; Attack ≤ 6, Defense ≤ 6, Poison ≤ 3; aynı kart ≤ 2 kopya (Poison ≤ 1)
- Kartlar yalnızca kendi sporunda kullanılabilir; sahiplik sunucuda doğrulanır; aynı kart örneği iki slotta kullanılamaz.

## 5. Ekonomi (Aşama 5)
Kurallar tek yerde: `packages/shared/src/economy.ts` (paketler, olasılıklar, Gem paketleri, görevler, başarımlar, pazar kuralları). Sunucu ve istemci aynı tabloyu kullanır; test edilir.

**İki para birimi.** Coins (ücretsiz: maç, görev, sezon, lig/kupa, başarım) ve Gems (yalnızca gerçek para). Ayrı sütunlar (`wallets`, negatif bakiye DB'de imkânsız), her değişiklik aynı işlemde `wallet_ledger`'a yazılır. Birbirine dönüştürülemez.

**Paketler.** Her yuvanın nadirlik ağırlıkları baz puan (toplam 10000). Bir sporda o nadirlikte kart yoksa ağırlık kalanlara orantılı dağıtılır (yayımlanan tablo da bunu gösterir). Açma tek işlemde: cüzdan `FOR UPDATE` → satış penceresi / sınır / bakiye → borç + defter → pity → `crypto.randomInt` → kartlar → `pack_openings` kaydı.

| Paket | Fiyat | Öne çıkan |
|---|---|---|
| Starter | 100 coin, hesap başına 3 | yeni oyuncu takviyesi |
| Basic | 300 coin | %2 Legendary+ |
| Premium | 900 coin / 90 Gems | 1 Rare+ garantili, 30 pakette Legendary+ garantisi |
| Elite | 2400 coin / 240 Gems | Rare+ ve Epic+ garantili, 15 pakette Legendary+ |
| Special Player | 300 Gems | Special serisi, 10 pakette Legendary+ |
| Limited Edition | 350 Gems, 10/hesap, tarih penceresi | Limited serisi |
| Legends | 600 Gems | 1 Legends kartı (Legendary/Mythic), 8 pakette Mythic |

**Legends / Special / Limited yalnızca Gems.** Üç katmanlı koruma: paket tablosu doğrulayıcısı (`validatePacks`), `openPack` içinde Gems dışı para birimi reddi, `paid_only` kartın Gems dışında verilmesine karşı çalışma zamanı kontrolü (+ Legends için DB kısıtı).

**Anti pay-to-win.** Gems ile aynı güç havuzuna daha hızlı erişilir ama: (1) Special/Limited kartları normal nadirlik OVR bantlarında kalır (katalog doğrulayıcı zorlar), Legends Mythic tavanını aşmaz; (2) Gems kartları hesaba bağlıdır, pazara dökülüp ekonomiyi bozamaz; (3) maç sonucu kart gücünden çok taktik karar ağırlıklıdır (Aşama 2 denge testleri); (4) aylık harcama sınırı (3.000 TL, örnek değer).

**Ödeme.** `PaymentProvider` soyutlaması. `StripeProvider`: Checkout Session (kart bilgisi sunucumuza gelmez), webhook HMAC-SHA256 imza + 5 dk zaman toleransı, `payment_events` ile idempotent; Gems yalnızca `paid` olayında verilir, iade olayında geri alınır (bakiye yetmezse kalan kadar, `gems_clawed` kaydı). `SandboxProvider`: yalnızca production dışı, “gerçek para çekilmez” etiketli test sayfası.

**Görevler ve başarımlar.** Maç bitiş kancası (`MatchService.onFinish`) aynı işlemde görev ilerlemesini yazar; terk edilen, teslim olan taraf ve erken teslim maçlar sayılmaz. Günlük görevler kullanıcı+gün özetinden deterministik seçilir (tüm sunucularda aynı). Başarım ölçütleri her istekte sunucuda DB'den hesaplanır; ödül PK ile tek sefer.

**Pazar.** Yalnızca coin, satıcıdan %5 ücret (coin yakımı), nadirliğe göre fiyat bantları (hesaplar arası coin aktarımını sınırlar), en fazla 10 aktif ilan, 72 saat, satış için seviye 3. İlandaki kart kilitlenir (destede/maçta kullanılamaz). Hızlı satış değeri her zaman pazar tabanının altındadır.

## 6. Oyuncu verisi ve lisans
- Şu an **tüm sporcular kurgusaldır** (`data_source='sample'`), kulüpler kurgusaldır, görseller prosedürel SVG yer tutuculardır.
- `PlayerDataProvider` arayüzü (`server/src/providers`) lisanslı bir sağlayıcıya (ör. resmi lig veri ortakları) bağlanmak için hazırdır. Sağlayıcı yokken arayüz "Örnek veri — gerçek değildir" etiketini gösterir; gerçek zamanlı güncelleme yapılıyormuş gibi davranılmaz.
- **Efsaneler serisi**: İstenen gerçek isimler (Pelé, Jordan vb.) **isim/görüntü hakları (NIL) lisansı** gerektirir. Altyapı hazır (`series='legends'`, `requires_license=true`); şimdilik kurgusal yer tutucu efsaneler kullanılıyor. Lisans alındığında yalnızca veri eklenir, kod değişmez.

## 7. Güvenlik
- Parolalar scrypt (N=16384, r=8, p=1, 16 bayt tuz) + `timingSafeEqual`.
- JWT erişim belirteci 15 dk; uzun ömürlü oturum **httpOnly + SameSite=Strict** refresh cookie'si (yalnızca `/api/auth` yoluna gönderilir, sayfa JavaScript'i okuyamaz). Her kullanımda döndürülür; daha önce kullanılmış bir refresh token tekrar gelirse (çalınma işareti) o oturum ailesinin tamamı iptal edilir. Çıkış, aileyi sunucuda iptal eder.
- Maç hamlesi uçlarında kullanıcı başına hız sınırı (40 istek / 10 sn); oda kodu ile katılmada 10 deneme / dk (32⁶ ≈ 1 milyar kod → tahmin edilemez).
- Profil fotoğrafı: istemci 256×256'ya yeniden kodlar (EXIF temizlenir), sunucu boyutu ve **gerçek dosya türünü sihirli baytlardan** doğrular; `nosniff` ile servis eder (SVG/HTML kabul edilmez).
- `@fastify/helmet`, CORS beyaz listesi, `@fastify/rate-limit` (auth uçlarında sıkı).
- Tüm girdiler Zod ile doğrulanır; tüm SQL parametrelidir.
- Kart sahipliği ve deste doğrulama sunucuda; istemci doğrulaması sadece UX içindir.

**Aşama 6 eklemeleri:**
- Her korumalı istekte hesap durumu kontrol edilir (rol/askı/silinme, örnek başına 30 sn önbellek). Askıya alma ve silme o örnekte önbelleği hemen temizler, refresh token'ları iptal eder ve açık soketleri keser; diğer örneklerde en geç 30 sn içinde etkili olur. Moderatör yetkisi her seferinde veritabanından okunur.
- Giriş: 5 hatalı deneme → hesap 15 dk kilitlenir (doğru parola da kabul edilmez); kilit ve askı mesajları kullanıcıya açıkça gösterilir.
- Hız sınırı oturum açmış oyuncuda **hesap başına** (imzası doğrulanmış erişim belirtecinden), anonim isteklerde IP başına. `X-Forwarded-For` yalnızca `TRUST_PROXY_HOPS` kadar vekile güvenilerek okunur.
- Production'da sıkı CSP (`script-src 'self'`, satır içi betik yok, `frame-ancestors 'none'`), HSTS, `nosniff`; içerik özetli dosyalar `immutable`, HTML ve service worker `no-cache`.
- Engelleme: arkadaşlığı bitirir, istek/davet/oda katılımı/pazar alımını engeller, aramada gizler; eşleştirici engelli çiftleri eşleştirmez.
- Hesap silme anonimleştirmedir: kişisel veriler (e-posta, parola özeti, avatar, arkadaşlıklar, engeller, oturumlar, ilanlar) silinir; maç geçmişi rakipler için "deleted_…" adıyla, ödeme ve cüzdan defteri yasal saklama için kalır. Silinen ve askıdaki hesaplar sıralamalarda ve herkese açık profilde görünmez.
- Hile önleme sınırları `SAFETY` sabitinde (`server/src/modules/safety.ts`); aşımlar `abuse_flags`'e yazılır ve moderasyon panelinde görünür. Sinyal tek başına yaptırım değildir.
- Bağımlılık denetimi CI'da; şu an `npm audit` 0 açık.

## 8. Maç motoru (Aşama 2)

Konum: `packages/shared/src/engine` — saf TypeScript, I/O yok; sunucu, testler ve simülasyon aynı kodu çalıştırır.

**Tur akışı:** Her turda bir taraf hücumda (sırayla). İki oyuncu da gizlice plan + en fazla 2 kart seçer → sunucu iki hamle gelince turu çözer → iki tarafın hamlesi ve olaylar açılır, istemci bunları animasyonla oynatır.
- Momentum: başlangıç 3, her tur +2, tavan 8; kartlar momentum harcar. El 4 kart, tur başı +1 çekiş, en fazla 6.
- Hamle süresi 45 sn: süre dolarsa güvenli varsayılan hamle oynanır; 3 kez üst üste → hükmen mağlubiyet.
- Enerji: topu taşıyan oyuncu yorulur (Stamina azaltır), düşük enerji tüm istatistikleri %12'ye kadar düşürür → rotasyon önemli.

**Olasılık modeli:** hücum ve savunma güçleri ilgili istatistiklerin ağırlıklı karışımıdır; istatistikler önce sıkıştırılır (`70 + (v−70)·0.5`, azalan getiri) → yüksek OVR avantaj sağlar ama tek başına garanti değildir. Plan matrisi (taş-kağıt-makas) ve kartlar bu güçleri değiştirir; sonuç `sigmoid` olasılıklarından tohumlu RNG ile çekilir.

**Hile önleme:** istemci yalnızca niyet gönderir (`{turn, plan, keyPlayer, markTarget, cards}`); sunucu kartın elde olduğunu, momentumu, faz/koşulları, hedefleri doğrular; eski tur numarası 409, geçersiz hamle 422. Rakibin eli, destesi, RNG durumu ve bekleyen hamlesi görünümde yer almaz. Satır kilidi (`FOR UPDATE`) eşzamanlı istekleri sıralar.

**Denge simülasyonu** (10.000 maç/eşleşme, Normal bot vs Normal bot, "pay" = galibiyet + beraberlik/2):

| Ortalama OVR | Futbol | Basketbol |
|---|---|---|
| 70 vs 70 | %49.8 | %50.0 |
| 73 vs 70 | %58.1 | %56.6 |
| 75 vs 70 | %58.5 | %63.9 |
| 80 vs 70 | %65.5 | %67.5 |
| 85 vs 70 | %71.7 | %78.5 |

Hedef: güçlü kadro belirgin avantaj sağlasın, ama 15 OVR farkında bile zayıf taraf maçların ~%20-30'unu alabilsin. Taktik kartlarını kullanmak, kullanmamaya karşı ~%60 pay sağlar. Kolay bot Normal'e karşı futbolda %46, basketbolda %40 pay alıyor. Bot seviyeleri ve Zor botun karar mantığı için bkz. §8.1.

**Tasarım değişiklikleri (Aşama 2):** taktik kart değerleri yeni ölçeğe göre ~×1.6 büyütüldü; Poison tavanı −12 → −15; Stamina Drain / Fatigue anında −15 enerji ekler; basketbolda 3x3 puanlaması (yay dışı 2, diğer 1).

### 8.1 Bot seviyeleri

| Seviye | Plan seçimi | Kartlar | Kadro |
|---|---|---|---|
| Kolay | %35 rastgele, kalanı çok yumuşak seçim | Yarı yarıya hiç kart oynamaz | −5 OVR, yalnızca Common kartlar |
| Normal | Rakibin en sık planına karşılık (sıklık modeli) | Güç/maliyet sezgisi | ±0, Common–Uncommon |
| Zor (`engine/botHard.ts`) | Denge stratejisi + rakip modeli | Gerçek etkisine göre hesaplanır | +3 OVR, Common–Rare |

Zor bot yalnızca kendi tarafının bilebileceği bilgiyi kullanır (kendi eli, açık durum, her turdan sonra açıklanan hamleler) ve rastgeleliğini maçın RNG'sinden alır; maç tohumundan tekrar üretilebilir.

1. **Tahmin edilemezlik.** Plan seçimi bir tahmin oyunudur (hücum planı + kilit oyuncu ↔ savunma planı + markaj hedefi). Bot, tüm seçenek çiftlerinin beklenen sayı tablosunu motorun kendi olasılık formülleriyle kurar ve sıfır toplamlı oyunun denge karışımını (regret matching) çözer; bu karışımdan örnekler.
2. **Rakibi öğrenme.** Rakibin bu roldeki geçmiş hamlelerini, birkaç basit oyun tarzı "uzmanı"yla açıklar: dengeli, alışkanlık (en sık plan), kontra (benim en sık hamleme cevap; seçenek ve plan düzeyinde), tekrar, rastgele. Oyuncu seçimi ayrıca öğrenilir (yıldızını ne sıklıkla kullanıyor, kimi markalıyor). Her uzman geçmişi ne kadar iyi tahmin ettiyse (yakın turlar daha ağır) o kadar söz sahibidir. Bot, kanıt ve beklenen kazanç arttıkça bu tahmine karşı **yumuşak** en iyi cevaba kayar: tek bir hamleye kilitlenmez.
3. **Kartlar.** Her uygun oyun (1–2 kart, hedefleriyle) beklenen sayıya etkisiyle değerlendirilir: bu turun olasılıkları, gelecek tura kalan etkiler (indirimli) ve harcanan momentum ile kartın değeri (maç sonuna doğru sıfıra iner). Serbest vuruş, uzaktan şut, ofsayt tuzağı gibi bir kart planı değiştiriyorsa plan ve kart birlikte seçilir.

**Ölçüm** (`npm run bench:bots -w server`; eşit kadrolar, yani yalnızca kararlar farklı; taraflar sırayla değişir; 2 000 maç/satır, oyuncu tiplerinde 1 000):

| Eşleşme | Futbol | Basketbol |
|---|---|---|
| Zor vs Normal | **%55,8** (önce %48,4) | **%57,2** (önce %50,1) |
| Zor vs Kolay | %59,7 | %63,1 |
| Normal vs Kolay | %56,5 | %62,8 |
| Alışkanlık tipine karşı: Normal / Zor | %58,6 / %58,7 | %58,8 / %60,7 |
| Kontra tipine karşı: Normal / Zor | %52,9 / **%59,1** | %43,3 / **%67,7** |
| Kazan-devam/kaybet-değiştir: Normal / Zor | %57,2 / %60,2 | %62,3 / %65,1 |

Oyundaki haliyle (Zor bot +3 OVR, rakip Normal tarzda oynuyor): futbol %59,1 (önce %53,5), basketbol %68,8 (önce %59,4).

Oyuncu tipleri insan benzeri betiklerdir: *alışkanlık* (rol başına favori plan %60), *kontra* (rakibin en sık planına cevap), *kazanınca devam / kaybedince değiştir*. Oyunda Zor bot ayrıca +3 OVR kadro ve Rare'e kadar taktik kartıyla gelir. Karşılaştırma için: rakibin hamlesini önceden bilen (hileli, yalnızca ölçüm için denenen) bir bot Normal'e karşı ~%75 alır. Hilesiz bir botun bunun altında kalması doğaldır; ayrıca oyun bilinçli olarak şans içerir, en iyi karar bile her maçı kazandırmaz. Alışkanlık tipine karşı futbolda fark ölçüm hatası içinde (±1,5 puan).

Maliyet: Zor bot hamle başına ortalama ~3–6 ms CPU (en kötü ~25 ms); Normal bot <0,3 ms.

## 9. Çevrimiçi sistem (Aşama 3)

**İlke:** Oyun eylemleri **yalnızca REST** üzerinden yapılır (doğrulanmış, transaction içinde, satır kilitli). Socket.IO **sadece sunucudan istemciye bildirim** taşır: `match:found`, `match:update` (her oyuncuya kendi görünümü), `invite`, `invite:update`, `friends:changed`, `presence`, `queue:update`. İstemci soket üzerinden hiçbir şey göndermez → saldırı yüzeyi küçük, her istek her sunucu örneğine gidebilir.

**Maç akışı (PvP):** İki oyuncu da hamlesini gizlice gönderir; ilk gönderen "Rakip düşünüyor…" görür. İkinci hamleyle tur çözülür, iki oyuncuya da sonuç itilir. Rakibin hamlesi, eli, destesi ve RNG durumu hiçbir zaman gönderilmez.

**Süre ve terk:** Arka plan zamanlayıcısı (her örnekte saniyede bir, `FOR UPDATE SKIP LOCKED`) süresi dolan turları kimse sayfayı açmasa da çözer: hamle yapmayan tarafa otomatik hamle; üst üste 3 kez → hükmen mağlubiyet; iki taraf da yoksa maç sonuçsuz biter (ödül yok). Bağlantı koparsa maç sunucuda sürer; geri dönen oyuncu kaldığı yerden devam eder (yeniden bağlanınca durum çekilir).

**Eşleştirme:** Kuyruk PostgreSQL tablosunda; eşleştirici her 1,5 sn'de ve her katılımda çalışır. `SKIP LOCKED` sayesinde birden fazla sunucu örneği aynı anda güvenle çalışabilir. Quick: ilk uygun rakip. Ranked: Glicko-2 derece farkı ≤ 150, bekledikçe saniyede +20 genişler (en fazla 700); en yakın derece seçilir. Bot yedeği **yoktur**. Tüm sekmeler kapanınca oyuncu kuyruktan çıkar.

**Derecelendirme:** Glicko-2 (spor başına). Gösterilen derece temkinlidir (`rating − 2·RD + 350`); ilk 5 maç "Yerleştirme" olarak gösterilir. Kademeler: Bronz < 1200 ≤ Gümüş < 1400 ≤ Altın < 1600 ≤ Platin < 1800 ≤ Elmas < 2000 ≤ Şampiyon.

**Ödüller ve kötüye kullanım önlemleri:**

| Mod | Galibiyet | Beraberlik | Mağlubiyet | Derece |
|---|---|---|---|---|
| Bot | 20 / 35 / 50 | %40 | 10 | — |
| Quick | 40 | 16 | 10 | — |
| Ranked | 50 | 20 | 10 | Glicko-2 |
| Dostluk / Özel oda | 0 | 0 | 0 | — (XP yarım) |

- Günlük 12 ödüllü maç sınırı (bot + quick + ranked ortak).
- Teslim olan / süre aşımıyla kaybeden: 0. **4. turdan önce** teslim olunan maçta kazanana da coin verilmez (iki hesabın birbirine coin kasması engellenir).
- Arkadaşlar arası maçlar coin vermez.

**Çok örnekli çalışma:** `REDIS_URL` ayarlanınca Socket.IO Redis adapter'ı devreye girer; bir örnekte tetiklenen bildirim diğer örneğe bağlı oyuncuya ulaşır ve çevrimiçi durumu (`fetchSockets`) tüm örnekleri görür. Bu, iki örnek + Redis ile elle doğrulandı. Kuyruk, maç durumu ve zamanlayıcılar zaten PostgreSQL'de olduğundan ek bir paylaşılan durum yoktur.

## 10. Ligler, kupalar ve sezonlar (Aşama 4)

**Kurallar `shared/competition.ts` içinde saf fonksiyonlar** (round robin, puan tablosu ve eşitlik bozma, playoff eşleşmeleri, eleme ağacı, ödül hesabı) ve birim testli. Sunucu (`competitionService.ts`) yalnızca kalıcı hale getirir.

**Durum makinesi:** `registration → regular → (playoffs) → finished`. Her sonuç (maç, yönetici kararı, otomatik karar, ligden ayrılma) aynı transaction'da sezon satırı kilitlenerek işlenir ve `advance()` çağrılır: normal sezon bitince playoff/final ya da şampiyonluk; kupada tur bitince sonraki tur. Aynı anda biten iki maç sonraki turu iki kez oluşturamaz.

**Fikstür maçı:** Oyuncu "Maçı Başlat" der → rakibe `fixture_id` taşıyan 60 sn'lik maç daveti gider (arkadaş olmak gerekmez). Kabul edilince fikstür kilitlenir, hâlâ `scheduled` ise `league`/`cup` modunda PvP maç açılır; ev sahibi her zaman 1. oyuncudur. Maç bitince `MatchService` kancası sonucu fikstüre yazar; iki taraf da kaybolduysa (sonuçsuz) fikstür yeniden oynanabilir hale gelir. Teslim → hükmen (4. turdan önce teslim "oynanmış maç" sayılmaz).

**Oynanmayan maçlar:** Son tarih geçince yönetici hükmen galibiyet ya da (yalnızca ligde) iptal verebilir. Son tarih + 24 saatte dakikada bir çalışan iş otomatik karar verir: lig maçı iptal (iki tarafa 0-0 mağlubiyet), eleme maçında üst seribaşı tur atlar. Böylece hiçbir sezon takılı kalmaz. Ligden ayrılan / çıkarılan oyuncunun kalan maçları hükmen kaybedilir ve tabloda "(ayrıldı)" görünür.

**Ödül ekonomisi (çiftçiliğe karşı):** Lig/kupa maçları tek tek coin vermez ve dereceyi etkilemez (XP yarım). Sezon sonunda trofe her zaman verilir; coin yalnızca: ≥4 oyuncu, karar maçlarının en az yarısı gerçekten oynanmış, oyuncu son 7 günde en fazla 2 kez lig/kupa coin'i almış. Şampiyon `min(400, 50 + 25·n)`, ikinci yarısı. Oyuncu başına en fazla 5 aktif yönetilen lig.

**Dereceli sezonlar:** 28 gün; ilk istek veya sunucu açılışında otomatik açılır. Bitince (dakikalık iş ya da `npm run season:rollover -w server [-- --force]`): yerleştirmeyi tamamlamış herkes için final tablo `ranked_season_results`'a yazılır; kademe ödülü (Bronz 50 … Şampiyon 500) + ilk 3 bonusu (300/200/100) coin olarak ödenir ve deftere yazılır; ilk 3 ve Şampiyon kademesi trofe alır; dereceler 1500'e doğru yarı yarıya yaklaşır, RD ≥ 200, maç sayaçları sıfırlanır (yeniden yerleştirme). İşlem tek transaction'dır ve aktif sezon satırı kilitlenir; iki örnek aynı anda çalıştırsa bile ikinci kez ödeme yapılmaz.

**Gizlilik:** Herkese açık profilde yalnızca çevrimiçi (insan vs insan) maçlar, dereceler, trofeler ve sezon sonuçları görünür. Bot maçları, cüzdan ve ödüller görünmez; çevrimiçi durumu yalnızca arkadaşlara gösterilir. Özel ligler dışarıdan 404 döner, katılım kodu yalnızca üyelere gösterilir.

## 11. İşletim, performans ve yayın (Aşama 6)

**Dağıtım.** Tek Docker imajı (`Dockerfile`, Node 22, root olmayan kullanıcı, `/api/ready` healthcheck): sunucu API'yi, Socket.IO'yu ve derlenmiş istemciyi (`CLIENT_DIST`) birlikte sunar; böylece çerez, CSP ve CORS tek kaynakta kalır. `docker-compose.yml` yerel/production benzeri yığın kurar (PostgreSQL 16 + Redis 7 + oyun). Migration'lar açılışta, katalog seed'i `dist/seed.js` ile (idempotent). Yatay ölçek: birden fazla örnek + `REDIS_URL`; eşleştirme kuyruğu PostgreSQL'de olduğu için örnekler arası tutarlıdır.

**Derleme.** Sunucu `tsup` ile paketlenir (paylaşılan paket içine gömülür, npm bağımlılıkları dışarıda); her CLI'nin kendi giriş dosyası vardır (`dist/index.js`, `migrate.js`, `seed.js`, `grant-role.js`, `season-rollover.js`). İstemci rota bazlı bölünür: giriş ekranı için ≈ 250 kB JS (gzip ≈ 83 kB: React 60, Socket.IO 13, uygulama 9 kB); diğer sayfalar ilk ziyarette yüklenir.

**PWA.** `manifest.webmanifest` + ikonlar (maskable dahil) + `sw.js`. Service worker yalnızca `/assets/*` (içerik özetli) ve `/icons/*` dosyalarını önbellekten verir, sayfaları ağdan ister ve ağ yoksa çevrimdışı sayfasını gösterir. `/api` ve `/socket.io` hiçbir zaman önbelleğe alınmaz: kart, cüzdan ve maç verisi daima sunucudan gelir.

**Gözlemlenebilirlik.** JSON loglar (pino) her istekte `reqId` taşır; yük dengeleyiciden gelen `x-request-id` korunur ve yanıtta döner. `/api/metrics` (Prometheus metin formatı, `METRICS_TOKEN` ile): rota/durum bazlı istek sayısı ve süre histogramı, iş sayaçları (`user_registered`, `login_failed`, `pack_opened:*`, `payment_paid/refunded`, `market_sale`, `match_finished:*`), kuyruk uzunluğu, aktif maç, bağlı soket, DB havuzu ve süreç metrikleri. Dağıtık izleme (trace) henüz yok.

**Yük testi** (4 çekirdekli geliştirme makinesi, tek Node süreci, yerel PostgreSQL, production derlemesi):

| Uç | İstek/sn | p50 | p99 |
|---|---|---|---|
| `GET /api/profile` | ≈ 3 400 | 12 ms | 36 ms |
| `GET /api/collection` | ≈ 4 550 | 11 ms | 15 ms |
| `GET /api/rankings` | ≈ 3 230 | 14 ms | 26 ms |
| `GET /api/market` | ≈ 3 760 | 13 ms | 19 ms |
| `GET /api/packs` | ≈ 4 450 (önbellek öncesi 1 490) | 11 ms | 14 ms |
| `GET /api/cards` (tüm katalog) | ≈ 2 460 (önbellek öncesi 1 190) | 19 ms | 39 ms |

Oyun döngüsü: 50 eş zamanlı oyuncu × 2 tam bot maçı (1 414 hamle) 2,3 sn'de; saniyede ≈ 620 hamle, hamle başına p50 50 ms, p95 83 ms, p99 132 ms (her hamle kilitli transaction + motor adımı + yazma). Ölçümler küçük veriyle yapıldı; gerçek kapasite planı için staging'de üretim büyüklüğünde veriyle tekrarlanmalı.

**CI.** `.github/workflows/ci.yml`: `npm ci` → `npm audit --omit=dev` → tip kontrolü → testler (PostgreSQL servis konteyneriyle) → derleme → Docker imajı. Uçtan uca testler şimdilik elle (`e2e/`), çünkü çalışan geliştirme sunucuları ve tarayıcı gerektirir.
