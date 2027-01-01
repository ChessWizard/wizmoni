import type { Access } from '@/core/auth/claims';
import type { DashboardRange, Widget } from '@/core/dashboards/model';
import { readWidgets } from '@/core/dashboards/model';
import { DASH, formatDuration, formatMoney, formatNumber, formatPercent } from '@/core/format/units';
import { RANGES, retainedPlan } from '@/core/metrics/tiers';
import type { ReportBlock, ReportColumn, ReportFact, ReportSnapshot, ReportTable, ReportText, ReportWindow, Tone } from '@/core/reports/model';
import { REPORT_POINTS } from '@/core/reports/model';
import { uptimeLevel } from '@/core/status/model';
import { branding } from '@/services/branding/branding';
import type { PeriodRead, WidgetPayload } from '@/services/dashboards/data';
import { dashboardSources, widgetPayload } from '@/services/dashboards/data';
import type { BudgetData, CheckData, FindingsData, IncidentsData, ResourcesData, SloData, WidgetData } from '@/services/dashboards/widgets';
import { prisma } from '@/services/db/client';
import { retentionSettings } from '@/services/settings/settings';
import type { Locale } from '@/shared/i18n/config';
import { widgetTitle } from '@/shared/i18n/dashboard-text';
import { hasKey, translateDynamic } from '@/shared/i18n/translate';
import { heatmapBlock, metricBlock, rankingBlock, statBlock, statesBlock } from './measure-blocks';
import type { Context } from './parts';
import { column, moreNote, notes, numberCell, reportContext, textCell, timeCell } from './parts';
import { queryBlock } from './query-block';
import { certificatesBlock, costsBlock, deploysBlock, onCallBlock, pipelinesBlock, securityBlock } from './record-blocks';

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

function findingsBlock(context: Context, data: FindingsData, base: ReportBlock): ReportBlock {
  const scope = context.custom ? context.t('dashboards.report.period.findings') : null;
  if (!data.items.length) return { ...base, paragraphs: [context.t(context.custom ? 'dashboards.report.period.noFindings' : 'dashboards.widget.findings.none')], note: notes(scope) };
  const columns: ReportColumn[] = [
    column(context, 'severity'),
    column(context, 'finding'),
    column(context, 'resource'),
    column(context, 'since', 'time'),
  ];
  if (context.custom) columns.push(column(context, 'resolved', 'time'));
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
  return { ...base, table, note: notes(scope, moreNote(context, data.total - data.items.length)) };
}

function incidentsBlock(context: Context, data: IncidentsData, scope: 'active' | 'recent', base: ReportBlock): ReportBlock {
  const counts = data.period ? context.t('dashboards.report.period.incidents', data.period) : context.t('dashboards.widget.incidents.counts', { open: data.open, acknowledged: data.acknowledged });
  const empty = data.period ? 'dashboards.report.period.noIncidents' : scope === 'recent' ? 'dashboards.widget.incidents.noneRecent' : 'dashboards.widget.incidents.none';
  if (!data.items.length) return { ...base, paragraphs: [context.t(empty)], note: counts };
  const title = (item: IncidentsData['items'][number]) => item.title ?? (item.leadRuleKey ? translateDynamic(context.locale, `rule.${item.leadRuleKey}.title`, item.leadParams, item.leadRuleKey) : `#${item.number}`);
  const table: ReportTable = {
    columns: [
      { label: '#', type: 'number' },
      column(context, 'incident'),
      column(context, 'severity'),
      column(context, 'status'),
      column(context, 'started', 'time'),
      ...(data.period ? [column(context, 'resolved', 'time')] : []),
      column(context, 'owner'),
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
      column(context, 'resource'),
      column(context, 'type'),
      column(context, 'status'),
      column(context, 'collected', 'time'),
      column(context, 'error'),
    ],
    rows: data.items.map((item) => [textCell(item.name), textCell(translateDynamic(context.locale, `kind.${item.kind}`, undefined, item.kind)), textCell(context.t(`status.${item.enabled ? item.status : 'UNKNOWN'}`)), timeCell(context, item.collectedAt), textCell(item.error)]),
    total: data.items.length,
  };
  return { ...base, table, note: notes(context.t('dashboards.widget.resources.summary', counts), context.custom && context.t('dashboards.report.period.current')) };
}

function budgetBlock(context: Context, data: BudgetData, base: ReportBlock): ReportBlock {
  if (!data.found) return { ...base, error: context.t('dashboards.widget.missing') };
  const tone: Tone = data.share >= 1 ? 'crit' : data.share >= 0.8 || (data.forecastShare ?? 0) >= 1 ? 'warn' : 'ok';
  return {
    ...base,
    value: { text: formatMoney(data.spent, data.currency, context.numbers), caption: `/ ${formatMoney(data.amount, data.currency, context.numbers)} · ${data.month}`, tone },
    progress: { ratio: data.share, tone },
    facts: [
      { label: context.t('dashboards.report.fact.used'), value: formatPercent(data.share, context.numbers, 0), tone },
      {
        label: context.t('dashboards.report.fact.forecast'),
        value: data.forecast === null ? context.t('dashboards.widget.budget.noForecast') : context.t('dashboards.widget.budget.forecast', { amount: formatMoney(data.forecast, data.currency, context.numbers), share: formatPercent(data.forecastShare ?? 0, context.numbers, 0) }),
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

function resourceName(context: Context, widget: Widget): string | null {
  const id = 'resourceId' in widget ? widget.resourceId : null;
  return id ? (context.sources.resources.find((item) => item.id === id)?.name ?? null) : null;
}

function dataBlock(context: Context, widget: Widget, data: WidgetData, base: ReportBlock): ReportBlock {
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
    case 'ranking':
      return widget.kind === 'ranking' ? rankingBlock(context, widget, data, base) : base;
    case 'states':
      return statesBlock(context, data, base);
    case 'oncall':
      return onCallBlock(context, data, base);
    case 'deploys':
      return deploysBlock(context, data, base);
    case 'pipelines':
      return pipelinesBlock(context, data, base);
    case 'security':
      return securityBlock(context, data, base);
    case 'certificates':
      return widget.kind === 'certificates' ? certificatesBlock(context, widget, data, base) : base;
    case 'costs':
      return widget.kind === 'costs' ? costsBlock(context, widget, data, base) : base;
  }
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
  if (payload.kind === 'data') return dataBlock(context, widget, payload.data, base);
  if (payload.kind === 'query') return widget.kind === 'query' ? queryBlock(context, widget, payload.run, base) : base;
  if (payload.kind !== 'series') return base;
  switch (widget.kind) {
    case 'metric':
      return metricBlock(context, widget, payload.series, base);
    case 'stat':
    case 'gauge':
      return statBlock(context, widget, payload.series, base);
    case 'heatmap':
      return heatmapBlock(context, widget, payload.series, base);
    default:
      return base;
  }
}

function reportText(t: Context['t']): ReportText {
  const keys = ['title', 'page', 'rows', 'columns', 'generated', 'period', 'project', 'timeZone', 'range', 'link', 'empty', 'summary', 'details', 'widget', 'kind', 'value', 'field', 'note', 'description'] as const;
  return Object.fromEntries(keys.map((key) => [key, t(`dashboards.report.text.${key}`)])) as unknown as ReportText;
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
