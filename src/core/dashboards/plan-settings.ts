import { COST_GROUPS, COST_METRICS } from '@/core/costs/query';
import { RESOURCE_KINDS } from '@/core/resources/kinds';
import type { SqlDialect } from '@/core/sql/complete';
import { blankWidget } from './blank';
import { BUCKETS, COMBINE_MODES, JOIN_TYPES, MAX_COMPUTED, MAX_EXTRA_SOURCES, MAX_JOIN_KEYS, PRIMARY_ALIAS, nextAlias } from './combine';
import type { ExtraSource, JoinType } from './combine';
import { GRID_COLUMNS, MAX_HEIGHT, MIN_COLUMNS } from './layout';
import type { DashboardSources, QueryColumnSetting, Widget, WidgetKind, WidgetOf } from './model';
import { COST_PERIODS, EXPIRY_DAYS, LIST_ROWS, MAX_CHOSEN, MAX_METRIC_KEYS, METRIC_STYLES, PIPELINE_FILTERS, STATE_SCOPES, STAT_AGGREGATES, widgetKeys, widgetSchema } from './model';
import type { PlanCatalog } from './plan-catalog';
import { kindKeys, matchKeys, resolveId } from './plan-catalog';
import type { QueryTable } from './query';
import { MAX_QUERY_COLUMNS, MAX_QUERY_SERIES, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS, RANK_ROWS, fitMapping, numberOf, timeOf } from './query';
import { HEAT_AGGREGATES, HEAT_DAYS, HEAT_LAYOUTS } from './shapes';
import type { TableFilter } from './table';
import { MAX_FILTER_VALUES, MAX_TABLE_FILTERS, PAGE_SIZES, SORT_DIRECTIONS, emptyFilter, filterChoices, filterKind, fitTools } from './table';

const WIDGET_SETTINGS = [
  'title', 'w', 'h',
  'resourceId', 'resourceKind', 'resourceIds', 'keys', 'targetId', 'targetIds',
  'aggregate', 'direction', 'warn', 'crit', 'min', 'max', 'style', 'compare', 'statistics',
  'severity', 'scope', 'filter', 'limit', 'order', 'days', 'layout', 'period', 'groupBy', 'costMetric',
  'markdown',
  'sql', 'database', 'view', 'x', 'y', 'split', 'columns', 'hide', 'unit', 'refresh', 'combine', 'computed', 'wrap',
  'search', 'paging', 'sortable', 'pageSize', 'orderBy', 'filters',
] as const;
export type WidgetSetting = (typeof WIDGET_SETTINGS)[number];
export const SETTING_NAMES = [...WIDGET_SETTINGS, 'col', 'row'] as const;
export type SettingName = (typeof SETTING_NAMES)[number];
export type SettingValue = string | number | boolean | null | string[];
/** What a proposal can change about a widget, as it is told to people. */
export const CHANGED_SETTINGS = ['kind', ...WIDGET_SETTINGS, 'sources'] as const;
export type ChangedSetting = (typeof CHANGED_SETTINGS)[number];

export const DROP_REASONS = ['widget', 'access', 'resource', 'keys', 'target', 'empty', 'invalid', 'full', 'query'] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export interface Drop {
  reason: DropReason;
  detail?: string;
}

export interface PlannedSource {
  resourceId: string;
  sql: string;
  database: string;
  join: JoinType;
  keys: { left: string; right: string }[];
  bucketSec: number;
}

const DETAIL_MAX = 300;
const SQL_MAX = 20_000;
const SQL_QUERY: Record<SqlDialect, string> = { postgres: 'pg.sql', clickhouse: 'ch.sql' };
const NO_SOURCES: DashboardSources = { resources: [], relations: [], slos: [], checks: [], budgets: [], schedules: [] };

export function drop(reason: DropReason, detail?: string | null): Drop {
  return detail ? { reason, detail: detail.slice(0, DETAIL_MAX) } : { reason };
}

export function isDrop(value: object): value is Drop {
  return 'reason' in value;
}

interface Setting<W> {
  get: (widget: W) => SettingValue;
  put: (widget: W, value: SettingValue, catalog: PlanCatalog) => W | Drop | undefined;
}

type Reader<T> = (value: SettingValue) => T | undefined;

function listOf(value: SettingValue): string[] {
  const items = Array.isArray(value) ? value : value === null ? [] : [String(value)];
  return items.map((item) => item.trim()).filter(Boolean);
}

function textOf(value: SettingValue): string {
  return Array.isArray(value) ? (value[0] ?? '').trim() : value === null ? '' : String(value).trim();
}

