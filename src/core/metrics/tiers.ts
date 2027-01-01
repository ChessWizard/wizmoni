/**
 * The metric store's tiers and the arithmetic around them: partition periods, retention
 * cutoffs and which tier answers which chart range. Pure, so the SQL layer only executes
 * plans made here.
 */

export const TIERS = ['raw', '1m', '1h'] as const;
export type Tier = (typeof TIERS)[number];

export type Period = 'day' | 'week' | 'month';

export interface TierSpec {
  table: string;
  timeColumn: 'at' | 'bucket';
  /** Seconds one row covers: a collection for raw, the bucket for rollups. */
  granularitySec: number | null;
  period: Period;
  /** Chunk width when the engine is TimescaleDB. */
  chunkDays: number;
  /** Age after which TimescaleDB compresses a chunk. */
  compressAfterDays: number;
}

export const TIER_SPECS: Record<Tier, TierSpec> = {
  raw: { table: 'frames_raw', timeColumn: 'at', granularitySec: null, period: 'day', chunkDays: 1, compressAfterDays: 2 },
  '1m': { table: 'frames_1m', timeColumn: 'bucket', granularitySec: 60, period: 'week', chunkDays: 7, compressAfterDays: 7 },
  '1h': { table: 'frames_1h', timeColumn: 'bucket', granularitySec: 3600, period: 'month', chunkDays: 30, compressAfterDays: 30 },
};

const DAY = 86_400_000;

