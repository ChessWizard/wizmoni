import type { HttpTraffic, StatusClass, TrafficSource } from './derive';
import { STATUS_CLASSES } from './derive';

/** One value of a metric, at the beginning of the time it was counted over. */
export interface TrafficPoint {
  at: number;
  value: number;
}

export type TrafficSeries = Partial<Record<string, readonly TrafficPoint[]>>;

const MINUTE_MS = 60_000;
const latest = (points: readonly TrafficPoint[] | undefined, at: number): number => points?.find((point) => point.at === at)?.value ?? 0;
const last = (points: readonly TrafficPoint[] | undefined): number | null => points?.at(-1)?.value ?? null;
const times = (value: number | null, factor: number): number | null => (value === null ? null : value * factor);

/** The newest minute any of the counts has; without one, the last whole minute, in which nothing was asked for. */
export function newestMinute(series: TrafficSeries, now: number): number {
  const found = Object.values(series).flatMap((points) => points?.map((point) => point.at) ?? []);
  return found.length ? Math.max(...found) : Math.floor(now / MINUTE_MS) * MINUTE_MS - MINUTE_MS;
}

function trafficOf(source: TrafficSource, at: number, counts: Record<StatusClass, number>, latency: HttpTraffic['latency']): HttpTraffic {
  const byClass = Object.fromEntries(STATUS_CLASSES.map((name) => [name, counts[name] / 60])) as Record<StatusClass, number>;
  return { source, at, requestRate: STATUS_CLASSES.reduce((total, name) => total + byClass[name], 0), byClass, latency, concurrency: { p95: null, peak: null } };
}

function latencyOf(series: TrafficSeries, factor: number): HttpTraffic['latency'] {
  return { p50: times(last(series.p50), factor), p95: times(last(series.p95), factor), p99: times(last(series.p99), factor), mean: times(last(series.mean), factor) };
}

/** A load balancer of AWS: what the targets answered, and the errors the balancer gave itself. Its latency is in seconds. */
export function balancerTraffic(series: TrafficSeries, now: number): HttpTraffic {
  const at = newestMinute(series, now);
  const counts = Object.fromEntries(STATUS_CLASSES.map((name) => [name, latest(series[name], at)])) as Record<StatusClass, number>;
  return trafficOf('load_balancer', at, { ...counts, '5xx': counts['5xx'] + latest(series.balancer, at) }, latencyOf(series, 1000));
}

/** A function: a run that failed or was turned away counts as a server error, the rest as answered. */
export function lambdaTraffic(series: TrafficSeries, now: number): HttpTraffic {
  const at = newestMinute(series, now);
  const calls = latest(series.calls, at);
  const failed = Math.min(calls, latest(series.errors, at));
  return trafficOf('lambda', at, { '2xx': calls - failed, '3xx': 0, '4xx': 0, '5xx': failed + latest(series.throttles, at) }, latencyOf(series, 1));
}

/** Requests counted by the class of their answer; `latencyFactor` turns the platform's unit into milliseconds. */
export function classTraffic(source: TrafficSource, series: TrafficSeries, now: number, latencyFactor: number): HttpTraffic {
  const at = newestMinute(series, now);
  return trafficOf(source, at, Object.fromEntries(STATUS_CLASSES.map((name) => [name, latest(series[name], at)])) as Record<StatusClass, number>, latencyOf(series, latencyFactor));
}
