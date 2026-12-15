import { z } from 'zod';
import type { DashboardRange, WidgetKind } from '@/core/dashboards/model';
import { DASHBOARD_RANGES } from '@/core/dashboards/model';
import { isTimeZone, nextRuns, parseCron } from '@/core/flows/cron';

export const REPORT_FORMATS = ['pdf', 'xlsx', 'csv'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const REPORT_CADENCES = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type ReportCadence = (typeof REPORT_CADENCES)[number];
export const REPORT_LINK_DAYS = 14;
export const REPORT_KEEP_DAYS = 90;
export const MAX_SCHEDULES = 10;
export const MAX_REPORT_ROWS = 5_000;
export const PDF_ROWS = 40;
export const PDF_COLUMNS = 8;
export const REPORT_NOTE_MAX = 500;
export const MAX_REPORT_DAYS = 366;
export const REPORT_POINTS = 240;
export const PERIOD_PRESETS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth'] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export type ReportRange = DashboardRange | 'custom';

export interface ReportWindow {
  from: number;
  to: number;
}

export type Tone = 'ok' | 'warn' | 'crit';

export interface ReportCell {
  v: string | number | null;
  t: string;
}

export interface ReportColumn {
  label: string;
  type: 'text' | 'number' | 'time';
}

export interface ReportTable {
  columns: ReportColumn[];
  rows: ReportCell[][];
  total: number;
}

export interface ReportTick {
  at: number;
  label: string;
}

export interface ReportSeries {
  label: string;
  points: [number, number | null][];
}

export type ReportChart =
  | { type: 'line'; from: number; to: number; series: ReportSeries[]; y: ReportTick[]; x: ReportTick[] }
  | { type: 'bar'; categories: string[]; series: { label: string; values: (number | null)[] }[]; y: ReportTick[] };

export interface ReportFact {
  label: string;
  value: string;
  tone?: Tone | null;
}

export interface ReportBlock {
  id: string;
  kind: WidgetKind;
  title: string;
  subtitle: string;
  value?: { text: string; caption: string; tone: Tone | null };
  facts?: ReportFact[];
  progress?: { ratio: number; tone: Tone | null };
  chart?: ReportChart;
  table?: ReportTable;
  data?: ReportTable;
  paragraphs?: string[];
  note?: string;
  error?: string;
}

export interface ReportText {
  title: string;
  page: string;
  rows: string;
  columns: string;
  generated: string;
  period: string;
  project: string;
  timeZone: string;
  range: string;
  link: string;
  empty: string;
  summary: string;
  details: string;
  widget: string;
  kind: string;
  value: string;
  field: string;
  note: string;
  description: string;
}

export interface ReportSnapshot {
  version: 1;
  title: string;
  description: string;
  project: string;
  brand: string;
  numberLocale: string;
  timeZone: string;
  range: ReportRange;
  rangeLabel: string;
  from: number;
  to: number;
  generatedAt: number;
  generatedLabel: string;
  periodLabel: string;
  link: string | null;
  text: ReportText;
  blocks: ReportBlock[];
}

export function isReportFormat(value: unknown): value is ReportFormat {
  return typeof value === 'string' && (REPORT_FORMATS as readonly string[]).includes(value);
}

export function niceTicks(min: number, max: number, count = 4): number[] {
  let low = Number.isFinite(min) ? min : 0;
  let high = Number.isFinite(max) ? max : 1;
  if (low > high) [low, high] = [high, low];
  if (low === high) {
    const pad = Math.abs(low) * 0.1 || 1;
    low -= pad;
    high += pad;
  }
  const raw = (high - low) / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= raw) ?? 10 * magnitude;
  const start = Math.floor(low / step) * step;
  const end = Math.ceil(high / step) * step;
  const out: number[] = [];
  for (let index = 0; start + index * step <= end + step / 2 && index < 50; index += 1) out.push(Number((start + index * step).toPrecision(12)));
  return out;
}

export function fillText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

const TURKISH: Record<string, string> = { ı: 'i', İ: 'I', ğ: 'g', Ğ: 'G', ş: 's', Ş: 'S', ç: 'c', Ç: 'C', ö: 'o', Ö: 'O', ü: 'u', Ü: 'U' };

