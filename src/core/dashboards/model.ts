import { z } from 'zod';
import { formatBytes, formatCompact, formatDuration, formatNumber, formatPercent, formatRate } from '@/core/format/units';
import type { RangeKey } from '@/core/metrics/tiers';
import type { ResourceKind } from '@/core/resources/kinds';
import { MAX_QUERY_COLUMNS, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS } from './query';
import { COMBINE_MODES, MAX_COMPUTED, MAX_EXTRA_SOURCES, PRIMARY_ALIAS, aliasSchema, computedSchema, extraSourceSchema } from './combine';

export const PLANNED_KINDS = ['metric', 'stat', 'findings', 'incidents', 'slo', 'check', 'resources', 'budget', 'text'] as const;
export const WIDGET_KINDS = [...PLANNED_KINDS, 'query'] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

export const WIDGET_WIDTHS = [3, 4, 6, 8, 12] as const;
export type WidgetWidth = (typeof WIDGET_WIDTHS)[number];
export const WIDGET_HEIGHTS = [1, 2, 3] as const;
export type WidgetHeight = (typeof WIDGET_HEIGHTS)[number];

export const DASHBOARD_RANGES = ['15m', '1h', '6h', '24h', '7d', '30d'] as const satisfies readonly RangeKey[];
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export const MAX_WINDOW_DAYS = 366;
export const WINDOW_POINTS = 240;

export interface DashboardWindow {
  from: number;
  to: number;
}

export type BoardPeriod = DashboardRange | DashboardWindow;

export function isDashboardWindow(period: BoardPeriod): period is DashboardWindow {
  return typeof period === 'object';
}

