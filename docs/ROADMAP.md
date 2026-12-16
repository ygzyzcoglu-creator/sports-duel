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

## AŞAMA 2 — Maç sistemi
- Deterministik maç motoru (`shared/engine`), tohumlu RNG, tekrar oynatılabilir olay günlüğü
- Futbol 5'e 5: top sahipliği → hücum aksiyonu → savunma cevabı → şut/kurtarış çözümü; diziliş + pozisyon uyumu çarpanları
- Basketbol 3'e 3: possession bazlı; şut tercihi (3P / orta mesafe / pota), savunma eşleşmesi, ribaund
- Momentum enerjisi, Attack/Defense/Poison kart çözümleme, Poison sınırları
- Bota karşı oynanabilir maç (sunucu tarafında çözülen), hamle süresi
- Maç animasyonları + maç sonu istatistik ekranı
- **Denge simülasyonu testi:** 10.000 maçlık Monte Carlo — OVR farkı ↔ kazanma oranı hedefleri

## AŞAMA 3 — Çevrimiçi
- Socket.IO + Redis; refresh token rotasyonu
- Quick / Ranked (MMR, Glicko-2) / Friendly / Private Room (kodla)
- Arkadaşlık istekleri, presence, maç daveti
- Yeniden bağlanma, hamle süresi aşımı, terk cezası, sunucu tarafı hile önleme (niyet doğrulama, hız sınırlama)

## AŞAMA 4 — Rekabet
- Kullanıcı ligleri (isim, logo, kapasite, davet, yönetici, fikstür, puan tablosu, playoff, sezon, ödül)
- Turnuvalar (tek eleme / çift eleme / İsviçre)
- Global ve spor bazlı sıralamalar, sezon sıfırlama

## AŞAMA 5 — Ekonomi
- Paket tanımları + yayımlanan olasılık tabloları + sunucu tarafı (kriptografik RNG) paket açma, pity sayacı
- Coins / Gems, günlük görevler, başarımlar
- Mağaza, Stripe Checkout + webhook (idempotent), mobil IAP makbuz doğrulama
- Legends serisi (lisans tamamlandığında), özel açılış animasyonu
- Kart pazarı (yalnızca coin; vergi/ücret; fiyat bantları — manipülasyon önleme)

## AŞAMA 6 — Yayına hazırlık
- Performans (kod bölme, görsel CDN, sorgu indeksleri), PWA/Capacitor
- Güvenlik denetimi, yük testleri, gözlemlenebilirlik (log/metric/trace)
- CI/CD, Docker imajları, staging ortamı, yasal metinler (KVKK/GDPR, olasılık açıklaması, yaş sınırı)
