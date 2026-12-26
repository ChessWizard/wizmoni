import { z } from 'zod';
import type { Sample } from './forecast';

export const LOAD_FORMATS = ['k6-summary', 'k6-data', 'k6-export', 'wizmoni'] as const;
export type LoadFormat = (typeof LOAD_FORMATS)[number];

export const LOAD_SIGNALS = ['thresholds', 'client-errors', 'server-errors', 'latency', 'backlog'] as const;
export type LoadSignal = (typeof LOAD_SIGNALS)[number];

export const MAX_SUMMARY_BYTES = 2 * 1024 * 1024;

export class LoadTestError extends Error {}

export interface LatencyStats {
  avg: number | null;
  med: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

export interface LoadThreshold {
  metric: string;
  expression: string;
  ok: boolean;
}

export interface LoadSummary {
  format: LoadFormat;
  k6Version: string | null;
  script: string | null;
  durationSec: number | null;
  endedAt: number | null;
  requests: number | null;
  requestRate: number | null;
  iterations: number | null;
  iterationRate: number | null;
  failedShare: number | null;
  latencyMs: LatencyStats | null;
  vusMax: number | null;
  checks: { passes: number; fails: number } | null;
  thresholds: LoadThreshold[];
  received: number | null;
  sent: number | null;
}

type Values = Record<string, unknown>;

function object(value: unknown): Values | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Values) : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown, max = 200): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

function latency(values: Values | null): LatencyStats | null {
  if (!values) return null;
  const stats = { avg: num(values.avg), med: num(values.med), p90: num(values['p(90)']), p95: num(values['p(95)']), p99: num(values['p(99)']), max: num(values.max) };
  return Object.values(stats).some((value) => value !== null) ? stats : null;
}

function detect(input: Values): Exclude<LoadFormat, 'wizmoni'> | null {
  const results = object(input.results);
  if (typeof input.version === 'string' && results && Array.isArray(results.metrics)) return 'k6-summary';
  const metrics = object(input.metrics);
  if (!metrics) return null;
  const sample = Object.values(metrics).map(object).find(Boolean);
  if (!sample) return null;
  return object(sample.values) ? 'k6-data' : 'k6-export';
}

function fromSummary(input: Values): LoadSummary {
  const metadata = object(input.metadata);
  const config = object(input.config);
  const results = object(input.results) as Values;
  const metrics = new Map<string, Values>();
  for (const entry of results.metrics as unknown[]) {
    const metric = object(entry);
    const name = text(metric?.name);
    const values = object(metric?.values);
    if (name && values && !metrics.has(name)) metrics.set(name, values);
  }
  const duration = num(config?.duration);
  const generated = typeof metadata?.generatedAt === 'string' ? Date.parse(metadata.generatedAt) : Number.NaN;
  const count = (name: string) => num(metrics.get(name)?.count);
  const rate = (name: string) => {
    const total = count(name);
    return total !== null && duration ? total / duration : null;
  };
  const checks = object(results.checks);
  const checkRows = Array.isArray(checks?.results) ? (checks.results as unknown[]).map(object).filter((row): row is Values => Boolean(row)) : [];
  const passes = checkRows.reduce((total, row) => total + (num(row.passes) ?? 0), 0);
  const fails = checkRows.reduce((total, row) => total + (num(row.fails) ?? 0), 0);
  return {
    format: 'k6-summary',
    k6Version: text(metadata?.k6Version, 40),
    script: text(config?.script),
    durationSec: duration,
    endedAt: Number.isFinite(generated) ? generated : null,
    requests: count('http_reqs'),
    requestRate: rate('http_reqs'),
    iterations: count('iterations'),
    iterationRate: rate('iterations'),
    failedShare: num(metrics.get('http_req_failed')?.rate),
    latencyMs: latency(metrics.get('http_req_duration') ?? null),
    vusMax: num(metrics.get('vus_max')?.max) ?? num(metrics.get('vus')?.max),
    checks: checkRows.length ? { passes, fails } : null,
    thresholds: [],
    received: count('data_received'),
    sent: count('data_sent'),
  };
}