function amount(value: SettingValue): number | undefined {
  return typeof value === 'number' || typeof value === 'string' ? (numberOf(value) ?? undefined) : undefined;
}

function flag(value: SettingValue): boolean | undefined {
  return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : undefined;
}

const words =
  (most: number): Reader<string> =>
  (value) =>
    textOf(value).slice(0, most);

const oneOf =
  <T extends string>(options: readonly T[]): Reader<T> =>
  (value) => {
    const asked = textOf(value).toLowerCase();
    return options.find((option) => option.toLowerCase() === asked);
  };

const whole =
  (low: number, high: number): Reader<number> =>
  (value) => {
    const asked = amount(value);
    return asked === undefined ? undefined : Math.max(low, Math.min(high, Math.round(asked)));
  };

const nearest =
  <T extends number>(options: readonly T[]): Reader<T> =>
  (value) => {
    const asked = amount(value);
    return asked === undefined ? undefined : [...options].sort((a, b) => Math.abs(a - asked) - Math.abs(b - asked))[0];
  };

function plain<W, K extends keyof W>(key: K, read: Reader<W[K]>, usual: W[K]): Setting<W> {
  return {
    get: (widget) => widget[key] as SettingValue,
    put: (widget, value) => {
      const next = value === null ? usual : read(value);
      return next === undefined ? undefined : { ...widget, [key]: next };
    },
  };
}

interface Limits {
  warn: number | null;
  crit: number | null;
}

const limits = <W extends Limits>() => ({ warn: plain<W, 'warn'>('warn', amount, null), crit: plain<W, 'crit'>('crit', amount, null) });
const bad = <W extends Limits & { direction: 'above' | 'below' }>() => ({ ...limits<W>(), direction: plain<W, 'direction'>('direction', oneOf(['above', 'below']), 'above') });
const dial = <W extends { min: number; max: number | null }>() => ({ min: plain<W, 'min'>('min', amount, 0), max: plain<W, 'max'>('max', amount, null) });

const sized = <W extends { title: string; w: number; h: number }>() => ({
  title: plain<W, 'title'>('title', words(80), ''),
  w: plain<W, 'w'>('w', whole(MIN_COLUMNS, GRID_COLUMNS), 6),
  h: plain<W, 'h'>('h', whole(1, MAX_HEIGHT), 2),
});

const rows = <W extends { limit: number; search: boolean; paging: boolean }>() => ({
  limit: plain<W, 'limit'>('limit', whole(LIST_ROWS.min, LIST_ROWS.max), LIST_ROWS.default),
  search: plain<W, 'search'>('search', flag, false),
  paging: plain<W, 'paging'>('paging', flag, false),
});

/** One resource whose metrics the widget draws; metrics the new resource lacks fall away. */
function measured<W extends { resourceId: string }>(keep: (widget: W, known: ReadonlySet<string>) => W): Setting<W> {
  return {
    get: (widget) => widget.resourceId,
    put: (widget, value, catalog) => {
      const id = resolveId(textOf(value), catalog.resources, catalog.names);
      const known = id ? catalog.resources.get(id) : undefined;
      if (!id || !known) return drop('resource', textOf(value));
      return id === widget.resourceId ? widget : keep({ ...widget, resourceId: id }, known);
    },
  };
}

function wholeProject<W extends { resourceId: string | null }>(): Setting<W> {
  return {
    get: (widget) => widget.resourceId,
    put: (widget, value, catalog) => {
      if (!textOf(value)) return { ...widget, resourceId: null };
      const id = resolveId(textOf(value), catalog.resources, catalog.names);
      return id ? { ...widget, resourceId: id } : drop('resource', textOf(value));
    },
  };
}

function oneKey<W extends { key: string }>(known: (widget: W, catalog: PlanCatalog) => ReadonlySet<string> | undefined): Setting<W> {
  return {
    get: (widget) => (widget.key ? [widget.key] : []),
    put: (widget, value, catalog) => {
      const recorded = known(widget, catalog);
      if (!recorded) return drop('resource');
      const { found, missing } = matchKeys(listOf(value), new Set([...recorded, ...(widget.key ? [widget.key] : [])]));
      return found.length ? { ...widget, key: found[0] } : drop('keys', missing.join(', '));
    },
  };
}

const keysOf = (widget: { resourceId: string }, catalog: PlanCatalog) => catalog.resources.get(widget.resourceId);
const measuredKey = <W extends { resourceId: string; key: string }>() => oneKey<W>(keysOf);
const keepKey = <W extends { key: string }>(widget: W, known: ReadonlySet<string>): W => (known.has(widget.key) ? widget : { ...widget, key: '' });

