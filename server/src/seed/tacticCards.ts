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
    ['shot-power', 'Şut Gücü', 'common', { description: 'Seçilen oyuncu bu atakta +6 Shooting.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { shooting: 6 }, durationTurns: 1 }],
    ['long-shot', 'Uzaktan Şut', 'uncommon', { description: 'Ceza sahası dışından şut hakkı; +4 Shooting, +3 Technique.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { shooting: 4, technique: 3 }, durationTurns: 1, effect: 'long_range_shot' }],
    ['counter', 'Kontra Atak', 'common', { description: 'Top kazanıldıktan hemen sonra oynanır; takıma +5 Speed.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { speed: 5 }, durationTurns: 1, effect: 'requires_turnover' }],
    ['fast-break', 'Hızlı Hücum', 'uncommon', { description: 'Takıma +4 Speed, +2 Attack; rakibin savunma kartı maliyeti +1.', cost: 2, phase: 'attack', target: 'own_team', modifiers: { speed: 4, attack: 2 }, durationTurns: 1, effect: 'tax_defense_card' }],
    ['one-two', 'Duvar Pası', 'common', { description: 'İki oyuncu arasında pas: +5 Passing, +2 Technique.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { passing: 5, technique: 2 }, durationTurns: 1 }],
    ['through-ball', 'Ara Pas', 'common', { description: 'Savunma arkasına pas: +6 Passing; forvete +2 Speed.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { passing: 6 }, durationTurns: 1, effect: 'boost_forward_speed' }],
    ['finisher', 'Bitiricilik', 'rare', { description: 'Forvetin şutu kurtarışa karşı +8 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { shooting: 8 }, durationTurns: 1 }],
    ['header', 'Hava Topu', 'uncommon', { description: 'Orta + kafa vuruşu: +5 Physical, +3 Shooting.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { physical: 5, shooting: 3 }, durationTurns: 1 }],
    ['free-kick', 'Serbest Vuruş', 'rare', { description: 'Faul sonrası duran top: +7 Technique, +4 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { technique: 7, shooting: 4 }, durationTurns: 1, effect: 'set_piece' }],
  ]),
  ...t('football', 'defense', [
    ['wall', 'Duvar Savunması', 'uncommon', { description: 'Serbest vuruş ve uzaktan şutlara karşı takıma +5 Defense.', cost: 2, phase: 'defense', target: 'own_team', modifiers: { defense: 5 }, durationTurns: 1 }],
    ['slide-tackle', 'Kayarak Müdahale', 'common', { description: 'Seçilen savunmacı +6 Defense; başarısız olursa faul riski.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 6 }, durationTurns: 1, effect: 'foul_risk' }],
    ['man-mark', 'Adam Markajı', 'common', { description: 'Bir rakibi 2 tur boyunca markaja al: savunmacıya +4 Defense.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 4 }, durationTurns: 2 }],
    ['offside-trap', 'Ofsayt Tuzağı', 'rare', { description: 'Ara pas ve kontra ataklara karşı: başarılıysa atak iptal.', cost: 3, phase: 'defense', target: 'opponent_team', modifiers: { speed: -4 }, durationTurns: 1, effect: 'cancel_through_ball' }],
    ['gk-reflex', 'Kaleci Refleksi', 'uncommon', { description: 'Kaleciye +7 Reflex, +3 Diving.', cost: 2, phase: 'defense', target: 'own_player', modifiers: { reflex: 7, diving: 3 }, durationTurns: 1 }],
    ['zonal', 'Alan Savunması', 'common', { description: 'Takıma 2 tur boyunca +3 Defense.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { defense: 3 }, durationTurns: 2 }],
  ]),
  ...t('football', 'poison', [
    ['stamina-drain', 'Stamina Drain', 'common', { description: 'Rakip oyuncu −8 Stamina (2 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { stamina: -8 }, durationTurns: 2 }],
    ['slow-motion', 'Slow Motion', 'uncommon', { description: 'Rakip oyuncu −7 Speed (1 tur).', cost: 2, phase: 'any', target: 'opponent_player', modifiers: { speed: -7 }, durationTurns: 1 }],
    ['weak-foot', 'Weak Foot', 'rare', { description: 'Rakip oyuncu −6 Shooting, −4 Technique (1 tur).', cost: 3, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -6, technique: -4 }, durationTurns: 1 }],
    ['pressure', 'Pressure', 'common', { description: 'Rakip takım −3 Passing (1 tur).', cost: 1, phase: 'any', target: 'opponent_team', modifiers: { passing: -3 }, durationTurns: 1 }],
    ['accuracy-down', 'Accuracy Down', 'uncommon', { description: 'Rakip oyuncu −7 Shooting (1 tur).', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -7 }, durationTurns: 1 }],
  ]),
];

export const BASKETBALL_TACTICS: TacticCard[] = [
  ...t('basketball', 'attack', [
    ['three-specialist', 'Three Point Specialist', 'uncommon', { description: 'Seçilen oyuncu +7 Three Point.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { threePoint: 7 }, durationTurns: 1 }],
    ['slam-dunk', 'Slam Dunk', 'common', { description: 'Potaya hücum: +6 Finishing, +2 Physical.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { finishing: 6, physical: 2 }, durationTurns: 1 }],
    ['fast-break', 'Fast Break', 'common', { description: 'Savunma ribaundundan sonra takıma +5 Speed.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { speed: 5 }, durationTurns: 1, effect: 'requires_def_rebound' }],
    ['clutch-shot', 'Clutch Shot', 'rare', { description: 'Son periyotta +8 Shooting.', cost: 3, phase: 'attack', target: 'own_player', modifiers: { shooting: 8 }, durationTurns: 1, effect: 'late_game_only' }],
    ['fadeaway', 'Fadeaway', 'uncommon', { description: 'Orta mesafe: +6 Mid Range; blok riskini azaltır.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { midRange: 6 }, durationTurns: 1, effect: 'block_resist' }],
    ['alley-oop', 'Alley Oop', 'rare', { description: 'İki oyuncu kombinasyonu: pasör +4 Passing, smaçör +6 Finishing.', cost: 3, phase: 'attack', target: 'own_team', modifiers: { passing: 4, finishing: 6 }, durationTurns: 1, effect: 'combo_two_players' }],
    ['pick-and-roll', 'Pick and Roll', 'common', { description: 'Perdeleme: +4 Passing, +3 Finishing.', cost: 1, phase: 'attack', target: 'own_team', modifiers: { passing: 4, finishing: 3 }, durationTurns: 1 }],
    ['step-back', 'Step Back', 'uncommon', { description: 'Bire birde alan aç: +4 Ball Handling, +4 Three Point.', cost: 2, phase: 'attack', target: 'own_player', modifiers: { ballHandling: 4, threePoint: 4 }, durationTurns: 1 }],
    ['ankle-breaker', 'Ankle Breaker', 'common', { description: 'Savunmacıyı geç: +6 Ball Handling.', cost: 1, phase: 'attack', target: 'own_player', modifiers: { ballHandling: 6 }, durationTurns: 1 }],
  ]),
  ...t('basketball', 'defense', [
    ['block', 'Block', 'common', { description: 'Pota altı şuta karşı +6 Defense.', cost: 1, phase: 'defense', target: 'own_player', modifiers: { defense: 6 }, durationTurns: 1 }],
    ['steal', 'Steal', 'uncommon', { description: 'Top çalma denemesi: +5 Speed, +3 Defense; başarılıysa top kazanılır.', cost: 2, phase: 'defense', target: 'own_player', modifiers: { speed: 5, defense: 3 }, durationTurns: 1, effect: 'turnover_chance' }],
    ['lockdown', 'Lockdown Defense', 'rare', { description: 'Bir rakibi 2 tur kilitle: savunmacıya +6 Defense.', cost: 3, phase: 'defense', target: 'own_player', modifiers: { defense: 6 }, durationTurns: 2 }],
    ['wall', 'Defensive Wall', 'common', { description: 'Takıma 2 tur boyunca +3 Defense.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { defense: 3 }, durationTurns: 2 }],
    ['rebound-control', 'Rebound Control', 'common', { description: 'Takıma +6 Rebounding.', cost: 1, phase: 'defense', target: 'own_team', modifiers: { rebounding: 6 }, durationTurns: 1 }],
    ['double-team', 'Double Team', 'uncommon', { description: 'Rakip yıldıza çift savunma; ancak bir oyuncu boş kalır.', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -5, ballHandling: -4 }, durationTurns: 1, effect: 'leave_open_man' }],
    ['shot-contest', 'Shot Contest', 'common', { description: 'Rakip şutçuya hızlı kapanış: rakip −4 Shooting.', cost: 1, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -4 }, durationTurns: 1 }],
  ]),
  ...t('basketball', 'poison', [
    ['fatigue', 'Fatigue', 'common', { description: 'Rakip oyuncu −8 Stamina (2 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { stamina: -8 }, durationTurns: 2 }],
    ['cold-hands', 'Cold Hands', 'uncommon', { description: 'Rakip oyuncu −6 Shooting, −4 Three Point (1 tur).', cost: 2, phase: 'any', target: 'opponent_player', modifiers: { shooting: -6, threePoint: -4 }, durationTurns: 1 }],
    ['slow-reaction', 'Slow Reaction', 'common', { description: 'Rakip oyuncu −6 Speed (1 tur).', cost: 1, phase: 'any', target: 'opponent_player', modifiers: { speed: -6 }, durationTurns: 1 }],
    ['accuracy-down', 'Accuracy Down', 'uncommon', { description: 'Rakip oyuncu −7 Shooting (1 tur).', cost: 2, phase: 'defense', target: 'opponent_player', modifiers: { shooting: -7 }, durationTurns: 1 }],
    ['pressure-trap', 'Pressure Trap', 'rare', { description: 'Rakip takım −4 Ball Handling, −3 Passing (1 tur).', cost: 3, phase: 'defense', target: 'opponent_team', modifiers: { ballHandling: -4, passing: -3 }, durationTurns: 1 }],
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
