import { z } from 'zod';
import { describeMetric } from '@/core/metrics/catalog';

export const WATCH_HORIZON_MS = 6 * 3_600_000;
export const WATCH_MIN_POINTS = 5;

export type WatchKind = 'latency' | 'errors' | 'traffic' | 'resource' | 'health' | 'backlog';

export interface WatchRule {
  id: string;
  kind: WatchKind;
  worse: 'up' | 'down';
  relative: number;
  absolute: number;
}

export const WATCH_RULES: readonly WatchRule[] = [
  { id: 'api.latency_p95', kind: 'latency', worse: 'up', relative: 0.25, absolute: 20 },
  { id: 'api.latency_p99', kind: 'latency', worse: 'up', relative: 0.3, absolute: 40 },
  { id: 'api.latency_mean', kind: 'latency', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'api.error_pct', kind: 'errors', worse: 'up', relative: 0.5, absolute: 0.5 },
  { id: 'api.client_error_pct', kind: 'errors', worse: 'up', relative: 0.5, absolute: 2 },
  { id: 'api.request_rate', kind: 'traffic', worse: 'down', relative: 0.6, absolute: 1 },
  { id: 'health.up', kind: 'health', worse: 'down', relative: 0.02, absolute: 0.02 },
  { id: 'health.latency_ms', kind: 'latency', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'health.latency_p95', kind: 'latency', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'endpoint.up', kind: 'health', worse: 'down', relative: 0.02, absolute: 0.02 },
  { id: 'endpoint.latency_ms', kind: 'latency', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'endpoint.latency_p95', kind: 'latency', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'platform.cpu', kind: 'resource', worse: 'up', relative: 0.3, absolute: 10 },
  { id: 'platform.memory', kind: 'resource', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'platform.restarts', kind: 'errors', worse: 'up', relative: 0.5, absolute: 0.5 },
  { id: 'worker.backlog', kind: 'backlog', worse: 'up', relative: 0.5, absolute: 100 },
  { id: 'worker.ack_rate', kind: 'traffic', worse: 'down', relative: 0.5, absolute: 1 },
  { id: 'server.cpu', kind: 'resource', worse: 'up', relative: 0.3, absolute: 10 },
  { id: 'server.mem', kind: 'resource', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'pg.latency_ms', kind: 'latency', worse: 'up', relative: 0.5, absolute: 5 },
  { id: 'redis.latency_ms', kind: 'latency', worse: 'up', relative: 0.5, absolute: 5 },
];

const LOAD_IDS: readonly string[] = ['api.request_rate', 'worker.arrival_rate'];
const LOAD_SENSITIVE: ReadonlySet<WatchKind> = new Set(['latency', 'resource', 'backlog']);

const ruleOverride = z.object({
  enabled: z.boolean(),
  relativePct: z.number().min(1).max(1000),
  absolute: z.number().min(0).max(1_000_000),
});

export const watchConfigSchema = z.object({
  enabled: z.boolean(),
  settleMin: z.number().int().min(0).max(60),
  windowMin: z.number().int().min(10).max(120),
  confirmMin: z.number().int().min(0).max(120),
  loadTolerancePct: z.number().int().min(10).max(500),
  rules: z.record(z.string(), ruleOverride),
});
export type WatchConfig = z.infer<typeof watchConfigSchema>;

export const DEFAULT_WATCH: WatchConfig = {
  enabled: true,
  settleMin: 10,
  windowMin: 30,
  confirmMin: 30,
  loadTolerancePct: 50,
  rules: {},
};

function knownRules(rules: WatchConfig['rules']): WatchConfig['rules'] {
  return Object.fromEntries(Object.entries(rules).filter(([id]) => WATCH_RULES.some((rule) => rule.id === id)));
}

export function watchConfig(raw: unknown): WatchConfig {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const parsed = watchConfigSchema.safeParse({ ...DEFAULT_WATCH, ...value });
  if (parsed.success) return { ...parsed.data, rules: knownRules(parsed.data.rules) };
  const out: WatchConfig = { ...DEFAULT_WATCH, rules: {} };
  for (const key of ['enabled', 'settleMin', 'windowMin', 'confirmMin', 'loadTolerancePct'] as const) {
    const field = watchConfigSchema.shape[key].safeParse(value[key]);
    if (field.success) Object.assign(out, { [key]: field.data });
  }
  const rules = watchConfigSchema.shape.rules.safeParse(value.rules);
  if (rules.success) out.rules = knownRules(rules.data);
  return out;
}

export function maxWatchMs(config: WatchConfig): number {
  return (config.settleMin + config.windowMin + config.confirmMin) * 60_000;
}

export function effectiveRules(config: WatchConfig): WatchRule[] {
  const out: WatchRule[] = [];
  for (const rule of WATCH_RULES) {
    const override = config.rules[rule.id];
    if (override && !override.enabled) continue;
    out.push(override ? { ...rule, relative: override.relativePct / 100, absolute: override.absolute } : rule);
  }
  return out;
}

export function watchedKeys(keys: readonly string[], rules: readonly WatchRule[] = WATCH_RULES): { key: string; rule: WatchRule }[] {
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const out: { key: string; rule: WatchRule }[] = [];
  for (const key of keys) {
    const id = describeMetric(key).id;
    const rule = id ? byId.get(id) : undefined;
    if (rule) out.push({ key, rule });
  }
  return out;
}

export function loadKeys(keys: readonly string[]): string[] {
  return keys.filter((key) => {
    const id = describeMetric(key).id;
    return id !== null && LOAD_IDS.includes(id);
  });
}

export const RESULT_NOTES = ['load', 'noise', 'warmup', 'recovered'] as const;
export type ResultNote = (typeof RESULT_NOTES)[number];

