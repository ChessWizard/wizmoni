import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import { BUCKETS, JOIN_TYPES, MAX_COMPUTED, MAX_EXTRA_SOURCES } from './combine';
import { MAX_ROW } from './layout';
import type { PlacedWidget, Widget, WidgetKind } from './model';
import { DASHBOARD_RANGES, LIST_ROWS, MAX_METRIC_KEYS, MAX_WIDGETS, WIDGET_KINDS, nextWidgetId } from './model';
import type { PlanCatalog } from './plan-catalog';
import type { CurrentBoard, Place, PlannedBoard, PlannedChange } from './plan-changes';
import type { Drop, DropReason, Patch, SettingName, SettingValue } from './plan-settings';
import { SETTING_NAMES, changedSettings, drop, emptyWidget, isDrop, patchWidget, readsAnew, toldSettings, turnInto } from './plan-settings';
import { MAX_CARDS, MAX_QUERY_SERIES, RANK_ROWS } from './query';

export const MAX_PLANNED = 16;
export const PLAN_ACTIONS = ['add', 'update', 'remove'] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

const settingSchema = z.object({ name: z.string().meta({ enum: [...SETTING_NAMES] }), value: z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]) });

const sourceSchema = z.object({
  resourceId: z.string(),
  sql: z.string(),
  database: z.string(),
  join: z.enum(JOIN_TYPES),
  keys: z.array(z.object({ left: z.string(), right: z.string() })),
  bucketSec: z.number().int(),
});

const changeSchema = z.object({
  action: z.enum(PLAN_ACTIONS),
  id: z.string(),
  kind: z.enum(WIDGET_KINDS),
  reason: z.string(),
  settings: z.array(settingSchema),
  sources: z.array(sourceSchema),
});

export const dashboardPlanSchema = z.object({
  name: z.string(),
  description: z.string(),
  range: z.enum(['', ...DASHBOARD_RANGES]),
  summary: z.string(),
  gaps: z.array(z.string()),
  changes: z.array(changeSchema),
});

export type DashboardPlan = z.infer<typeof dashboardPlanSchema>;
export type PlanChange = z.infer<typeof changeSchema>;

export const DASHBOARD_PLAN_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(dashboardPlanSchema));

const either = (values: readonly (string | number)[]) => values.map((value) => JSON.stringify(value)).join('|');

export const DASHBOARD_PLAN_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"name": string, "description": string, "range": ${either(['', ...DASHBOARD_RANGES])}, "summary": string, "gaps": string[], "changes": [{"action": ${either(PLAN_ACTIONS)}, "id": string, "kind": ${either(WIDGET_KINDS)}, "reason": string, "settings": [{"name": ${either(SETTING_NAMES)}, "value": string|number|boolean|null|string[]}], "sources": [{"resourceId": string, "sql": string, "database": string, "join": ${either(JOIN_TYPES)}, "keys": [{"left": string, "right": string}], "bucketSec": ${either(BUCKETS)}}]}]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

const LIST_SETTINGS = `limit (rows shown, ${LIST_ROWS.min} to ${LIST_ROWS.max}, [${LIST_ROWS.default}]), search (true puts a search box above the list, [false]) and paging (true lets people turn pages instead of seeing only the first rows, [false])`;