export function readDashboardWindow(from: unknown, to: unknown, now: number): DashboardWindow | null {
  if (from === null || from === undefined || from === '' || to === null || to === undefined || to === '') return null;
  const start = Number(from);
  const end = Number(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const until = Math.min(Math.floor(end), now);
  const since = Math.floor(start);
  if (since < 0 || until <= since || until - since > MAX_WINDOW_DAYS * 86_400_000) return null;
  return { from: since, to: until };
}

export const STAT_AGGREGATES = ['last', 'avg', 'min', 'max'] as const;
export type StatAggregate = (typeof STAT_AGGREGATES)[number];

export const MAX_WIDGETS = 40;
export const MAX_METRIC_KEYS = 4;
export const DEFAULT_SIZE: Record<WidgetKind, { w: WidgetWidth; h: WidgetHeight }> = {
  metric: { w: 6, h: 2 },
  stat: { w: 3, h: 1 },
  findings: { w: 6, h: 2 },
  incidents: { w: 6, h: 2 },
  slo: { w: 4, h: 1 },
  check: { w: 4, h: 1 },
  resources: { w: 12, h: 2 },
  budget: { w: 4, h: 1 },
  text: { w: 6, h: 1 },
  query: { w: 6, h: 2 },
};

function oneOf<T extends number>(values: readonly T[]) {
  return z.custom<T>((value) => typeof value === 'number' && (values as readonly number[]).includes(value), { message: 'dashboards.error.size' });
}

const widgetId = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const ref = z.string().trim().min(1, 'dashboards.error.source').max(64);
const metricKey = z.string().trim().min(1).max(240).regex(/^[^\s\p{C}]+$/u, 'dashboards.error.key');

const base = {
  id: widgetId,
  title: z.string().trim().max(80).default(''),
  w: oneOf(WIDGET_WIDTHS),
  h: oneOf(WIDGET_HEIGHTS),
};

const metricWidget = z.object({ ...base, kind: z.literal('metric'), resourceId: ref, keys: z.array(metricKey).min(1, 'dashboards.error.keys').max(MAX_METRIC_KEYS, 'dashboards.error.keys') });
const statWidget = z.object({
  ...base,
  kind: z.literal('stat'),
  resourceId: ref,
  key: metricKey,
  aggregate: z.enum(STAT_AGGREGATES).default('last'),
  warn: z.number().finite().nullable().default(null),
  crit: z.number().finite().nullable().default(null),
  direction: z.enum(['above', 'below']).default('above'),
});
const findingsWidget = z.object({ ...base, kind: z.literal('findings'), resourceId: ref.nullable().default(null), severity: z.enum(['all', 'CRIT', 'WARN']).default('all'), limit: z.number().int().min(3).max(20).default(6) });
const incidentsWidget = z.object({ ...base, kind: z.literal('incidents'), scope: z.enum(['active', 'recent']).default('active'), limit: z.number().int().min(3).max(20).default(6) });
const sloWidget = z.object({ ...base, kind: z.literal('slo'), sloId: ref });
const checkWidget = z.object({ ...base, kind: z.literal('check'), checkId: ref });
const resourcesWidget = z.object({ ...base, kind: z.literal('resources'), resourceIds: z.array(ref).max(50).default([]) });
const budgetWidget = z.object({ ...base, kind: z.literal('budget'), budgetId: ref });
const textWidget = z.object({ ...base, kind: z.literal('text'), markdown: z.string().max(4000).default('') });
const columnKey = z.string().max(200);
const columnSetting = z.object({ key: columnKey, label: z.string().trim().max(80).default(''), hidden: z.boolean().default(false) });
const queryDefinition = {
  resourceId: ref,
  query: z.string().trim().min(1, 'dashboards.error.query').max(64, 'dashboards.error.query'),
  params: z.record(z.string().max(64), z.string().max(20_000, 'dashboards.error.sqlLength')).default({}),
  member: z.string().trim().max(64).nullable().default(null),
  refresh: z.enum(QUERY_REFRESH).default('5m'),
  alias: aliasSchema.default(PRIMARY_ALIAS),
  sources: z.array(extraSourceSchema).max(MAX_EXTRA_SOURCES).default([]),
  combine: z.enum(COMBINE_MODES).default('join'),
  computed: z.array(computedSchema).max(MAX_COMPUTED).default([]),
};
const queryWidget = z.object({
  ...base,
  kind: z.literal('query'),
  ...queryDefinition,
  view: z.enum(QUERY_VIEWS).default('table'),
  x: columnKey.nullable().default(null),
  y: z.array(columnKey).max(MAX_QUERY_COLUMNS).default([]),
  split: columnKey.nullable().default(null),
  columns: z.array(columnSetting).max(MAX_QUERY_COLUMNS).default([]),
  wrap: z.boolean().default(false),
  aggregate: z.enum(QUERY_AGGREGATES).default('first'),
  unit: z.enum(QUERY_UNITS).default('auto'),
  warn: z.number().finite().nullable().default(null),
  crit: z.number().finite().nullable().default(null),
  direction: z.enum(['above', 'below']).default('above'),
});
export type QueryColumnSetting = z.infer<typeof columnSetting>;
export const queryDefinitionSchema = z.object(queryDefinition);
export type QueryDefinition = z.infer<typeof queryDefinitionSchema>;

export const widgetSchema = z.discriminatedUnion('kind', [metricWidget, statWidget, findingsWidget, incidentsWidget, sloWidget, checkWidget, resourcesWidget, budgetWidget, textWidget, queryWidget]);
export type Widget = z.infer<typeof widgetSchema>;
export type WidgetOf<K extends WidgetKind> = Extract<Widget, { kind: K }>;

export const dashboardInputSchema = z
  .object({
    name: z.string().trim().min(1, 'dashboards.error.name').max(80, 'dashboards.error.name'),
    description: z
      .string()
      .trim()
      .max(300)
      .nullable()
      .default(null)
      .transform((value) => value || null),
    range: z.enum(DASHBOARD_RANGES).default('6h'),
    widgets: z.array(widgetSchema).max(MAX_WIDGETS, 'dashboards.error.tooMany').default([]),
  })
  .refine((value) => new Set(value.widgets.map((widget) => widget.id)).size === value.widgets.length, { message: 'dashboards.error.duplicate' });
export type DashboardInput = z.infer<typeof dashboardInputSchema>;

export function isDashboardRange(value: unknown): value is DashboardRange {
  return typeof value === 'string' && (DASHBOARD_RANGES as readonly string[]).includes(value);
}

export function readWidgets(value: unknown): Widget[] {
  if (!Array.isArray(value)) return [];
  const out: Widget[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const parsed = widgetSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
    if (out.length >= MAX_WIDGETS) break;
  }
  return out;
}

export function nextWidgetId(widgets: { id: string }[]): string {
  let top = 0;
  for (const widget of widgets) {
    const match = /^w(\d+)$/.exec(widget.id);
    if (match) top = Math.max(top, Number(match[1]));
  }
  return `w${top + 1}`;
}

export function moveWidget<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const target = Math.max(0, Math.min(list.length - 1, to));
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item);
  return out;
}

