import { describeMetric } from '@/core/metrics/catalog';

export const WATCH_WINDOW_MS = 30 * 60_000;
export const WATCH_SETTLE_MS = 2 * 60_000;
export const WATCH_HORIZON_MS = 6 * 3_600_000;
export const WATCH_MIN_POINTS = 5;

export interface WatchRule {
  id: string;
  worse: 'up' | 'down';
  relative: number;
  absolute: number;
}

export const WATCH_RULES: readonly WatchRule[] = [
  { id: 'api.latency_p95', worse: 'up', relative: 0.25, absolute: 20 },
  { id: 'api.latency_p99', worse: 'up', relative: 0.3, absolute: 40 },
  { id: 'api.latency_mean', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'api.error_pct', worse: 'up', relative: 0.5, absolute: 0.5 },
  { id: 'api.client_error_pct', worse: 'up', relative: 0.5, absolute: 2 },
  { id: 'api.request_rate', worse: 'down', relative: 0.6, absolute: 1 },
  { id: 'health.up', worse: 'down', relative: 0.02, absolute: 0.02 },
  { id: 'health.latency_ms', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'health.latency_p95', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'endpoint.up', worse: 'down', relative: 0.02, absolute: 0.02 },
  { id: 'endpoint.latency_ms', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'endpoint.latency_p95', worse: 'up', relative: 0.3, absolute: 50 },
  { id: 'platform.cpu', worse: 'up', relative: 0.3, absolute: 10 },
  { id: 'platform.memory', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'platform.restarts', worse: 'up', relative: 0.5, absolute: 0.5 },
  { id: 'worker.backlog', worse: 'up', relative: 0.5, absolute: 100 },
  { id: 'worker.ack_rate', worse: 'down', relative: 0.5, absolute: 1 },
  { id: 'server.cpu', worse: 'up', relative: 0.3, absolute: 10 },
  { id: 'server.mem', worse: 'up', relative: 0.25, absolute: 10 },
  { id: 'pg.latency_ms', worse: 'up', relative: 0.5, absolute: 5 },
  { id: 'redis.latency_ms', worse: 'up', relative: 0.5, absolute: 5 },
];

const RULES = new Map(WATCH_RULES.map((rule) => [rule.id, rule]));

export function watchedKeys(keys: readonly string[]): { key: string; rule: WatchRule }[] {
  const out: { key: string; rule: WatchRule }[] = [];
  for (const key of keys) {
    const id = describeMetric(key).id;
    const rule = id ? RULES.get(id) : undefined;
    if (rule) out.push({ key, rule });
  }
  return out;
}

export interface WatchResult {
  key: string;
  before: number;
  after: number;
  changePct: number | null;
  worse: 'up' | 'down';
  regressed: boolean;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function compareWindow(watched: readonly { key: string; rule: WatchRule }[], before: Readonly<Record<string, readonly number[]>>, after: Readonly<Record<string, readonly number[]>>): WatchResult[] {
  const out: WatchResult[] = [];
  for (const { key, rule } of watched) {
    const was = (before[key] ?? []).filter(Number.isFinite);
    const now = (after[key] ?? []).filter(Number.isFinite);
    if (was.length < WATCH_MIN_POINTS || now.length < WATCH_MIN_POINTS) continue;
    const a = mean(was);
    const b = mean(now);
    const delta = b - a;
    const regressed = rule.worse === 'up' ? b > a * (1 + rule.relative) && delta >= rule.absolute : b < a * (1 - rule.relative) && -delta >= rule.absolute;
    out.push({ key, before: round(a), after: round(b), changePct: a === 0 ? null : round((delta / Math.abs(a)) * 100), worse: rule.worse, regressed });
  }
  return out.sort((x, y) => Number(y.regressed) - Number(x.regressed) || Math.abs(y.changePct ?? 0) - Math.abs(x.changePct ?? 0));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export const CHECK_STATUSES = ['ok', 'regressed', 'nodata', 'superseded'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export function checkStatus(results: readonly WatchResult[]): CheckStatus {
  if (!results.length) return 'nodata';
  return results.some((result) => result.regressed) ? 'regressed' : 'ok';
}

export function changeText(result: WatchResult): string {
  if (result.changePct === null) return `${result.key} ${result.before} → ${result.after}`;
  return `${result.key} ${result.changePct > 0 ? '+' : ''}${Math.round(result.changePct)}%`;
}

export function checkDue(deployAt: number, now: number): boolean {
  return now >= deployAt + WATCH_SETTLE_MS + WATCH_WINDOW_MS && now - deployAt <= WATCH_HORIZON_MS;
}

export function splitWindow(points: readonly { at: number; avg: number }[], deployAt: number): { before: number[]; after: number[] } {
  const before: number[] = [];
  const after: number[] = [];
  const start = deployAt + WATCH_SETTLE_MS;
  for (const point of points) {
    if (point.at >= deployAt - WATCH_WINDOW_MS && point.at < deployAt) before.push(point.avg);
    else if (point.at >= start && point.at < start + WATCH_WINDOW_MS) after.push(point.avg);
  }
  return { before, after };
}