const QUERY_GUIDE = `the result of one read-only SQL SELECT on a PostgreSQL or ClickHouse resource listed in <query_sources>, for what the metrics cannot show: business numbers, counts and rates stored in tables. resourceId, sql, database (PostgreSQL only: a database listed for that resource, [its default one]), view and the columns the view reads:
  table [usual]; number and gauge (y with one value column, aggregate first, last, sum, avg, min, max or count turns the rows into one value, [first]); cards (up to ${MAX_CARDS} cards: one per column in y, or one per row with x as its name and one value column in y); line and area (x the time column, y up to ${MAX_QUERY_SERIES} value columns, or exactly one when split is set); bar (x the category, y and split as for line); ranking, pie and funnel (x the name, y exactly one value column; a ranking also takes limit ${RANK_ROWS.min} to ${RANK_ROWS.max} and order asc or desc); heatmap (x across, split down, y the value).
  split names a column whose values become separate series. columns gives result columns readable names, as "column=Name". unit is auto, number, bytes, ms, seconds or percent [auto]. warn, crit and direction color a number, a gauge or cards; min and max are the ends of a gauge. refresh is off, 1m, 5m, 15m or 1h [5m]. w 6 to 12 and h 2 or 3 for a table or a chart, w 3 or 4 and h 1 for a number, w 3 and h 2 for a gauge.
  What readers can do with a table: search (a search box), sortable (sort by clicking a header), pageSize (10, 25, 50 or 100 rows a page, null for one long table), filters (the columns they can filter by: "status" offers its values, "status=failed|pending" also opens with those chosen, "amount=100.." opens with a lower bound), orderBy (the order it opens with, "column asc" or "column desc"), hide (columns not shown) and wrap (long values in full). Give tables of many rows search, sortable and pages.
  Write the SQL only against the tables and columns listed for that resource, never invent one; give every computed column an alias with AS and name x, y and split by those aliases; limit time ranges with {{from}} and {{to}}, the dashboard window in Unix seconds (PostgreSQL: to_timestamp({{from}}), ClickHouse: toDateTime({{from}})); keep results small with GROUP BY or LIMIT; never write to the database.
  sources: a query widget can also read up to ${MAX_EXTRA_SOURCES} more databases from <query_sources>, another PostgreSQL or ClickHouse resource or another database of the same one, each with its own resourceId, sql and database ("" for the default one). Use them only when the request relates data kept apart, such as orders in PostgreSQL and events in ClickHouse; otherwise sources is []. The first extra source is b, the next c, and so on; their result columns are named b.<column>, c.<column>. With combine "join" [usual] each source's rows are matched to the rows above: keys pairs a column above (a column of the main query, or b.<column> of an earlier source) with a column of this source, join is inner (only matching rows), left (keep every row above) or full (keep both sides; use it with a time column and bucketSec 60 or more to draw several databases on one time axis), and bucketSec rounds times before matching (0 for ids and names). With combine "union" the sources' rows are stacked and a _source column names each row's source. computed adds up to ${MAX_COMPUTED} columns worked out on every row, written as "name=formula" with column names in braces and + - * / and parentheses, such as "error_pct={b.errors} / {requests} * 100". x, y, split and columns name the combined columns.`;

const KIND_GUIDES: Record<WidgetKind, string> = {
  metric: `a time-series chart of one to ${MAX_METRIC_KEYS} keys of one resource. resourceId, keys, style (area, line, stacked for the parts of one whole, or bars for amounts, [area]), compare (true draws the time before as dashed lines, [false]), statistics (true lists the last, average, lowest and highest value below the chart, [false]), warn and crit (lines across the chart, in the metric's own unit, [null]). Every key in one chart must have the same unit (percent with percent, a rate with a rate, milliseconds with milliseconds); put other units in another chart. w 6 to 12; h 2, or 3 for a chart that needs detail.`,
  stat: `one number with a small line. resourceId, keys with exactly one key, aggregate (last for the current level, avg for the typical value, max for the peak, min for the floor, [last]), direction (above when high values are bad, below when low values are bad, [above]), warn and crit in the metric's own unit, or null when no threshold makes sense, compare (true shows how much the value changed against the time before, [false]). w 3 or 4, h 1.`,
  gauge: `one value on a dial, for shares and levels with a known end. resourceId, keys with exactly one key, aggregate, warn, crit and direction as for stat, min (where the dial starts, [0]) and max (where it ends, null to work it out, [null]). w 3, h 2.`,
  ranking: `the resources of one kind compared by one metric, as bars. resourceKind (a kind of resource in <dashboard_sources>), keys with exactly one key those resources record, resourceIds (the ones to compare, [] for all of them), aggregate (last, avg, min or max, [avg]), order (desc puts the highest first, [desc]), limit (${RANK_ROWS.min} to ${RANK_ROWS.max}, [${RANK_ROWS.default}]). w 4 to 6, h 2 or 3.`,
  heatmap: `when one metric is usually high. resourceId, keys with exactly one key, aggregate (avg or max, [avg]), days (7, 14, 28 or 90, [28]), layout (week for weekdays by hour, days for each day by hour, [week]). w 6 to 12, h 2 or 3.`,
  resources: `status pills; resourceIds lists the resources to follow, or [] for all of them, search ([false]). w 12, h 1 or 2.`,
  states: `the state of resources and checks over time, one strip each. scope (all, resources, checks, or chosen to follow only those in resourceIds and, for checks, targetIds, [all]). w 8 to 12, h 2 to 4.`,
  check: `one synthetic check, with its id in targetId. w 3 or 4, h 1.`,
  slo: `one SLO, with its id in targetId. w 3 or 4, h 1.`,
  findings: `the open findings. resourceId for one resource or null for the whole project, severity (all, CRIT or WARN, [all]), and the list settings. w 6, h 2.`,
  incidents: `scope (active or recent, [active]), and the list settings. w 6, h 2.`,
  oncall: `who is on call now and who is next. targetIds lists on-call schedules, or [] for all of them. w 4, h 1 or 2.`,
  deploys: `the latest deploys and how they went. resourceId for one resource or null for the whole project, and the list settings. w 6, h 2.`,
  pipelines: `CI/CD runs. filter (all, active, failed or deploys, [all]), and the list settings. w 6, h 2.`,
  security: `open security problems by severity and their course. resourceId for one resource or null for the whole project. w 4, h 2.`,
  certificates: `certificates and keys by the day they expire. days (30, 60 or 90 for those that expire within that time, null for every known date), and the list settings. w 6, h 2.`,
  costs: `spending over time, stacked by group. period (7d, 30d, mtd, 90d, 6m or 12m, [30d]), groupBy (resource, service, sku, kind, region, account, source or none, [resource]), costMetric (net or gross, [net]). w 6 to 12, h 2.`,
  budget: `one cost budget, with its id in targetId. w 3 or 4, h 1.`,
  query: QUERY_GUIDE,
  text: `markdown, only for a short heading or reading guide the request asks for, never to restate data. w 3 to 12, h 1.`,
};

