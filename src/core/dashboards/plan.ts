import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import { groupMetrics, metricPattern, metricStem } from '@/core/metrics/catalog';
import type { QuerySchema, SqlDialect } from '@/core/sql/complete';
import { schemaOutline } from '@/core/sql/complete';
import type { Widget } from './model';
import { MAX_METRIC_KEYS, MAX_WIDGETS, STAT_AGGREGATES, WIDGET_KINDS, nearestHeight, nearestWidth, nextWidgetId, widgetSchema } from './model';
import { MAX_QUERY_COLUMNS, MAX_QUERY_SERIES, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS } from './query';

export const PLAN_PROMPT_MAX = 1000;
export const MAX_PLANNED = 16;
export const PLAN_MODES = ['new', 'append', 'replace'] as const;
export type PlanMode = (typeof PLAN_MODES)[number];

const plannedColumnSchema = z.object({ key: z.string(), label: z.string() });

const plannedWidgetSchema = z.object({
  kind: z.enum(WIDGET_KINDS),
  title: z.string(),
  reason: z.string(),
  w: z.number().int(),
  h: z.number().int(),
  resourceId: z.string().nullable(),
  keys: z.array(z.string()),
  aggregate: z.enum(QUERY_AGGREGATES).nullable(),
  direction: z.enum(['above', 'below']).nullable(),
  warn: z.number().nullable(),
  crit: z.number().nullable(),
  severity: z.enum(['all', 'CRIT', 'WARN']).nullable(),
  scope: z.enum(['active', 'recent']).nullable(),
  limit: z.number().int().nullable(),
  targetId: z.string().nullable(),
  resourceIds: z.array(z.string()),
  markdown: z.string().nullable(),
  sql: z.string().nullable(),
  database: z.string().nullable(),
  view: z.enum(QUERY_VIEWS).nullable(),
  x: z.string().nullable(),
  y: z.array(z.string()),
  split: z.string().nullable(),
  columns: z.array(plannedColumnSchema),
  unit: z.enum(QUERY_UNITS).nullable(),
  refresh: z.enum(QUERY_REFRESH).nullable(),
});

export const dashboardPlanSchema = z.object({
  name: z.string(),
  summary: z.string(),
  widgets: z.array(plannedWidgetSchema),
  gaps: z.array(z.string()),
});

export type DashboardPlan = z.infer<typeof dashboardPlanSchema>;
export type PlannedWidget = z.infer<typeof plannedWidgetSchema>;

export const DASHBOARD_PLAN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(dashboardPlanSchema));

export const DASHBOARD_PLAN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"name": string, "summary": string, "gaps": string[], "widgets": [{"kind": "metric"|"stat"|"findings"|"incidents"|"slo"|"check"|"resources"|"budget"|"text"|"query", "title": string, "reason": string, "w": 3|4|6|8|12, "h": 1|2|3, "resourceId": string|null, "keys": string[], "aggregate": "first"|"last"|"sum"|"avg"|"min"|"max"|"count"|null, "direction": "above"|"below"|null, "warn": number|null, "crit": number|null, "severity": "all"|"CRIT"|"WARN"|null, "scope": "active"|"recent"|null, "limit": number|null, "targetId": string|null, "resourceIds": string[], "markdown": string|null, "sql": string|null, "database": string|null, "view": "table"|"number"|"line"|"bar"|"pie"|null, "x": string|null, "y": string[], "split": string|null, "columns": [{"key": string, "label": string}], "unit": "auto"|"number"|"bytes"|"ms"|"seconds"|"percent"|null, "refresh": "off"|"1m"|"5m"|"15m"|"1h"|null}]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