export interface WatchResult {
  key: string;
  before: number;
  after: number;
  changePct: number | null;
  worse: 'up' | 'down';
  regressed: boolean;
  note?: ResultNote | null;
  confirm?: number | null;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function exceeds(rule: WatchRule, base: number, value: number): boolean {
  const delta = value - base;
  return rule.worse === 'up' ? value > base * (1 + rule.relative) && delta >= rule.absolute : value < base * (1 - rule.relative) && -delta >= rule.absolute;
}

function beyondNoise(rule: WatchRule, before: readonly number[], value: number): boolean {
  return rule.worse === 'up' ? value > quantile(before, 0.9) : value < quantile(before, 0.1);
}

export function loadChangePct(before: Readonly<Record<string, readonly number[]>>, after: Readonly<Record<string, readonly number[]>>, keys: readonly string[]): number | null {
  let worst: number | null = null;
  for (const key of keys) {
    const was = (before[key] ?? []).filter(Number.isFinite);
    const now = (after[key] ?? []).filter(Number.isFinite);
    if (was.length < WATCH_MIN_POINTS || now.length < WATCH_MIN_POINTS) continue;
    const a = median(was);
    if (a <= 0) continue;
    const change = ((median(now) - a) / a) * 100;
    if (worst === null || Math.abs(change) > Math.abs(worst)) worst = change;
  }
  return worst === null ? null : round(worst);
}

export function compareWindow(
  watched: readonly { key: string; rule: WatchRule }[],
  before: Readonly<Record<string, readonly number[]>>,
  after: Readonly<Record<string, readonly number[]>>,
  options: { loadChangePct?: number | null; loadTolerancePct?: number } = {},
): WatchResult[] {
  const tolerance = options.loadTolerancePct ?? DEFAULT_WATCH.loadTolerancePct;
  const loadShift = typeof options.loadChangePct === 'number' && Math.abs(options.loadChangePct) > tolerance;
  const out: WatchResult[] = [];
  for (const { key, rule } of watched) {
    const was = (before[key] ?? []).filter(Number.isFinite);
    const now = (after[key] ?? []).filter(Number.isFinite);
    if (was.length < WATCH_MIN_POINTS || now.length < WATCH_MIN_POINTS) continue;
    const a = median(was);
    const b = median(now);
    let regressed = exceeds(rule, a, b);
    let note: ResultNote | null = null;
    if (regressed && !beyondNoise(rule, was, b)) {
      regressed = false;
      note = 'noise';
    }
    if (regressed) {
      const tail = now.slice(Math.floor(now.length / 2));
      if (tail.length >= Math.ceil(WATCH_MIN_POINTS / 2) && !exceeds(rule, a, median(tail))) {
        regressed = false;
        note = 'warmup';
      }
    }
    if (regressed && loadShift && LOAD_SENSITIVE.has(rule.kind)) {
      regressed = false;
      note = 'load';
    }
    out.push({ key, before: round(a), after: round(b), changePct: a === 0 ? null : round(((b - a) / Math.abs(a)) * 100), worse: rule.worse, regressed, note });
  }
  return sortResults(out);
}

function sortResults(results: WatchResult[]): WatchResult[] {
  return results.sort((x, y) => Number(y.regressed) - Number(x.regressed) || Math.abs(y.changePct ?? 0) - Math.abs(x.changePct ?? 0));
}

export function confirmResults(first: readonly WatchResult[], second: readonly WatchResult[]): WatchResult[] {
  const later = new Map(second.map((result) => [result.key, result]));
  return sortResults(
    first.map((result): WatchResult => {
      if (!result.regressed) return result;
      const next = later.get(result.key);
      if (!next) return { ...result, regressed: false, note: 'recovered', confirm: null };
      if (next.regressed) return { ...result, confirm: next.after };
      return { ...result, regressed: false, note: next.note === 'load' ? 'load' : 'recovered', confirm: next.after };
    }),
  );
}

export const CHECK_STATUSES = ['ok', 'regressed', 'nodata', 'superseded', 'suspect', 'recovered', 'inconclusive'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export function isCheckStatus(value: string): value is CheckStatus {
  return (CHECK_STATUSES as readonly string[]).includes(value);
}

export function checkStatus(results: readonly WatchResult[]): CheckStatus {
  if (!results.length) return 'nodata';
  if (results.some((result) => result.regressed)) return 'regressed';
  if (results.some((result) => result.note === 'recovered')) return 'recovered';
  if (results.some((result) => result.note === 'load')) return 'inconclusive';
  return 'ok';
}

export function changeText(result: WatchResult): string {
  if (result.changePct === null) return `${result.key} ${result.before} → ${result.after}`;
  return `${result.key} ${result.changePct > 0 ? '+' : ''}${Math.round(result.changePct)}%`;
}

export interface Range {
  from: number;
  to: number;
}

export interface WatchWindows {
  before: Range;
  after: Range;
  confirm: Range | null;
}

export function watchWindows(deployAt: number, config: Pick<WatchConfig, 'settleMin' | 'windowMin' | 'confirmMin'>): WatchWindows {
  const window = config.windowMin * 60_000;
  const start = deployAt + config.settleMin * 60_000;
  const confirmStart = start + config.confirmMin * 60_000;
  return {
    before: { from: deployAt - window, to: deployAt },
    after: { from: start, to: start + window },
    confirm: config.confirmMin > 0 ? { from: confirmStart, to: confirmStart + window } : null,
  };
}

export function pointsIn(points: readonly { at: number; avg: number }[], range: Range): number[] {
  const out: number[] = [];
  for (const point of points) if (point.at >= range.from && point.at < range.to) out.push(point.avg);
  return out;
}
