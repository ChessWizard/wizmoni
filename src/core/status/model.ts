import { z } from 'zod';
import { ACCENT_COLOR, STATUS_LAYOUTS, STATUS_THEMES, isValidDomain, normalizeDomain } from './design';
import type { DayUnits, SignalKind, SignalLevel } from './signals';
import { HOUR_MS, defaultSignals, signalSettingsSchema } from './signals';

export const STATUS_LEVELS = ['operational', 'maintenance', 'degraded', 'partial', 'major'] as const;
export type StatusLevel = (typeof STATUS_LEVELS)[number];

export const COMPONENT_SOURCES = ['check', 'slo', 'resource'] as const;
export type ComponentSource = (typeof COMPONENT_SOURCES)[number];

export const UPTIME_DAYS = [30, 60, 90] as const;
export const HISTORY_DAYS = [7, 14, 30, 60, 90] as const;
export const MAX_COMPONENTS = 30;
export const DAY_MS = 86_400_000;
export const DEFAULT_TARGET = 0.999;

export type LiveSignal = 'up' | 'degraded' | 'partial' | 'down' | 'unknown';
export type PublicSeverity = 'CRIT' | 'WARN' | 'INFO';

export const AUTO_INCIDENTS = ['off', 'CRIT', 'WARN', 'INFO'] as const;
export type AutoIncidents = (typeof AUTO_INCIDENTS)[number];

export const STATUS_IMPACTS = ['none', 'degraded', 'partial', 'major'] as const;
export type StatusImpact = (typeof STATUS_IMPACTS)[number];

export const UPDATE_STATUSES = ['investigating', 'identified', 'monitoring'] as const;
export type UpdateStatus = (typeof UPDATE_STATUSES)[number];

export type Shown = 'public' | 'auto' | 'hidden' | 'off';

export const STATUS_DOMAIN_HEADER = 'x-wizmoni-status-domain';

export const PUBLIC_REASONS = ['slow', 'errors', 'down', 'internal', 'incident', 'maintenance'] as const;
export type PublicReason = (typeof PUBLIC_REASONS)[number];

export const MAX_EXTRA_SOURCES = 3;

const RANK: Record<StatusLevel, number> = { operational: 0, maintenance: 1, degraded: 2, partial: 3, major: 4 };

function oneOf<T extends number>(values: readonly T[], message: string) {
  return z.custom<T>((value) => typeof value === 'number' && (values as readonly number[]).includes(value), { message });
}

const sourceRefSchema = z.object({ type: z.enum(COMPONENT_SOURCES), id: z.string().trim().min(1, 'statusPage.error.source').max(64) });
export type SourceRef = z.infer<typeof sourceRefSchema>;

export const statusComponentSchema = z.object({
  id: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(1, 'statusPage.error.componentName').max(80, 'statusPage.error.componentName'),
  description: z.string().trim().max(200).default(''),
  group: z.string().trim().max(60).default(''),
  source: sourceRefSchema,
  extra: z.array(sourceRefSchema).max(MAX_EXTRA_SOURCES, 'statusPage.error.tooManySources').default(() => []),
  automatic: z.boolean().default(true),
  signals: signalSettingsSchema.default(defaultSignals),
});
export type StatusComponent = z.infer<typeof statusComponentSchema>;