function pick(asked: SettingValue, ids: { has(id: string): boolean }, catalog: PlanCatalog, reason: DropReason): string[] | Drop {
  const names = listOf(asked);
  const found = [...new Set(names.map((name) => resolveId(name, ids, catalog.names)).filter((id): id is string => id !== null))].slice(0, MAX_CHOSEN);
  return names.length && !found.length ? drop(reason, names.join(', ')) : found;
}

function chosen<W, K extends keyof W>(key: K, ids: (catalog: PlanCatalog, widget: W) => { has(id: string): boolean }, reason: DropReason, also: (widget: W, picked: string[]) => W = (widget) => widget): Setting<W> {
  return {
    get: (widget) => widget[key] as SettingValue,
    put: (widget, value, catalog) => {
      const found = pick(value, ids(catalog, widget), catalog, reason);
      return Array.isArray(found) ? also({ ...widget, [key]: found }, found) : found;
    },
  };
}

function target<W, K extends keyof W>(key: K, ids: (catalog: PlanCatalog) => ReadonlySet<string>): Setting<W> {
  return {
    get: (widget) => widget[key] as SettingValue,
    put: (widget, value, catalog) => {
      const id = resolveId(textOf(value), ids(catalog), catalog.names);
      return id ? { ...widget, [key]: id } : drop('target', textOf(value));
    },
  };
}

type QueryWidget = WidgetOf<'query'>;

function isSql(widget: { query: string }): boolean {
  return widget.query === SQL_QUERY.postgres || widget.query === SQL_QUERY.clickhouse;
}

function sqlText(value: string): string | Drop {
  const sql = value.trim().replace(/;\s*$/, '');
  if (!sql) return drop('empty');
  return sql.length > SQL_MAX ? drop('invalid', `SQL longer than ${SQL_MAX.toLocaleString('en-US')} characters`) : sql;
}

function sqlParams(sql: string, database: string | undefined, dialect: SqlDialect): Record<string, string> {
  return dialect === 'postgres' && database ? { sql, database } : { sql };
}

/** Splits "name=rest" at its first equals sign. */
function pairOf(item: string): [string, string | null] {
  const at = item.indexOf('=');
  return at < 0 ? [item.trim(), null] : [item.slice(0, at).trim(), item.slice(at + 1).trim()];
}

const columnKeyOk = (key: string) => key !== '' && key.length <= 200;

function labelled(current: readonly QueryColumnSetting[], value: SettingValue): QueryColumnSetting[] {
  const asked = new Map(listOf(value).map(pairOf).filter(([key]) => columnKeyOk(key)));
  if (!asked.size) return current.map((column) => ({ ...column, label: '' }));
  const before = new Map(current.map((column) => [column.key, column]));
  const named = (key: string): QueryColumnSetting => ({ key, label: (asked.get(key) ?? before.get(key)?.label ?? '').slice(0, 80), hidden: before.get(key)?.hidden ?? false });
  const reordered = current.every((column) => asked.has(column.key));
  const added = [...asked.keys()].filter((key) => !before.has(key)).map(named);
  return (reordered ? [...asked.keys()].map(named) : [...current.map((column) => (asked.has(column.key) ? named(column.key) : column)), ...added]).slice(0, MAX_QUERY_COLUMNS);
}

function hiddenOnes(current: readonly QueryColumnSetting[], value: SettingValue): QueryColumnSetting[] {
  const asked = listOf(value).filter(columnKeyOk);
  const known = new Set(current.map((column) => column.key));
  return [...current.map((column) => ({ ...column, hidden: asked.includes(column.key) })), ...[...new Set(asked)].filter((key) => !known.has(key)).map((key) => ({ key, label: '', hidden: true }))].slice(0, MAX_QUERY_COLUMNS);
}

const bound = (value: string): number | null => (value.trim() ? (numberOf(value) ?? timeOf(value)) : null);

function filterOf(item: string, before: readonly TableFilter[]): TableFilter | null {
  const [key, spec] = pairOf(item);
  if (!columnKeyOk(key)) return null;
  if (spec === null) return before.find((filter) => filter.key === key) ?? emptyFilter(key);
  const span = /^(.*?)\.\.(.*)$/.exec(spec);
  const [min, max] = span ? [bound(span[1]), bound(span[2])] : [null, null];
  if (min !== null || max !== null) return { ...emptyFilter(key), min, max };
  return { ...emptyFilter(key), values: spec.split('|').map((value) => value.trim().slice(0, 400)).filter(Boolean).slice(0, MAX_FILTER_VALUES) };
}