export function moveBy<T extends { id: string }>(list: T[], id: string, delta: number): T[] {
  const index = list.findIndex((item) => item.id === id);
  return index < 0 ? list : moveWidget(list, index, index + delta);
}

function step<T extends number>(values: readonly T[], current: T, delta: number): T {
  const index = values.indexOf(current);
  const next = Math.max(0, Math.min(values.length - 1, (index < 0 ? 0 : index) + delta));
  return values[next];
}

export function stepWidth(current: WidgetWidth, delta: number): WidgetWidth {
  return step(WIDGET_WIDTHS, current, delta);
}

export function stepHeight(current: WidgetHeight, delta: number): WidgetHeight {
  return step(WIDGET_HEIGHTS, current, delta);
}

function nearest<T extends number>(values: readonly T[], wanted: number): T {
  return values.reduce((best, value) => (Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best), values[0]);
}

export function nearestWidth(columns: number): WidgetWidth {
  return nearest(WIDGET_WIDTHS, columns);
}

export function nearestHeight(rows: number): WidgetHeight {
  return nearest(WIDGET_HEIGHTS, rows);
}

export function resizeWidget<T extends { id: string; w: WidgetWidth; h: WidgetHeight }>(list: T[], id: string, w: WidgetWidth, h: WidgetHeight): T[] {
  return list.map((item) => (item.id === id && (item.w !== w || item.h !== h) ? { ...item, w, h } : item));
}

export function removeWidget<T extends { id: string }>(list: T[], id: string): T[] {
  return list.filter((item) => item.id !== id);
}

export function duplicateWidget(list: Widget[], id: string): Widget[] {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0 || list.length >= MAX_WIDGETS) return list;
  const copy = { ...list[index], id: nextWidgetId(list) } as Widget;
  return [...list.slice(0, index + 1), copy, ...list.slice(index + 1)];
}

export function replaceWidget(list: Widget[], widget: Widget): Widget[] {
  const index = list.findIndex((item) => item.id === widget.id);
  if (index < 0) return list.length >= MAX_WIDGETS ? list : [...list, widget];
  return list.map((item) => (item.id === widget.id ? widget : item));
}

export const STARTER_KEYS: Record<ResourceKind, string[]> = {
  nats: ['total.pub_rate', 'total.processed_rate'],
  redis: ['redis.ops_rate'],
  postgres: ['pg.tps'],
  clickhouse: ['ch.query_rate', 'ch.insert_rate'],
  worker: ['worker.arrival_rate', 'worker.ack_rate'],
  api: ['api.request_rate'],
  webapp: ['web.latency_ms'],
  proxy: ['px.request_rate', 'px.connections'],
  zitadel: ['zt.logins', 'zt.logins_failed'],
  stack: ['stack.up', 'stack.down'],
  endpoint: ['endpoint.latency_ms'],
  machine: ['machine.cpu_pct', 'machine.mem_pct'],
  cluster: ['cluster.load_in', 'cluster.load_out'],
};

export const STARTER_STATS: Partial<Record<ResourceKind, { key: string; warn: number; crit: number }>> = {
  nats: { key: 'js.storage_pct', warn: 75, crit: 90 },
  redis: { key: 'redis.mem_pct', warn: 75, crit: 90 },
  postgres: { key: 'pg.connections_pct', warn: 75, crit: 90 },
  clickhouse: { key: 'ch.memory_pct', warn: 75, crit: 90 },
  worker: { key: 'worker.backlog', warn: 1000, crit: 10000 },
  api: { key: 'api.error_pct', warn: 1, crit: 5 },
  webapp: { key: 'web.latency_p95', warn: 1500, crit: 3000 },
  proxy: { key: 'px.error_pct', warn: 1, crit: 5 },
  zitadel: { key: 'zt.projection_lag_sec', warn: 60, crit: 600 },
  machine: { key: 'machine.disk_pct', warn: 85, crit: 95 },
};