const QUERY_KIND = `- query: the result of one read-only SQL SELECT on a PostgreSQL or ClickHouse resource listed in <query_sources>, for what the metrics cannot show: business numbers, counts and rates stored in tables. resourceId, sql, database (PostgreSQL only: a database listed for that resource, or null for its default), view (table, number, line, bar or pie), x (line: the time column; bar and pie: the category column; otherwise null), y (number and pie: exactly one value column; line and bar: up to ${MAX_QUERY_SERIES} value columns, or exactly one when split is set; table: [] to show every column), split (a column whose values become separate series, or null), columns (readable names for result columns, as [{"key": column, "label": name}], or []), unit (auto, number, bytes, ms, seconds or percent), aggregate (number only: how the rows become one value; first takes the first row), warn, crit and direction for a number, refresh (1m, 5m, 15m or 1h; 5m unless the request needs fresher data). Write the SQL only against the tables and columns listed for that resource, never invent one; give every computed column an alias with AS and name x, y and split by those aliases; limit time ranges with {{from}} and {{to}}, the dashboard window in Unix seconds (PostgreSQL: to_timestamp({{from}}), ClickHouse: toDateTime({{from}})); keep results small with GROUP BY or LIMIT; never write to the database. w 6, 8 or 12 and h 2 or 3 for a table or chart; w 3 or 4 and h 1 for a number.`;

const NO_QUERY_KIND = '- query: not available here, because <query_sources> lists no database to read; never use it.';

export function planInstruction(mode: PlanMode, room: number, language: OutputLanguage, sql = false): string {
  const task =
    mode === 'append'
      ? 'The board already holds the widgets listed in <current_board>. Add only the widgets the board is missing for this request, and never repeat one that is already there.'
      : 'Design the whole board for this request.';
  return `The context ends with <dashboard_sources>, the resources wizmoni monitors with the metric keys each one records now, what each measure means, and the project's SLOs, synthetic checks and cost budgets, and with <dashboard_request>, what an engineer wants to see on a dashboard. ${task}

Widget kinds and the fields each one uses (set every field a kind does not use to null, or to [] for lists):
- metric: a time-series chart of one to ${MAX_METRIC_KEYS} keys of one resource. resourceId, keys. Every key in one chart must have the same unit (percent with percent, a rate with a rate, milliseconds with milliseconds); put other units in another chart. w 6, 8 or 12; h 2, or 3 for a chart that needs detail.
- stat: one number with a sparkline. resourceId, keys with exactly one key, aggregate (last for the current level, avg for the typical value, max for the peak, min for the floor), direction (above when high values are bad, below when low values are bad), warn and crit in the metric's own unit, or null when no threshold makes sense. w 3 or 4, h 1.
- findings: the open findings. resourceId for one resource or null for the whole project, severity (all, CRIT or WARN), limit 3 to 20. w 6, h 2.
- incidents: scope (active or recent), limit 3 to 20. w 6, h 2.
- slo, check, budget: one SLO, synthetic check or cost budget, with its id in targetId. w 3 or 4, h 1.
- resources: status pills; resourceIds lists the resources to follow, or [] for all of them. w 12, h 1.
- text: markdown, only for a short heading or reading guide the request asks for, never to restate data.
${sql ? QUERY_KIND : NO_QUERY_KIND}

Layout: the board is a grid of 12 columns filled in order, left to right and top to bottom, in rows of 140 px. Put the numbers that answer the request at a glance first, as a row of stats, then the charts that explain them, then the lists. Make the widths of each row add up to 12 so the board has no holes.

Rules:
- Use only the ids and the exact metric keys in <dashboard_sources>${sql ? ', and the tables and columns in <query_sources>' : ''}. Keys are written in brace form: stream.ORDERS.{messages, pub_rate} stands for stream.ORDERS.messages and stream.ORDERS.pub_rate; always write the expanded key. Never invent an id or a key. When the request needs something that is not measured, leave it out and say in gaps what is missing and how wizmoni could collect it.
- At most ${room} widgets. A few widgets that answer the request beat many that do not.
- Prefer the measures that show trouble first: saturation, backlog and its growth, error rates and latency percentiles over raw counters.
- When the request is about the current state, use the live context and put what is unhealthy now first.
- title: under 50 characters, naming the thing and the measure, for example "ORDERS consumer backlog".
- reason: one sentence on what the widget answers for this request.
- name: a short name for the board. summary: two sentences on what the board shows and how to read it.

Write the name, the summary, every title, reason and gap, and any markdown in ${LANGUAGE[language]}, whatever language the request is in. Keep the JSON keys, ids, metric keys, SQL identifiers and the fixed values (kind, aggregate, direction, severity, scope, view, unit, refresh) exactly as specified. Column labels are display names, so write them in ${LANGUAGE[language]} too.`;
}