function fromMetricMap(input: Values, format: 'k6-data' | 'k6-export'): LoadSummary {
  const metrics = object(input.metrics) as Values;
  const valuesOf = (name: string): Values | null => {
    const metric = object(metrics[name]);
    if (!metric) return null;
    return format === 'k6-data' ? object(metric.values) : metric;
  };
  const thresholds: LoadThreshold[] = [];
  for (const [name, raw] of Object.entries(metrics)) {
    const metric = object(raw);
    const defined = object(metric?.thresholds);
    if (!defined) continue;
    for (const [expression, state] of Object.entries(defined)) {
      if (thresholds.length >= 100) break;
      const ok = format === 'k6-data' ? object(state)?.ok : typeof state === 'boolean' ? !state : undefined;
      if (typeof ok === 'boolean') thresholds.push({ metric: name.slice(0, 200), expression: expression.slice(0, 200), ok });
    }
  }
  const state = object(input.state);
  const durationMs = num(state?.testRunDurationMs);
  const derived = [valuesOf('http_reqs'), valuesOf('iterations')]
    .map((values) => {
      const total = num(values?.count);
      const rate = num(values?.rate);
      return total !== null && rate !== null && rate > 0 ? total / rate : null;
    })
    .find((value) => value !== null && value > 0);
  const failed = valuesOf('http_req_failed');
  const checks = valuesOf('checks');
  const passes = num(checks?.passes);
  const fails = num(checks?.fails);
  return {
    format,
    k6Version: null,
    script: null,
    durationSec: durationMs !== null ? durationMs / 1000 : derived ? Math.round(derived * 10) / 10 : null,
    endedAt: null,
    requests: num(valuesOf('http_reqs')?.count),
    requestRate: num(valuesOf('http_reqs')?.rate),
    iterations: num(valuesOf('iterations')?.count),
    iterationRate: num(valuesOf('iterations')?.rate),
    failedShare: num(format === 'k6-data' ? failed?.rate : failed?.value),
    latencyMs: latency(valuesOf('http_req_duration')),
    vusMax: num(valuesOf('vus_max')?.max) ?? num(valuesOf('vus_max')?.value) ?? num(valuesOf('vus')?.max),
    checks: passes !== null && fails !== null ? { passes, fails } : null,
    thresholds,
    received: num(valuesOf('data_received')?.count),
    sent: num(valuesOf('data_sent')?.count),
  };
}

export function parseK6(input: unknown): LoadSummary {
  const root = object(input);
  if (!root) throw new LoadTestError('loadtest.error.json');
  const format = detect(root);
  if (!format) throw new LoadTestError('loadtest.error.format');
  const summary = format === 'k6-summary' ? fromSummary(root) : fromMetricMap(root, format);
  if (summary.requests === null && summary.iterations === null) throw new LoadTestError('loadtest.error.empty');
  return summary;
}

export function loadWindow(summary: Pick<LoadSummary, 'durationSec' | 'endedAt'>, given: { startedAt?: number | null; endedAt?: number | null }, received: number): { startedAt: number; endedAt: number } {
  const durationMs = summary.durationSec !== null ? Math.round(summary.durationSec * 1000) : null;
  if (given.startedAt && given.endedAt && given.endedAt > given.startedAt) return { startedAt: given.startedAt, endedAt: given.endedAt };
  if (given.startedAt && durationMs) return { startedAt: given.startedAt, endedAt: given.startedAt + durationMs };
  const end = given.endedAt ?? summary.endedAt ?? received;
  if (!durationMs) throw new LoadTestError('loadtest.error.window');
  return { startedAt: end - durationMs, endedAt: end };
}

export const loadImportSchema = z.object({
  name: z.string().trim().min(1, 'loadtest.error.name').max(120),
  resourceId: z.string().trim().max(64).nullable().default(null),
  startedAt: z.number().int().positive().nullable().default(null),
  endedAt: z.number().int().positive().nullable().default(null),
  instances: z.number().int().min(1).max(10_000).nullable().default(null),
});
export type LoadImport = z.infer<typeof loadImportSchema>;

export function loadKind(kind: string | null | undefined): 'api' | 'worker' | null {
  return kind === 'worker' ? 'worker' : kind === 'api' || kind === 'webapp' ? 'api' : null;
}

export interface ServerWindow {
  kind: 'api' | 'worker';
  rate: Sample[];
  instances: Sample[];
  latency: Sample[];
  errors: Sample[];
  backlog: Sample[];
}

export interface LoadLimits {
  latencyMs: number | null;
  errorPct: number | null;
}

