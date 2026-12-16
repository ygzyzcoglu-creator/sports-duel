import type { Rarity, Sport, TacticCard, TacticCardData, TacticKind } from '@sports-duel/shared';

type Def = [id: string, name: string, rarity: Rarity, data: TacticCardData];

const t = (sport: Sport, kind: TacticKind, defs: Def[]): TacticCard[] =>
  defs.map(([id, name, rarity, data]) => ({
    id: `${sport === 'football' ? 'fb' : 'bb'}-${kind.slice(0, 3)}-${id}`,
    sport, kind, name, rarity, series: 'base', acquisition: 'standard', dataSource: 'sample', requiresLicense: false, data,
  }));

/* Effects are deliberately modest; the Aşama 2 engine applies them with diminishing returns. */

export const FOOTBALL_TACTICS: TacticCard[] = [
  ...t('football', 'attack', [
    ['shot-power', 'Şut Gücü', 'common', { description: 'Seçilen oyuncu bu atakta +10 Shooting.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { shooting: 10 }, durationTurns: 1 }],
    ['long-shot', 'Uzaktan Şut', 'uncommon', { description: 'Ceza sahası dışından şut hakkı; +6 Shooting, +5 Technique.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { shooting: 6, technique: 5 }, durationTurns: 1, effect: 'long_range_shot' }],
    ['counter', 'Kontra Atak', 'common', { description: 'Top kazanıldıktan hemen sonra oynanır; takıma +8 Speed.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { speed: 8 }, durationTurns: 1, effect: 'requires_turnover' }],
    ['fast-break', 'Hızlı Hücum', 'uncommon', { description: 'Takıma +6 Speed, +3 Attack; rakibin bu turdaki Defense kartlarının etkisi yarıya iner.', cost: 2, phase: 'attack', target: 'own_team', modifiers: { speed: 6, attack: 3 }, durationTurns: 1, effect: 'tax_defense_card' }],
    ['one-two', 'Duvar Pası', 'common', { description: 'İki oyuncu arasında pas: +8 Passing, +3 Technique.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { passing: 8, technique: 3 }, durationTurns: 1 }],
    ['through-ball', 'Ara Pas', 'common', { description: 'Savunma arkasına pas: +10 Passing; forvete +3 Speed.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { passing: 10 }, durationTurns: 1, effect: 'boost_forward_speed' }],
    ['finisher', 'Bitiricilik', 'rare', { description: 'Forvetin şutu kurtarışa karşı +13 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { shooting: 13 }, durationTurns: 1 }],
    ['header', 'Hava Topu', 'uncommon', { description: 'Orta + kafa vuruşu: +8 Physical, +5 Shooting.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { physical: 8, shooting: 5 }, durationTurns: 1 }],
    ['free-kick', 'Serbest Vuruş', 'rare', { description: 'Faul sonrası duran top: +11 Technique, +6 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { technique: 11, shooting: 6 }, durationTurns: 1, effect: 'set_piece' }],
  ]),
  ...t('football', 'defense', [
    ['wall', 'Duvar Savunması', 'uncommon', { description: 'Serbest vuruş ve uzaktan şutlara karşı takıma +8 Defense.', cost: 2, phase: 'defense', target: 'own_team', modifiers: { defense: 8 }, durationTurns: 1 }],
    ['slide-tackle', 'Kayarak Müdahale', 'common', { description: 'Seçilen savunmacı +10 Defense; başarısız olursa faul riski.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 10 }, durationTurns: 1, effect: 'foul_risk' }],
    ['man-mark', 'Adam Markajı', 'common', { description: 'Bir rakibi 2 tur boyunca markaja al: savunmacıya +6 Defense.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 6 }, durationTurns: 2 }],
    ['offside-trap', 'Ofsayt Tuzağı', 'rare', { description: 'Ara pas ve kontra ataklara karşı: başarılıysa atak iptal.', cost: 3, phase: 'defense', target: 'opponent_team', modifiers: { speed: -6 }, durationTurns: 1, effect: 'cancel_through_ball' }],
    ['gk-reflex', 'Kaleci Refleksi', 'uncommon', { description: 'Kaleciye +11 Reflex, +5 Diving.', cost: 2, phase: 'defense', target: 'own_player', modifiers: { reflex: 11, diving: 5 }, durationTurns: 1 }],
    ['zonal', 'Alan Savunması', 'common', { description: 'Takıma 2 tur boyunca +5 Defense.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { defense: 5 }, durationTurns: 2 }],
  ]),
  ...t('football', 'poison', [
    ['stamina-drain', 'Stamina Drain', 'common', { description: 'Rakip oyuncu anında −15 enerji ve −12 Stamina (2 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { stamina: -12 }, durationTurns: 2, effect: 'energy_drain' }],
    ['slow-motion', 'Slow Motion', 'uncommon', { description: 'Rakip oyuncu −10 Speed (1 tur).', cost: 2, phase: 'any', target: 'opponent_player', modifiers: { speed: -10 }, durationTurns: 1 }],
    ['weak-foot', 'Weak Foot', 'rare', { description: 'Rakip oyuncu −9 Shooting, −6 Technique (1 tur).', cost: 3, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -9, technique: -6 }, durationTurns: 1 }],
    ['pressure', 'Pressure', 'common', { description: 'Rakip takım −4 Passing (1 tur).', cost: 1, phase: 'any', target: 'opponent_team', modifiers: { passing: -4 }, durationTurns: 1 }],
    ['accuracy-down', 'Accuracy Down', 'uncommon', { description: 'Rakip oyuncu −10 Shooting (1 tur).', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -10 }, durationTurns: 1 }],
  ]),
];

export const BASKETBALL_TACTICS: TacticCard[] = [
  ...t('basketball', 'attack', [
    ['three-specialist', 'Three Point Specialist', 'uncommon', { description: 'Seçilen oyuncu +11 Three Point.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { threePoint: 11 }, durationTurns: 1 }],
    ['slam-dunk', 'Slam Dunk', 'common', { description: 'Potaya hücum: +10 Finishing, +3 Physical.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { finishing: 10, physical: 3 }, durationTurns: 1 }],
    ['fast-break', 'Fast Break', 'common', { description: 'Savunma ribaundundan sonra takıma +8 Speed.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { speed: 8 }, durationTurns: 1, effect: 'requires_def_rebound' }],
    ['clutch-shot', 'Clutch Shot', 'rare', { description: 'Son periyotta +13 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { shooting: 13 }, durationTurns: 1, effect: 'late_game_only' }],
    ['fadeaway', 'Fadeaway', 'uncommon', { description: 'Orta mesafe: +10 Mid Range; blok riskini azaltır.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { midRange: 10 }, durationTurns: 1, effect: 'block_resist' }],
    ['alley-oop', 'Alley Oop', 'rare', { description: 'İki oyuncu kombinasyonu: pasör +6 Passing, smaçör +10 Finishing.', cost: 3, phase: 'attack', target: 'own_team', modifiers: { passing: 6, finishing: 10 }, durationTurns: 1, effect: 'combo_two_players' }],
    ['pick-and-roll', 'Pick and Roll', 'common', { description: 'Perdeleme: +6 Passing, +5 Finishing.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { passing: 6, finishing: 5 }, durationTurns: 1 }],
    ['step-back', 'Step Back', 'uncommon', { description: 'Bire birde alan aç: +6 Ball Handling, +6 Three Point.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { ballHandling: 6, threePoint: 6 }, durationTurns: 1 }],
    ['ankle-breaker', 'Ankle Breaker', 'common', { description: 'Savunmacıyı geç: +10 Ball Handling.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { ballHandling: 10 }, durationTurns: 1 }],
  ]),
  ...t('basketball', 'defense', [
    ['block', 'Block', 'common', { description: 'Pota altı şuta karşı +10 Defense.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 10 }, durationTurns: 1 }],
    ['steal', 'Steal', 'uncommon', { description: 'Top çalma denemesi: +8 Speed, +5 Defense; başarılıysa top kazanılır.', cost: 2, phase: 'defense', target: 'own_player', modifiers: { speed: 8, defense: 5 }, durationTurns: 1, effect: 'turnover_chance' }],
    ['lockdown', 'Lockdown Defense', 'rare', { description: 'Bir rakibi 2 tur kilitle: savunmacıya +10 Defense.', cost: 3, phase: 'defense', target: 'own_player', modifiers: { defense: 10 }, durationTurns: 2 }],
    ['wall', 'Defensive Wall', 'common', { description: 'Takıma 2 tur boyunca +5 Defense.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { defense: 5 }, durationTurns: 2 }],
    ['rebound-control', 'Rebound Control', 'common', { description: 'Takıma +10 Rebounding.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { rebounding: 10 }, durationTurns: 1 }],
    ['double-team', 'Double Team', 'uncommon', { description: 'Rakip yıldıza çift savunma; ancak bir oyuncu boş kalır.', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -8, ballHandling: -6 }, durationTurns: 1, effect: 'leave_open_man' }],
    ['shot-contest', 'Shot Contest', 'common', { description: 'Rakip şutçuya hızlı kapanış: rakip −6 Shooting.', cost: 1, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -6 }, durationTurns: 1 }],
  ]),
  ...t('basketball', 'poison', [
    ['fatigue', 'Fatigue', 'common', { description: 'Rakip oyuncu anında −15 enerji ve −12 Stamina (2 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { stamina: -12 }, durationTurns: 2, effect: 'energy_drain' }],
    ['cold-hands', 'Cold Hands', 'uncommon', { description: 'Rakip oyuncu −9 Shooting, −6 Three Point (1 tur).', cost: 2, phase: 'any', target: 'opponent_player', modifiers: { shooting: -9, threePoint: -6 }, durationTurns: 1 }],
    ['slow-reaction', 'Slow Reaction', 'common', { description: 'Rakip oyuncu −9 Speed (1 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { speed: -9 }, durationTurns: 1 }],
    ['accuracy-down', 'Accuracy Down', 'uncommon', { description: 'Rakip oyuncu −10 Shooting (1 tur).', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -10 }, durationTurns: 1 }],
    ['pressure-trap', 'Pressure Trap', 'rare', { description: 'Rakip takım −6 Ball Handling, −4 Passing (1 tur).', cost: 3, phase: 'defense', target: 'opponent_team', modifiers: { ballHandling: -6, passing: -4 }, durationTurns: 1 }],
  ]),
];

export const ALL_TACTICS = [...FOOTBALL_TACTICS, ...BASKETBALL_TACTICS];

/** Starter grant: copies per tactic card id. Enough to build exactly one valid deck per sport. */
export const STARTER_TACTICS: Record<string, number> = {
  'fb-att-shot-power': 2, 'fb-att-counter': 2, 'fb-att-one-two': 1, 'fb-att-through-ball': 1,
  'fb-def-slide-tackle': 2, 'fb-def-man-mark': 2, 'fb-def-zonal': 2,
  'fb-poi-stamina-drain': 1, 'fb-poi-pressure': 1,
  'bb-att-slam-dunk': 2, 'bb-att-fast-break': 2, 'bb-att-pick-and-roll': 1, 'bb-att-ankle-breaker': 1,
  'bb-def-block': 2, 'bb-def-wall': 1, 'bb-def-rebound-control': 1, 'bb-def-shot-contest': 1,
  'bb-poi-fatigue': 1, 'bb-poi-slow-reaction': 1,
};