export function componentSources(component: Pick<StatusComponent, 'source' | 'extra'>): SourceRef[] {
  const seen = new Set<string>();
  const out: SourceRef[] = [];
  for (const source of [component.source, ...(component.extra ?? [])]) {
    const key = `${source.type}:${source.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  return out;
}

export const STATUS_SLUG = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

export const statusPageInputSchema = z
  .object({
    enabled: z.boolean(),
    slug: z.string().trim().toLowerCase().regex(STATUS_SLUG, 'statusPage.error.slug'),
    title: z.string().trim().min(1, 'statusPage.error.title').max(80, 'statusPage.error.title'),
    description: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .default(null)
      .transform((value) => value || null),
    components: z.array(statusComponentSchema).max(MAX_COMPONENTS, 'statusPage.error.tooMany'),
    uptimeDays: oneOf(UPTIME_DAYS, 'statusPage.error.days'),
    historyDays: oneOf(HISTORY_DAYS, 'statusPage.error.days'),
    noindex: z.boolean().default(true),
    domain: z
      .string()
      .max(300, 'statusPage.error.domain')
      .nullable()
      .default(null)
      .transform((value) => (value ? normalizeDomain(value) : null) || null)
      .refine((value) => value === null || isValidDomain(value), { message: 'statusPage.error.domain' }),
    theme: z.enum(STATUS_THEMES).default('classic'),
    layout: z.enum(STATUS_LAYOUTS).default('standard'),
    accent: z
      .string()
      .trim()
      .toLowerCase()
      .nullable()
      .default(null)
      .transform((value) => value || null)
      .refine((value) => value === null || ACCENT_COLOR.test(value), { message: 'statusPage.error.accent' }),
    autoIncidents: z.enum(AUTO_INCIDENTS).default('off'),
  })
  .refine((value) => new Set(value.components.map((component) => component.id)).size === value.components.length, { message: 'statusPage.error.duplicate' })
  .refine((value) => !value.enabled || value.components.length > 0, { message: 'statusPage.error.noComponents' });
export type StatusPageInput = z.infer<typeof statusPageInputSchema>;

export const statusPreviewSchema = z.object({
  title: z.string().trim().max(80, 'statusPage.error.title').default(''),
  description: z.string().trim().max(500).nullable().default(null),
  components: z.array(statusComponentSchema.extend({ name: z.string().trim().max(80, 'statusPage.error.componentName').default('') })).max(MAX_COMPONENTS, 'statusPage.error.tooMany'),
  uptimeDays: oneOf(UPTIME_DAYS, 'statusPage.error.days'),
  historyDays: oneOf(HISTORY_DAYS, 'statusPage.error.days'),
  theme: z.enum(STATUS_THEMES).default('classic'),
  layout: z.enum(STATUS_LAYOUTS).default('standard'),
  accent: z
    .string()
    .trim()
    .toLowerCase()
    .nullable()
    .default(null)
    .transform((value) => (value && ACCENT_COLOR.test(value) ? value : null)),
  autoIncidents: z.enum(AUTO_INCIDENTS).default('off'),
});
export type StatusPreviewInput = z.infer<typeof statusPreviewSchema>;

const componentIds = z.array(z.string().min(1).max(40)).max(MAX_COMPONENTS).default([]);

export const reportIncidentSchema = z.object({
  title: z.string().trim().min(1, 'statusPage.error.incidentTitle').max(200, 'statusPage.error.incidentTitle'),
  impact: z.enum(STATUS_IMPACTS),
  components: componentIds,
  message: z.string().trim().max(4000).default(''),
  status: z.enum(UPDATE_STATUSES).default('investigating'),
  page: z.boolean().default(false),
});
export type ReportIncidentInput = z.infer<typeof reportIncidentSchema>;

export const statusUpdateSchema = z.object({ text: z.string().trim().min(1, 'statusPage.error.updateText').max(4000, 'statusPage.error.updateText'), status: z.enum(UPDATE_STATUSES).nullable().default(null) });

export const statusResolveSchema = z.object({ text: z.string().trim().max(4000, 'statusPage.error.updateText').default('') });

export const statusDisplaySchema = z.object({
  shown: z.boolean(),
  publicTitle: z.string().trim().max(200, 'statusPage.error.incidentTitle').default(''),
  impact: z.enum(STATUS_IMPACTS).nullable().default(null),
  components: componentIds,
});
export type StatusDisplayInput = z.infer<typeof statusDisplaySchema>;

export function readComponents(value: unknown): StatusComponent[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: StatusComponent[] = [];
  for (const item of value) {
    let parsed = statusComponentSchema.safeParse(item);
    if (!parsed.success && item && typeof item === 'object') parsed = statusComponentSchema.safeParse({ ...item, extra: undefined, signals: undefined });
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
  }
  return out.slice(0, MAX_COMPONENTS);
}

export function nextComponentId(components: { id: string }[]): string {
  let top = 0;
  for (const component of components) {
    const match = /^c(\d+)$/.exec(component.id);
    if (match) top = Math.max(top, Number(match[1]));
  }
  return `c${top + 1}`;
}

export function slugFrom(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : `${slug || 'status'}-page`.slice(0, 48);
}

export function worstLevel(levels: StatusLevel[]): StatusLevel {
  return levels.reduce<StatusLevel>((worst, level) => (RANK[level] > RANK[worst] ? level : worst), 'operational');
}

export function levelOfSeverity(severity: PublicSeverity): StatusLevel {
  return severity === 'CRIT' ? 'major' : severity === 'WARN' ? 'partial' : 'degraded';
}

export function levelOfSignal(signal: LiveSignal): StatusLevel {
  if (signal === 'down') return 'major';
  if (signal === 'partial') return 'partial';
  if (signal === 'degraded') return 'degraded';
  return 'operational';
}

export function readImpact(value: unknown): StatusImpact | null {
  return (STATUS_IMPACTS as readonly unknown[]).includes(value) ? (value as StatusImpact) : null;
}

export function readAuto(value: unknown): AutoIncidents {
  return (AUTO_INCIDENTS as readonly unknown[]).includes(value) ? (value as AutoIncidents) : 'off';
}

export function impactLevel(severity: PublicSeverity, impact: StatusImpact | null): StatusLevel | null {
  if (impact === 'none') return null;
  return impact ?? levelOfSeverity(severity);
}

export function severityOfImpact(impact: StatusImpact): PublicSeverity {
  return impact === 'major' ? 'CRIT' : impact === 'partial' ? 'WARN' : 'INFO';
}

export function autoSeverities(auto: AutoIncidents): PublicSeverity[] {
  if (auto === 'CRIT') return ['CRIT'];
  if (auto === 'WARN') return ['CRIT', 'WARN'];
  if (auto === 'INFO') return ['CRIT', 'WARN', 'INFO'];
  return [];
}

export function shownOnPage(incident: { public: boolean; hidden: boolean; origin: string; severity: PublicSeverity; touches: boolean }, auto: AutoIncidents): Shown {
  if (incident.public) return 'public';
  if (incident.hidden) return 'hidden';
  return incident.origin === 'auto' && incident.touches && autoSeverities(auto).includes(incident.severity) ? 'auto' : 'off';
}

export function componentLevel(input: { live: LiveSignal; automatic: boolean; incidents: PublicSeverity[]; maintenance: boolean; declared?: StatusLevel[] }): StatusLevel {
  const levels = [...input.incidents.map(levelOfSeverity), ...(input.declared ?? [])];
  const declared = levels.length ? worstLevel(levels) : null;
  if (declared) return declared;
  if (input.maintenance) return 'maintenance';
  return input.automatic ? levelOfSignal(input.live) : 'operational';
}

export interface ComponentState {
  level: StatusLevel;
  reason: PublicReason | null;
  since: number | null;
  cause: 'incident' | 'maintenance' | 'signal' | 'manual' | 'clear';
}

export function liveOfLevel(level: SignalLevel): LiveSignal {
  if (level === 'major') return 'down';
  if (level === 'partial') return 'partial';
  return level === 'degraded' ? 'degraded' : 'up';
}

export function componentState(input: { automatic: boolean; declared: { level: StatusLevel; since: number }[]; maintenance: boolean; signal: { level: SignalLevel; kind: SignalKind | null; since: number | null } }): ComponentState {
  const level = componentLevel({ live: liveOfLevel(input.signal.level), automatic: input.automatic, incidents: [], declared: input.declared.map((item) => item.level), maintenance: input.maintenance });
  if (input.declared.length) return { level, reason: 'incident', since: Math.min(...input.declared.map((item) => item.since)), cause: 'incident' };
  if (input.maintenance) return { level, reason: 'maintenance', since: null, cause: 'maintenance' };
  if (!input.automatic) return { level, reason: null, since: null, cause: 'manual' };
  if (input.signal.level === 'operational' || !input.signal.kind) return { level, reason: null, since: null, cause: 'clear' };
  return { level, reason: input.signal.kind, since: input.signal.since, cause: 'signal' };
}

export function bannerReason(items: { level: StatusLevel; reason: PublicReason | null }[], level: StatusLevel): 'slow' | 'errors' | null {
  if (level !== 'degraded') return null;
  const reasons = new Set(items.filter((item) => item.level === 'degraded').map((item) => item.reason));
  if (reasons.size !== 1) return null;
  const [only] = reasons;
  return only === 'slow' || only === 'errors' ? only : null;
}

export function checkSignal(check: { enabled: boolean; lastOk: boolean | null; failures: number; failAfter: number }): LiveSignal {
  if (!check.enabled || check.lastOk === null) return 'unknown';
  if (check.lastOk) return 'up';
  return check.failures >= Math.max(1, check.failAfter) ? 'down' : 'degraded';
}

export function sloSignal(slo: { enabled: boolean; total: number; remaining: number | null; firing: string[] }): LiveSignal {
  if (!slo.enabled || slo.total <= 0) return 'unknown';
  if (slo.remaining !== null && slo.remaining <= 0) return 'partial';
  return slo.firing.length ? 'degraded' : 'up';
}

export function resourceSignal(resource: { enabled: boolean; status: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN' }): LiveSignal {
  if (!resource.enabled) return 'unknown';
  if (resource.status === 'DOWN') return 'down';
  if (resource.status === 'DEGRADED') return 'degraded';
  return resource.status === 'UP' ? 'up' : 'unknown';
}

export function uptimeLevel(ratio: number | null, target = DEFAULT_TARGET): StatusLevel | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  const allowance = Math.max(1e-6, 1 - target);
  if (ratio >= target - 1e-9) return 'operational';
  if (ratio >= 1 - allowance * 10) return 'degraded';
  if (ratio >= 1 - allowance * 50) return 'partial';
  return 'major';
}

export function dayKeyOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function dayStart(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

export interface DayBar {
  day: string;
  uptime: number | null;
  level: StatusLevel | null;
  incidents: number;
  coverage?: number | null;
  partial?: boolean;
}

function ratio(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function dayBars(input: {
  days: number;
  end: number;
  uptime?: Map<string, number>;
  units?: Map<string, DayUnits>;
  hourly?: boolean;
  incidents: { from: number; to: number | null; severity: PublicSeverity }[];
  target?: number;
  assumeUp: boolean;
}): DayBar[] {
  const last = dayStart(input.end);
  const out: DayBar[] = [];
  for (let index = input.days - 1; index >= 0; index -= 1) {
    const from = last - index * DAY_MS;
    const to = from + DAY_MS;
    const day = dayKeyOf(from);
    const touching = input.incidents.filter((incident) => incident.from < to && (incident.to ?? input.end) >= from);
    const units = input.units?.get(day);
    const measured = input.units ? (units && units.total > 0 ? ratio(units.good / units.total) : null) : input.uptime?.has(day) ? ratio(input.uptime.get(day) ?? 0) : null;
    const today = input.end < to;
    const hours = today ? Math.max(1, Math.ceil((input.end - from) / HOUR_MS)) : 24;
    const coverage = input.units && input.hourly ? Math.min(1, (units?.total ?? 0) / hours) : null;
    const fromUptime = uptimeLevel(measured, input.target);
    const fromIncidents = touching.length ? worstLevel(touching.map((incident) => levelOfSeverity(incident.severity))) : null;
    const levels = [fromUptime, fromIncidents].filter((level): level is StatusLevel => level !== null);
    const level = levels.length ? worstLevel(levels) : input.assumeUp ? 'operational' : null;
    out.push({ day, uptime: measured, level, incidents: touching.length, coverage, partial: today || (coverage !== null && coverage > 0 && coverage < 1) });
  }
  return out;
}

export function periodUptime(bars: DayBar[]): number | null {
  const measured = bars.map((bar) => bar.uptime).filter((value): value is number => value !== null);
  if (!measured.length) return null;
  return measured.reduce((sum, value) => sum + value, 0) / measured.length;
}

export function publicStatusOf(incident: { status: 'OPEN' | 'ACKNOWLEDGED' | 'MONITORING' | 'RESOLVED'; lastUpdateStatus: string | null }): 'investigating' | 'identified' | 'monitoring' | 'resolved' {
  if (incident.status === 'RESOLVED') return 'resolved';
  const declared = incident.lastUpdateStatus;
  if (declared === 'investigating' || declared === 'identified' || declared === 'monitoring') return declared;
  if (incident.status === 'MONITORING') return 'monitoring';
  if (incident.status === 'ACKNOWLEDGED') return 'identified';
  return 'investigating';
}

export function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char] ?? char);
}
