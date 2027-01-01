import type { ResourceKind } from '@/core/resources/kinds';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const HISTORY_DAYS = 28;
export const SHOWN_HISTORY_DAYS = 14;
export const HORIZON_DAYS = 30;
export const EXTRAPOLATE_DAYS = 365;
export const BAND_Z = 1.2816;
export const MIN_POINTS = 12;

export type Seasonality = 'weekly' | 'daily' | 'none';
export type Confidence = 'high' | 'medium' | 'low';
export type ForecastUnit = 'bytes' | 'pct' | 'rate' | 'count';
export type LimitSource = { type: 'const'; value: number } | { type: 'series'; key: string } | { type: 'capacity' };

export interface ForecastMetric {
  key: string;
  unit: ForecastUnit;
  limit: LimitSource | null;
}

const PLATFORM: ForecastMetric[] = [
  { key: 'platform.cpu', unit: 'pct', limit: { type: 'const', value: 100 } },
  { key: 'platform.memory', unit: 'pct', limit: { type: 'const', value: 100 } },
];

export const FORECAST_METRICS: Record<ResourceKind, ForecastMetric[]> = {
  nats: [
    { key: 'js.storage', unit: 'bytes', limit: { type: 'series', key: 'js.storage_max' } },
    { key: 'total.bytes', unit: 'bytes', limit: null },
    { key: 'total.pub_rate', unit: 'rate', limit: null },
  ],
  cluster: [
    { key: 'js.storage', unit: 'bytes', limit: { type: 'series', key: 'js.storage_max' } },
    { key: 'cluster.load_in', unit: 'rate', limit: null },
  ],
  redis: [
    { key: 'redis.mem_used', unit: 'bytes', limit: { type: 'series', key: 'redis.mem_max' } },
    { key: 'redis.clients_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'redis.ops_rate', unit: 'rate', limit: null },
  ],
  postgres: [
    { key: 'pg.connections_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'pg.wraparound_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'platform.disk_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'pg.bytes', unit: 'bytes', limit: null },
    { key: 'pg.tps', unit: 'rate', limit: null },
  ],
  clickhouse: [
    { key: 'ch.memory_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'ch.bytes', unit: 'bytes', limit: null },
    { key: 'ch.inserted_rows_rate', unit: 'rate', limit: null },
  ],
  worker: [{ key: 'worker.arrival_rate', unit: 'rate', limit: { type: 'capacity' } }, { key: 'worker.backlog', unit: 'count', limit: null }, ...PLATFORM],
  api: [{ key: 'api.request_rate', unit: 'rate', limit: { type: 'capacity' } }, { key: 'api.concurrency_pct', unit: 'pct', limit: { type: 'const', value: 100 } }, ...PLATFORM],
  webapp: [{ key: 'api.request_rate', unit: 'rate', limit: { type: 'capacity' } }, { key: 'web.assets_bytes', unit: 'bytes', limit: null }, ...PLATFORM],
  proxy: [
    { key: 'px.request_rate', unit: 'rate', limit: null },
    { key: 'px.connections_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'px.out_bytes_rate', unit: 'bytes', limit: null },
    ...PLATFORM,
  ],
  zitadel: [
    { key: 'zt.users', unit: 'count', limit: null },
    { key: 'zt.request_rate', unit: 'rate', limit: null },
    { key: 'zt.pool_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'zt.memory_bytes', unit: 'bytes', limit: null },
  ],
  stack: [],
  machine: [
    { key: 'machine.disk_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'machine.mem_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
    { key: 'machine.cpu_pct', unit: 'pct', limit: { type: 'const', value: 100 } },
  ],
  endpoint: [{ key: 'endpoint.latency_ms', unit: 'count', limit: null }],
};

export const FORECAST_KEYS = [...new Set(Object.values(FORECAST_METRICS).flatMap((metrics) => metrics.map((metric) => metric.key)))];

export function seriesStat(unit: ForecastUnit): 'avg' | 'max' {
  return unit === 'bytes' ? 'avg' : 'max';
}

export interface Sample {
  at: number;
  value: number;
}

export interface Fit {
  origin: number;
  level: number;
  slopePerHour: number;
  seasonality: Seasonality;
  season: number[];
  sigma: number;
  points: number;
  spanHours: number;
  firstAt: number;
  lastAt: number;
  mean: number;
}

export interface ForecastPoint {
  at: number;
  mean: number;
  low: number;
  high: number;
}

export function periodOf(seasonality: Seasonality): number {
  return seasonality === 'weekly' ? 168 : seasonality === 'daily' ? 24 : 1;
}

export function seasonalityFor(spanHours: number): Seasonality {
  if (spanHours >= 14 * 24) return 'weekly';
  if (spanHours >= 2 * 24) return 'daily';
  return 'none';
}

export function slotOf(at: number, period: number): number {
  const hour = Math.floor(at / HOUR_MS);
  return ((hour % period) + period) % period;
}

export function cleanSamples(samples: Sample[]): Sample[] {
  const byHour = new Map<number, number[]>();
  for (const sample of samples) {
    if (!Number.isFinite(sample.at) || !Number.isFinite(sample.value)) continue;
    const hour = Math.floor(sample.at / HOUR_MS) * HOUR_MS;
    const list = byHour.get(hour) ?? [];
    list.push(sample.value);
    byHour.set(hour, list);
  }
  return [...byHour.entries()].map(([at, values]) => ({ at, value: values.reduce((total, value) => total + value, 0) / values.length })).sort((a, b) => a.at - b.at);
}

function linear(xs: number[], ys: number[]): { intercept: number; slope: number } {
  const n = xs.length;
  const mx = xs.reduce((total, value) => total + value, 0) / n;
  const my = ys.reduce((total, value) => total + value, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let index = 0; index < n; index++) {
    sxx += (xs[index] - mx) ** 2;
    sxy += (xs[index] - mx) * (ys[index] - my);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return { intercept: my - slope * mx, slope };
}

export function fitSeries(raw: Sample[], forced?: Seasonality): Fit | null {
  const samples = cleanSamples(raw);
  if (samples.length < MIN_POINTS) return null;
  const firstAt = samples[0].at;
  const lastAt = samples[samples.length - 1].at;
  const spanHours = (lastAt - firstAt) / HOUR_MS;
  if (spanHours < MIN_POINTS - 1) return null;
  const seasonality = forced ?? seasonalityFor(spanHours);
  const period = periodOf(seasonality);
  const xs = samples.map((sample) => (sample.at - firstAt) / HOUR_MS);
  const ys = samples.map((sample) => sample.value);
  const slots = samples.map((sample) => slotOf(sample.at, period));
  let season = new Array<number>(period).fill(0);
  let line = linear(xs, ys);
  for (let pass = 0; pass < 4; pass++) {
    line = linear(
      xs,
      ys.map((value, index) => value - season[slots[index]]),
    );
    if (period === 1) break;
    const sums = new Array<number>(period).fill(0);
    const counts = new Array<number>(period).fill(0);
    for (let index = 0; index < ys.length; index++) {
      sums[slots[index]] += ys[index] - (line.intercept + line.slope * xs[index]);
      counts[slots[index]] += 1;
    }
    const filled = counts.map((count, slot) => (count ? sums[slot] / count : 0));
    const used = counts.filter(Boolean).length;
    const centre = used ? filled.reduce((total, value, slot) => total + (counts[slot] ? value : 0), 0) / used : 0;
    season = filled.map((value, slot) => (counts[slot] ? value - centre : 0));
  }
  const residuals = ys.map((value, index) => value - (line.intercept + line.slope * xs[index] + season[slots[index]]));
  const parameters = 2 + (period > 1 ? new Set(slots).size - 1 : 0);
  const freedom = Math.max(1, ys.length - parameters);
  const sigma = Math.sqrt(residuals.reduce((total, value) => total + value * value, 0) / freedom);
  return {
    origin: firstAt,
    level: line.intercept,
    slopePerHour: line.slope,
    seasonality,
    season,
    sigma: Number.isFinite(sigma) ? sigma : 0,
    points: ys.length,
    spanHours,
    firstAt,
    lastAt,
    mean: ys.reduce((total, value) => total + value, 0) / ys.length,
  };
}

export function predict(fit: Fit, at: number): number {
  const period = fit.season.length;
  return fit.level + fit.slopePerHour * ((at - fit.origin) / HOUR_MS) + (period > 1 ? fit.season[slotOf(at, period)] : 0);
}

export function spread(fit: Fit, at: number): number {
  const ahead = Math.max(0, (at - fit.lastAt) / HOUR_MS);
  return BAND_Z * fit.sigma * Math.sqrt(1 + ahead / Math.max(1, fit.spanHours));
}

export function project(fit: Fit, from: number, to: number, stepMs = 3 * HOUR_MS, floor: number | null = 0): ForecastPoint[] {
  const out: ForecastPoint[] = [];
  const start = Math.ceil(from / HOUR_MS) * HOUR_MS;
  for (let at = start; at <= to; at += stepMs) {
    const mean = predict(fit, at);
    const half = spread(fit, at);
    const clamp = (value: number) => (floor === null ? value : Math.max(floor, value));
    out.push({ at, mean: clamp(mean), low: clamp(mean - half), high: clamp(mean + half) });
  }
  return out;
}

export interface Crossing {
  expectedAt: number | null;
  earliestAt: number | null;
  extrapolated: boolean;
  already: boolean;
}

export function crossing(fit: Fit, threshold: number, now: number, current: number | null, horizonDays = HORIZON_DAYS): Crossing {
  if (current !== null && current >= threshold) return { expectedAt: now, earliestAt: now, extrapolated: false, already: true };
  let expectedAt: number | null = null;
  let earliestAt: number | null = null;
  const end = now + horizonDays * DAY_MS;
  for (let at = Math.ceil(now / HOUR_MS) * HOUR_MS; at <= end; at += HOUR_MS) {
    const mean = predict(fit, at);
    if (earliestAt === null && mean + spread(fit, at) >= threshold) earliestAt = at;
    if (mean >= threshold) {
      expectedAt = at;
      break;
    }
  }
  if (expectedAt !== null) return { expectedAt, earliestAt: earliestAt ?? expectedAt, extrapolated: false, already: false };
  if (fit.slopePerHour > 0) {
    const peak = fit.season.length > 1 ? Math.max(...fit.season) : 0;
    const hours = (threshold - fit.level - peak) / fit.slopePerHour;
    const at = fit.origin + hours * HOUR_MS;
    if (Number.isFinite(at) && at > end && at <= now + EXTRAPOLATE_DAYS * DAY_MS) return { expectedAt: Math.round(at), earliestAt, extrapolated: true, already: false };
  }
  return { expectedAt: null, earliestAt, extrapolated: false, already: false };
}

export interface Backtest {
  error: number;
  points: number;
}

export function backtest(raw: Sample[]): Backtest | null {
  const samples = cleanSamples(raw);
  if (samples.length < MIN_POINTS * 2) return null;
  const span = samples[samples.length - 1].at - samples[0].at;
  if (span < 3 * DAY_MS) return null;
  const cut = samples[0].at + span * 0.8;
  const train = samples.filter((sample) => sample.at < cut);
  const test = samples.filter((sample) => sample.at >= cut);
  const fit = fitSeries(train);
  if (!fit || test.length < 6) return null;
  let absolute = 0;
  let scale = 0;
  for (const sample of test) {
    absolute += Math.abs(sample.value - predict(fit, sample.at));
    scale += Math.abs(sample.value);
  }
  if (scale <= 0) return { error: absolute > 0 ? 1 : 0, points: test.length };
  return { error: absolute / scale, points: test.length };
}

export function confidenceOf(fit: Fit, check: Backtest | null): Confidence {
  if (!check) return 'low';
  if (fit.spanHours >= 14 * 24 && check.error <= 0.1) return 'high';
  if (fit.spanHours >= 3 * 24 && check.error <= 0.25) return 'medium';
  return 'low';
}

export function growthPerWeek(fit: Fit): { absolute: number; relative: number | null } {
  const absolute = fit.slopePerHour * 24 * 7;
  return { absolute, relative: Math.abs(fit.mean) > 1e-9 ? absolute / Math.abs(fit.mean) : null };
}

export type ForecastStatus = 'crit' | 'warn' | 'ok' | 'none';

export function boundedStatus(status: ForecastStatus, limitLowerBound: boolean): ForecastStatus {
  return limitLowerBound && status === 'crit' ? 'warn' : status;
}

export function forecastStatus(toLimit: Crossing | null, now: number, warnDays: number, critDays: number, confidence: Confidence): ForecastStatus {
  if (!toLimit) return 'none';
  if (toLimit.already) return confidence === 'low' ? 'warn' : 'crit';
  if (toLimit.expectedAt === null || confidence === 'low') return 'ok';
  const days = (toLimit.expectedAt - now) / DAY_MS;
  if (days <= critDays) return 'crit';
  if (days <= warnDays) return 'warn';
  return 'ok';
}

export function downsample(samples: Sample[], stepMs: number): Sample[] {
  const buckets = new Map<number, number>();
  for (const sample of samples) {
    const at = Math.floor(sample.at / stepMs) * stepMs;
    buckets.set(at, Math.max(buckets.get(at) ?? Number.NEGATIVE_INFINITY, sample.value));
  }
  return [...buckets.entries()].map(([at, value]) => ({ at, value })).sort((a, b) => a.at - b.at);
}

export interface PlanningSettings {
  forecastAlerts: boolean;
  warnDays: number;
  critDays: number;
  chaosEnabled: boolean;
  chaosEnabledAt: number | null;
  chaosEnabledBy: string | null;
}

export const PLANNING_DEFAULTS: PlanningSettings = { forecastAlerts: true, warnDays: 14, critDays: 3, chaosEnabled: false, chaosEnabledAt: null, chaosEnabledBy: null };

export function readPlanningSettings(value: unknown): PlanningSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const days = (input: unknown, fallback: number, min: number, max: number) => (typeof input === 'number' && Number.isFinite(input) ? Math.min(max, Math.max(min, Math.round(input))) : fallback);
  const warnDays = days(raw.warnDays, PLANNING_DEFAULTS.warnDays, 1, 90);
  return {
    forecastAlerts: typeof raw.forecastAlerts === 'boolean' ? raw.forecastAlerts : PLANNING_DEFAULTS.forecastAlerts,
    warnDays,
    critDays: Math.min(warnDays, days(raw.critDays, PLANNING_DEFAULTS.critDays, 1, 90)),
    chaosEnabled: raw.chaosEnabled === true,
    chaosEnabledAt: typeof raw.chaosEnabledAt === 'number' ? raw.chaosEnabledAt : null,
    chaosEnabledBy: typeof raw.chaosEnabledBy === 'string' ? raw.chaosEnabledBy : null,
  };
}
