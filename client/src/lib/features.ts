/** Single source of truth for menu sections and their honest implementation status. */
export interface Section {
  id: string;
  title: string;
  subtitle: string;
  path: string;
  icon: string;
  phase: number;
  ready: boolean;
  plan: string[];
}

export const SECTIONS: Section[] = [
  { id: 'football', title: 'Football Arena', subtitle: '5\'e 5 taktik düellolar', path: '/arena/football', icon: 'football', phase: 1, ready: true, plan: [] },
  { id: 'basketball', title: 'Basketball Arena', subtitle: '3\'e 3 sokak basketbolu', path: '/arena/basketball', icon: 'basketball', phase: 1, ready: true, plan: [] },
  { id: 'collection', title: 'My Collection', subtitle: 'Kartların ve desteler', path: '/collection', icon: 'cards', phase: 1, ready: true, plan: [] },
  { id: 'market', title: 'Card Market', subtitle: 'Oyuncular arası kart pazarı', path: '/soon/market', icon: 'market', phase: 5, ready: false,
    plan: ['Yalnızca ücretsiz coin ile alım-satım', 'Fiyat bantları ve işlem ücreti (manipülasyon önleme)', 'Efsane kartlar pazarda işlem görmeyecek'] },
  { id: 'packs', title: 'Packs', subtitle: 'Paket aç, koleksiyonu büyüt', path: '/soon/packs', icon: 'pack', phase: 5, ready: false,
    plan: ['Starter / Basic / Premium / Elite / Special Player / Limited Edition / Legends', 'Her paketin olasılık tablosu açıkça gösterilecek', 'Paket sonuçları sunucuda kriptografik RNG ile belirlenecek, şans garantisi (pity) sayacı'] },
  { id: 'online', title: 'Online Battle', subtitle: 'Quick · Ranked · Friendly · Private', path: '/soon/online', icon: 'versus', phase: 3, ready: false,
    plan: ['Gerçek zamanlı eşleştirme (Socket.IO + Redis)', 'Ranked: MMR tabanlı eşleştirme', 'Özel oda kodu ile arkadaş maçı', 'Şimdilik: Arena ekranından bota karşı maç oynanabilir (Aşama 2 ✓)'] },
  { id: 'leagues', title: 'Leagues', subtitle: 'Kendi ligini kur', path: '/soon/leagues', icon: 'trophy', phase: 4, ready: false,
    plan: ['Lig adı, logo, katılımcı sayısı, davet sistemi', 'Fikstür, puan tablosu, playoff, sezonlar', 'Futbol ve basketbol ligleri ayrı'] },
  { id: 'friends', title: 'Friends', subtitle: 'Arkadaşlar ve davetler', path: '/soon/friends', icon: 'friends', phase: 3, ready: false,
    plan: ['Arkadaşlık isteği gönder / kabul et', 'Çevrimiçi durumu', 'Özel maç daveti'] },
  { id: 'rankings', title: 'Rankings', subtitle: 'Sezon sıralamaları', path: '/soon/rankings', icon: 'chart', phase: 4, ready: false,
    plan: ['Spor bazlı global sıralama', 'Sezon sonu ödülleri', 'Arkadaşlar arası sıralama'] },
  { id: 'profile', title: 'Profile', subtitle: 'Seviye, istatistik, cüzdan', path: '/profile', icon: 'profile', phase: 1, ready: true, plan: [] },
  { id: 'shop', title: 'Shop', subtitle: 'Premium paketler ve Gems', path: '/soon/shop', icon: 'shop', phase: 5, ready: false,
    plan: ['Gems yalnızca gerçek para ile (güvenli ödeme sağlayıcısı)', 'Legends serisi yalnızca ücretli özel paketlerde', 'Fiyat, içerik ve olasılıklar satın almadan önce gösterilir'] },
];
