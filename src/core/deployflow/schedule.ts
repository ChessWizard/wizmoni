import { z } from 'zod';
import { isTimeZone, nextRuns, parseCron } from '../flows/cron';

export const SCHEDULE_MODES = ['flow', 'project'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];
export const SCHEDULE_TIMINGS = ['cron', 'once'] as const;
export const MAX_SCHEDULE_LINKS = 20;
export const LATE_LIMIT_MS = 60 * 60_000;

export const CRON_PRESETS = [
  { key: 'nightly', cron: '0 2 * * *' },
  { key: 'weeknights', cron: '0 22 * * 1-5' },
  { key: 'weekly', cron: '0 3 * * 0' },
  { key: 'hourly', cron: '0 * * * *' },
] as const;

export const scheduleInputSchema = z
  .object({
    name: z.string().trim().min(1, 'deployflow.schedule.error.name').max(80, 'deployflow.schedule.error.name'),
    mode: z.enum(SCHEDULE_MODES),
    flowId: z.string().nullable().default(null),
    selection: z.array(z.string()).max(40).default([]),
    linkIds: z.array(z.string()).max(MAX_SCHEDULE_LINKS, 'deployflow.schedule.error.tooMany').default([]),
    verify: z.boolean().default(true),
    timing: z.enum(SCHEDULE_TIMINGS),
    cron: z.string().trim().max(120).nullable().default(null),
    runAt: z.number().int().nullable().default(null),
    timeZone: z.string().trim().min(1).max(64).default('UTC'),
    enabled: z.boolean().default(true),
    skipIfIncident: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    if (value.mode === 'flow' && !value.flowId) context.addIssue({ code: 'custom', path: ['flowId'], message: 'deployflow.schedule.error.flow' });
    if (value.mode === 'project' && !value.linkIds.length) context.addIssue({ code: 'custom', path: ['linkIds'], message: 'deployflow.schedule.error.links' });
    if (value.timing === 'cron' && (!value.cron || !parseCron(value.cron))) context.addIssue({ code: 'custom', path: ['cron'], message: 'deployflow.schedule.error.cron' });
    if (value.timing === 'once' && value.runAt === null) context.addIssue({ code: 'custom', path: ['runAt'], message: 'deployflow.schedule.error.runAt' });
    if (!isTimeZone(value.timeZone)) context.addIssue({ code: 'custom', path: ['timeZone'], message: 'deployflow.schedule.error.timeZone' });
  });
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export interface ScheduleTiming {
  cron: string | null;
  runAt: number | null;
  timeZone: string;
  enabled: boolean;
  lastRunAt: number | null;
}

export function nextRunOf(timing: ScheduleTiming, from: number): number | null {
  if (!timing.enabled) return null;
  if (timing.cron) {
    const spec = parseCron(timing.cron);
    if (!spec) return null;
    return nextRuns(spec, timing.timeZone, from, 1)[0] ?? null;
  }
  if (timing.runAt === null) return null;
  if (timing.lastRunAt !== null && timing.lastRunAt >= timing.runAt) return null;
  return timing.runAt;
}

export function upcoming(timing: ScheduleTiming, from: number, count: number): number[] {
  if (!timing.enabled) return [];
  if (timing.cron) {
    const spec = parseCron(timing.cron);
    return spec ? nextRuns(spec, timing.timeZone, from, count) : [];
  }
  const next = nextRunOf(timing, from);
  return next === null || next < from ? [] : [next];
}

export type DueDecision = { kind: 'run' } | { kind: 'missed' };

export function dueDecision(scheduledAt: number, now: number): DueDecision | null {
  if (scheduledAt > now) return null;
  return now - scheduledAt > LATE_LIMIT_MS ? { kind: 'missed' } : { kind: 'run' };
}

export const SCHEDULE_RESULTS = ['running', 'success', 'failure', 'cancelled', 'skippedIncident', 'skippedBusy', 'blocked', 'missed', 'error'] as const;
export type ScheduleResult = (typeof SCHEDULE_RESULTS)[number];

export function scheduleResultOf(value: string | null): ScheduleResult | null {
  return value && (SCHEDULE_RESULTS as readonly string[]).includes(value) ? (value as ScheduleResult) : null;
}
