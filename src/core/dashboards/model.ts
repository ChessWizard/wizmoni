import { z } from 'zod';
import type { Access, Area } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { COST_GROUPS, COST_METRICS } from '@/core/costs/query';
import { formatBytes, formatCompact, formatDuration, formatNumber, formatPercent, formatRate } from '@/core/format/units';
import type { RangeKey } from '@/core/metrics/tiers';
import type { ResourceKind } from '@/core/resources/kinds';
import { RESOURCE_KINDS } from '@/core/resources/kinds';
import type { Placed } from './layout';
import { GRID_COLUMNS, MAX_HEIGHT, MAX_ROW, MIN_COLUMNS, append, insertCopy, resizeTo } from './layout';
import { MAX_QUERY_COLUMNS, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS, RANK_ROWS } from './query';
import type { HeatDays } from './shapes';
import { HEAT_AGGREGATES, HEAT_DAYS, HEAT_LAYOUTS } from './shapes';
import { SORT_DIRECTIONS, tableToolsSchema } from './table';
import { COMBINE_MODES, MAX_COMPUTED, MAX_EXTRA_SOURCES, PRIMARY_ALIAS, aliasSchema, computedSchema, extraSourceSchema } from './combine';

export const WIDGET_GROUPS = {
  measures: ['metric', 'stat', 'gauge', 'ranking', 'heatmap'],
  state: ['resources', 'states', 'check', 'slo', 'findings'],
  events: ['incidents', 'oncall', 'deploys', 'pipelines'],
  security: ['security', 'certificates', 'costs', 'budget'],
  own: ['query', 'text'],
} as const;
export type WidgetGroup = keyof typeof WIDGET_GROUPS;
export const WIDGET_GROUP_KEYS = Object.keys(WIDGET_GROUPS) as WidgetGroup[];
export type WidgetKind = (typeof WIDGET_GROUPS)[WidgetGroup][number];
export const WIDGET_KINDS: readonly WidgetKind[] = WIDGET_GROUP_KEYS.flatMap((group) => [...WIDGET_GROUPS[group]]);

const MEASURED = { area: 'resources' } as const;
const WIDGET_NEEDS: Partial<Record<WidgetKind, { feature: Feature } | { area: Area }>> = {
  metric: MEASURED,
  stat: MEASURED,
  gauge: MEASURED,
  ranking: MEASURED,
  heatmap: MEASURED,
  oncall: { feature: 'incidents.oncall' },
  deploys: { feature: 'reliability.deploys' },
  pipelines: { feature: 'delivery.runs' },
  security: { feature: 'security.scans' },
  certificates: { feature: 'security.certificates' },
  costs: { area: 'costs' },
};

/** Whether someone may read what a widget of this kind shows; the kinds without a need show what every board reader may see. */
export function widgetAllowed(access: Access, kind: WidgetKind): boolean {
  const need = WIDGET_NEEDS[kind];
  if (!need) return true;
  return 'feature' in need ? allows(access, need.feature) : permits(access, need.area, 'view');
}

/** Kinds a shared board shows only while whoever shared it may still see them. */
export function needsAccess(kind: WidgetKind): boolean {
  const need = WIDGET_NEEDS[kind];
  return need !== undefined && need !== MEASURED;
}

