import { z } from 'zod';

export const SLO_WINDOW_DAYS = [7, 14, 28, 30] as const;
export type SloWindowDays = (typeof SLO_WINDOW_DAYS)[number];
export const SLO_CATCH_UP_MS = 6 * 3_600_000;
export const MINUTE_MS = 60_000;

const seriesRefSchema = z.object({
  sourceId: z.string().trim().min(1, 'slo.error.source'),
  key: z.string().trim().min(1, 'slo.error.key').max(200),
});
export type SeriesRef = z.infer<typeof seriesRefSchema>;

export const indicatorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('threshold'),
    sourceId: z.string().trim().min(1, 'slo.error.source'),
    key: z.string().trim().min(1, 'slo.error.key').max(200),
    op: z.enum(['below', 'above']),
    value: z.number().finite(),
  }),
  z.object({ kind: z.literal('ratio'), total: seriesRefSchema, bad: seriesRefSchema, badIsPercent: z.boolean().default(false) }),
  z.object({ kind: z.literal('check'), checkId: z.string().trim().min(1, 'slo.error.check') }),
  z.object({ kind: z.literal('traces'), service: z.string().trim().min(1, 'slo.error.service').max(200), mode: z.enum(['errors', 'latency']) }),
]);
export type Indicator = z.infer<typeof indicatorSchema>;

export const ALERTING_DEFAULT = { fastBurn: 14.4, slowBurn: 6, exhausted: true };

export const alertingSchema = z.object({
  fastBurn: z.number().min(1).max(1000).nullable().default(ALERTING_DEFAULT.fastBurn),
  slowBurn: z.number().min(1).max(1000).nullable().default(ALERTING_DEFAULT.slowBurn),
  exhausted: z.boolean().default(ALERTING_DEFAULT.exhausted),
});
export type SloAlerting = z.infer<typeof alertingSchema>;

export const sloInputSchema = z.object({
  name: z.string().trim().min(1, 'slo.error.name').max(120, 'slo.error.name'),
  description: z.string().trim().max(2000).default(''),
  resourceId: z.string().trim().min(1).nullable().default(null),
  objective: z.number().min(50, 'slo.error.objective').max(99.999, 'slo.error.objective'),
  windowDays: z.union([z.literal(7), z.literal(14), z.literal(28), z.literal(30)]).default(28),
  indicator: indicatorSchema,
  alerting: alertingSchema.default(ALERTING_DEFAULT),
  enabled: z.boolean().default(true),
});
export type SloInput = z.infer<typeof sloInputSchema>;