function filterSpec(filter: TableFilter): string {
  if (filter.values.length) return `${filter.key}=${filter.values.join('|')}`;
  if (filter.text) return `${filter.key}=${filter.text}`;
  return filter.min !== null || filter.max !== null ? `${filter.key}=${filter.min ?? ''}..${filter.max ?? ''}` : filter.key;
}

function orderOf(value: SettingValue): { key: string; direction: 'asc' | 'desc' } | null | undefined {
  const asked = textOf(value);
  if (!asked) return null;
  const match = /^(.*?)(?:\s+(asc|desc))?$/i.exec(asked);
  const key = match?.[1].trim() ?? '';
  return columnKeyOk(key) ? { key, direction: match?.[2]?.toLowerCase() === 'desc' ? 'desc' : 'asc' } : undefined;
}

function tool<K extends 'search' | 'sortable' | 'pageSize'>(key: K, read: Reader<QueryWidget['tools'][K]>, usual: QueryWidget['tools'][K]): Setting<QueryWidget> {
  return {
    get: (widget) => widget.tools[key] as SettingValue,
    put: (widget, value) => {
      const next = value === null ? usual : read(value);
      return next === undefined ? undefined : { ...widget, tools: { ...widget.tools, [key]: next } };
    },
  };
}

const SETTINGS: { [K in WidgetKind]: Partial<Record<WidgetSetting, Setting<WidgetOf<K>>>> } = {
  metric: {
    ...sized<WidgetOf<'metric'>>(),
    resourceId: measured((widget, known) => ({ ...widget, keys: widget.keys.filter((key) => known.has(key)) })),
    keys: {
      get: (widget) => widget.keys,
      put: (widget, value, catalog) => {
        const recorded = keysOf(widget, catalog);
        if (!recorded) return drop('resource');
        const { found, missing } = matchKeys(listOf(value), new Set([...recorded, ...widget.keys]));
        return found.length ? { ...widget, keys: found.slice(0, MAX_METRIC_KEYS) } : drop('keys', missing.join(', '));
      },
    },
    style: plain('style', oneOf(METRIC_STYLES), 'area'),
    compare: plain('compare', flag, false),
    statistics: plain('summary', flag, false),
    ...limits<WidgetOf<'metric'>>(),
  },
  stat: {
    ...sized<WidgetOf<'stat'>>(),
    resourceId: measured(keepKey),
    keys: measuredKey(),
    aggregate: plain('aggregate', oneOf(STAT_AGGREGATES), 'last'),
    compare: plain('compare', flag, false),
    ...bad<WidgetOf<'stat'>>(),
  },
  gauge: {
    ...sized<WidgetOf<'gauge'>>(),
    resourceId: measured(keepKey),
    keys: measuredKey(),
    aggregate: plain('aggregate', oneOf(STAT_AGGREGATES), 'last'),
    ...dial<WidgetOf<'gauge'>>(),
    ...bad<WidgetOf<'gauge'>>(),
  },
  ranking: {
    ...sized<WidgetOf<'ranking'>>(),
    resourceKind: {
      get: (widget) => widget.resourceKind,
      put: (widget, value, catalog) => {
        const kind = oneOf(RESOURCE_KINDS)(value);
        if (!kind || ![...catalog.kinds.values()].includes(kind)) return drop('resource', textOf(value));
        return keepKey({ ...widget, resourceKind: kind, resourceIds: [] }, kindKeys(catalog, kind));
      },
    },
    resourceIds: chosen('resourceIds', (catalog, widget) => ({ has: (id) => catalog.kinds.get(id) === widget.resourceKind }), 'resource'),
    keys: oneKey((widget, catalog) => kindKeys(catalog, widget.resourceKind)),
    aggregate: plain('aggregate', oneOf(STAT_AGGREGATES), 'avg'),
    order: plain('order', oneOf(SORT_DIRECTIONS), 'desc'),
    limit: plain('limit', whole(RANK_ROWS.min, RANK_ROWS.max), RANK_ROWS.default),
  },
  heatmap: {
    ...sized<WidgetOf<'heatmap'>>(),
    resourceId: measured(keepKey),
    keys: measuredKey(),
    aggregate: plain('aggregate', oneOf(HEAT_AGGREGATES), 'avg'),
    days: plain('days', nearest(HEAT_DAYS), 28),
    layout: plain('layout', oneOf(HEAT_LAYOUTS), 'week'),
  },
  resources: {
    ...sized<WidgetOf<'resources'>>(),
    resourceIds: chosen('resourceIds', (catalog) => catalog.resources, 'resource'),
    search: plain('search', flag, false),
  },
  states: {
    ...sized<WidgetOf<'states'>>(),
    resourceIds: chosen('resourceIds', (catalog) => catalog.resources, 'resource', (widget, picked) => (picked.length ? { ...widget, scope: 'chosen' } : widget)),
    targetIds: chosen('checkIds', (catalog) => catalog.checks, 'target', (widget, picked) => (picked.length ? { ...widget, scope: 'chosen' } : widget)),
    scope: {
      get: (widget) => widget.scope,
      put: (widget, value) => {
        const scope = value === null ? 'all' : oneOf(STATE_SCOPES)(value);
        if (!scope || (scope === 'chosen' && !widget.resourceIds.length && !widget.checkIds.length)) return undefined;
        return scope === 'chosen' ? { ...widget, scope } : { ...widget, scope, resourceIds: [], checkIds: [] };
      },
    },
  },
  check: { ...sized<WidgetOf<'check'>>(), targetId: target('checkId', (catalog) => catalog.checks) },
  slo: { ...sized<WidgetOf<'slo'>>(), targetId: target('sloId', (catalog) => catalog.slos) },
  budget: { ...sized<WidgetOf<'budget'>>(), targetId: target('budgetId', (catalog) => catalog.budgets) },
  findings: { ...sized<WidgetOf<'findings'>>(), resourceId: wholeProject(), severity: plain('severity', oneOf(['all', 'CRIT', 'WARN']), 'all'), ...rows<WidgetOf<'findings'>>() },
  incidents: { ...sized<WidgetOf<'incidents'>>(), scope: plain('scope', oneOf(['active', 'recent']), 'active'), ...rows<WidgetOf<'incidents'>>() },
  oncall: { ...sized<WidgetOf<'oncall'>>(), targetIds: chosen('scheduleIds', (catalog) => catalog.schedules, 'target') },
  deploys: { ...sized<WidgetOf<'deploys'>>(), resourceId: wholeProject(), ...rows<WidgetOf<'deploys'>>() },
  pipelines: { ...sized<WidgetOf<'pipelines'>>(), filter: plain('filter', oneOf(PIPELINE_FILTERS), 'all'), ...rows<WidgetOf<'pipelines'>>() },
  security: { ...sized<WidgetOf<'security'>>(), resourceId: wholeProject() },
  certificates: { ...sized<WidgetOf<'certificates'>>(), days: plain('days', (value) => (amount(value) === 0 ? null : nearest(EXPIRY_DAYS)(value)), null), ...rows<WidgetOf<'certificates'>>() },
  costs: {
    ...sized<WidgetOf<'costs'>>(),
    period: plain('period', oneOf(COST_PERIODS), '30d'),
    groupBy: plain('groupBy', oneOf(COST_GROUPS), 'resource'),
    costMetric: plain('metric', oneOf(COST_METRICS), 'net'),
  },
  text: {
    ...sized<WidgetOf<'text'>>(),
    markdown: { get: (widget) => widget.markdown, put: (widget, value) => (textOf(value) ? { ...widget, markdown: textOf(value).slice(0, 4000) } : drop('empty')) },
  },
  query: {
    ...sized<QueryWidget>(),
    resourceId: {
      get: (widget) => widget.resourceId,
      put: (widget, value, catalog) => {
        const id = resolveId(textOf(value), catalog.sql, catalog.names);
        const dialect = id ? catalog.sql.get(id) : undefined;
        if (!id || !dialect) return drop('resource', textOf(value));
        if (id === widget.resourceId && isSql(widget)) return widget;
        const params: Record<string, string> = isSql(widget) && widget.params.sql ? { sql: widget.params.sql } : {};
        return { ...widget, resourceId: id, query: SQL_QUERY[dialect], params, member: null };
      },
    },
    sql: {
      get: (widget) => (isSql(widget) ? (widget.params.sql ?? null) : null),
      put: (widget, value, catalog) => {
        const sql = sqlText(textOf(value));
        if (typeof sql !== 'string') return sql;
        const dialect = catalog.sql.get(widget.resourceId);
        if (!dialect) return drop('resource');
        return { ...widget, query: SQL_QUERY[dialect], params: sqlParams(sql, isSql(widget) ? widget.params.database : undefined, dialect), member: isSql(widget) ? widget.member : null };
      },
    },
    database: {
      get: (widget) => (isSql(widget) ? (widget.params.database ?? null) : null),
      put: (widget, value) => (widget.query === SQL_QUERY.postgres ? { ...widget, params: sqlParams(widget.params.sql ?? '', textOf(value), 'postgres') } : undefined),
    },
    view: {
      get: (widget) => widget.view,
      put: (widget, value) => {
        const view = value === null ? 'table' : oneOf(QUERY_VIEWS)(value);
        return view ? { ...widget, view, y: view === 'table' ? [] : widget.y } : undefined;
      },
    },
    x: plain('x', (value) => textOf(value).slice(0, 200) || null, null),
    y: { get: (widget) => widget.y, put: (widget, value) => ({ ...widget, y: widget.view === 'table' ? [] : [...new Set(listOf(value))].slice(0, widget.view === 'cards' ? MAX_QUERY_COLUMNS : MAX_QUERY_SERIES) }) },
    split: plain('split', (value) => textOf(value).slice(0, 200) || null, null),
    columns: { get: (widget) => widget.columns.filter((column) => column.label).map((column) => `${column.key}=${column.label}`), put: (widget, value) => ({ ...widget, columns: labelled(widget.columns, value) }) },
    hide: { get: (widget) => widget.columns.filter((column) => column.hidden).map((column) => column.key), put: (widget, value) => ({ ...widget, columns: hiddenOnes(widget.columns, value) }) },
    aggregate: plain('aggregate', oneOf(QUERY_AGGREGATES), 'first'),
    unit: plain('unit', oneOf(QUERY_UNITS), 'auto'),
    refresh: plain('refresh', oneOf(QUERY_REFRESH), '5m'),
    ...dial<QueryWidget>(),
    ...bad<QueryWidget>(),
    limit: plain('top', whole(RANK_ROWS.min, RANK_ROWS.max), RANK_ROWS.default),
    order: plain('order', oneOf(SORT_DIRECTIONS), 'desc'),
    combine: {
      get: (widget) => (widget.sources.length ? widget.combine : null),
      put: (widget, value) => {
        if (value === null) return { ...widget, sources: [], combine: 'join' };
        const combine = oneOf(COMBINE_MODES)(value);
        return combine ? { ...widget, combine } : undefined;
      },
    },
    computed: {
      get: (widget) => widget.computed.map((column) => `${column.key}=${column.expr}`),
      put: (widget, value) => ({
        ...widget,
        computed: listOf(value)
          .map(pairOf)
          .flatMap(([key, expr]) => (key && expr ? [{ key: key.slice(0, 80), expr: expr.slice(0, 400) }] : []))
          .slice(0, MAX_COMPUTED),
      }),
    },
    wrap: plain('wrap', flag, false),
    search: tool('search', flag, false),
    sortable: tool('sortable', flag, false),
    pageSize: tool('pageSize', (value) => (amount(value) === 0 ? null : nearest(PAGE_SIZES)(value)), null),
    orderBy: {
      get: (widget) => (widget.tools.order ? `${widget.tools.order.key} ${widget.tools.order.direction}` : null),
      put: (widget, value) => {
        const order = orderOf(value);
        return order === undefined ? undefined : { ...widget, tools: { ...widget.tools, order } };
      },
    },
    filters: {
      get: (widget) => widget.tools.filters.map(filterSpec),
      put: (widget, value) => {
        const asked = new Map(listOf(value).flatMap((item) => filterOf(item, widget.tools.filters) ?? []).map((filter) => [filter.key, filter]));
        return { ...widget, tools: { ...widget.tools, filters: [...asked.values()].slice(0, MAX_TABLE_FILTERS) } };
      },
    },
  },
};