export interface PlanResource {
  id: string;
  name: string;
  kind: string;
  keys: readonly string[];
}

export interface PlanTarget {
  id: string;
  name: string;
}

export interface PlanSources {
  resources: readonly PlanResource[];
  relations: ReadonlyMap<string, string>;
  slos: readonly PlanTarget[];
  checks: readonly PlanTarget[];
  budgets: readonly PlanTarget[];
}

const MAX_GROUPS = 120;

function groupNote(family: string, name: string | null, sources: PlanSources, names: ReadonlyMap<string, string>): string {
  if (!name) return '';
  if (family === 'relIn' || family === 'relOut') return ` (relation ${sources.relations.get(name) ?? name})`;
  if (family === 'member') return ` (member ${names.get(name) ?? name})`;
  return '';
}

export function planSourcesBlock(sources: PlanSources, explain: (id: string) => string): string {
  const names = new Map(sources.resources.map((resource) => [resource.id, resource.name]));
  const lines: string[] = ['<dashboard_sources>', 'Resources, with the metric keys each one records now:'];
  const dictionary = new Map<string, string>();
  for (const resource of sources.resources) {
    lines.push(`- ${resource.name} (id: ${resource.id}, kind: ${resource.kind})`);
    if (!resource.keys.length) {
      lines.push('  no metrics recorded yet');
      continue;
    }
    const stems = new Map<string, { leaves: string[]; note: string }>();
    const other: string[] = [];
    for (const group of groupMetrics(resource.keys.map((key) => ({ key })))) {
      for (const item of group.items) {
        const stem = metricStem(item.doc);
        if (!stem || !item.doc.id) {
          other.push(item.key);
          continue;
        }
        const entry = stems.get(stem.stem) ?? { leaves: [], note: groupNote(group.family, group.name, sources, names) };
        entry.leaves.push(stem.leaf);
        stems.set(stem.stem, entry);
        if (!dictionary.has(metricPattern(item.doc))) dictionary.set(metricPattern(item.doc), item.doc.id);
      }
    }
    for (const [stem, entry] of [...stems].slice(0, MAX_GROUPS)) lines.push(`  ${stem}.{${entry.leaves.join(', ')}}${entry.note}`);
    if (stems.size > MAX_GROUPS) lines.push(`  … ${stems.size - MAX_GROUPS} more groups not listed`);
    if (other.length) lines.push(`  other keys: ${other.join(', ')}`);
  }
  if (dictionary.size) {
    lines.push('', 'What each measure means:');
    for (const [pattern, id] of dictionary) lines.push(`- ${pattern}: ${explain(id)}`);
  }
  const targets = (title: string, items: readonly PlanTarget[]) => {
    lines.push('', items.length ? `${title}:` : `${title}: none`);
    for (const item of items) lines.push(`- ${item.name} (id: ${item.id})`);
  };
  targets('SLOs', sources.slos);
  targets('Synthetic checks', sources.checks);
  targets('Cost budgets', sources.budgets);
  lines.push('</dashboard_sources>');
  return lines.join('\n');
}

export interface PlanQuerySource {
  id: string;
  name: string;
  dialect: SqlDialect;
  schema: QuerySchema | null;
  error: string | null;
}

