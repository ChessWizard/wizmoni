import { z } from 'zod';
import { MODEL_PATTERN } from './models';
import type { Effort, Risk } from './prompts';
import { DEFAULT_MODEL, EFFORTS, OUTPUT_LANGUAGES, RISKS } from './prompts';

export const PERIODIC_ANALYSES = ['system', 'forecast', 'whatif'] as const;
export type PeriodicAnalysis = (typeof PERIODIC_ANALYSES)[number];

export const PERIODIC_KIND: Record<PeriodicAnalysis, string> = { system: 'system', forecast: 'forecast', whatif: 'capacity' };

export const NOTIFY_LEVELS = [...RISKS, 'never'] as const;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];

export const PERIODIC_LIMITS = { everyHours: { min: 1, max: 168 }, dailyLimit: { min: 1, max: 200 }, ids: 200 } as const;

export function isPeriodicAnalysis(value: unknown): value is PeriodicAnalysis {
  return typeof value === 'string' && (PERIODIC_ANALYSES as readonly string[]).includes(value);
}

export interface PeriodicDefaults {
  enabled: boolean;
  everyHours: number;
  effort: Effort;
  dailyLimit: number;
}

export const PERIODIC_DEFAULTS: Record<PeriodicAnalysis, PeriodicDefaults> = {
  system: { enabled: false, everyHours: 24, effort: 'high', dailyLimit: 10 },
  forecast: { enabled: false, everyHours: 12, effort: 'high', dailyLimit: 20 },
  whatif: { enabled: false, everyHours: 24, effort: 'high', dailyLimit: 10 },
};

const idList = z.array(z.string().trim().min(1).max(64)).max(PERIODIC_LIMITS.ids);

function itemSchema(defaults: PeriodicDefaults) {
  return z.object({
    enabled: z.boolean().catch(defaults.enabled).default(defaults.enabled),
    everyHours: z.number().int().min(PERIODIC_LIMITS.everyHours.min).max(PERIODIC_LIMITS.everyHours.max).catch(defaults.everyHours).default(defaults.everyHours),
    model: z.string().trim().regex(MODEL_PATTERN).catch(DEFAULT_MODEL).default(DEFAULT_MODEL),
    effort: z.enum(EFFORTS).catch(defaults.effort).default(defaults.effort),
    dailyLimit: z.number().int().min(PERIODIC_LIMITS.dailyLimit.min).max(PERIODIC_LIMITS.dailyLimit.max).catch(defaults.dailyLimit).default(defaults.dailyLimit),
    language: z.enum(OUTPUT_LANGUAGES).catch('en').default('en'),
    notifyRisk: z.enum(NOTIFY_LEVELS).catch('high').default('high'),
    skipUnchanged: z.boolean().catch(true).default(true),
    projectIds: idList.catch([]).default([]),
    resourceIds: idList.catch([]).default([]),
  });
}

export const periodicSettingsSchema = z.object({
  system: itemSchema(PERIODIC_DEFAULTS.system).prefault({}),
  forecast: itemSchema(PERIODIC_DEFAULTS.forecast).prefault({}),
  whatif: itemSchema(PERIODIC_DEFAULTS.whatif).prefault({}),
});
export type PeriodicSettings = z.infer<typeof periodicSettingsSchema>;
export type PeriodicItem = PeriodicSettings[PeriodicAnalysis];

const itemInputSchema = z.object({
  enabled: z.boolean(),
  everyHours: z.number().int().min(PERIODIC_LIMITS.everyHours.min).max(PERIODIC_LIMITS.everyHours.max),
  model: z.string().trim().max(100).regex(MODEL_PATTERN, 'claudeAnalyses.error.model'),
  effort: z.enum(EFFORTS),
  dailyLimit: z.number().int().min(PERIODIC_LIMITS.dailyLimit.min).max(PERIODIC_LIMITS.dailyLimit.max),
  language: z.enum(OUTPUT_LANGUAGES),
  notifyRisk: z.enum(NOTIFY_LEVELS),
  skipUnchanged: z.boolean(),
  projectIds: idList,
  resourceIds: idList,
});

export const periodicInputSchema = z.object({ system: itemInputSchema, forecast: itemInputSchema, whatif: itemInputSchema });
export type PeriodicInput = z.infer<typeof periodicInputSchema>;

const HOUR_MS = 3_600_000;

export function startOfUtcDay(now: number): number {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return day.getTime();
}

export function nextRunAt(lastAt: number | null, everyHours: number, now: number): number {
  return lastAt === null ? now : Math.max(now, lastAt + everyHours * HOUR_MS);
}

export function isDue(lastAt: number | null, everyHours: number, now: number): boolean {
  return lastAt === null || now - lastAt >= everyHours * HOUR_MS;
}

export function inScope(item: Pick<PeriodicItem, 'projectIds'>, projectId: string): boolean {
  return !item.projectIds.length || item.projectIds.includes(projectId);
}

export function resourceInScope(item: Pick<PeriodicItem, 'resourceIds'>, resourceId: string): boolean {
  return !item.resourceIds.length || item.resourceIds.includes(resourceId);
}

export function budgetLeft(used: number, dailyLimit: number): number {
  return Math.max(0, dailyLimit - used);
}

export interface PeriodicLast {
  checkedAt: number | null;
  running: boolean;
}

export interface PlannedRun {
  analysis: PeriodicAnalysis;
  projectId: string;
}

export interface PlanInput {
  settings: PeriodicSettings;
  projectIds: string[];
  last: (analysis: PeriodicAnalysis, projectId: string) => PeriodicLast;
  usedToday: Record<PeriodicAnalysis, number>;
  now: number;
  perTick?: number;
}

export function planPeriodicRuns(input: PlanInput): PlannedRun[] {
  const perTick = input.perTick ?? 1;
  const out: PlannedRun[] = [];
  for (const analysis of PERIODIC_ANALYSES) {
    const item = input.settings[analysis];
    if (!item.enabled) continue;
    let left = budgetLeft(input.usedToday[analysis] ?? 0, item.dailyLimit);
    let started = 0;
    for (const projectId of input.projectIds) {
      if (left <= 0 || started >= perTick) break;
      if (!inScope(item, projectId)) continue;
      const last = input.last(analysis, projectId);
      if (last.running) continue;
      if (!isDue(last.checkedAt, item.everyHours, input.now)) continue;
      out.push({ analysis, projectId });
      left -= 1;
      started += 1;
    }
  }
  return out;
}

export function shouldNotify(risk: Risk, level: NotifyLevel): boolean {
  if (level === 'never') return false;
  return RISKS.indexOf(risk) >= RISKS.indexOf(level);
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stable(entry)}`).join(',')}}`;
}

export function fingerprint(value: unknown): string {
  const text = stable(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}-${text.length.toString(36)}`;
}

export function roughly(value: number | null | undefined, digits = 2): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value === 0) return 0;
  const exponent = digits - 1 - Math.floor(Math.log10(Math.abs(value)));
  if (exponent >= 0) return Math.round(value * 10 ** exponent) / 10 ** exponent;
  const step = 10 ** -exponent;
  return Math.round(value / step) * step;
}

export function dayOf(at: number | null | undefined): string | null {
  if (at === null || at === undefined || !Number.isFinite(at)) return null;
  return new Date(at).toISOString().slice(0, 10);
}