export function readIndicator(value: unknown): Indicator | null {
  const parsed = indicatorSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function readAlerting(value: unknown): SloAlerting {
  const parsed = alertingSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : ALERTING_DEFAULT;
}

export interface MinutePoint {
  at: number;
  value: number;
}

export interface SloSampleInput {
  at: number;
  good: number;
  total: number;
}

export function thresholdSamples(points: MinutePoint[], op: 'below' | 'above', limit: number): SloSampleInput[] {
  return points.filter((point) => Number.isFinite(point.value)).map((point) => ({ at: point.at, good: (op === 'below' ? point.value <= limit : point.value >= limit) ? 1 : 0, total: 1 }));
}

export function ratioSamples(total: MinutePoint[], bad: MinutePoint[], badIsPercent: boolean): SloSampleInput[] {
  const badAt = new Map(bad.filter((point) => Number.isFinite(point.value)).map((point) => [point.at, point.value]));
  if (badIsPercent) {
    return total.flatMap((point) => {
      if (!(point.value > 0)) return [];
      const share = Math.min(100, Math.max(0, badAt.get(point.at) ?? 0)) / 100;
      return [{ at: point.at, good: point.value * (1 - share), total: point.value }];
    });
  }
  const totalAt = new Map(total.filter((point) => Number.isFinite(point.value)).map((point) => [point.at, Math.max(0, point.value)]));
  const minutes = [...new Set([...totalAt.keys(), ...badAt.keys()])].sort((a, b) => a - b);
  return minutes.flatMap((at) => {
    const failed = Math.max(0, badAt.get(at) ?? 0);
    const all = Math.max(totalAt.get(at) ?? 0, failed);
    return all > 0 ? [{ at, good: all - failed, total: all }] : [];
  });
}

export function checkSamples(up: MinutePoint[]): SloSampleInput[] {
  return up.filter((point) => Number.isFinite(point.value)).map((point) => ({ at: point.at, good: Math.min(1, Math.max(0, point.value)), total: 1 }));
}

export function traceSamples(requests: MinutePoint[], failed: MinutePoint[]): SloSampleInput[] {
  const failedAt = new Map(failed.map((point) => [point.at, point.value]));
  return requests.flatMap((point) => {
    if (!(point.value > 0)) return [];
    const bad = Math.min(point.value, Math.max(0, failedAt.get(point.at) ?? 0));
    return [{ at: point.at, good: point.value - bad, total: point.value }];
  });
}

export interface WindowSums {
  good: number;
  total: number;
}

export const EMPTY_SUMS: WindowSums = { good: 0, total: 0 };

export function sliOf(sums: WindowSums): number | null {
  if (!(sums.total > 0)) return null;
  return Math.min(1, Math.max(0, sums.good / sums.total));
}

export function allowedBadShare(objective: number): number {
  return Math.max(0, 1 - objective / 100);
}

export function burnRate(sums: WindowSums, objective: number): number | null {
  const sli = sliOf(sums);
  const allowed = allowedBadShare(objective);
  if (sli === null || allowed <= 0) return null;
  return (1 - sli) / allowed;
}

export function budgetRemaining(sums: WindowSums, objective: number): number | null {
  const burn = burnRate(sums, objective);
  return burn === null ? null : 1 - burn;
}

export function hoursToExhaustion(remaining: number | null, burnPerHourWindow: number | null, windowDays: number): number | null {
  if (remaining === null || burnPerHourWindow === null || burnPerHourWindow <= 0 || remaining <= 0) return null;
  return (remaining * windowDays * 24) / burnPerHourWindow;
}

export interface SloWindows {
  window: WindowSums;
  h1: WindowSums;
  h6: WindowSums;
  m5: WindowSums;
  m30: WindowSums;
}

export const WINDOW_SPANS_MS = { h1: 3_600_000, h6: 6 * 3_600_000, m5: 5 * MINUTE_MS, m30: 30 * MINUTE_MS } as const;

export interface SloAlertHit {
  ruleKey: 'slo.fastBurn' | 'slo.slowBurn' | 'slo.exhausted';
  severity: 'WARN' | 'CRIT';
  params: Record<string, number | string>;
}

function rounded(value: number | null, digits = 2): number {
  if (value === null || !Number.isFinite(value)) return 0;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function sloAlerts(windows: SloWindows, objective: number, alerting: SloAlerting): SloAlertHit[] {
  const hits: SloAlertHit[] = [];
  const burn = {
    h1: burnRate(windows.h1, objective),
    h6: burnRate(windows.h6, objective),
    m5: burnRate(windows.m5, objective),
    m30: burnRate(windows.m30, objective),
  };
  const remaining = budgetRemaining(windows.window, objective);
  const fast = alerting.fastBurn !== null && burn.h1 !== null && burn.m5 !== null && burn.h1 >= alerting.fastBurn && burn.m5 >= alerting.fastBurn;
  if (fast) {
    hits.push({ ruleKey: 'slo.fastBurn', severity: 'CRIT', params: { burnLong: rounded(burn.h1, 1), burnShort: rounded(burn.m5, 1), threshold: alerting.fastBurn ?? 0, objective, remainingPct: rounded((remaining ?? 0) * 100, 1) } });
  }
  const slow = !fast && alerting.slowBurn !== null && burn.h6 !== null && burn.m30 !== null && burn.h6 >= alerting.slowBurn && burn.m30 >= alerting.slowBurn;
  if (slow) {
    hits.push({ ruleKey: 'slo.slowBurn', severity: 'WARN', params: { burnLong: rounded(burn.h6, 1), burnShort: rounded(burn.m30, 1), threshold: alerting.slowBurn ?? 0, objective, remainingPct: rounded((remaining ?? 0) * 100, 1) } });
  }
  if (alerting.exhausted && remaining !== null && remaining <= 0) {
    hits.push({ ruleKey: 'slo.exhausted', severity: 'WARN', params: { objective, remainingPct: rounded(remaining * 100, 1), sli: rounded((sliOf(windows.window) ?? 0) * 100, 3) } });
  }
  return hits;
}

export function minuteFloor(at: number): number {
  return Math.floor(at / MINUTE_MS) * MINUTE_MS;
}

export function evaluationRange(evaluatedUntil: number | null, now: number): { from: number; to: number } | null {
  const to = minuteFloor(now) - MINUTE_MS;
  const from = Math.max(evaluatedUntil ?? to - SLO_CATCH_UP_MS, to - SLO_CATCH_UP_MS);
  return from < to ? { from, to } : null;
}

export function allowedBadMinutes(objective: number, windowDays: number): number {
  return allowedBadShare(objective) * windowDays * 1440;
}