export function planQueryBlock(sources: readonly PlanQuerySource[], maxTables = 40): string {
  if (!sources.length) return '';
  const lines = ['<query_sources>', 'Databases a query widget can read with SQL, with the tables each one holds (largest first) and their columns:'];
  for (const source of sources) {
    lines.push('', `- ${source.name} (id: ${source.id}, ${source.dialect === 'postgres' ? 'PostgreSQL' : 'ClickHouse'})`);
    if (!source.schema) {
      lines.push(`  its tables could not be read (${source.error ?? 'unknown error'}); plan no query widget on it`);
      continue;
    }
    const schema = source.schema;
    if (schema.dialect === 'postgres') {
      const others = schema.databases.filter((name) => name !== schema.database);
      lines.push(`  database: ${schema.database ?? 'default'}; other databases: ${others.length ? others.join(', ') : 'none'}; names without a schema resolve in ${schema.home}`);
    } else {
      lines.push(`  default database: ${schema.home}; write other tables as database.table`);
    }
    if (!schema.tables.length) lines.push('  no readable tables');
    else for (const line of schemaOutline(schema, maxTables).split('\n')) lines.push(`  ${line}`);
  }
  lines.push('</query_sources>');
  return lines.join('\n');
}

export function currentBoardBlock(widgets: readonly Widget[]): string {
  return ['<current_board>', ...widgets.map((widget) => JSON.stringify({ ...widget, id: undefined })), '</current_board>'].join('\n');
}

export interface PlanCatalog {
  resources: ReadonlyMap<string, ReadonlySet<string>>;
  sql: ReadonlyMap<string, SqlDialect>;
  slos: ReadonlySet<string>;
  checks: ReadonlySet<string>;
  budgets: ReadonlySet<string>;
}

export type DropReason = 'resource' | 'keys' | 'target' | 'empty' | 'invalid' | 'full' | 'query';

export interface PlannedBoard {
  name: string;
  summary: string;
  gaps: string[];
  widgets: Widget[];
  notes: Record<string, string>;
  dropped: { title: string; reason: DropReason; detail?: string }[];
}

function clampLimit(value: number | null): number {
  return Math.min(20, Math.max(3, Math.round(value ?? 6)));
}

