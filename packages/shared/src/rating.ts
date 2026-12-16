/**
 * Glicko-2 rating (Glickman, 2012) for ranked matches, one rating per sport.
 * Each ranked match is treated as a rating period with a single game.
 */
export interface Rating { rating: number; rd: number; volatility: number }

export const RATING_DEFAULT: Rating = { rating: 1500, rd: 350, volatility: 0.06 };
const SCALE = 173.7178;
const TAU = 0.5;
const MIN_RD = 45;

/** score: 1 win, 0.5 draw, 0 loss (from `me`'s point of view). */
export function glicko2(me: Rating, opp: Rating, score: number): Rating {
  const mu = (me.rating - 1500) / SCALE;
  const phi = me.rd / SCALE;
  const muJ = (opp.rating - 1500) / SCALE;
  const phiJ = opp.rd / SCALE;
  const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
  const E = 1 / (1 + Math.exp(-g * (mu - muJ)));
  const v = 1 / (g * g * E * (1 - E));
  const delta = v * g * (score - E);

  // volatility (Illinois algorithm)
  const a = Math.log(me.volatility ** 2);
  const f = (x: number) => (Math.exp(x) * (delta ** 2 - phi ** 2 - v - Math.exp(x))) / (2 * (phi ** 2 + v + Math.exp(x)) ** 2) - (x - a) / TAU ** 2;
  let A = a;
  let B: number;
  if (delta ** 2 > phi ** 2 + v) B = Math.log(delta ** 2 - phi ** 2 - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const sigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi ** 2 + sigma ** 2);
  const phiNew = 1 / Math.sqrt(1 / phiStar ** 2 + 1 / v);
  const muNew = mu + phiNew ** 2 * g * (score - E);
  return { rating: muNew * SCALE + 1500, rd: Math.max(MIN_RD, phiNew * SCALE), volatility: sigma };
}

/** Conservative display rating: new accounts start low and climb as RD shrinks. */
export const displayRating = (r: Pick<Rating, 'rating' | 'rd'>) => Math.max(0, Math.round(r.rating - 2 * r.rd + 350));

export const RANK_TIERS = [
  { id: 'bronze', name: 'Bronz', min: 0, color: '#c08457' },
  { id: 'silver', name: 'Gümüş', min: 1200, color: '#cbd5e1' },
  { id: 'gold', name: 'Altın', min: 1400, color: '#f5c451' },
  { id: 'platinum', name: 'Platin', min: 1600, color: '#5eead4' },
  { id: 'diamond', name: 'Elmas', min: 1800, color: '#60a5fa' },
  { id: 'champion', name: 'Şampiyon', min: 2000, color: '#f472b6' },
] as const;

/** Ranked games before a tier is shown (ratings are too uncertain before that). */
export const PLACEMENT_GAMES = 5;

export function rankTier(display: number) {
  let t: (typeof RANK_TIERS)[number] = RANK_TIERS[0];
  for (const x of RANK_TIERS) if (display >= x.min) t = x;
  return t;
}