const stat = (place: string) => `{"action": "add", "id": "", "kind": "stat", "reason": "…", "settings": [{"name": "title", "value": "API error rate"}, {"name": "resourceId", "value": "cm1"}, {"name": "keys", "value": ["api.error_pct"]}, {"name": "warn", "value": 1}, {"name": "crit", "value": 5}, {"name": "w", "value": 3}, {"name": "h", "value": 1}${place}], "sources": []}`;
const NEW_EXAMPLE = `For example, a number is written as ${stat('')}.`;
const CHANGE_EXAMPLE = `For example, "make the backlog chart as wide as the board, drop the note and show the API's error rate at the top right" can be: {"action": "update", "id": "w4", "kind": "metric", "reason": "…", "settings": [{"name": "w", "value": 12}], "sources": []}, {"action": "remove", "id": "w9", "kind": "text", "reason": "…", "settings": [], "sources": []}, ${stat(', {"name": "col", "value": 9}, {"name": "row", "value": 0}')}.`;

const NEW_BOARD_TASK = 'The board is empty: design the whole board for this request. Every change is an add with the id "" and every setting the widget needs.';

const CHANGE_TASK = `Nobody tells you whether something is to be added, changed or taken away: read it out of the request, and answer with the changes that carry the request out.
- update: a widget that is on the board gets other settings, another size, place, title or kind. Give its id from <current_board> and only the settings that change; what you leave out stays as it is. To turn it into another kind, give that kind with every setting and the size it needs.
- add: the request asks for something no widget on the board shows. id is "", and settings lists every setting the widget needs.
- remove: the request asks to take the widget away, or the widget has no use left once the request is carried out. Give its id, with no settings.
Touch nothing the request gives no reason to touch. A widget that is not in changes stays exactly as it is, so never send one back unchanged, never remove and add again what an update can do, and never rename, move or restyle other widgets on the way. Only when the request asks for a different board, or to start over, remove what no longer fits and design the rest.
A request names a widget by its title, by what it shows, by its kind or by where it stands ("the chart at the top right"). shownAs is the title people see while title is empty. When the words fit several widgets, change all of them if the request speaks of more than one, else the closest one, and say in summary which one you took.
When the board already shows what is asked, or no change to a board can carry the request out, answer with no changes and say why in summary.`;

export interface InstructionOptions {
  /** No widget on the board yet. */
  empty: boolean;
  /** No board yet either: the answer names it too. */
  fresh: boolean;
  room: number;
  language: OutputLanguage;
  sql: boolean;
  kinds: readonly WidgetKind[];
}