function finite(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

function candidate(item: PlannedWidget, catalog: PlanCatalog): Record<string, unknown> | DropReason {
  const keysOf = item.resourceId ? catalog.resources.get(item.resourceId) : undefined;
  const known = keysOf ? [...new Set(item.keys.map((key) => key.trim()))].filter((key) => keysOf.has(key)) : [];
  switch (item.kind) {
    case 'metric':
      if (!keysOf) return 'resource';
      if (!known.length) return 'keys';
      return { resourceId: item.resourceId, keys: known.slice(0, MAX_METRIC_KEYS) };
    case 'stat':
      if (!keysOf) return 'resource';
      if (!known.length) return 'keys';
      return { resourceId: item.resourceId, key: known[0], aggregate: item.aggregate && (STAT_AGGREGATES as readonly string[]).includes(item.aggregate) ? item.aggregate : 'last', direction: item.direction ?? 'above', warn: finite(item.warn), crit: finite(item.crit) };
    case 'findings':
      return { resourceId: keysOf ? item.resourceId : null, severity: item.severity ?? 'all', limit: clampLimit(item.limit) };
    case 'incidents':
      return { scope: item.scope ?? 'active', limit: clampLimit(item.limit) };
    case 'slo':
      return item.targetId && catalog.slos.has(item.targetId) ? { sloId: item.targetId } : 'target';
    case 'check':
      return item.targetId && catalog.checks.has(item.targetId) ? { checkId: item.targetId } : 'target';
    case 'budget':
      return item.targetId && catalog.budgets.has(item.targetId) ? { budgetId: item.targetId } : 'target';
    case 'resources':
      return { resourceIds: [...new Set(item.resourceIds)].filter((id) => catalog.resources.has(id)).slice(0, 50) };
    case 'text': {
      const markdown = (item.markdown ?? '').trim().slice(0, 4000);
      return markdown ? { markdown } : 'empty';
    }
    case 'query':
      return queryCandidate(item, catalog);
  }
}

function queryCandidate(item: PlannedWidget, catalog: PlanCatalog): Record<string, unknown> | DropReason {
  const dialect = item.resourceId ? catalog.sql.get(item.resourceId) : undefined;
  if (!dialect) return 'resource';
  const sql = (item.sql ?? '').trim().replace(/;\s*$/, '');
  if (!sql) return 'empty';
  if (sql.length > 20_000) return 'invalid';
  const params: Record<string, string> = { sql };
  const database = item.database?.trim();
  if (dialect === 'postgres' && database) params.database = database;
  const view = item.view ?? 'table';
  const y = [...new Set(item.y.map((key) => key.trim()).filter(Boolean))].slice(0, MAX_QUERY_SERIES);
  const seen = new Set<string>();
  const columns = item.columns
    .map((column) => ({ key: column.key.trim(), label: column.label.trim().slice(0, 80), hidden: false }))
    .filter((column) => column.key && column.label && column.key.length <= 200 && !seen.has(column.key) && seen.add(column.key))
    .slice(0, MAX_QUERY_COLUMNS);
  return {
    resourceId: item.resourceId,
    query: dialect === 'postgres' ? 'pg.sql' : 'ch.sql',
    params,
    member: null,
    refresh: item.refresh ?? '5m',
    view,
    x: item.x?.trim() || null,
    y: view === 'table' ? [] : y,
    split: item.split?.trim() || null,
    columns,
    wrap: false,
    aggregate: item.aggregate ?? 'first',
    unit: item.unit ?? 'auto',
    warn: finite(item.warn),
    crit: finite(item.crit),
    direction: item.direction ?? 'above',
  };
}

export function planWidgets(plan: DashboardPlan, catalog: PlanCatalog, existing: readonly { id: string }[], room: number): PlannedBoard {
  const widgets: Widget[] = [];
  const notes: Record<string, string> = {};
  const dropped: PlannedBoard['dropped'] = [];
  const limit = Math.max(0, Math.min(room, MAX_PLANNED));
  for (const item of plan.widgets) {
    const title = item.title.trim().slice(0, 80);
    if (widgets.length >= limit) {
      dropped.push({ title, reason: 'full' });
      continue;
    }
    const fields = candidate(item, catalog);
    if (typeof fields === 'string') {
      dropped.push({ title, reason: fields });
      continue;
    }
    const id = nextWidgetId([...existing, ...widgets]);
    const parsed = widgetSchema.safeParse({ id, kind: item.kind, title, w: nearestWidth(item.w), h: nearestHeight(item.h), ...fields });
    if (!parsed.success) {
      dropped.push({ title, reason: 'invalid' });
      continue;
    }
    widgets.push(parsed.data);
    const reason = item.reason.trim().slice(0, 300);
    if (reason) notes[id] = reason;
  }
  return {
    name: plan.name.trim().slice(0, 80),
    summary: plan.summary.trim().slice(0, 300),
    gaps: plan.gaps
      .map((gap) => gap.trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 8),
    widgets,
    notes,
    dropped,
  };
}

export function mergePlan(current: readonly Widget[], planned: readonly Widget[], mode: 'append' | 'replace'): Widget[] {
  if (mode === 'replace') return planned.slice(0, MAX_WIDGETS);
  const out = [...current];
  for (const widget of planned) {
    if (out.length >= MAX_WIDGETS) break;
    out.push({ ...widget, id: nextWidgetId(out) });
  }
  return out;
}

export function planCatalog(sources: PlanSources, queries: readonly PlanQuerySource[] = []): PlanCatalog {
  return {
    resources: new Map(sources.resources.map((resource) => [resource.id, new Set(resource.keys)])),
    sql: new Map(queries.filter((source) => source.schema).map((source) => [source.id, source.dialect])),
    slos: new Set(sources.slos.map((item) => item.id)),
    checks: new Set(sources.checks.map((item) => item.id)),
    budgets: new Set(sources.budgets.map((item) => item.id)),
  };
}