export function starterWidgets(resources: { id: string; kind: ResourceKind; name: string; clusterId?: string | null }[]): Widget[] {
  const widgets: Widget[] = [
    { id: 'w1', kind: 'resources', title: '', w: 12, h: 1, resourceIds: [] },
    { id: 'w2', kind: 'findings', title: '', w: 6, h: 2, resourceId: null, severity: 'all', limit: 6 },
    { id: 'w3', kind: 'incidents', title: '', w: 6, h: 2, scope: 'active', limit: 6 },
  ];
  const picked = [...resources]
    .filter((resource) => !resource.clusterId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 4);
  for (const resource of picked) {
    const stat = STARTER_STATS[resource.kind];
    if (stat) widgets.push({ id: nextWidgetId(widgets), kind: 'stat', title: '', w: 3, h: 1, resourceId: resource.id, key: stat.key, aggregate: 'last', warn: stat.warn, crit: stat.crit, direction: 'above' });
  }
  for (const resource of picked) {
    widgets.push({ id: nextWidgetId(widgets), kind: 'metric', title: '', w: 6, h: 2, resourceId: resource.id, keys: STARTER_KEYS[resource.kind] });
  }
  return widgets;
}

export type MetricUnit = 'pct' | 'bytes' | 'bytesRate' | 'rate' | 'ms' | 'sec' | 'ratio' | 'count';

const BYTE_KEYS = new Set(['server.mem', 'ch.memory', 'js.storage', 'js.storage_max', 'js.projected_storage', 'redis.mem_used', 'redis.mem_rss', 'redis.mem_max', 'machine.mem_used', 'machine.mem_total', 'machine.swap_used']);
const PCT_KEYS = new Set(['platform.memory', 'redis.hit_ratio']);
const SEC_KEYS = new Set(['ch.replica_delay', 'cluster.replica_delay', 'redis.repl_lag']);
const RATIO_KEYS = new Set(['server.up', 'health.up', 'endpoint.up', 'machine.up', 'up']);
const RATE_KEYS = new Set(['pg.tps', 'cluster.load_in', 'cluster.load_out', 'cluster.internal_in', 'cluster.internal_out', 'cluster.entry_rate']);

export function metricUnit(key: string): MetricUnit {
  if (PCT_KEYS.has(key) || /_pct$/.test(key) || /\.cpu$/.test(key)) return 'pct';
  if (RATIO_KEYS.has(key)) return 'ratio';
  if (/_bytes_rate$/.test(key)) return 'bytesRate';
  if (BYTE_KEYS.has(key) || /_bytes$/.test(key) || /\.bytes$/.test(key) || /^machine\.disk\..+\.free$/.test(key) || /^container\..+\.memory$/.test(key)) return 'bytes';
  if (/_ms$/.test(key) || /latency_(p\d+|mean)$/.test(key) || /\.rtt_p\d+$/.test(key)) return 'ms';
  if (SEC_KEYS.has(key) || /_sec$/.test(key) || /\.uptime$/.test(key)) return 'sec';
  if (RATE_KEYS.has(key) || /_rate$/.test(key)) return 'rate';
  return 'count';
}

export function formatMetric(value: number | null | undefined, unit: MetricUnit, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  switch (unit) {
    case 'pct':
      return formatPercent(value / 100, locale, 1);
    case 'ratio':
      return formatPercent(value, locale, 2);
    case 'bytes':
      return formatBytes(value, locale);
    case 'bytesRate':
      return `${formatBytes(value, locale)}/s`;
    case 'rate':
      return formatRate(value, locale);
    case 'ms':
      return `${formatNumber(value, locale, Math.abs(value) < 10 ? 1 : 0)} ms`;
    case 'sec':
      return formatDuration(value, locale);
    default:
      return formatCompact(value, locale);
  }
}

export function aggregatePoints(points: { avg: number; min: number; max: number }[], how: StatAggregate): number | null {
  const usable = points.filter((point) => Number.isFinite(point.avg));
  if (!usable.length) return null;
  if (how === 'last') return usable[usable.length - 1].avg;
  if (how === 'min') return Math.min(...usable.map((point) => (Number.isFinite(point.min) ? point.min : point.avg)));
  if (how === 'max') return Math.max(...usable.map((point) => (Number.isFinite(point.max) ? point.max : point.avg)));
  return usable.reduce((sum, point) => sum + point.avg, 0) / usable.length;
}