export function planInstruction({ empty, fresh, room, language, sql, kinds }: InstructionOptions): string {
  const offered = kinds.filter((kind) => kind !== 'query' || sql);
  return `The context ends with <dashboard_sources>, the resources wizmoni monitors with the metric keys each one records now, what each measure means, and the project's SLOs, synthetic checks, cost budgets and on-call schedules, ${fresh ? 'and with <dashboard_request>, what an engineer wants to see on a new dashboard' : 'with <current_board>, the dashboard as it stands now, and with <dashboard_request>, what an engineer wants from it'}.

${empty ? NEW_BOARD_TASK : CHANGE_TASK}

settings is a list of names and values: numbers as numbers, true or false, texts, lists as lists of texts. null clears an optional setting or takes the usual value again, and a list replaces the whole old list. ${empty ? NEW_EXAMPLE : CHANGE_EXAMPLE}

Every kind has title (under 50 characters, naming the thing and the measure, for example "ORDERS consumer backlog"; "" names the widget after what it shows), w and h (the columns and rows it takes), and col and row (its place, see Layout). The other settings of each kind, with the usual value in square brackets:
${offered.map((kind) => `- ${kind}: ${KIND_GUIDES[kind]}`).join('\n')}
The list settings are ${LIST_SETTINGS}.${sql ? '' : '\nThere is no database a query widget could read, so never add one.'}

Layout: the board is a grid of 12 columns with rows of 140 px; w is 2 to 12, h is 1 to 8. col counts from 0 at the left and row from 0 at the top. Widgets always move up until they touch the one above. ${
    empty
      ? 'Leave col and row out: the widgets fill the grid in the order you list them, left to right and top to bottom. Put the numbers that answer the request at a glance first, as a row of stats or gauges, then the charts that explain them, then the lists. Make the widths of each row add up to 12 so the board has no holes.'
      : 'col and row say where a widget stands once all changes are made; what stands there moves down. Give them when the request says where something belongs, or when a new widget clearly belongs beside or above another one; without them an added widget goes to the end of the board and a changed one stays where it is. To rearrange the board, give the place of every widget that moves. When widths change or widgets leave, give the places that let the rows add up to 12 again, so the board has no holes.'
  }

Rules:
- Use only the ids and the exact metric keys in <dashboard_sources>${sql ? ', and the tables and columns in <query_sources>' : ''}. Keys are written in brace form: stream.ORDERS.{messages, pub_rate} stands for stream.ORDERS.messages and stream.ORDERS.pub_rate; always write the expanded key. Never invent an id or a key. When the request needs something that is not measured, leave it out and say in gaps what is missing and how wizmoni could collect it.
- Add at most ${room} widgets. A few widgets that answer the request beat many that do not.
- Prefer the measures that show trouble first: saturation, backlog and its growth, error rates and latency percentiles over raw counters.
- When the request is about the current state, use the live context and put what is unhealthy now first.
- reason: one sentence for the engineer on what the change does for this request.
- summary: ${empty ? 'two sentences on what the board shows and how to read it' : 'one or two sentences on what you changed'}.
${
  fresh
    ? '- name: a short name for the board. description: "". range: the period the board opens with, "6h" unless the request speaks of another one.'
    : '- name, description and range: "" to leave them as they are; fill one only when the request asks for another name, description or period of the whole board.'
}

Write the name, the description, the summary, every title, reason and gap, and any markdown in ${LANGUAGE[language]}, whatever language the request is in${empty ? '' : '; keep the titles of widgets you were not asked to rename'}. Keep the JSON keys, ids, metric keys, SQL identifiers and the fixed values (action, kind, the names of settings and the values listed for them) exactly as specified. Names of result columns are read by people, so write them in ${LANGUAGE[language]} too.`;
}

function pointsOutside(widget: Widget, catalog: PlanCatalog): boolean {
  const read = 'resourceId' in widget && widget.resourceId ? [widget.resourceId, ...(widget.kind === 'query' ? widget.sources.map((source) => source.resourceId) : [])] : [];
  return read.some((id) => !catalog.resources.has(id));
}

