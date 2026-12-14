import { z } from 'zod';
import { isTimeZone, nextRuns, parseCron } from '../flows/cron';
import type { Severity } from '../rules/types';
import { SEVERITIES, severityRank } from '../rules/types';

export const silenceMatchersSchema = z.object({
  resourceIds: z.array(z.string().min(1)).max(100).default([]),
  ruleKeys: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  subject: z.string().trim().max(200).default(''),
  maxSeverity: z.enum(SEVERITIES).optional(),
  incidentId: z.string().min(1).optional(),
  findingId: z.string().min(1).optional(),
});
export type SilenceMatchers = z.infer<typeof silenceMatchersSchema>;

export const SILENCE_MAX_MS = 30 * 86_400_000;

export const silenceSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
    matchers: silenceMatchersSchema,
    startsAt: z.number().int().optional(),
    endsAt: z.number().int(),
  })
  .refine((value) => hasCriteria(value.matchers), { message: 'silence.error.noMatcher' });
export type SilenceInput = z.input<typeof silenceSchema>;

export interface SilenceTarget {
  resourceId: string | null;
  ruleKey: string;
  subject: string;
  severity: Severity;
  incidentId: string | null;
  findingId: string | null;
}

export function globMatch(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return pattern === value;
  const escaped = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`).test(value);
}

export function subjectMatch(pattern: string, subject: string): boolean {
  return pattern.includes('*') ? globMatch(pattern, subject) : subject.toLowerCase().includes(pattern.toLowerCase());
}

export function hasCriteria(matchers: SilenceMatchers): boolean {
  return Boolean(matchers.resourceIds.length || matchers.ruleKeys.length || matchers.subject || matchers.maxSeverity || matchers.incidentId || matchers.findingId);
}

export function silenceMatches(matchers: SilenceMatchers, target: SilenceTarget): boolean {
  if (!hasCriteria(matchers)) return false;
  if (matchers.findingId && matchers.findingId !== target.findingId) return false;
  if (matchers.incidentId && matchers.incidentId !== target.incidentId) return false;
  if (matchers.resourceIds.length && (!target.resourceId || !matchers.resourceIds.includes(target.resourceId))) return false;
  if (matchers.ruleKeys.length && !matchers.ruleKeys.some((pattern) => globMatch(pattern, target.ruleKey))) return false;
  if (matchers.subject && !subjectMatch(matchers.subject, target.subject)) return false;
  if (matchers.maxSeverity && severityRank(target.severity) > severityRank(matchers.maxSeverity)) return false;
  return true;
}

export const maintenanceScheduleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once'), startsAt: z.number().int(), endsAt: z.number().int() }),
  z.object({
    type: z.literal('recurring'),
    cron: z.string().trim().refine((value) => parseCron(value) !== null, { message: 'maintenance.error.cron' }),
    durationMin: z.number().int().min(1).max(1440),
    timeZone: z.string().trim().default('UTC').refine(isTimeZone, { message: 'form.error.timeZone' }),
  }),
]);
export type MaintenanceSchedule = z.infer<typeof maintenanceScheduleSchema>;

export const maintenanceSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    resourceIds: z.array(z.string().min(1)).max(200).default([]),
    schedule: maintenanceScheduleSchema,
    announceAfter: z.boolean().default(true),
    public: z.boolean().default(false),
    enabled: z.boolean().default(true),
  })
  .refine((value) => value.schedule.type !== 'once' || value.schedule.endsAt > value.schedule.startsAt, { message: 'maintenance.error.order' });
export type MaintenanceInput = z.input<typeof maintenanceSchema>;

export interface Span {
  from: number;
  to: number;
}

export function readSchedule(value: unknown): MaintenanceSchedule | null {
  const parsed = maintenanceScheduleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function maintenanceSpan(schedule: MaintenanceSchedule, at: number): Span | null {
  if (schedule.type === 'once') return schedule.startsAt <= at && at < schedule.endsAt ? { from: schedule.startsAt, to: schedule.endsAt } : null;
  const spec = parseCron(schedule.cron);
  if (!spec) return null;
  const durationMs = schedule.durationMin * 60_000;
  const [first] = nextRuns(spec, schedule.timeZone, at - durationMs, 1);
  return first !== undefined && first <= at ? { from: first, to: first + durationMs } : null;
}

export function nextMaintenance(schedule: MaintenanceSchedule, from: number): Span | null {
  const current = maintenanceSpan(schedule, from);
  if (current) return current;
  if (schedule.type === 'once') return schedule.startsAt > from ? { from: schedule.startsAt, to: schedule.endsAt } : null;
  const spec = parseCron(schedule.cron);
  if (!spec) return null;
  const [next] = nextRuns(spec, schedule.timeZone, from, 1);
  return next === undefined ? null : { from: next, to: next + schedule.durationMin * 60_000 };
}

export function maintenanceCovers(window: { resourceIds: string[]; schedule: MaintenanceSchedule | null; enabled: boolean }, resourceId: string | null, at: number): Span | null {
  if (!window.enabled || !window.schedule) return null;
  if (window.resourceIds.length && (!resourceId || !window.resourceIds.includes(resourceId))) return null;
  return maintenanceSpan(window.schedule, at);
}
