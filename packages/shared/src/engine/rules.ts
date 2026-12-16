import type { Sport } from '../sports';

export const MATCH_RULES = {
  turns: { football: 12, basketball: 16 } as Record<Sport, number>,
  startMomentum: 3,
  momentumPerTurn: 2,
  maxMomentum: 8,
  maxCardsPerTurn: 2,
  startHand: 4,
  maxHand: 6,
  /** Seconds a player has to submit a move. */
  turnSeconds: 45,
  /** Consecutive missed turns before a forfeit. */
  maxTimeouts: 3,
  /** The last N turns count as "late game" (clutch / fatigue situations). */
  lateGameTurns: 4,
  maxBuff: 20,
  maxDebuff: 15,
} as const;

export interface PlanInfo {
  id: string;
  name: string;
  description: string;
  /** Short hint about what it beats / loses to. Shown to players: the rock-paper-scissors is not hidden. */
  hint: string;
  needsTarget?: boolean;
  points?: number;
}

export const FOOTBALL_ATTACK_PLANS: PlanInfo[] = [
  { id: 'build_up', name: 'Paslaşarak Hücum', description: 'Pas ve teknikle savunmayı aç. Orta saha kontrolü bonus verir.', hint: 'Derin bloğa karşı iyi, önde prese karşı zor.' },
  { id: 'wing', name: 'Kanat Atağı', description: 'Hız ve dripling ile kanattan sız.', hint: 'Önde prese karşı iyi, derin bloğa karşı zor.' },
  { id: 'long_shot', name: 'Uzaktan Şut', description: 'Şut fırsatı bulmak kolay, gol olması zor.', hint: 'Derin bloğun boşluğunu cezalandırır.' },
];
export const FOOTBALL_DEFENSE_PLANS: PlanInfo[] = [
  { id: 'press', name: 'Önde Pres', description: 'Pas yollarını erken kapat.', hint: 'Paslaşarak hücumu bozar, kanatlara açık.' },
  { id: 'block', name: 'Derin Blok', description: 'Kendi alanına çekil, kanatları kapat.', hint: 'Kanat atağını bozar, uzaktan şutlara açık.' },
  { id: 'mark', name: 'Adam Markajı', description: 'Bir rakibi işaretle. Doğru tahmin büyük bonus, yanlış tahmin ceza.', hint: 'Doğru oyuncuyu seçersen her plana karşı etkili.', needsTarget: true },
];
export const BASKETBALL_ATTACK_PLANS: PlanInfo[] = [
  { id: 'three', name: 'Dış Şut', description: 'Yay dışından şut: 2 sayı (3x3 kuralı).', hint: 'Boyalı alan savunmasını cezalandırır.', points: 2 },
  { id: 'mid', name: 'Orta Mesafe', description: 'Yay içi pull-up: 1 sayı, dengeli.', hint: 'Her savunmaya karşı orta risk.', points: 1 },
  { id: 'drive', name: 'Potaya Penetre', description: 'Hız ve top hakimiyetiyle potaya git: 1 sayı.', hint: 'Çevre savunmasına karşı iyi.', points: 1 },
  { id: 'post', name: 'Post Oyunu', description: 'Fizik gücüyle pota altında bitir: 1 sayı.', hint: 'Çevre savunmasına karşı iyi, boyalı alanda zor.', points: 1 },
];
export const BASKETBALL_DEFENSE_PLANS: PlanInfo[] = [
  { id: 'perimeter', name: 'Çevre Savunması', description: 'Şutçulara yakın savun.', hint: 'Dış şutu bozar, potaya açık.' },
  { id: 'paint', name: 'Boyalı Alanı Kapat', description: 'Potayı koru, ribaunda hazır ol.', hint: 'Penetre ve postu bozar, dış şuta açık.' },
  { id: 'balanced', name: 'Dengeli Savunma', description: 'Hiçbir bölgeyi tamamen açma.', hint: 'Güvenli ama hiçbir şeyi tam bozmaz.' },
];

export function attackPlans(sport: Sport) {
  return sport === 'football' ? FOOTBALL_ATTACK_PLANS : BASKETBALL_ATTACK_PLANS;
}
export function defensePlans(sport: Sport) {
  return sport === 'football' ? FOOTBALL_DEFENSE_PLANS : BASKETBALL_DEFENSE_PLANS;
}
