import type { Access } from '@/core/auth/claims';
import type { DashboardRange, DashboardSources, Widget, WidgetOf } from '@/core/dashboards/model';
import { aggregatePoints, formatMetric, metricUnit, readWidgets, statTone } from '@/core/dashboards/model';
import type { ArrangedColumn, LineSeries, QueryTable } from '@/core/dashboards/query';
import { OTHER, aggregateOf, arrangeColumns, barData, columnLabel, formatQueryValue, isNumericColumn, isTimeColumn, lineSeries, numberOf, pieData, resolveMapping, timeOf, unitOf, usesWindow, visibleColumns } from '@/core/dashboards/query';
import type { ColumnUnit } from '@/core/explorer/catalog';
import { formatDuration, formatNumber, formatPercent } from '@/core/format/units';
import { RANGES, retainedPlan } from '@/core/metrics/tiers';
import type { ReportBlock, ReportCell, ReportChart, ReportColumn, ReportFact, ReportSnapshot, ReportTable, ReportText, ReportWindow, Tone } from '@/core/reports/model';
import { MAX_REPORT_ROWS, REPORT_POINTS, niceTicks } from '@/core/reports/model';
import { uptimeLevel } from '@/core/status/model';
import { branding } from '@/services/branding/branding';
import type { PeriodRead, WidgetPayload } from '@/services/dashboards/data';
import { dashboardSources, widgetPayload } from '@/services/dashboards/data';
import type { QueryRun } from '@/services/dashboards/query';
import type { BudgetData, CheckData, FindingsData, IncidentsData, ResourcesData, SloData } from '@/services/dashboards/widgets';
import { prisma } from '@/services/db/client';
import type { SeriesResult } from '@/services/metrics/store';
import { retentionSettings } from '@/services/settings/settings';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { MetricNames } from '@/shared/i18n/dashboard-text';
import { metricLabel, sourceNames, widgetTitle } from '@/shared/i18n/dashboard-text';
import { hasKey, translateDynamic } from '@/shared/i18n/translate';

const DASH = '—';
const KEY = /^[a-z]+(?:\.[A-Za-z0-9]+)+$/;

export interface ReportDashboard {
  id: string;
  name: string;
  description: string | null;
  range: string;
  widgets: unknown;
  project: { name: string; slug: string };
}

export interface ReportRequest {
  projectId: string;
  dashboard: ReportDashboard;
  range: DashboardRange;
  window?: ReportWindow | null;
  locale: Locale;
  timeZone: string;
  actor: { id: string; access: Access } | null;
  link: string | null;
  safeErrors?: boolean;
  now?: number;
}

interface Context {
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
  axis: (at: number) => string;
}

export async function reportDashboard(projectId: string, dashboardId: string): Promise<ReportDashboard | null> {
  return prisma.dashboard.findFirst({
    where: { id: dashboardId, projectId },
    select: { id: true, name: true, description: true, range: true, widgets: true, project: { select: { name: true, slug: true } } },
  });
}

async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        out[index] = await work(items[index]);
      }
    }),
  );
  return out;
}

function message(context: Context, error: string): string {
  if (KEY.test(error) && hasKey(error)) return context.t(error);
  return context.safeErrors ? context.t('dashboards.share.error.widget') : error;
}

function minMax(values: Iterable<number>): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === Number.POSITIVE_INFINITY ? null : { min, max };
}

function textCell(value: string | null | undefined): ReportCell {
  return value === null || value === undefined || value === '' ? { v: null, t: DASH } : { v: value, t: value };
}

function numberCell(value: number | null | undefined, text: string): ReportCell {
  return value === null || value === undefined || !Number.isFinite(value) ? { v: null, t: DASH } : { v: value, t: text };
}

function timeCell(context: Context, at: number | null | undefined): ReportCell {
  return at === null || at === undefined || !Number.isFinite(at) ? { v: null, t: DASH } : { v: at, t: context.time(at) };
}

function yTicks(values: Iterable<number>, format: (value: number) => string) {
  const range = minMax(values) ?? { min: 0, max: 1 };
  return niceTicks(Math.min(0, range.min), range.max, 4).map((at) => ({ at, label: format(at) }));
}