export function statTone(value: number | null, warn: number | null, crit: number | null, direction: 'above' | 'below'): 'ok' | 'warn' | 'crit' | null {
  if (value === null || (warn === null && crit === null)) return null;
  const breached = (limit: number | null) => limit !== null && (direction === 'above' ? value >= limit : value <= limit);
  if (breached(crit)) return 'crit';
  if (breached(warn)) return 'warn';
  return 'ok';
}

export type WidgetQuery =
  | { kind: 'findings'; resourceId: string | null; severity: 'all' | 'CRIT' | 'WARN'; limit: number }
  | { kind: 'incidents'; scope: 'active' | 'recent'; limit: number }
  | { kind: 'slo'; id: string }
  | { kind: 'check'; id: string }
  | { kind: 'resources'; ids: string[] }
  | { kind: 'budget'; id: string };

export function widgetQueryOf(widget: Widget): WidgetQuery | null {
  switch (widget.kind) {
    case 'findings':
      return { kind: 'findings', resourceId: widget.resourceId, severity: widget.severity, limit: widget.limit };
    case 'incidents':
      return { kind: 'incidents', scope: widget.scope, limit: widget.limit };
    case 'slo':
      return { kind: 'slo', id: widget.sloId };
    case 'check':
      return { kind: 'check', id: widget.checkId };
    case 'resources':
      return { kind: 'resources', ids: widget.resourceIds };
    case 'budget':
      return { kind: 'budget', id: widget.budgetId };
    default:
      return null;
  }
}

export function widgetQueryParams(query: WidgetQuery): URLSearchParams {
  const params = new URLSearchParams({ kind: query.kind });
  if (query.kind === 'findings') {
    if (query.resourceId) params.set('resource', query.resourceId);
    params.set('severity', query.severity);
    params.set('limit', String(query.limit));
  } else if (query.kind === 'incidents') {
    params.set('scope', query.scope);
    params.set('limit', String(query.limit));
  } else if (query.kind === 'resources') {
    for (const id of query.ids) params.append('id', id);
  } else {
    params.set('id', query.id);
  }
  return params;
}

const queryRef = z.string().trim().min(1).max(64);
const limitParam = z.coerce.number().int().min(3).max(20).catch(6);

export function readWidgetQuery(params: URLSearchParams): WidgetQuery | null {
  const kind = params.get('kind');
  if (kind === 'findings') {
    const resource = params.get('resource');
    const severity = params.get('severity');
    return {
      kind,
      resourceId: resource && queryRef.safeParse(resource).success ? resource : null,
      severity: severity === 'CRIT' || severity === 'WARN' ? severity : 'all',
      limit: limitParam.parse(params.get('limit') ?? undefined),
    };
  }
  if (kind === 'incidents') return { kind, scope: params.get('scope') === 'recent' ? 'recent' : 'active', limit: limitParam.parse(params.get('limit') ?? undefined) };
  if (kind === 'resources') {
    const ids = params.getAll('id').filter((id) => queryRef.safeParse(id).success);
    return ids.length > 50 ? null : { kind, ids };
  }
  if (kind === 'slo' || kind === 'check' || kind === 'budget') {
    const parsed = queryRef.safeParse(params.get('id') ?? '');
    return parsed.success ? { kind, id: parsed.data } : null;
  }
  return null;
}

export interface DashboardSources {
  resources: { id: string; name: string; kind: string }[];
  relations: { id: string; label: string }[];
  slos: { id: string; name: string }[];
  checks: { id: string; name: string }[];
  budgets: { id: string; name: string }[];
}

export function widgetRefs(widgets: Widget[]): { resources: string[]; slos: string[]; checks: string[]; budgets: string[] } {
  const resources = new Set<string>();
  const slos = new Set<string>();
  const checks = new Set<string>();
  const budgets = new Set<string>();
  for (const widget of widgets) {
    if (widget.kind === 'metric' || widget.kind === 'stat' || widget.kind === 'query') resources.add(widget.resourceId);
    if (widget.kind === 'findings' && widget.resourceId) resources.add(widget.resourceId);
    if (widget.kind === 'resources') for (const id of widget.resourceIds) resources.add(id);
    if (widget.kind === 'slo') slos.add(widget.sloId);
    if (widget.kind === 'check') checks.add(widget.checkId);
    if (widget.kind === 'budget') budgets.add(widget.budgetId);
  }
  return { resources: [...resources], slos: [...slos], checks: [...checks], budgets: [...budgets] };
}