function boardLine(widget: PlacedWidget, catalog: PlanCatalog, titleOf: (widget: Widget) => string): string {
  const head = { id: widget.id, kind: widget.kind };
  const place = { col: widget.col, row: widget.row };
  if (pointsOutside(widget, catalog)) return JSON.stringify({ ...head, title: widget.title, w: widget.w, h: widget.h, ...place, note: 'shows a resource that is not listed here; only its title, size and place can change' });
  const shown = widget.title ? {} : { shownAs: titleOf(widget) };
  const own = Object.fromEntries(toldSettings(widget));
  if (widget.kind !== 'query') return JSON.stringify({ ...head, ...shown, ...own, ...place });
  const sources = widget.sources.map((source) => ({ alias: source.alias, resourceId: source.resourceId, ...(source.params.sql ? { sql: source.params.sql, database: source.params.database ?? '' } : { reads: source.query }), join: source.join.type, keys: source.join.keys, bucketSec: source.join.bucketSec }));
  return JSON.stringify({ ...head, ...shown, ...(own.sql ? {} : { reads: widget.query, note: 'reads a ready-made query, not SQL; its drawing can change, and sql with a database from <query_sources> replaces the query' }), ...own, ...(sources.length ? { sources } : {}), ...place });
}

export function currentBoardBlock(board: CurrentBoard, catalog: PlanCatalog, titleOf: (widget: Widget) => string): string {
  return [
    '<current_board>',
    `name: ${board.name}`,
    ...(board.description ? [`description: ${board.description}`] : []),
    `opens with the last: ${board.range}`,
    'Widgets, from the top left to the bottom right; settings that have their usual value are left out:',
    ...board.widgets.map((widget) => boardLine(widget, catalog, titleOf)),
    '</current_board>',
  ].join('\n');
}

const cell = (value: SettingValue | undefined, most: number): number | null => {
  const at = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(at) ? Math.max(0, Math.min(most, Math.round(at))) : null;
};

function placeOf(given: Patch['given'], before: PlacedWidget | null): Place | null {
  const col = cell(given.get('col'), 11);
  const row = cell(given.get('row'), MAX_ROW);
  if (col === null && row === null) return null;
  const place = { col: col ?? before?.col ?? 0, row: row ?? before?.row ?? 0 };
  return before && place.col === before.col && place.row === before.row ? null : place;
}

const KNOWN: ReadonlySet<string> = new Set(SETTING_NAMES);
const isSetting = (name: string): name is SettingName => KNOWN.has(name);

function patchOf(changes: readonly PlanChange[]): Patch {
  const given = new Map<SettingName, SettingValue>();
  let sources: Patch['sources'] = [];
  for (const change of changes) {
    for (const { name, value } of change.settings) if (isSetting(name)) given.set(name, value);
    if (change.sources.length) sources = change.sources;
  }
  return { given, sources };
}

export interface PlanLimits {
  allowed: (kind: WidgetKind) => boolean;
  sql: boolean;
}