/** The UTC start of the period that holds `at`. Weeks start on Monday. */
export function periodStart(period: Period, at: number): number {
  const date = new Date(at);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (period === 'day') return midnight;
  if (period === 'week') return midnight - ((date.getUTCDay() + 6) % 7) * DAY;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export function periodEnd(period: Period, start: number): number {
  if (period === 'day') return start + DAY;
  if (period === 'week') return start + 7 * DAY;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/** Every period start from the one holding `from` up to the one holding `to`, inclusive. */
export function periodsCovering(period: Period, from: number, to: number, limit = 2_000): number[] {
  const starts: number[] = [];
  for (let start = periodStart(period, from); start <= to && starts.length < limit; start = periodEnd(period, start)) starts.push(start);
  return starts;
}

function stamp(at: number): string {
  return new Date(at).toISOString().slice(0, 10).replace(/-/g, '');
}

export function partitionName(tier: Tier, start: number): string {
  return `${TIER_SPECS[tier].table}_p${stamp(start)}`;
}

/** The period start a partition name encodes, or null for a name this store did not make. */
export function partitionStart(tier: Tier, name: string): number | null {
  const match = new RegExp(`^${TIER_SPECS[tier].table}_p(\\d{4})(\\d{2})(\\d{2})$`).exec(name);
  if (!match) return null;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return periodStart(TIER_SPECS[tier].period, at) === at ? at : null;
}

/** How far ahead partitions are made, so a write never waits for DDL. */
export const PREMAKE_PERIODS: Record<Tier, number> = { raw: 3, '1m': 2, '1h': 2 };

/** Days each tier is kept; 0 keeps it forever. */
export interface Retention {
  rawDays: number;
  minuteDays: number;
  hourDays: number;
}

/** Nothing collected is deleted until someone sets a limit: every tier is kept forever by default. */
export const DEFAULT_RETENTION: Retention = { rawDays: 0, minuteDays: 0, hourDays: 0 };

/** What a limit falls back to when "forever" is switched off in the form. */
export const SUGGESTED_RETENTION: Retention = { rawDays: 14, minuteDays: 30, hourDays: 365 };

export const RETENTION_LIMITS = {
  rawDays: { min: 0, max: 3_650 },
  minuteDays: { min: 0, max: 3_650 },
  hourDays: { min: 0, max: 36_500 },
} as const;

const span = (days: number) => (days === 0 ? Number.POSITIVE_INFINITY : days);

/** Coarser tiers outlive finer ones, or a range would lose its history before its detail; forever outlives any number of days. */
export function retentionProblem(value: Retention): 'settings.retention.order' | null {
  if (span(value.minuteDays) < span(value.rawDays)) return 'settings.retention.order';
  if (span(value.hourDays) < span(value.minuteDays)) return 'settings.retention.order';
  return null;
}

/** The nearest valid setting: a coarser tier is raised to the finer one's span, forever included. */
export function normalizeRetention<T extends Retention>(value: T): T {
  const minuteDays = value.rawDays === 0 || value.minuteDays === 0 ? 0 : Math.max(value.minuteDays, value.rawDays);
  const hourDays = minuteDays === 0 || value.hourDays === 0 ? 0 : Math.max(value.hourDays, minuteDays);
  return { ...value, minuteDays, hourDays };
}

export function retentionDays(value: Retention, tier: Tier): number {
  return tier === 'raw' ? value.rawDays : tier === '1m' ? value.minuteDays : value.hourDays;
}

/** Rows older than this go; null keeps the tier forever. */
export function retentionCutoff(value: Retention, tier: Tier, now: number): number | null {
  const days = retentionDays(value, tier);
  return days > 0 ? now - days * DAY : null;
}

/** Whole partitions whose every row is older than the cutoff. */
export function expiredPartitions(tier: Tier, names: string[], cutoff: number | null): string[] {
  if (cutoff === null) return [];
  const { period } = TIER_SPECS[tier];
  return names.filter((name) => {
    const start = partitionStart(tier, name);
    return start !== null && periodEnd(period, start) <= cutoff;
  });
}

export const RANGES = {
  '15m': { seconds: 900, bucketSec: 10, tier: 'raw' },
  '1h': { seconds: 3_600, bucketSec: 30, tier: 'raw' },
  '6h': { seconds: 21_600, bucketSec: 180, tier: 'raw' },
  '24h': { seconds: 86_400, bucketSec: 600, tier: '1m' },
  '7d': { seconds: 604_800, bucketSec: 3_600, tier: '1h' },
  '30d': { seconds: 2_592_000, bucketSec: 21_600, tier: '1h' },
  '90d': { seconds: 7_776_000, bucketSec: 86_400, tier: '1h' },
  '1y': { seconds: 31_536_000, bucketSec: 86_400, tier: '1h' },
} as const satisfies Record<string, { seconds: number; bucketSec: number; tier: Tier }>;
export type RangeKey = keyof typeof RANGES;
export const RANGE_KEYS = Object.keys(RANGES) as RangeKey[];

export function isRange(value: string | null): value is RangeKey {
  return value !== null && Object.prototype.hasOwnProperty.call(RANGES, value);
}

/** Everything before a watermark is rolled up into that tier. */
export interface Watermarks {
  '1m': number | null;
  '1h': number | null;
}

export interface Segment {
  tier: Tier;
  from: number;
  to: number;
}

/**
 * The reads that answer a range: the range's own tier up to its watermark, then the finer
 * tiers for what has not been rolled up yet, so the newest part of a long chart is never
 * missing. Segments are contiguous and never overlap.
 */
export function planSeries(range: RangeKey, now: number, marks: Watermarks): Segment[] {
  const { seconds, tier } = RANGES[range];
  return planWindow(now - seconds * 1000, now, tier, marks);
}

/** The same for any window: from `since` to `until`, starting in `tier` and falling back to finer tiers past their watermarks. */
export function planWindow(since: number, until: number, tier: Tier, marks: Watermarks): Segment[] {
  const order: Tier[] = tier === '1h' ? ['1h', '1m', 'raw'] : tier === '1m' ? ['1m', 'raw'] : ['raw'];
  const segments: Segment[] = [];
  let from = since;
  for (const current of order) {
    const to = current === 'raw' ? until : Math.min(until, marks[current] ?? since);
    if (to > from) segments.push({ tier: current, from, to });
    from = Math.max(from, to);
  }
  return segments;
}

/**
 * The tier and bucket that read a window of any length in about `points` buckets: raw
 * frames for a few hours, minute rollups for a few days, hourly rollups beyond, and never a
 * bucket finer than the tier holds.
 */
export function windowPlan(spanMs: number, points: number): { tier: Tier; bucketSec: number } {
  const span = Math.max(spanMs, 1000) / 1000;
  const tier: Tier = span <= 6 * 3600 ? 'raw' : span <= 3 * 86_400 ? '1m' : '1h';
  const floor = tier === 'raw' ? 10 : (TIER_SPECS[tier].granularitySec as number);
  const wanted = Math.ceil(span / Math.max(points, 1));
  return { tier, bucketSec: Math.max(floor, Math.ceil(wanted / floor) * floor) };
}

/** Where the buckets of every reading start: the store counts them from here, whatever the window. */
export const BUCKET_ORIGIN = '2000-01-01T00:00:00Z';

export function bucketFloor(at: number, bucketSec: number): number {
  const origin = Date.parse(BUCKET_ORIGIN);
  const step = bucketSec * 1000;
  return origin + Math.floor((at - origin) / step) * step;
}

export function retainedPlan(window: { from: number; to: number }, points: number, retention: Retention, now: number): { tier: Tier; bucketSec: number } {
  const plan = windowPlan(window.to - window.from, points);
  let index = TIERS.indexOf(plan.tier);
  while (index < TIERS.length - 1) {
    const cutoff = retentionCutoff(retention, TIERS[index], now);
    if (cutoff === null || cutoff <= window.from) break;
    index += 1;
  }
  const tier = TIERS[index];
  if (tier === plan.tier) return plan;
  const floor = TIER_SPECS[tier].granularitySec as number;
  return { tier, bucketSec: Math.max(floor, Math.ceil(plan.bucketSec / floor) * floor) };
}

/** Rollup windows: whole buckets between a watermark and the newest complete one, a bounded stretch at a time. */
export function rollupWindow(input: { granularitySec: number; watermark: number | null; oldest: number | null; newest: number; maxBuckets: number }): { from: number; to: number } | null {
  const step = input.granularitySec * 1000;
  const start = input.watermark ?? (input.oldest === null ? null : Math.floor(input.oldest / step) * step);
  if (start === null) return null;
  const end = Math.floor(input.newest / step) * step;
  if (end <= start) return null;
  return { from: start, to: Math.min(end, start + input.maxBuckets * step) };
}

/** How long after a minute ends its raw frames are trusted to have arrived. */
export const MINUTE_GRACE_MS = 120_000;