export const WIDGET_WIDTHS = [3, 4, 6, 8, 12] as const;
export const WIDGET_HEIGHTS = [1, 2, 3, 4] as const;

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
export const LIST_ROWS = { min: 3, max: 20, default: 6 } as const;
export const LIST_MAX = 100;
export const METRIC_STYLES = ['area', 'line', 'stacked', 'bars'] as const;
export type MetricStyle = (typeof METRIC_STYLES)[number];
export const STATE_SCOPES = ['all', 'resources', 'checks', 'chosen'] as const;
export const PIPELINE_FILTERS = ['all', 'active', 'failed', 'deploys'] as const;
export const EXPIRY_DAYS = [30, 60, 90] as const;
export const COST_PERIODS = ['7d', '30d', 'mtd', '90d', '6m', '12m'] as const;
export const MAX_CHOSEN = 50;
export const DEFAULT_SIZE: Record<WidgetKind, { w: number; h: number }> = {
  metric: { w: 6, h: 2 },
  stat: { w: 3, h: 1 },
  gauge: { w: 3, h: 2 },
  ranking: { w: 4, h: 2 },
  heatmap: { w: 6, h: 2 },
  findings: { w: 6, h: 2 },
  incidents: { w: 6, h: 2 },
  oncall: { w: 4, h: 1 },
  deploys: { w: 6, h: 2 },
  pipelines: { w: 6, h: 2 },
  slo: { w: 4, h: 1 },
  check: { w: 4, h: 1 },
  resources: { w: 12, h: 2 },
  states: { w: 8, h: 2 },
  security: { w: 4, h: 2 },
  certificates: { w: 6, h: 2 },
  costs: { w: 6, h: 2 },
  budget: { w: 4, h: 1 },
  text: { w: 6, h: 1 },
  query: { w: 6, h: 2 },
};

const cells = (low: number, high: number) => z.number('dashboards.error.size').int('dashboards.error.size').min(low, 'dashboards.error.size').max(high, 'dashboards.error.size');
const widgetId = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const ref = z.string().trim().min(1, 'dashboards.error.source').max(64);
const metricKey = z.string().trim().min(1).max(240).regex(/^[^\s\p{C}]+$/u, 'dashboards.error.key');

const base = {
  id: widgetId,
  title: z.string().trim().max(80).default(''),
  w: cells(MIN_COLUMNS, GRID_COLUMNS),
  h: cells(1, MAX_HEIGHT),
  col: cells(0, GRID_COLUMNS - 1).optional(),
  row: cells(0, MAX_ROW).optional(),
};

const limits = { warn: z.number().finite().nullable().default(null), crit: z.number().finite().nullable().default(null) };
const thresholds = { ...limits, direction: z.enum(['above', 'below']).default('above') };
const dial = { min: z.number().finite().default(0), max: z.number().finite().nullable().default(null) };
const chosen = z.array(ref).max(MAX_CHOSEN).default([]);