function withGaps(points: { at: number; value: number }[]): [number, number | null][] {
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

function lineChart(context: Context, series: { label: string; points: { at: number; value: number }[] }[], format: (value: number) => string, from: number, to: number): ReportChart {
  const span = Math.max(1, to - from);
  const x = Array.from({ length: 5 }, (_, index) => from + (span * index) / 4).map((at) => ({ at, label: context.axis(at) }));
  return {
    type: 'line',
    from,
    to: from + span,
    series: series.map((item) => ({ label: item.label, points: withGaps(item.points) })),
    y: yTicks(
      series.flatMap((item) => item.points.map((point) => point.value)),
      format,
    ),
    x,
  };
}

function summaryTable(context: Context, series: { label: string; points: { value: number }[]; format: (value: number) => string }[]): ReportTable {
  const columns: ReportColumn[] = [
    { label: context.t('dashboards.report.col.series'), type: 'text' },
    { label: context.t('dashboards.report.col.last'), type: 'number' },
    { label: context.t('dashboards.report.col.avg'), type: 'number' },
    { label: context.t('dashboards.report.col.min'), type: 'number' },
    { label: context.t('dashboards.report.col.max'), type: 'number' },
  ];
  const rows = series.map((item) => {
    const values = item.points.map((point) => point.value).filter(Number.isFinite);
    const range = minMax(values);
    const last = values.length ? values[values.length - 1] : null;
    const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return [textCell(item.label), numberCell(last, last === null ? DASH : item.format(last)), numberCell(avg, avg === null ? DASH : item.format(avg)), numberCell(range?.min, range ? item.format(range.min) : DASH), numberCell(range?.max, range ? item.format(range.max) : DASH)];
  });
  return { columns, rows, total: rows.length };
}

function seriesData(context: Context, series: { label: string; points: { at: number; value: number }[] }[]): ReportTable {
  const times = [...new Set(series.flatMap((item) => item.points.map((point) => point.at)))].sort((a, b) => a - b);
  const lookup = series.map((item) => new Map(item.points.map((point) => [point.at, point.value])));
  const rows = times.slice(-MAX_REPORT_ROWS).map((at) => [timeCell(context, at), ...lookup.map((values) => numberCell(values.get(at) ?? null, String(values.get(at) ?? '')))]);
  return { columns: [{ label: context.t('dashboards.report.col.time'), type: 'time' }, ...series.map((item) => ({ label: item.label, type: 'number' as const }))], rows, total: times.length };
}

function metricBlock(context: Context, widget: WidgetOf<'metric'>, result: SeriesResult, base: ReportBlock): ReportBlock {
  const lines = widget.keys.map((key) => ({
    key,
    label: metricLabel(context.locale, key, context.names),
    format: (value: number) => formatMetric(value, metricUnit(key), context.numbers),
    points: (result.series[key] ?? []).filter((point) => Number.isFinite(point.avg)).map((point) => ({ at: point.at, value: point.avg })),
  }));
  if (!lines.some((line) => line.points.length)) return { ...base, paragraphs: [context.t('dashboards.widget.noData')] };
  const unit = metricUnit(widget.keys[0]);
  return {
    ...base,
    chart: lineChart(context, lines, (value) => formatMetric(value, unit, context.numbers), context.from, context.to),
    table: summaryTable(context, lines),
    data: seriesData(context, lines),
  };
}

function statBlock(context: Context, widget: WidgetOf<'stat'>, result: SeriesResult, base: ReportBlock): ReportBlock {
  const points = result.series[widget.key] ?? [];
  const value = aggregatePoints(points, widget.aggregate);
  const unit = metricUnit(widget.key);
  const format = (input: number | null) => formatMetric(input, unit, context.numbers);
  const label = metricLabel(context.locale, widget.key, context.names);
  const caption = [context.t(`dashboards.aggregate.${widget.aggregate}`), label];
  if (widget.warn !== null || widget.crit !== null) caption.push(context.t('dashboards.report.thresholds', { warn: format(widget.warn), crit: format(widget.crit) }));
  const series = [{ label, points: points.filter((point) => Number.isFinite(point.avg)).map((point) => ({ at: point.at, value: point.avg })) }];
  return {
    ...base,
    value: { text: format(value), caption: caption.join(' · '), tone: statTone(value, widget.warn, widget.crit, widget.direction) },
    data: series[0].points.length ? seriesData(context, series) : undefined,
  };
}

function notes(...items: (string | null | undefined | false)[]): string | undefined {
  const kept = items.filter((item): item is string => Boolean(item));
  return kept.length ? kept.join(' · ') : undefined;
}

function findingsBlock(context: Context, data: FindingsData, base: ReportBlock): ReportBlock {
  const scope = context.custom ? context.t('dashboards.report.period.findings') : null;
  if (!data.items.length) return { ...base, paragraphs: [context.t(context.custom ? 'dashboards.report.period.noFindings' : 'dashboards.widget.findings.none')], note: notes(scope) };
  const columns: ReportColumn[] = [
    { label: context.t('dashboards.report.col.severity'), type: 'text' },
    { label: context.t('dashboards.report.col.finding'), type: 'text' },
    { label: context.t('dashboards.report.col.resource'), type: 'text' },
    { label: context.t('dashboards.report.col.since'), type: 'time' },
  ];
  if (context.custom) columns.push({ label: context.t('dashboards.report.col.resolved'), type: 'time' });
  const table: ReportTable = {
    columns,
    rows: data.items.map((item) => [
      textCell(context.t(`severity.${item.severity}`)),
      textCell(translateDynamic(context.locale, `rule.${item.ruleKey}.title`, item.params, item.ruleKey)),
      textCell(item.resourceName ?? context.t('dashboards.widget.findings.project')),
      timeCell(context, item.since),
      ...(context.custom ? [timeCell(context, item.resolvedAt)] : []),
    ]),
    total: data.items.length,
  };
  return { ...base, table, note: notes(scope, data.total > data.items.length && context.t('dashboards.widget.more', { count: data.total - data.items.length })) };
}

function incidentsBlock(context: Context, data: IncidentsData, scope: 'active' | 'recent', base: ReportBlock): ReportBlock {
  const counts = data.period ? context.t('dashboards.report.period.incidents', data.period) : context.t('dashboards.widget.incidents.counts', { open: data.open, acknowledged: data.acknowledged });
  const empty = data.period ? 'dashboards.report.period.noIncidents' : scope === 'recent' ? 'dashboards.widget.incidents.noneRecent' : 'dashboards.widget.incidents.none';
  if (!data.items.length) return { ...base, paragraphs: [context.t(empty)], note: counts };
  const title = (item: IncidentsData['items'][number]) => item.title ?? (item.leadRuleKey ? translateDynamic(context.locale, `rule.${item.leadRuleKey}.title`, item.leadParams, item.leadRuleKey) : `#${item.number}`);
  const table: ReportTable = {
    columns: [
      { label: '#', type: 'number' },
      { label: context.t('dashboards.report.col.incident'), type: 'text' },
      { label: context.t('dashboards.report.col.severity'), type: 'text' },
      { label: context.t('dashboards.report.col.status'), type: 'text' },
      { label: context.t('dashboards.report.col.started'), type: 'time' },
      ...(data.period ? [{ label: context.t('dashboards.report.col.resolved'), type: 'time' as const }] : []),
      { label: context.t('dashboards.report.col.owner'), type: 'text' },
    ],
    rows: data.items.map((item) => [
      numberCell(item.number, `#${item.number}`),
      textCell(title(item)),
      textCell(context.t(`severity.${item.severity}`)),
      textCell(context.t(`incident.status.${item.status}`)),
      timeCell(context, item.startedAt),
      ...(data.period ? [timeCell(context, item.resolvedAt)] : []),
      textCell(item.owner),
    ]),
    total: data.items.length,
  };
  return { ...base, table, note: counts };
}

function sloBlock(context: Context, data: SloData, base: ReportBlock): ReportBlock {
  if (!data.found) return { ...base, error: context.t('dashboards.widget.missing') };
  const met = data.sli !== null && data.sli * 100 >= data.objective;
  const tone: Tone | null = data.remaining === null ? null : data.remaining <= 0 ? 'crit' : data.remaining < 0.25 ? 'warn' : 'ok';
  const periodic = data.periodSli !== undefined;
  const periodMet = data.periodSli !== null && data.periodSli !== undefined && data.periodSli * 100 >= data.objective;
  return {
    ...base,
    value: { text: formatPercent(data.sli, context.numbers, 3), caption: context.t('dashboards.widget.slo.objective', { objective: formatPercent(data.objective / 100, context.numbers, 2), days: data.windowDays }), tone: data.sli === null ? null : met ? 'ok' : 'crit' },
    progress: data.remaining === null ? undefined : { ratio: Math.max(0, data.remaining), tone },
    facts: [
      ...(periodic ? [{ label: context.t('dashboards.report.fact.periodSli'), value: formatPercent(data.periodSli ?? null, context.numbers, 3), tone: data.periodSli === null ? null : periodMet ? ('ok' as const) : ('crit' as const) }] : []),
      { label: context.t('dashboards.report.fact.budgetLeft'), value: data.remaining === null ? DASH : formatPercent(Math.max(0, data.remaining), context.numbers, 1), tone },
      { label: context.t('dashboards.report.fact.hoursLeft'), value: data.hoursLeft === null ? DASH : formatDuration(data.hoursLeft * 3600, context.numbers) },
      ...(periodic ? [] : [{ label: context.t('dashboards.report.fact.alerts'), value: data.firing.length ? data.firing.join(', ') : context.t('dashboards.report.none'), tone: data.firing.length ? ('warn' as const) : null }]),
    ],
    note: periodic ? context.t('dashboards.report.period.asOfEnd') : undefined,
  };
}

function uptimeTone(ratio: number | null): Tone | null {
  const level = uptimeLevel(ratio);
  return level === null ? null : level === 'operational' ? 'ok' : level === 'degraded' ? 'warn' : 'crit';
}

function checkBlock(context: Context, data: CheckData, base: ReportBlock): ReportBlock {
  if (!data.found) return { ...base, error: context.t('dashboards.widget.missing') };
  if (data.period) {
    const latency = (value: number | null) => (value === null ? DASH : `${formatNumber(Math.round(value), context.numbers)} ms`);
    return {
      ...base,
      value: { text: formatPercent(data.period.uptime, context.numbers, 2), caption: [data.checkKind, context.t('dashboards.report.period.uptime')].filter(Boolean).join(' · '), tone: uptimeTone(data.period.uptime) },
      facts: [
        { label: context.t('dashboards.report.fact.target'), value: data.target },
        { label: context.t('dashboards.report.fact.avgLatency'), value: latency(data.period.latencyAvg) },
        { label: context.t('dashboards.report.fact.maxLatency'), value: latency(data.period.latencyMax) },
      ],
      paragraphs: data.period.uptime === null ? [context.t('dashboards.widget.noData')] : undefined,
    };
  }
  const status = !data.enabled || data.lastOk === null ? 'UNKNOWN' : data.lastOk ? 'UP' : data.failures >= data.failAfter ? 'DOWN' : 'DEGRADED';
  const tone: Tone | null = status === 'UP' ? 'ok' : status === 'DOWN' ? 'crit' : status === 'DEGRADED' ? 'warn' : null;
  const facts: ReportFact[] = [
    { label: context.t('dashboards.report.fact.target'), value: data.target },
    { label: context.t('dashboards.report.fact.latency'), value: data.latencyMs === null ? DASH : `${formatNumber(data.latencyMs, context.numbers)} ms` },
    { label: context.t('dashboards.report.fact.uptime'), value: formatPercent(data.uptime24h, context.numbers, 2) },
    { label: context.t('dashboards.report.fact.lastRun'), value: data.lastRunAt === null ? DASH : context.time(data.lastRunAt) },
    { label: context.t('dashboards.report.fact.failures'), value: `${data.failures} / ${data.failAfter}`, tone: data.failures ? 'warn' : null },
  ];
  if (data.lastError && status !== 'UP') facts.push({ label: context.t('dashboards.report.fact.lastError'), value: data.lastError, tone: 'crit' });
  return { ...base, value: { text: context.t(`status.${status}`), caption: data.checkKind, tone }, facts };
}

function resourcesBlock(context: Context, data: ResourcesData, base: ReportBlock): ReportBlock {
  if (!data.items.length) return { ...base, paragraphs: [context.t('dashboards.widget.resources.none')] };
  const counts = { up: 0, degraded: 0, down: 0 };
  for (const item of data.items) {
    if (!item.enabled) continue;
    if (item.status === 'UP') counts.up += 1;
    else if (item.status === 'DEGRADED') counts.degraded += 1;
    else if (item.status === 'DOWN') counts.down += 1;
  }
  const table: ReportTable = {
    columns: [
      { label: context.t('dashboards.report.col.resource'), type: 'text' },
      { label: context.t('dashboards.report.col.type'), type: 'text' },
      { label: context.t('dashboards.report.col.status'), type: 'text' },
      { label: context.t('dashboards.report.col.collected'), type: 'time' },
      { label: context.t('dashboards.report.col.error'), type: 'text' },
    ],
    rows: data.items.map((item) => [textCell(item.name), textCell(item.kind), textCell(context.t(`status.${item.enabled ? item.status : 'UNKNOWN'}`)), timeCell(context, item.collectedAt), textCell(item.error)]),
    total: data.items.length,
  };
  return { ...base, table, note: notes(context.t('dashboards.widget.resources.summary', counts), context.custom && context.t('dashboards.report.period.current')) };
}

function money(value: number | null, currency: string, locale: string): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: value >= 100 ? 0 : 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function budgetBlock(context: Context, data: BudgetData, base: ReportBlock): ReportBlock {
  if (!data.found) return { ...base, error: context.t('dashboards.widget.missing') };
  const tone: Tone = data.share >= 1 ? 'crit' : data.share >= 0.8 || (data.forecastShare ?? 0) >= 1 ? 'warn' : 'ok';
  return {
    ...base,
    value: { text: money(data.spent, data.currency, context.numbers), caption: `/ ${money(data.amount, data.currency, context.numbers)} · ${data.month}`, tone },
    progress: { ratio: data.share, tone },
    facts: [
      { label: context.t('dashboards.report.fact.used'), value: formatPercent(data.share, context.numbers, 0), tone },
      {
        label: context.t('dashboards.report.fact.forecast'),
        value: data.forecast === null ? context.t('dashboards.widget.budget.noForecast') : context.t('dashboards.widget.budget.forecast', { amount: money(data.forecast, data.currency, context.numbers), share: formatPercent(data.forecastShare ?? 0, context.numbers, 0) }),
        tone: (data.forecastShare ?? 0) >= 1 ? 'warn' : null,
      },
      { label: context.t('dashboards.report.fact.month'), value: data.month },
    ],
    note: context.custom ? context.t('dashboards.report.period.budget') : undefined,
  };
}

function markdownLines(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s*[-*+]\s+/, '• ')
        .replace(/!?\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, label: string, url: string) => (label ? `${label} (${url})` : url))
        .replace(/(\*\*|__|~~|`)/g, '')
        .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|$)/g, '$1$2')
        .trim(),
    )
    .filter(Boolean);
}

function queryLabel(context: Context, label: string): string {
  if (label === OTHER) return context.t('dashboards.query.other');
  if (/^\d{4}-\d{2}-\d{2}/.test(label)) {
    const at = timeOf(label);
    if (at !== null) return context.time(at);
  }
  return label;
}

function queryCell(context: Context, value: unknown, type: ReportColumn['type'], unit: ColumnUnit | undefined): ReportCell {
  if (value === null || value === undefined || value === '') return { v: null, t: DASH };
  if (type === 'time') {
    const at = timeOf(value);
    if (at !== null) return { v: at, t: context.time(at) };
  }
  if (type === 'number') {
    const number = numberOf(value);
    if (number !== null) return { v: number, t: formatQueryValue(number, unit, context.numbers) };
  }
  const text = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return { v: text, t: text };
}

function queryTable(context: Context, table: QueryTable, columns: ArrangedColumn[]): ReportTable {
  const types = columns.map((column): ReportColumn['type'] => (column.unit === 'time' || isTimeColumn(table, column) ? 'time' : isNumericColumn(table, column) ? 'number' : 'text'));
  return {
    columns: columns.map((column, index) => ({ label: column.label, type: types[index] })),
    rows: table.rows.slice(0, MAX_REPORT_ROWS).map((row) => columns.map((column, index) => queryCell(context, row[column.key], types[index], column.unit))),
    total: table.rows.length,
  };
}

function queryBlock(context: Context, widget: WidgetOf<'query'>, run: QueryRun, base: ReportBlock): ReportBlock {
  const table = run.table;
  const note = notes(
    context.t('dashboards.report.ranAt', { time: context.time(run.ranAt) }),
    table.truncated && context.t('dashboards.query.truncated'),
    context.custom && !usesWindow(widget.params) && context.t('dashboards.report.period.unbound'),
  );
  const all = queryTable(
    context,
    table,
    arrangeColumns(table, widget.columns).filter((column) => widget.view !== 'table' || !column.hidden),
  );
  const mapping = resolveMapping(table, widget.view, { x: widget.x, y: widget.y, split: widget.split });
  if (widget.view === 'table') {
    const shown = queryTable(context, table, visibleColumns(table, widget.columns, mapping.y));
    return table.rows.length ? { ...base, table: shown, note } : { ...base, paragraphs: [context.t('dashboards.query.noRows')], note };
  }
  const unit = unitOf(table, mapping.y[0], widget.unit);
  const format = (value: number) => formatQueryValue(value, unit, context.numbers);
  const name = (key: string) => columnLabel(key, widget.columns);
  if (widget.view === 'number') {
    const value = aggregateOf(table, mapping.y[0], widget.aggregate);
    const caption = [context.t(`dashboards.query.aggregate.${widget.aggregate}`), mapping.y[0] ? name(mapping.y[0]) : ''].filter(Boolean).join(' · ');
    return { ...base, value: { text: value === null ? DASH : format(value), caption: value === null ? context.t('dashboards.query.noValue') : caption, tone: statTone(value, widget.warn, widget.crit, widget.direction) }, data: all, note };
  }
  if (widget.view === 'line') {
    if (!mapping.x) return { ...base, paragraphs: [context.t('dashboards.query.needTime')], data: all, note };
    const series: LineSeries[] = lineSeries(table, mapping).filter((item) => item.points.length);
    if (!series.length) return { ...base, paragraphs: [context.t('dashboards.query.noPoints')], data: all, note };
    const labelled = series.map((item) => ({ label: mapping.split ? queryLabel(context, item.label) : name(item.label), points: item.points, format }));
    const span = minMax(series.flatMap((item) => item.points.map((point) => point.at))) ?? { min: context.from, max: context.to };
    return { ...base, chart: lineChart(context, labelled, format, span.min, span.max > span.min ? span.max : span.min + 3_600_000), table: summaryTable(context, labelled), data: all, note };
  }
  if (widget.view === 'bar') {
    const bars = barData(table, mapping);
    if (!bars.categories.length || !bars.series.length) return { ...base, paragraphs: [context.t('dashboards.query.noBars')], data: all, note };
    const labels = bars.series.map((key) => (mapping.split ? queryLabel(context, key) : name(key)));
    const categories = bars.categories.map((category) => queryLabel(context, category.label));
    const chart: ReportChart = {
      type: 'bar',
      categories,
      series: bars.series.map((key, index) => ({ label: labels[index], values: bars.categories.map((category) => category.values[key] ?? null) })),
      y: yTicks(
        bars.categories.flatMap((category) => Object.values(category.values)),
        format,
      ),
    };
    const shown: ReportTable = {
      columns: [{ label: mapping.x ? name(mapping.x) : context.t('dashboards.report.col.category'), type: 'text' }, ...labels.map((label) => ({ label, type: 'number' as const }))],
      rows: bars.categories.map((category, index) => [textCell(categories[index]), ...bars.series.map((key) => numberCell(category.values[key] ?? null, category.values[key] === undefined ? DASH : format(category.values[key])))]),
      total: bars.categories.length,
    };
    return { ...base, chart, table: shown, data: all, note };
  }
  const slices = pieData(table, mapping);
  if (!slices.length) return { ...base, paragraphs: [context.t('dashboards.query.noSlices')], data: all, note };
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const labels = slices.map((slice) => queryLabel(context, slice.label));
  const valueLabel = mapping.y[0] ? name(mapping.y[0]) : context.t('dashboards.report.col.value');
  return {
    ...base,
    chart: { type: 'bar', categories: labels, series: [{ label: valueLabel, values: slices.map((slice) => slice.value) }], y: yTicks(slices.map((slice) => slice.value), format) },
    table: {
      columns: [
        { label: mapping.x ? name(mapping.x) : context.t('dashboards.report.col.category'), type: 'text' },
        { label: valueLabel, type: 'number' },
        { label: context.t('dashboards.report.col.share'), type: 'number' },
      ],
      rows: slices.map((slice, index) => [textCell(labels[index]), numberCell(slice.value, format(slice.value)), numberCell(total ? slice.value / total : null, formatPercent(total ? slice.value / total : null, context.numbers, 1))]),
      total: slices.length,
    },
    data: all,
    note,
  };
}

function resourceName(context: Context, widget: Widget): string | null {
  const id = 'resourceId' in widget ? widget.resourceId : null;
  return id ? (context.sources.resources.find((item) => item.id === id)?.name ?? null) : null;
}

export function reportBlock(context: Context, widget: Widget, payload: WidgetPayload): ReportBlock | null {
  if (widget.kind === 'text') {
    const lines = markdownLines(widget.markdown);
    return lines.length ? { id: widget.id, kind: widget.kind, title: widget.title || context.t('dashboards.kind.text'), subtitle: '', paragraphs: lines } : null;
  }
  const base: ReportBlock = {
    id: widget.id,
    kind: widget.kind,
    title: widgetTitle(context.locale, widget, context.sources),
    subtitle: [context.t(`dashboards.kind.${widget.kind}`), resourceName(context, widget)].filter(Boolean).join(' · '),
  };
  if (payload.kind === 'error') return { ...base, error: message(context, payload.error) };
  if (payload.kind === 'series') return widget.kind === 'metric' ? metricBlock(context, widget, payload.series, base) : widget.kind === 'stat' ? statBlock(context, widget, payload.series, base) : base;
  if (payload.kind === 'query') return widget.kind === 'query' ? queryBlock(context, widget, payload.run, base) : base;
  if (payload.kind !== 'data') return base;
  const data = payload.data;
  switch (data.kind) {
    case 'findings':
      return findingsBlock(context, data, base);
    case 'incidents':
      return incidentsBlock(context, data, widget.kind === 'incidents' ? widget.scope : 'active', base);
    case 'slo':
      return sloBlock(context, data, base);
    case 'check':
      return checkBlock(context, data, base);
    case 'resources':
      return resourcesBlock(context, data, base);
    case 'budget':
      return budgetBlock(context, data, base);
    default:
      return base;
  }
}

function reportText(t: Context['t']): ReportText {
  const keys = ['title', 'page', 'rows', 'columns', 'generated', 'period', 'project', 'timeZone', 'range', 'link', 'empty', 'summary', 'details', 'widget', 'kind', 'value', 'field', 'note', 'description'] as const;
  return Object.fromEntries(keys.map((key) => [key, t(`dashboards.report.text.${key}`)])) as unknown as ReportText;
}

export function reportContext(input: { locale: Locale; timeZone: string; sources: DashboardSources; from: number; to: number; custom?: boolean; safeErrors: boolean }): Context {
  const numbers = NUMBER_LOCALE[input.locale];
  const full = new Intl.DateTimeFormat(numbers, { timeZone: input.timeZone, dateStyle: 'medium', timeStyle: 'short' });
  const span = input.to - input.from;
  const axis = new Intl.DateTimeFormat(
    numbers,
    span <= 86_400_000 ? { timeZone: input.timeZone, hour: '2-digit', minute: '2-digit' } : span <= 8 * 86_400_000 ? { timeZone: input.timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { timeZone: input.timeZone, day: 'numeric', month: 'short' },
  );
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
    axis: (at) => axis.format(at),
  };
}

export async function buildReport(request: ReportRequest): Promise<ReportSnapshot> {
  const now = request.now ?? Date.now();
  const widgets = readWidgets(request.dashboard.widgets);
  const [sources, brand] = await Promise.all([dashboardSources(request.projectId, widgets), branding().catch(() => null)]);
  const window = request.window ?? null;
  const from = window ? window.from : now - RANGES[request.range].seconds * 1000;
  const to = window ? window.to : now;
  const period: PeriodRead | null = window ? { from, to, ...retainedPlan(window, REPORT_POINTS, await retentionSettings(), now) } : null;
  const context = reportContext({ locale: request.locale, timeZone: request.timeZone, sources, from, to, custom: Boolean(window), safeErrors: request.safeErrors ?? false });
  const payloads = await pool(widgets, 4, (widget) => (widget.kind === 'text' ? Promise.resolve<WidgetPayload>({ kind: 'text' }) : widgetPayload(request.projectId, widget, request.range, request.actor, now, period)));
  const blocks = widgets.map((widget, index) => reportBlock(context, widget, payloads[index])).filter((block): block is ReportBlock => block !== null);
  return {
    version: 1,
    title: request.dashboard.name,
    description: request.dashboard.description ?? '',
    project: request.dashboard.project.name,
    brand: brand?.name ?? 'wizmoni',
    numberLocale: context.numbers,
    timeZone: request.timeZone,
    range: window ? 'custom' : request.range,
    rangeLabel: context.t(`dashboards.report.range.${window ? 'custom' : request.range}`),
    from,
    to,
    generatedAt: now,
    generatedLabel: context.time(now),
    periodLabel: `${context.time(from)} – ${context.time(window ? to - 1 : now)}`,
    link: request.link,
    text: reportText(context.t),
    blocks,
  };
}
