export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Weighted average of `stats` using `weights` (weights need not sum to 1). */
export function weightedAverage<K extends string>(
  stats: Record<K, number>,
  weights: Partial<Record<K, number>>,
): number {
  let sum = 0;
  let wsum = 0;
  for (const key of Object.keys(weights) as K[]) {
    const w = weights[key] ?? 0;
    sum += (stats[key] ?? 0) * w;
    wsum += w;
  }
  return wsum === 0 ? 0 : sum / wsum;
}