/** Turns an answer into changes the board can take: what points nowhere is dropped with its reason, and what changes nothing is left out. */
export function planChanges(plan: DashboardPlan, catalog: PlanCatalog, board: CurrentBoard, { allowed, sql }: PlanLimits): PlannedBoard {
  const current = new Map(board.widgets.map((widget) => [widget.id, widget]));
  const asked = plan.changes.map((change) => ({ ...change, id: change.id.trim() }));
  const gone = new Set(asked.filter((change) => change.action === 'remove' && current.has(change.id)).map((change) => change.id));
  const changes: PlannedChange[] = [];
  const dropped: PlannedBoard['dropped'] = [];
  const titleIn = (change: PlanChange) => {
    const title = change.settings.find((setting) => setting.name === 'title')?.value;
    return (typeof title === 'string' && title.trim() ? title.trim() : (current.get(change.id)?.title ?? '')).slice(0, 80);
  };
  const refuse = (change: PlanChange, why: Drop) => dropped.push({ title: titleIn(change), kind: current.get(change.id)?.kind ?? change.kind, ...why });
  const mayRead = (kind: WidgetKind) => kind !== 'query' || sql;
  const reasonIn = (change: PlanChange) => change.reason.trim().slice(0, 300);
  let room = Math.min(MAX_PLANNED, MAX_WIDGETS - current.size + gone.size);
  const ids: { id: string }[] = [...board.widgets];

  for (const [index, change] of asked.entries()) {
    const before = current.get(change.id);
    if (change.action === 'remove') {
      if (!before) refuse(change, drop('widget', change.id));
      else if (asked.findIndex((other) => other.action === 'remove' && other.id === change.id) === index) changes.push({ action: 'remove', widget: before, reason: reasonIn(change) });
      continue;
    }
    if (change.action === 'update') {
      if (!before) {
        refuse(change, drop('widget', change.id));
        continue;
      }
      const same = asked.filter((other) => other.action === 'update' && other.id === change.id);
      if (gone.has(change.id) || same[0] !== change) continue;
      const kind = same[same.length - 1].kind;
      const patch = patchOf(same);
      if (kind !== before.kind && !(allowed(kind) && mayRead(kind))) {
        refuse(change, drop('access', kind));
        continue;
      }
      const patched = patchWidget(kind === before.kind ? before : turnInto(kind, before, patch.given, catalog), patch, catalog, kind === before.kind);
      if (isDrop(patched)) {
        refuse(change, patched);
        continue;
      }
      const settings = changedSettings(before, patched.widget);
      const place = placeOf(patch.given, before);
      if (!settings.length && !place) {
        if (patched.unread.length) refuse(change, drop('invalid', patched.unread.join(', ')));
        continue;
      }
      if (kind === 'query' && !sql && readsAnew(settings)) {
        refuse(change, drop('access', kind));
        continue;
      }
      changes.push({ action: 'update', before, widget: patched.widget, place, settings, reason: reasonIn(same[same.length - 1]) });
      continue;
    }
    if (!(allowed(change.kind) && mayRead(change.kind))) {
      refuse(change, drop('access', change.kind));
      continue;
    }
    if (room <= 0) {
      refuse(change, drop('full'));
      continue;
    }
    const patch = patchOf([change]);
    const id = nextWidgetId(ids);
    const patched = patchWidget(emptyWidget(change.kind, id, patch.given, catalog), patch, catalog, false);
    if (isDrop(patched)) {
      refuse(change, patched);
      continue;
    }
    ids.push({ id });
    room -= 1;
    changes.push({ action: 'add', widget: patched.widget, place: placeOf(patch.given, null), reason: reasonIn(change) });
  }

  const name = plan.name.trim().slice(0, 80);
  const description = plan.description.trim().slice(0, 300);
  return {
    name: name && name !== board.name ? name : null,
    description: description && description !== board.description ? description : null,
    range: plan.range && plan.range !== board.range ? plan.range : null,
    summary: plan.summary.trim().slice(0, 600),
    gaps: plan.gaps
      .map((gap) => gap.trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 8),
    changes,
    dropped,
  };
}

const DROP_WORDS: Record<DropReason, string> = {
  widget: 'meant a widget that is not on the board',
  access: 'showed something whoever asked may not see',
  resource: 'pointed at a resource this project does not have',
  keys: 'used metric keys the resource does not record',
  target: 'pointed at a missing SLO, check, budget or schedule',
  empty: 'came without content',
  invalid: 'had settings that were not valid',
  full: 'did not fit on the board',
  query: 'had SQL that failed when it was tried',
};

export function dropSummary(dropped: PlannedBoard['dropped']): string {
  if (!dropped.length) return 'Claude proposed no change.';
  const counts = new Map<DropReason, number>();
  for (const item of dropped) counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1);
  const parts = [...counts].map(([reason, count]) => `${count} ${DROP_WORDS[reason]}`);
  return `Claude proposed ${dropped.length} change${dropped.length === 1 ? '' : 's'} and none could be used: ${parts.join('; ')}.`;
}

export function dropReport(board: Pick<PlannedBoard, 'summary' | 'dropped' | 'gaps'>): string {
  const lines = [dropSummary(board.dropped)];
  for (const item of board.dropped) lines.push(`- ${item.title || 'Untitled widget'}: ${DROP_WORDS[item.reason]}${item.detail ? ` (${item.detail})` : ''}`);
  if (board.summary) lines.push('', board.summary);
  if (board.gaps.length) lines.push('', 'Gaps:', ...board.gaps.map((gap) => `- ${gap}`));
  return lines.join('\n');
}