export interface LoadAnalysis {
  saturated: boolean;
  signals: LoadSignal[];
  peakRate: number | null;
  rateSource: 'server' | 'client' | null;
  instances: number | null;
  instancesSource: 'measured' | 'given' | null;
  perInstanceRate: number | null;
  capacityKind: 'measured' | 'lower-bound' | null;
  serverPoints: number;
  backlogGrowth: number | null;
  latencyRise: number | null;
  serverErrorPeak: number | null;
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function sustainedPeak(points: Sample[], width = 3): { value: number; at: number } | null {
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.at - b.at);
  if (!sorted.length) return null;
  const span = Math.min(width, sorted.length);
  let best: { value: number; at: number } | null = null;
  for (let index = 0; index + span <= sorted.length; index++) {
    const slice = sorted.slice(index, index + span);
    const value = slice.reduce((total, point) => total + point.value, 0) / span;
    if (!best || value > best.value) best = { value, at: slice[span - 1].at };
  }
  return best;
}

export function analyseLoad(summary: LoadSummary, server: ServerWindow | null, limits: LoadLimits, givenInstances: number | null): LoadAnalysis {
  const signals = new Set<LoadSignal>();
  if (summary.thresholds.some((threshold) => !threshold.ok)) signals.add('thresholds');
  const errorShareLimit = (limits.errorPct ?? 1) / 100;
  if (summary.failedShare !== null && summary.failedShare > errorShareLimit) signals.add('client-errors');
  if (limits.latencyMs && summary.latencyMs?.p95 !== null && summary.latencyMs?.p95 !== undefined && summary.latencyMs.p95 > limits.latencyMs) signals.add('latency');

  const serverPoints = server ? server.rate.filter((point) => Number.isFinite(point.value)).length : 0;
  let peakRate: number | null = null;
  let rateSource: LoadAnalysis['rateSource'] = null;
  let instances: number | null = null;
  let instancesSource: LoadAnalysis['instancesSource'] = null;
  let backlogGrowth: number | null = null;
  let latencyRise: number | null = null;
  let serverErrorPeak: number | null = null;

  if (server && serverPoints >= 3) {
    const peak = sustainedPeak(server.rate);
    const top = peak?.value ?? null;
    peakRate = top;
    rateSource = 'server';
    if (top !== null && top > 0) {
      const busy = server.rate.filter((point) => point.value >= top * 0.8).map((point) => point.at);
      const during = server.instances.filter((point) => busy.some((at) => Math.abs(at - point.at) <= 60_000) && point.value > 0).map((point) => point.value);
      const overall = server.instances.filter((point) => point.value > 0).map((point) => point.value);
      const measured = mean(during.length ? during : overall);
      if (measured !== null) {
        instances = measured;
        instancesSource = 'measured';
      }
    }
    if (server.errors.length) {
      serverErrorPeak = Math.max(...server.errors.map((point) => point.value));
      if (serverErrorPeak > (limits.errorPct ?? 1)) signals.add('server-errors');
    }
    const latencies = [...server.latency].sort((a, b) => a.at - b.at).map((point) => point.value).filter((value) => value > 0);
    if (latencies.length >= 6) {
      const third = Math.floor(latencies.length / 3);
      const early = median(latencies.slice(0, third));
      const late = mean(latencies.slice(latencies.length - third));
      if (early && late) {
        latencyRise = late / early;
        if (latencyRise >= 2) signals.add('latency');
      }
    }
    if (server.kind === 'worker' && server.backlog.length >= 2) {
      const sorted = [...server.backlog].sort((a, b) => a.at - b.at);
      backlogGrowth = sorted[sorted.length - 1].value - sorted[0].value;
      const processed = (peakRate ?? 0) * (summary.durationSec ?? 0);
      if (backlogGrowth > Math.max(50, processed * 0.02)) signals.add('backlog');
    }
  } else {
    peakRate = summary.requestRate ?? summary.iterationRate;
    rateSource = peakRate === null ? null : 'client';
  }
  if (instances === null && givenInstances) {
    instances = givenInstances;
    instancesSource = 'given';
  }
  const perInstanceRate = peakRate !== null && peakRate > 0 && instances ? peakRate / instances : null;
  const saturated = signals.size > 0;
  return {
    saturated,
    signals: LOAD_SIGNALS.filter((signal) => signals.has(signal)),
    peakRate,
    rateSource,
    instances,
    instancesSource,
    perInstanceRate,
    capacityKind: perInstanceRate === null ? null : saturated ? 'measured' : 'lower-bound',
    serverPoints,
    backlogGrowth,
    latencyRise,
    serverErrorPeak,
  };
}

export function roundRate(value: number): number {
  if (value >= 100) return Math.round(value);
  if (value >= 10) return Math.round(value * 10) / 10;
  return Math.round(value * 100) / 100;
}
