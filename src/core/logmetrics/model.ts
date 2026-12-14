import { z } from 'zod';
import { LOG_LEVEL_FILTERS } from '@/core/logs/query';

export const LOG_METRIC_INTERVALS = [60, 120, 300, 600, 900, 1800, 3600] as const;
export const LOG_METRIC_MAX_WINDOW_MS = 3_600_000;

export const logAlertSchema = z.object({
  op: z.enum(['above', 'below']),
  threshold: z.number().min(0, 'logMetric.error.threshold').max(1_000_000_000),
  forRuns: z.number().int().min(1).max(10).default(1),
  severity: z.enum(['WARN', 'CRIT']).default('WARN'),
});
export type LogAlert = z.infer<typeof logAlertSchema>;

export const logMetricInputSchema = z.object({
  name: z.string().trim().min(1, 'logMetric.error.name').max(120, 'logMetric.error.name'),
  resourceId: z.string().trim().min(1, 'logMetric.error.resource'),
  text: z.string().max(500).default(''),
  level: z.enum(LOG_LEVEL_FILTERS).default('all'),
  source: z.string().trim().max(200).default(''),
  intervalSec: z.number().int().min(60, 'logMetric.error.interval').max(3600, 'logMetric.error.interval').default(300),
  alert: logAlertSchema.nullable().default(null),
  enabled: z.boolean().default(true),
});
export type LogMetricInput = z.infer<typeof logMetricInputSchema>;

export function readLogAlert(value: unknown): LogAlert | null {
  const parsed = logAlertSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function breached(alert: LogAlert, count: number): boolean {
  return alert.op === 'above' ? count > alert.threshold : count < alert.threshold;
}

export function nextBreaches(alert: LogAlert | null, count: number | null, previous: number): number {
  if (!alert || count === null) return previous;
  return breached(alert, count) ? previous + 1 : 0;
}

export function logWindow(lastRunAt: number | null, intervalSec: number, now: number): { from: number; to: number } {
  const span = Math.min(LOG_METRIC_MAX_WINDOW_MS, Math.max(intervalSec * 1000, lastRunAt === null ? intervalSec * 1000 : now - lastRunAt));
  return { from: now - span, to: now };
}

export function perMinute(count: number, window: { from: number; to: number }): number {
  const minutes = Math.max(1, (window.to - window.from) / 60_000);
  return count / minutes;
}