const metricWidget = z.object({
  ...base,
  kind: z.literal('metric'),
  resourceId: ref,
  keys: z.array(metricKey).min(1, 'dashboards.error.keys').max(MAX_METRIC_KEYS, 'dashboards.error.keys'),
  style: z.enum(METRIC_STYLES).default('area'),
  compare: z.boolean().default(false),
  summary: z.boolean().default(false),
  ...limits,
});
const statWidget = z.object({ ...base, kind: z.literal('stat'), resourceId: ref, key: metricKey, aggregate: z.enum(STAT_AGGREGATES).default('last'), compare: z.boolean().default(false), ...thresholds });
const gaugeWidget = z.object({ ...base, kind: z.literal('gauge'), resourceId: ref, key: metricKey, aggregate: z.enum(STAT_AGGREGATES).default('last'), ...dial, ...thresholds });
const rankingWidget = z.object({
  ...base,
  kind: z.literal('ranking'),
  resourceKind: z.enum(RESOURCE_KINDS),
  key: metricKey,
  resourceIds: chosen,
  aggregate: z.enum(STAT_AGGREGATES).default('avg'),
  order: z.enum(SORT_DIRECTIONS).default('desc'),
  limit: z.number().int().min(RANK_ROWS.min).max(RANK_ROWS.max).default(RANK_ROWS.default),
});
const heatmapWidget = z.object({
  ...base,
  kind: z.literal('heatmap'),
  resourceId: ref,
  key: metricKey,
  aggregate: z.enum(HEAT_AGGREGATES).default('avg'),
  days: z.literal(HEAT_DAYS).default(28),
  layout: z.enum(HEAT_LAYOUTS).default('week'),
});
const statesWidget = z.object({ ...base, kind: z.literal('states'), scope: z.enum(STATE_SCOPES).default('all'), resourceIds: chosen, checkIds: chosen });
const list = {
  limit: z.number().int().min(LIST_ROWS.min).max(LIST_ROWS.max).default(LIST_ROWS.default),
  search: z.boolean().default(false),
  paging: z.boolean().default(false),
};
const findingsWidget = z.object({ ...base, kind: z.literal('findings'), resourceId: ref.nullable().default(null), severity: z.enum(['all', 'CRIT', 'WARN']).default('all'), ...list });
const incidentsWidget = z.object({ ...base, kind: z.literal('incidents'), scope: z.enum(['active', 'recent']).default('active'), ...list });
const sloWidget = z.object({ ...base, kind: z.literal('slo'), sloId: ref });
const checkWidget = z.object({ ...base, kind: z.literal('check'), checkId: ref });
const resourcesWidget = z.object({ ...base, kind: z.literal('resources'), resourceIds: z.array(ref).max(50).default([]), search: z.boolean().default(false) });
const budgetWidget = z.object({ ...base, kind: z.literal('budget'), budgetId: ref });
const oncallWidget = z.object({ ...base, kind: z.literal('oncall'), scheduleIds: chosen });
const deploysWidget = z.object({ ...base, kind: z.literal('deploys'), resourceId: ref.nullable().default(null), ...list });
const pipelinesWidget = z.object({ ...base, kind: z.literal('pipelines'), filter: z.enum(PIPELINE_FILTERS).default('all'), ...list });
const securityWidget = z.object({ ...base, kind: z.literal('security'), resourceId: ref.nullable().default(null) });
const certificatesWidget = z.object({ ...base, kind: z.literal('certificates'), days: z.literal(EXPIRY_DAYS).nullable().default(60), ...list });
const costsWidget = z.object({ ...base, kind: z.literal('costs'), period: z.enum(COST_PERIODS).default('30d'), groupBy: z.enum(COST_GROUPS).default('resource'), metric: z.enum(COST_METRICS).default('net') });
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
  ...dial,
  ...thresholds,
  top: z.number().int().min(RANK_ROWS.min).max(RANK_ROWS.max).default(RANK_ROWS.default),
  order: z.enum(SORT_DIRECTIONS).default('desc'),
  tools: tableToolsSchema.prefault({}),
});
export type QueryColumnSetting = z.infer<typeof columnSetting>;
export const queryDefinitionSchema = z.object(queryDefinition);
export type QueryDefinition = z.infer<typeof queryDefinitionSchema>;

export const widgetSchema = z.discriminatedUnion('kind', [
  metricWidget,
  statWidget,
  gaugeWidget,
  rankingWidget,
  heatmapWidget,
  resourcesWidget,
  statesWidget,
  checkWidget,
  sloWidget,
  findingsWidget,
  incidentsWidget,
  oncallWidget,
  deploysWidget,
  pipelinesWidget,
  securityWidget,
  certificatesWidget,
  costsWidget,
  budgetWidget,
  queryWidget,
  textWidget,
]);
export type Widget = z.infer<typeof widgetSchema>;
export type WidgetOf<K extends WidgetKind> = Extract<Widget, { kind: K }>;
export type PlacedWidget = Placed<Widget>;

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

function readsOf(widget: Widget): string[] {
  if (widget.kind !== 'query') return [];
  return [widget, ...widget.sources].map(({ resourceId, query, params, member }) => JSON.stringify([resourceId, query, Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)), member]));
}

/** Whether a board reads something from a database that it did not read before: such a query runs with the rights of whoever looks at the board, so writing one takes a permission of its own. */
export function writesQueries(next: readonly Widget[], before: readonly Widget[]): boolean {
  const known = new Set(before.flatMap(readsOf));
  return next.flatMap(readsOf).some((read) => !known.has(read));
}

