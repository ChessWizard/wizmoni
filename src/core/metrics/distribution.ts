/**
 * A distribution as Cloud Monitoring reports one: a count of samples in buckets whose
 * bounds follow an exponential, linear or explicit layout. Percentiles are read off the
 * cumulative counts and interpolated inside the bucket they fall in, which is how the
 * monitoring service computes them too; one merged distribution gives every percentile
 * without a request per percentile.
 */
export type BucketOptions =
  | { exponentialBuckets: { numFiniteBuckets: number; growthFactor: number; scale: number } }
  | { linearBuckets: { numFiniteBuckets: number; width: number; offset: number } }
  | { explicitBuckets: { bounds: number[] } };

export interface Distribution {
  count: number;
  mean: number | null;
  bucketOptions: BucketOptions;
  bucketCounts: number[];
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function optionsOf(raw: unknown): BucketOptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, Record<string, unknown> | undefined>;
  const exponential = value.exponentialBuckets;
  if (exponential) {
    const numFiniteBuckets = num(exponential.numFiniteBuckets);
    const growthFactor = num(exponential.growthFactor);
    const scale = num(exponential.scale);
    return numFiniteBuckets !== null && growthFactor !== null && scale !== null ? { exponentialBuckets: { numFiniteBuckets, growthFactor, scale } } : null;
  }
  const linear = value.linearBuckets;
  if (linear) {
    const numFiniteBuckets = num(linear.numFiniteBuckets);
    const width = num(linear.width);
    const offset = num(linear.offset);
    return numFiniteBuckets !== null && width !== null && offset !== null ? { linearBuckets: { numFiniteBuckets, width, offset } } : null;
  }
  const explicit = value.explicitBuckets;
  if (explicit && Array.isArray(explicit.bounds)) {
    const bounds = explicit.bounds.map(num).filter((bound): bound is number => bound !== null);
    return bounds.length ? { explicitBuckets: { bounds } } : null;
  }
  return null;
}

/** A `distributionValue` from the Monitoring API, whose int64 fields arrive as strings; null when it cannot be read. */
export function parseDistribution(raw: unknown): Distribution | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { count?: unknown; mean?: unknown; bucketOptions?: unknown; bucketCounts?: unknown };
  const count = num(value.count) ?? 0;
  const bucketOptions = optionsOf(value.bucketOptions);
  if (!bucketOptions) return null;
  const bucketCounts = Array.isArray(value.bucketCounts) ? value.bucketCounts.map((item) => num(item) ?? 0) : [];
  return { count, mean: count > 0 ? num(value.mean) : null, bucketOptions, bucketCounts };
}

/**
 * Lower and upper bound of bucket `index`. Bucket 0 holds everything below the first bound
 * and is read as starting at zero, since the values measured here are never negative; the
 * last bucket has no upper bound.
 */
export function bucketBounds(options: BucketOptions, index: number): [number, number | null] {
  if ('exponentialBuckets' in options) {
    const { numFiniteBuckets, growthFactor, scale } = options.exponentialBuckets;
    if (index <= 0) return [0, scale];
    if (index > numFiniteBuckets) return [scale * growthFactor ** numFiniteBuckets, null];
    return [scale * growthFactor ** (index - 1), scale * growthFactor ** index];
  }
  if ('linearBuckets' in options) {
    const { numFiniteBuckets, width, offset } = options.linearBuckets;
    if (index <= 0) return [Math.min(0, offset), offset];
    if (index > numFiniteBuckets) return [offset + width * numFiniteBuckets, null];
    return [offset + width * (index - 1), offset + width * index];
  }
  const { bounds } = options.explicitBuckets;
  if (index <= 0) return [Math.min(0, bounds[0]), bounds[0]];
  if (index >= bounds.length) return [bounds[bounds.length - 1], null];
  return [bounds[index - 1], bounds[index]];
}

/** The value below which `fraction` (0–1) of the samples fall; null for an empty distribution. */
export function percentile(distribution: Distribution | null, fraction: number): number | null {
  if (!distribution || distribution.count <= 0) return null;
  const rank = Math.min(1, Math.max(0, fraction)) * distribution.count;
  let below = 0;
  for (let index = 0; index < distribution.bucketCounts.length; index += 1) {
    const inBucket = distribution.bucketCounts[index];
    if (inBucket <= 0) continue;
    if (below + inBucket >= rank) {
      const [lower, upper] = bucketBounds(distribution.bucketOptions, index);
      if (upper === null) return lower;
      return lower + (upper - lower) * ((rank - below) / inBucket);
    }
    below += inBucket;
  }
  const last = distribution.bucketCounts.length - 1;
  const [lower, upper] = bucketBounds(distribution.bucketOptions, last);
  return upper ?? lower;
}