function settingsOf(kind: WidgetKind): Partial<Record<WidgetSetting, Setting<Widget>>> {
  return SETTINGS[kind] as Partial<Record<WidgetSetting, Setting<Widget>>>;
}

function same(a: SettingValue, b: SettingValue): boolean {
  if (Array.isArray(a) || Array.isArray(b) || a === null || b === null) return JSON.stringify(a) === JSON.stringify(b);
  return a === b || String(a) === String(b).trim();
}

/** The settings of a widget under the names a proposal uses. */
export function readSettings(widget: Widget): [WidgetSetting, SettingValue][] {
  const own = settingsOf(widget.kind);
  return WIDGET_SETTINGS.flatMap((name) => {
    const setting = own[name];
    return setting ? [[name, setting.get(widget)] as [WidgetSetting, SettingValue]] : [];
  });
}

const ALWAYS_TOLD = new Set<WidgetSetting>(['title', 'w', 'h', 'resourceId', 'resourceKind', 'keys', 'targetId', 'markdown', 'sql', 'view']);

/** What a widget shows and the settings that differ from those a new widget of its kind has. */
export function toldSettings(widget: Widget): [WidgetSetting, SettingValue][] {
  const usual = new Map(readSettings(blankWidget(widget.kind, widget.id, NO_SOURCES)));
  return readSettings(widget).filter(([name, value]) => (ALWAYS_TOLD.has(name) ? value !== null : !same(value, usual.get(name) ?? null)));
}