export function nextWidgetId(widgets: { id: string }[]): string {
  let top = 0;
  for (const widget of widgets) {
    const match = /^w(\d+)$/.exec(widget.id);
    if (match) top = Math.max(top, Number(match[1]));
  }
  return `w${top + 1}`;
}

export function addWidget(list: PlacedWidget[], widget: Widget): PlacedWidget[] {
  return list.length >= MAX_WIDGETS ? list : append(list, widget);
}

export function duplicateWidget(list: PlacedWidget[], id: string): PlacedWidget[] {
  const original = list.find((item) => item.id === id);
  return !original || list.length >= MAX_WIDGETS ? list : insertCopy(list, id, { ...original, id: nextWidgetId(list) });
}

/** Stores new settings of a widget where it stands; a new size makes room the way dragging its corner does. */
export function replaceWidget(list: PlacedWidget[], widget: Widget): PlacedWidget[] {
  const current = list.find((item) => item.id === widget.id);
  if (!current) return addWidget(list, widget);
  const { col, row, w, h } = current;
  return resizeTo(
    list.map((item) => (item === current ? { ...widget, col, row, w, h } : item)),
    widget.id,
    widget.w,
    widget.h,
  );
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

export const PLAIN_LIST = { limit: LIST_ROWS.default, search: false, paging: false };
export const PLAIN_CHART = { style: 'area' as MetricStyle, compare: false, summary: false, warn: null, crit: null };

export function starterWidgets(resources: { id: string; kind: ResourceKind; name: string; clusterId?: string | null }[]): Widget[] {
  const widgets: Widget[] = [
    { id: 'w1', kind: 'resources', title: '', w: 12, h: 1, resourceIds: [], search: false },
    { id: 'w2', kind: 'findings', title: '', w: 6, h: 2, resourceId: null, severity: 'all', ...PLAIN_LIST },
    { id: 'w3', kind: 'incidents', title: '', w: 6, h: 2, scope: 'active', ...PLAIN_LIST },
  ];
  const picked = [...resources]
    .filter((resource) => !resource.clusterId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 4);
  for (const resource of picked) {
    const stat = STARTER_STATS[resource.kind];
    if (stat) widgets.push({ id: nextWidgetId(widgets), kind: 'stat', title: '', w: 3, h: 1, resourceId: resource.id, key: stat.key, aggregate: 'last', compare: false, warn: stat.warn, crit: stat.crit, direction: 'above' });
  }
  for (const resource of picked) {
    widgets.push({ id: nextWidgetId(widgets), kind: 'metric', title: '', w: 6, h: 2, resourceId: resource.id, keys: STARTER_KEYS[resource.kind], ...PLAIN_CHART });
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

/** What a chart, a value, a dial or a week of hours reads from the metric store. */
export interface SeriesRequest {
  resourceId: string;
  keys: string[];
  compare: boolean;
  days: HeatDays | null;
}

export function seriesRequestOf(widget: Widget): SeriesRequest | null {
  switch (widget.kind) {
    case 'metric':
      return { resourceId: widget.resourceId, keys: widget.keys, compare: comparesPeriods(widget), days: null };
    case 'stat':
      return { resourceId: widget.resourceId, keys: [widget.key], compare: widget.compare, days: null };
    case 'gauge':
      return { resourceId: widget.resourceId, keys: [widget.key], compare: false, days: null };
    case 'heatmap':
      return { resourceId: widget.resourceId, keys: [widget.key], compare: false, days: widget.days };
    default:
      return null;
  }
}

export function comparesPeriods(widget: WidgetOf<'metric'>): boolean {
  return widget.compare && (widget.style === 'area' || widget.style === 'line');
}

const FRAME = { id: true, title: true, w: true, h: true, col: true, row: true } as const;
const settingsQuery = z.discriminatedUnion('kind', [
  rankingWidget.omit(FRAME),
  statesWidget.omit(FRAME),
  oncallWidget.omit(FRAME),
  deploysWidget.omit(FRAME),
  pipelinesWidget.omit(FRAME),
  securityWidget.omit(FRAME),
  certificatesWidget.omit(FRAME),
  costsWidget.omit(FRAME),
]);
export type SettingsQuery = z.infer<typeof settingsQuery>;

export type WidgetQuery =
  | SettingsQuery
  | { kind: 'findings'; resourceId: string | null; severity: 'all' | 'CRIT' | 'WARN'; limit: number }
  | { kind: 'incidents'; scope: 'active' | 'recent'; limit: number }
  | { kind: 'slo'; id: string }
  | { kind: 'check'; id: string }
  | { kind: 'resources'; ids: string[] }
  | { kind: 'budget'; id: string };

/** A list that can be searched or paged asks for every row it may show; a plain one only for what it draws. */
export function rowsAsked(widget: { limit: number; search: boolean; paging: boolean }): number {
  return widget.search || widget.paging ? LIST_MAX : widget.limit;
}

export function widgetQueryOf(widget: Widget): WidgetQuery | null {
  switch (widget.kind) {
    case 'findings':
      return { kind: 'findings', resourceId: widget.resourceId, severity: widget.severity, limit: rowsAsked(widget) };
    case 'incidents':
      return { kind: 'incidents', scope: widget.scope, limit: rowsAsked(widget) };
    case 'slo':
      return { kind: 'slo', id: widget.sloId };
    case 'check':
      return { kind: 'check', id: widget.checkId };
    case 'resources':
      return { kind: 'resources', ids: widget.resourceIds };
    case 'budget':
      return { kind: 'budget', id: widget.budgetId };
    case 'metric':
    case 'stat':
    case 'gauge':
    case 'heatmap':
    case 'query':
    case 'text':
      return null;
    default:
      return settingsQuery.parse(widget);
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
  } else if ('id' in query) {
    params.set('id', query.id);
  } else {
    params.set('settings', JSON.stringify(query));
  }
  return params;
}

const queryRef = z.string().trim().min(1).max(64);
const limitParam = z.coerce.number().int().min(LIST_ROWS.min).max(LIST_MAX).catch(LIST_ROWS.default);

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
  const parsed = settingsQuery.safeParse({ ...readObject(params.get('settings')), kind });
  return parsed.success ? parsed.data : null;
}

function readObject(text: string | null): object {
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export interface DashboardSources {
  resources: { id: string; name: string; kind: string }[];
  relations: { id: string; label: string }[];
  slos: { id: string; name: string }[];
  checks: { id: string; name: string }[];
  budgets: { id: string; name: string }[];
  schedules: { id: string; name: string }[];
}

export type SourceGroup = Exclude<keyof DashboardSources, 'relations'>;

/** Everything a board points at, by the list it is chosen from. */
export function widgetRefs(widgets: readonly Widget[]): Record<SourceGroup, string[]> {
  const found: Record<SourceGroup, Set<string>> = { resources: new Set(), slos: new Set(), checks: new Set(), budgets: new Set(), schedules: new Set() };
  for (const widget of widgets) {
    if ('resourceId' in widget && widget.resourceId) found.resources.add(widget.resourceId);
    if ('resourceIds' in widget && (widget.kind !== 'states' || widget.scope === 'chosen')) for (const id of widget.resourceIds) found.resources.add(id);
    if (widget.kind === 'states' && widget.scope === 'chosen') for (const id of widget.checkIds) found.checks.add(id);
    if (widget.kind === 'oncall') for (const id of widget.scheduleIds) found.schedules.add(id);
    if (widget.kind === 'slo') found.slos.add(widget.sloId);
    if (widget.kind === 'check') found.checks.add(widget.checkId);
    if (widget.kind === 'budget') found.budgets.add(widget.budgetId);
  }
  return { resources: [...found.resources], slos: [...found.slos], checks: [...found.checks], budgets: [...found.budgets], schedules: [...found.schedules] };
}

export function widgetKeys(widget: Widget): string[] {
  return widget.kind === 'metric' ? widget.keys : 'key' in widget ? [widget.key] : [];
}