export function asciiSlug(text: string, max = 60): string {
  const plain = [...text].map((char) => TURKISH[char] ?? char).join('').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const slug = plain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || 'report';
}

const WALL = new Map<string, Intl.DateTimeFormat>();

function wallFormat(timeZone: string): Intl.DateTimeFormat {
  let format = WALL.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    WALL.set(timeZone, format);
  }
  return format;
}

export function wallTime(at: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = wallFormat(timeZone).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour') % 24, minute: part('minute'), second: part('second') };
}

export function zoneOffsetMs(at: number, timeZone: string): number {
  const wall = wallTime(at, timeZone);
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(at / 1000) * 1000;
}

export function isoWallTime(at: number, timeZone: string): string {
  const wall = wallTime(at, timeZone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)} ${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}`;
}

export function reportFileName(snapshot: Pick<ReportSnapshot, 'title' | 'generatedAt' | 'timeZone'> & Partial<Pick<ReportSnapshot, 'range' | 'from' | 'to'>>, extension: string): string {
  const minute = (at: number) => isoWallTime(at, snapshot.timeZone).slice(0, 16).replace(/[: ]/g, '-');
  if (snapshot.range === 'custom' && snapshot.from !== undefined && snapshot.to !== undefined) {
    const midnight = (at: number) => isoWallTime(at, snapshot.timeZone).endsWith('00:00:00');
    const whole = midnight(snapshot.from) && midnight(snapshot.to);
    const stamp = (at: number) => (whole ? isoWallTime(at, snapshot.timeZone).slice(0, 10) : minute(at));
    const start = stamp(snapshot.from);
    const end = stamp(snapshot.to - 1);
    return `${asciiSlug(snapshot.title)}-${start === end ? start : `${start}_${end}`}.${extension}`;
  }
  return `${asciiSlug(snapshot.title)}-${minute(snapshot.generatedAt)}.${extension}`;
}

interface WallDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  timed: boolean;
}

const DATE_INPUT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;

export function parseDateInput(value: string | null | undefined): WallDate | null {
  const match = DATE_INPUT.exec((value ?? '').trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const timed = match[4] !== undefined;
  const hour = timed ? Number(match[4]) : 0;
  const minute = timed ? Number(match[5]) : 0;
  if (year < 1970 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day, hour, minute, timed };
}

export function zonedEpoch(wall: Pick<WallDate, 'year' | 'month' | 'day' | 'hour' | 'minute'>, timeZone: string): number {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const first = guess - zoneOffsetMs(guess, timeZone);
  return guess - zoneOffsetMs(first, timeZone);
}

function dayAfter(wall: WallDate): WallDate {
  const next = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: 0, minute: 0, timed: false };
}

export type PeriodError = 'dashboards.report.error.dates' | 'dashboards.report.error.order' | 'dashboards.report.error.future' | 'dashboards.report.error.tooLong';

export function customWindow(input: { startDate: string | null | undefined; endDate: string | null | undefined; timeZone: string; now: number }): ReportWindow | { error: PeriodError } {
  const start = parseDateInput(input.startDate);
  const end = parseDateInput(input.endDate);
  if (!start || !end || !isTimeZone(input.timeZone)) return { error: 'dashboards.report.error.dates' };
  const from = zonedEpoch(start, input.timeZone);
  const until = end.timed ? zonedEpoch(end, input.timeZone) + 60_000 : zonedEpoch(dayAfter(end), input.timeZone);
  if (until <= from) return { error: 'dashboards.report.error.order' };
  if (from >= input.now) return { error: 'dashboards.report.error.future' };
  const to = Math.min(until, input.now);
  if (to - from > MAX_REPORT_DAYS * 86_400_000) return { error: 'dashboards.report.error.tooLong' };
  return { from, to };
}

export function requestedWindow(params: { get(name: string): string | null }, timeZone: string, now: number): ReportWindow | null | { error: PeriodError } {
  const startDate = params.get('startDate');
  const endDate = params.get('endDate');
  if (!startDate && !endDate) return null;
  return customWindow({ startDate, endDate, timeZone, now });
}

function wallDay(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function dateInput(at: number, timeZone: string): string {
  return isoWallTime(at, timeZone).slice(0, 16).replace(' ', 'T');
}

export function periodPresets(now: number, timeZone: string): { key: PeriodPreset; startDate: string; endDate: string }[] {
  const today = wallTime(now, timeZone);
  const weekday = (new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay() + 6) % 7;
  const span = (start: [number, number, number], end: [number, number, number]) => ({ startDate: `${wallDay(...start)}T00:00`, endDate: `${wallDay(...end)}T23:59` });
  const { year, month, day } = today;
  return [
    { key: 'today', ...span([year, month, day], [year, month, day]) },
    { key: 'yesterday', ...span([year, month, day - 1], [year, month, day - 1]) },
    { key: 'thisWeek', ...span([year, month, day - weekday], [year, month, day]) },
    { key: 'lastWeek', ...span([year, month, day - weekday - 7], [year, month, day - weekday - 1]) },
    { key: 'thisMonth', ...span([year, month, 1], [year, month, day]) },
    { key: 'lastMonth', ...span([year, month - 1, 1], [year, month, 0]) },
  ];
}

export const reportScheduleSchema = z
  .object({
    channelId: z.string().trim().min(1, 'dashboards.report.error.channel').max(64),
    cadence: z.enum(REPORT_CADENCES),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59).default(0),
    weekday: z.number().int().min(0).max(6).nullable().default(null),
    monthday: z.number().int().min(1).max(28).nullable().default(null),
    timeZone: z.string().trim().min(1).max(64).refine(isTimeZone, 'dashboards.report.error.timeZone'),
    range: z.enum(DASHBOARD_RANGES),
    formats: z
      .array(z.enum(REPORT_FORMATS))
      .min(1, 'dashboards.report.error.formats')
      .max(REPORT_FORMATS.length)
      .transform((formats) => REPORT_FORMATS.filter((format) => formats.includes(format))),
    note: z.string().trim().max(REPORT_NOTE_MAX).default(''),
    enabled: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    if (value.cadence === 'weekly' && value.weekday === null) context.addIssue({ code: 'custom', path: ['weekday'], message: 'dashboards.report.error.weekday' });
    if (value.cadence === 'monthly' && value.monthday === null) context.addIssue({ code: 'custom', path: ['monthday'], message: 'dashboards.report.error.monthday' });
  })
  .transform((value) => ({ ...value, weekday: value.cadence === 'weekly' ? value.weekday : null, monthday: value.cadence === 'monthly' ? value.monthday : null }));

export type ReportScheduleInput = z.infer<typeof reportScheduleSchema>;

export const sendReportSchema = z.object({
  channelId: z.string().trim().min(1, 'dashboards.report.error.channel').max(64),
  range: z.enum(DASHBOARD_RANGES),
  startDate: z.string().trim().max(32).optional(),
  endDate: z.string().trim().max(32).optional(),
  formats: z
    .array(z.enum(REPORT_FORMATS))
    .min(1, 'dashboards.report.error.formats')
    .max(REPORT_FORMATS.length)
    .transform((formats) => REPORT_FORMATS.filter((format) => formats.includes(format))),
  note: z.string().trim().max(REPORT_NOTE_MAX).default(''),
  timeZone: z.string().trim().min(1).max(64).refine(isTimeZone, 'dashboards.report.error.timeZone'),
});

export type SendReportInput = z.infer<typeof sendReportSchema>;

export function cadenceCron(schedule: Pick<ReportScheduleInput, 'cadence' | 'hour' | 'minute' | 'weekday' | 'monthday'>): string {
  const time = `${schedule.minute} ${schedule.hour}`;
  switch (schedule.cadence) {
    case 'weekdays':
      return `${time} * * 1-5`;
    case 'weekly':
      return `${time} * * ${schedule.weekday ?? 1}`;
    case 'monthly':
      return `${time} ${schedule.monthday ?? 1} * *`;
    default:
      return `${time} * * *`;
  }
}

export function nextReportRun(schedule: Pick<ReportScheduleInput, 'cadence' | 'hour' | 'minute' | 'weekday' | 'monthday' | 'timeZone'>, from: number): number | null {
  const spec = parseCron(cadenceCron(schedule));
  if (!spec || !isTimeZone(schedule.timeZone)) return null;
  return nextRuns(spec, schedule.timeZone, from, 1)[0] ?? null;
}