export function changedSettings(before: Widget, after: Widget): ChangedSetting[] {
  if (before.kind !== after.kind) return ['kind'];
  const old = new Map(readSettings(before));
  const names: ChangedSetting[] = readSettings(after).flatMap(([name, value]) => (same(value, old.get(name) ?? null) ? [] : [name]));
  if (before.kind === 'query' && after.kind === 'query' && JSON.stringify(before.sources) !== JSON.stringify(after.sources)) names.push('sources');
  return names;
}

export interface Patch {
  given: ReadonlyMap<SettingName, SettingValue>;
  sources: readonly PlannedSource[];
}

function extraSources(widget: QueryWidget, planned: readonly PlannedSource[], catalog: PlanCatalog): QueryWidget | Drop {
  const sources: ExtraSource[] = [];
  const taken = [PRIMARY_ALIAS];
  for (const item of planned.slice(0, MAX_EXTRA_SOURCES)) {
    const resourceId = resolveId(item.resourceId, catalog.sql, catalog.names);
    const dialect = resourceId ? catalog.sql.get(resourceId) : undefined;
    if (!resourceId || !dialect) return drop('resource', item.resourceId);
    const sql = sqlText(item.sql);
    if (typeof sql !== 'string') return sql;
    const alias = nextAlias(taken);
    taken.push(alias);
    const keys = item.keys
      .map((key) => ({ left: key.left.trim(), right: key.right.trim().replace(new RegExp(`^${alias}\\.`), '') }))
      .filter((key) => key.left && key.right)
      .slice(0, MAX_JOIN_KEYS);
    const bucketSec = (BUCKETS as readonly number[]).includes(item.bucketSec) ? item.bucketSec : 60;
    sources.push({ alias, resourceId, query: SQL_QUERY[dialect], params: sqlParams(sql, item.database.trim() || undefined, dialect), member: null, join: { type: oneOf(JOIN_TYPES)(item.join) ?? 'left', keys, bucketSec, caseSensitive: false }, rename: {} });
  }
  return { ...widget, alias: PRIMARY_ALIAS, sources };
}

