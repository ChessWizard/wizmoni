/**
 * Percentiles of a sample of measurements, such as the response times of the last checks:
 * the values are sorted and read with linear interpolation between the two closest ranks,
 * the same definition spreadsheets and most monitoring tools use. Fewer samples than
 * `minSamples` give no answer rather than a misleading one.
 */
export interface Percentiles {
  p50: number | null;
  p95: number | null;
  p99: number | null;
  samples: number;
}

export function quantile(sorted: number[], fraction: number): number | null {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const position = Math.min(1, Math.max(0, fraction)) * (sorted.length - 1);
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

export function percentilesOf(values: number[], minSamples = 5): Percentiles {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length < minSamples) return { p50: null, p95: null, p99: null, samples: sorted.length };
  return { p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), p99: quantile(sorted, 0.99), samples: sorted.length };
}
