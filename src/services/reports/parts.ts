import type { DashboardSources } from '@/core/dashboards/model';
import { DASH, formatPercent } from '@/core/format/units';
import type { ReportCell, ReportChart, ReportColumn, ReportTable, ReportTick, Tone } from '@/core/reports/model';
import { MAX_REPORT_ROWS, niceTicks } from '@/core/reports/model';
import type { TickKind } from '@/core/time/ticks';
import { timeTicks } from '@/core/time/ticks';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { MetricNames } from '@/shared/i18n/dashboard-text';
import { sourceNames } from '@/shared/i18n/dashboard-text';
import { translateDynamic } from '@/shared/i18n/translate';

const X_TICKS = 6;

export interface Context {
  locale: Locale;
  numbers: string;
  timeZone: string;
  sources: DashboardSources;
  names: MetricNames;
  from: number;
  to: number;
  custom: boolean;
  safeErrors: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
  time: (at: number) => string;
  day: (at: number) => string;
  axis: (from: number, to: number, days?: boolean) => ReportTick[];
}

const TICK_LABELS: Record<TickKind, Intl.DateTimeFormatOptions> = {
  second: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  minute: { hour: '2-digit', minute: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: 'numeric' },
};

export function reportContext(input: { locale: Locale; timeZone: string; sources: DashboardSources; from: number; to: number; custom?: boolean; safeErrors: boolean }): Context {
  const numbers = NUMBER_LOCALE[input.locale];
  const full = new Intl.DateTimeFormat(numbers, { timeZone: input.timeZone, dateStyle: 'medium', timeStyle: 'short' });
  const date = new Intl.DateTimeFormat(numbers, { timeZone: 'UTC', dateStyle: 'medium' });
  return {
    locale: input.locale,
    numbers,
    timeZone: input.timeZone,
    sources: input.sources,
    names: sourceNames(input.sources),
    from: input.from,
    to: input.to,
    custom: input.custom ?? false,
    safeErrors: input.safeErrors,
    t: (key, params) => translateDynamic(input.locale, key, params, key),
    time: (at) => full.format(at),
    day: (at) => date.format(at),
    axis: (from, to, days = false) => {
      const timeZone = days ? 'UTC' : input.timeZone;
      return timeTicks(from, to, X_TICKS, timeZone)
        .filter((tick) => !days || tick.kind === 'day' || tick.kind === 'month')
        .map(({ at, kind }) => ({ at, label: new Intl.DateTimeFormat(numbers, { ...TICK_LABELS[kind], timeZone }).format(at) }));
    },
  };
}

export function minMax(values: Iterable<number>): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === Number.POSITIVE_INFINITY ? null : { min, max };
}

export function column(context: Context, name: string, type: ReportColumn['type'] = 'text'): ReportColumn {
  return { label: context.t(`dashboards.report.col.${name}`), type };
}

export function textCell(value: string | null | undefined): ReportCell {
  return value === null || value === undefined || value === '' ? { v: null, t: DASH } : { v: value, t: value };
}

export function numberCell(value: number | null | undefined, text: string): ReportCell {
  return value === null || value === undefined || !Number.isFinite(value) ? { v: null, t: DASH } : { v: value, t: text };
}

export function timeCell(context: Context, at: number | null | undefined): ReportCell {
  return at === null || at === undefined || !Number.isFinite(at) ? { v: null, t: DASH } : { v: at, t: context.time(at) };
}

/** A day without a clock: its ISO date in the files, so that no time zone can move it, and the reader's wording on paper. */
export function dayCell(context: Context, at: number | null): ReportCell {
  return at === null ? { v: null, t: DASH } : { v: new Date(at).toISOString().slice(0, 10), t: context.day(at) };
}

export function shareCell(context: Context, share: number | null, digits = 1): ReportCell {
  return numberCell(share, formatPercent(share, context.numbers, digits));
}

export function changeText(context: Context, share: number): string {
  return new Intl.NumberFormat(context.numbers, { style: 'percent', maximumFractionDigits: Math.abs(share) < 0.1 ? 1 : 0, signDisplay: 'exceptZero' }).format(share);
}