function lacking(widget: Widget): Drop | null {
  switch (widget.kind) {
    case 'metric':
      return !widget.resourceId ? drop('resource') : widget.keys.length ? null : drop('keys');
    case 'stat':
    case 'gauge':
    case 'heatmap':
      return !widget.resourceId ? drop('resource') : widget.key ? null : drop('keys');
    case 'ranking':
      return widget.key ? null : drop('keys');
    case 'slo':
      return widget.sloId ? null : drop('target');
    case 'check':
      return widget.checkId ? null : drop('target');
    case 'budget':
      return widget.budgetId ? null : drop('target');
    case 'text':
      return widget.markdown.trim() ? null : drop('empty');
    case 'query':
      return !widget.resourceId || !widget.query ? drop('resource') : isSql(widget) && !widget.params.sql?.trim() ? drop('empty') : null;
    default:
      return null;
  }
}

/** Gives a widget the settings a proposal names and leaves the others alone; one that was incomplete before may stay so. */
export function patchWidget(start: Widget, { given, sources }: Patch, catalog: PlanCatalog, stands: boolean): { widget: Widget; unread: WidgetSetting[] } | Drop {
  const own = settingsOf(start.kind);
  const unread: WidgetSetting[] = [];
  let widget = start;
  for (const name of WIDGET_SETTINGS) {
    const value = given.get(name);
    if (value === undefined) continue;
    const setting = own[name];
    if (!setting) {
      unread.push(name);
      continue;
    }
    if (same(setting.get(widget), value)) continue;
    const next = setting.put(widget, value, catalog);
    if (next === undefined) unread.push(name);
    else if (isDrop(next)) return next;
    else widget = next;
  }
  if (sources.length && widget.kind === 'query') {
    const next = extraSources(widget, sources, catalog);
    if (isDrop(next)) return next;
    widget = next;
  }
  const missing = stands && lacking(start) ? null : lacking(widget);
  if (missing) return missing.reason === 'keys' && !missing.detail ? drop('keys', widgetKeys(start).join(', ')) : missing;
  const parsed = widgetSchema.safeParse(widget);
  return parsed.success ? { widget: parsed.data, unread } : drop('invalid', parsed.error.issues.map((issue) => `${issue.path.join('.') || 'widget'}: ${issue.message}`).join('; '));
}