export function changeCell(context: Context, share: number | null): ReportCell {
  return numberCell(share, share === null ? DASH : changeText(context, share));
}

export function notes(...items: (string | null | undefined | false)[]): string | undefined {
  const kept = items.filter((item): item is string => Boolean(item));
  return kept.length ? kept.join(' · ') : undefined;
}

export function moreNote(context: Context, count: number): string | false {
  return count > 0 && context.t('dashboards.widget.more', { count });
}

export function thresholdsNote(context: Context, warn: number | null, crit: number | null, format: (value: number | null) => string): string | false {
  return (warn !== null || crit !== null) && context.t('dashboards.report.thresholds', { warn: format(warn), crit: format(crit) });
}

export function yTicks(values: Iterable<number>, format: (value: number) => string): ReportTick[] {
  const range = minMax(values) ?? { min: 0, max: 1 };
  return niceTicks(Math.min(0, range.min), range.max, 4).map((at) => ({ at, label: format(at) }));
}

interface Points {
  label: string;
  points: { at: number; value: number }[];
}

function withGaps(points: Points['points']): [number, number | null][] {
  if (points.length < 3) return points.map((point) => [point.at, point.value]);
  const steps = points
    .slice(1)
    .map((point, index) => point.at - points[index].at)
    .filter((step) => step > 0)
    .sort((a, b) => a - b);
  const median = steps[Math.floor(steps.length / 2)] ?? 0;
  const out: [number, number | null][] = [];
  points.forEach((point, index) => {
    if (index > 0 && median > 0 && point.at - points[index - 1].at > median * 3) out.push([point.at - median, null]);
    out.push([point.at, point.value]);
  });
  return out;
}

export function lineChart(context: Context, series: Points[], format: (value: number) => string, from: number, to: number, days = false): ReportChart {
  const end = Math.max(to, from + 1);
  return {
    type: 'line',
    from,
    to: end,
    series: series.map((item) => ({ label: item.label, points: withGaps(item.points) })),
    y: yTicks(
      series.flatMap((item) => item.points.map((point) => point.value)),
      format,
    ),
    x: context.axis(from, end, days),
  };
}

export function barChart(categories: string[], series: { label: string; values: (number | null)[] }[], format: (value: number) => string): ReportChart {
  return {
    type: 'bar',
    categories,
    series,
    y: yTicks(
      series.flatMap((item) => item.values.filter((value): value is number => value !== null)),
      format,
    ),
  };
}

export function summaryTable(context: Context, series: { label: string; points: { value: number }[]; format: (value: number) => string }[]): ReportTable {
  const rows = series.map((item) => {
    const values = item.points.map((point) => point.value).filter(Number.isFinite);
    const range = minMax(values);
    const last = values.length ? values[values.length - 1] : null;
    const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return [textCell(item.label), numberCell(last, last === null ? DASH : item.format(last)), numberCell(avg, avg === null ? DASH : item.format(avg)), numberCell(range?.min, range ? item.format(range.min) : DASH), numberCell(range?.max, range ? item.format(range.max) : DASH)];
  });
  return { columns: [column(context, 'series'), column(context, 'last', 'number'), column(context, 'avg', 'number'), column(context, 'min', 'number'), column(context, 'max', 'number')], rows, total: rows.length };
}

export function seriesData(context: Context, series: Points[]): ReportTable {
  const times = [...new Set(series.flatMap((item) => item.points.map((point) => point.at)))].sort((a, b) => a - b);
  const lookup = series.map((item) => new Map(item.points.map((point) => [point.at, point.value])));
  const rows = times.slice(-MAX_REPORT_ROWS).map((at) => [timeCell(context, at), ...lookup.map((values) => numberCell(values.get(at) ?? null, String(values.get(at) ?? '')))]);
  return { columns: [column(context, 'time', 'time'), ...series.map((item) => ({ label: item.label, type: 'number' as const }))], rows, total: times.length };
}

export function toneOf(count: number, tone: Tone): Tone | null {
  return count > 0 ? tone : null;
}