/** A widget of a kind before a proposal fills it in: nothing it points at is chosen yet, and a ranking compares the kind its metric belongs to. */
export function emptyWidget(kind: WidgetKind, id: string, given: Patch['given'], catalog: PlanCatalog, before?: Widget): Widget {
  const blank = blankWidget(kind, id, NO_SOURCES);
  if (blank.kind !== 'ranking') return blank;
  const old = new Map(before ? readSettings(before) : []);
  const said = (name: WidgetSetting) => listOf(given.get(name) ?? old.get(name) ?? null);
  const resource = resolveId(said('resourceIds')[0] ?? said('resourceId')[0] ?? null, catalog.resources, catalog.names);
  const keys = said('keys');
  const recording = [...new Set(catalog.kinds.values())].find((candidate) => matchKeys(keys, kindKeys(catalog, candidate)).found.length);
  return { ...blank, resourceKind: oneOf(RESOURCE_KINDS)((resource && catalog.kinds.get(resource)) || recording || null) ?? blank.resourceKind, key: '' };
}

/** The same place on the board as another kind of widget; what both kinds know is carried over. */
export function turnInto(kind: WidgetKind, current: Widget, given: Patch['given'], catalog: PlanCatalog): Widget {
  const blank = emptyWidget(kind, current.id, given, catalog, current);
  const place = { title: current.title, w: Math.max(current.w, blank.w), h: Math.max(current.h, blank.h), ...(current.col === undefined ? {} : { col: current.col }), ...(current.row === undefined ? {} : { row: current.row }) };
  const own = settingsOf(kind);
  return readSettings(current).reduce<Widget>((widget, [name, value]) => {
    const setting = own[name];
    if (!setting || name === 'title' || name === 'w' || name === 'h' || given.has(name) || value === null) return widget;
    const next = setting.put(widget, value, catalog);
    return next === undefined || isDrop(next) ? widget : next;
  }, { ...blank, ...place });
}

const QUERY_SOURCE_SETTINGS: readonly ChangedSetting[] = ['kind', 'resourceId', 'sql', 'database', 'combine', 'sources'];

/** Whether a change makes a query read something else, and not only draw it differently. */
export function readsAnew(settings: readonly ChangedSetting[]): boolean {
  return settings.some((name) => QUERY_SOURCE_SETTINGS.includes(name));
}

function fitFilter(filter: TableFilter, table: QueryTable): TableFilter {
  const column = table.columns.find((item) => item.key === filter.key);
  if (!column || !filter.values.length) return filter;
  const kind = filterKind(table, column);
  if (kind === 'text') return { ...filter, values: [], text: filter.values.join(' ').slice(0, 200) };
  if (kind === 'number' || kind === 'time' || kind === 'day') {
    const read = filter.values.map(bound).filter((value): value is number => value !== null);
    return read.length ? { ...filter, values: [], min: Math.min(...read), max: Math.max(...read) } : { ...filter, values: [] };
  }
  const offered = filterChoices(table.rows, filter.key, kind).map((choice) => choice.value);
  return { ...filter, values: filter.values.flatMap((value) => offered.find((item) => item.toLowerCase() === value.toLowerCase()) ?? []) };
}

/** Fits what a proposal says about columns to the columns the query really returns. */
export function fitQuery(widget: QueryWidget, table: QueryTable, settings: readonly ChangedSetting[]): QueryWidget {
  const fitted = fitMapping(widget, table);
  const tools = fitTools(widget.tools, table);
  const arranged = settings.includes('columns') || settings.includes('hide') || settings.includes('kind');
  const known = new Map(fitted.columns.map((column) => [column.key, column]));
  const partly = known.size > 0 && table.columns.some((column) => !known.has(column.key));
  return {
    ...fitted,
    columns: arranged && partly ? table.columns.slice(0, MAX_QUERY_COLUMNS).map((column) => known.get(column.key) ?? { key: column.key, label: '', hidden: false }) : fitted.columns,
    tools: settings.includes('filters') || settings.includes('kind') ? { ...tools, filters: tools.filters.map((filter) => fitFilter(filter, table)) } : tools,
  };
}
