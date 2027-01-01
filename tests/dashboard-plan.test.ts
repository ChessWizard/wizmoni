import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { describe, expect, it } from 'vitest';
import { arrange } from '@/core/dashboards/layout';
import type { PlacedWidget, Widget, WidgetKind, WidgetOf } from '@/core/dashboards/model';
import { MAX_WIDGETS, PLAIN_LIST, WIDGET_KINDS, widgetSchema } from '@/core/dashboards/model';
import { blankWidget } from '@/core/dashboards/blank';
import type { DashboardPlan, PlanChange, PlanLimits } from '@/core/dashboards/plan';
import { DASHBOARD_PLAN_JSON_SCHEMA, DASHBOARD_PLAN_JSON_SHAPE, currentBoardBlock, dashboardPlanSchema, dropReport, dropSummary, planChanges, planInstruction } from '@/core/dashboards/plan';
import type { PlanQuerySource, PlanSources } from '@/core/dashboards/plan-catalog';
import { expandKey, matchKeys, planCatalog, planQueryBlock, planSourcesBlock } from '@/core/dashboards/plan-catalog';
import type { CurrentBoard, PlannedBoard, PlannedChange } from '@/core/dashboards/plan-changes';
import { applyChanges, changeKey, choosePlan, planSize, widgetsAfter } from '@/core/dashboards/plan-changes';
import type { ChangedSetting, SettingValue } from '@/core/dashboards/plan-settings';
import { SETTING_NAMES, emptyWidget, fitQuery, isDrop, patchWidget, readSettings, readsAnew } from '@/core/dashboards/plan-settings';
import type { QueryTable } from '@/core/dashboards/query';
import { describeMetric, metricPattern, metricStem } from '@/core/metrics/catalog';
import { changeLines } from '@/shared/i18n/dashboard-plan-text';

const sources: PlanSources = {
  resources: [
    { id: 'r1', name: 'nats-prod', kind: 'nats', keys: ['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate', 'js.storage_pct', 'rel.rel1.backlog', 'custom.thing'] },
    { id: 'r2', name: 'edge-api', kind: 'api', keys: ['api.error_pct', 'api.latency_p99', 'api.rate.2xx', 'api.rate.5xx'] },
    { id: 'r3', name: 'fresh', kind: 'redis', keys: [] },
    { id: 'r4', name: 'admin-api', kind: 'api', keys: ['api.error_pct', 'api.latency_p99'] },
    { id: 'db1', name: 'orders-db', kind: 'postgres', keys: [] },
    { id: 'ch1', name: 'events', kind: 'clickhouse', keys: [] },
    { id: 'ch2', name: 'down', kind: 'clickhouse', keys: [] },
  ],
  relations: new Map([['rel1', 'billing-worker → nats-prod (ORDERS/billing)']]),
  slos: [{ id: 's1', name: 'API availability' }],
  checks: [{ id: 'c1', name: 'Login page' }],
  budgets: [],
  schedules: [{ id: 'o1', name: 'Platform on call' }],
};

const shop = { dialect: 'postgres' as const, databases: ['shop', 'analytics'], database: 'shop', home: 'public', truncated: false, at: 0, tables: [{ schema: 'public', name: 'orders', kind: 'table' as const, rows: 900, columns: [{ name: 'id', type: 'bigint' }, { name: 'total', type: 'numeric' }] }] };
const queries: PlanQuerySource[] = [
  { id: 'db1', name: 'orders-db', dialect: 'postgres', schema: shop, error: null },
  { id: 'ch1', name: 'events', dialect: 'clickhouse', schema: { ...shop, dialect: 'clickhouse' }, error: null },
  { id: 'ch2', name: 'down', dialect: 'clickhouse', schema: null, error: 'connection refused' },
];
const catalog = planCatalog(sources, queries);
const ANYTHING: PlanLimits = { allowed: () => true, sql: true };
const NEW_BOARD: CurrentBoard = { name: '', description: null, range: '6h', widgets: [] };

const set = (settings: Record<string, SettingValue>) => Object.entries(settings).map(([name, value]) => ({ name, value })) as PlanChange['settings'];
const add = (kind: WidgetKind, settings: Record<string, SettingValue> = {}, patch: Partial<PlanChange> = {}): PlanChange => ({ action: 'add', id: '', kind, reason: '', settings: set(settings), sources: [], ...patch });
const update = (id: string, kind: WidgetKind, settings: Record<string, SettingValue> = {}, patch: Partial<PlanChange> = {}): PlanChange => ({ ...add(kind, settings), action: 'update', id, ...patch });
const remove = (id: string, kind: WidgetKind, reason = ''): PlanChange => ({ ...add(kind), action: 'remove', id, reason });
const plan = (changes: PlanChange[], patch: Partial<DashboardPlan> = {}): DashboardPlan => ({ name: '', description: '', range: '', summary: '', gaps: [], changes, ...patch });

function board(widgets: Widget[], patch: Partial<CurrentBoard> = {}): CurrentBoard {
  return { name: 'Operations', description: null, range: '6h', widgets: arrange(widgets), ...patch };
}

const chart: Widget = { id: 'w1', kind: 'metric', title: 'Backlog', w: 6, h: 2, resourceId: 'r1', keys: ['consumer.ORDERS/fulfiller.backlog'], style: 'area', compare: false, summary: false, warn: null, crit: null };
const errors: Widget = { ...(blankWidget('stat', 'w2', { resources: [], relations: [], slos: [], checks: [], budgets: [], schedules: [] }) as WidgetOf<'stat'>), resourceId: 'r2', key: 'api.error_pct', warn: 1, crit: 5 };
const note: Widget = { id: 'w3', kind: 'text', title: 'Note', w: 6, h: 1, markdown: 'Ask the **platform** team.' };
const orders: Widget = widgetSchema.parse({ id: 'w4', kind: 'query', title: 'Orders', w: 12, h: 2, resourceId: 'db1', query: 'pg.sql', params: { sql: 'SELECT id, status, total FROM orders' }, view: 'table' });

const widgetsOf = (planned: PlannedBoard) => planned.changes.map((change) => change.widget);
const idsOf = (widgets: readonly { id: string }[]) => widgets.map((widget) => widget.id);
const updateOf = (planned: PlannedBoard) => {
  const change = planned.changes.find((item) => item.action === 'update');
  if (change?.action !== 'update') throw new Error('no update planned');
  return change;
};

describe('a new board from words', () => {
  it('keeps what fits the project, fills in the usual settings and says what it dropped', () => {
    const planned = planChanges(
      plan(
        [
          add('stat', { title: 'JetStream storage', w: 1, h: 1, resourceId: 'r1', keys: ['js.storage_pct'], warn: 75, crit: 90 }, { reason: ' Storage fills first. ' }),
          add('metric', { resourceId: 'r1', keys: ['consumer.ORDERS/fulfiller.backlog', 'nope', 'consumer.ORDERS/fulfiller.backlog'] }),
          add('metric', { title: 'Ghost', resourceId: 'r9', keys: ['api.error_pct'] }),
          add('metric', { title: 'Wrong keys', resourceId: 'r2', keys: ['api.nothing'] }),
          add('metric', { title: 'No resource' }),
          add('slo', { title: 'Missing SLO', targetId: 'zzz' }),
          add('findings', { resourceId: null, limit: 50, h: 12, w: 5 }),
          add('text', { title: 'Empty note', markdown: '   ' }),
          add('resources', { w: 12, h: 1, resourceIds: ['r1', 'r9', 'r1'] }),
          add('check', { targetId: 'c1', w: 3, h: 1 }),
          add('oncall', { targetIds: ['platform on call'] }),
        ],
        { name: '  Queues  ', summary: ' What backs up and why. ', gaps: [' ', 'Consumer processing time is not measured.'], range: '24h' },
      ),
      catalog,
      NEW_BOARD,
      ANYTHING,
    );
    expect(planned).toMatchObject({ name: 'Queues', description: null, range: '24h', summary: 'What backs up and why.', gaps: ['Consumer processing time is not measured.'] });
    expect(planned.changes.map((change) => change.action)).toEqual(['add', 'add', 'add', 'add', 'add', 'add']);
    expect(planned.changes[0].reason).toBe('Storage fills first.');
    expect(idsOf(widgetsOf(planned))).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6']);
    expect(widgetsOf(planned)).toMatchObject([
      { kind: 'stat', w: 2, h: 1, key: 'js.storage_pct', aggregate: 'last', direction: 'above', warn: 75, crit: 90 },
      { kind: 'metric', keys: ['consumer.ORDERS/fulfiller.backlog'], style: 'area', compare: false },
      { kind: 'findings', resourceId: null, w: 5, h: 8, limit: 20, severity: 'all', search: false },
      { kind: 'resources', resourceIds: ['r1'] },
      { kind: 'check', checkId: 'c1' },
      { kind: 'oncall', scheduleIds: ['o1'] },
    ]);
    expect(planned.dropped).toEqual([
      { title: 'Ghost', kind: 'metric', reason: 'resource', detail: 'r9' },
      { title: 'Wrong keys', kind: 'metric', reason: 'keys', detail: 'api.nothing' },
      { title: 'No resource', kind: 'metric', reason: 'resource' },
      { title: 'Missing SLO', kind: 'slo', reason: 'target', detail: 'zzz' },
      { title: 'Empty note', kind: 'text', reason: 'empty' },
    ]);
  });

  it('accepts keys written in brace form, with quotes or another case, and resources and targets named instead of their id', () => {
    expect(expandKey(' `consumer.ORDERS/fulfiller.{backlog, ack_rate}` ')).toEqual(['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate']);
    expect(expandKey('a.{b,c}.{d}')).toEqual(['a.b.d', 'a.c.d']);
    expect(matchKeys(['API.ERROR_PCT', 'api.rate.{2xx, 4xx}'], new Set(sources.resources[1].keys))).toEqual({ found: ['api.error_pct', 'api.rate.2xx'], missing: ['api.rate.4xx'] });
    const planned = planChanges(
      plan([
        add('metric', { title: 'Rates', resourceId: 'r2', keys: ['api.rate.{2xx, 5xx}'] }),
        add('stat', { title: 'Errors', resourceId: 'Edge-API', keys: '"api.error_pct"' }),
        add('slo', { title: 'Availability', targetId: 'api availability' }),
        add('resources', { resourceIds: ['nats-prod', 'r2', 'nope'] }),
        add('metric', { title: 'Unknown', resourceId: 'r2', keys: ['api.rate.{4xx}', 'api.queue'] }),
      ]),
      catalog,
      NEW_BOARD,
      ANYTHING,
    );
    expect(widgetsOf(planned)).toMatchObject([
      { kind: 'metric', resourceId: 'r2', keys: ['api.rate.2xx', 'api.rate.5xx'] },
      { kind: 'stat', resourceId: 'r2', key: 'api.error_pct' },
      { kind: 'slo', sloId: 's1' },
      { kind: 'resources', resourceIds: ['r1', 'r2'] },
    ]);
    expect(planned.dropped).toEqual([{ title: 'Unknown', kind: 'metric', reason: 'keys', detail: 'api.rate.4xx, api.queue' }]);
  });

  it('compares the resources of the kind a metric belongs to', () => {
    const [byKind, byMetric, byResource, foreign] = widgetsOf(planChanges(plan([add('ranking', { resourceKind: 'api', keys: ['api.error_pct'], order: 'asc', limit: 5 }), add('ranking', { keys: ['api.latency_p99'] }), add('ranking', { resourceIds: ['admin-api', 'edge-api', 'nats-prod'], keys: ['api.error_pct'] }), add('ranking', { resourceKind: 'machine', keys: ['api.error_pct'] })]), catalog, NEW_BOARD, ANYTHING));
    expect(byKind).toMatchObject({ resourceKind: 'api', key: 'api.error_pct', order: 'asc', limit: 5, resourceIds: [] });
    expect(byMetric).toMatchObject({ resourceKind: 'api', key: 'api.latency_p99', order: 'desc' });
    expect(byResource).toMatchObject({ resourceKind: 'api', resourceIds: ['r4', 'r2'] });
    expect(foreign).toBeUndefined();
  });

  it('writes SQL widgets only on databases whose tables it read', () => {
    const planned = planChanges(
      plan([
        add('query', { title: 'Orders', resourceId: 'db1', sql: ' SELECT count(*) AS orders FROM orders; ', database: ' analytics ', view: 'number', y: ['orders', 'orders'], columns: ['orders= Orders '], unit: 'number', refresh: '1h', aggregate: 'sum', warn: 100 }),
        add('query', { title: 'Table', resourceId: 'orders-db', sql: 'SELECT * FROM orders', y: ['id'], search: true, sortable: true, pageSize: 30, orderBy: 'total desc', filters: ['status', 'total=100..'], hide: ['id'] }),
        add('query', { title: 'Unread', resourceId: 'ch2', sql: 'SELECT 1' }),
        add('query', { title: 'No SQL', resourceId: 'db1', sql: '  ' }),
      ]),
      catalog,
      NEW_BOARD,
      ANYTHING,
    );
    expect(widgetsOf(planned)).toMatchObject([
      { query: 'pg.sql', params: { sql: 'SELECT count(*) AS orders FROM orders', database: 'analytics' }, view: 'number', y: ['orders'], columns: [{ key: 'orders', label: 'Orders', hidden: false }], unit: 'number', refresh: '1h', aggregate: 'sum', warn: 100 },
      { view: 'table', y: [], params: { sql: 'SELECT * FROM orders' }, columns: [{ key: 'id', hidden: true }], tools: { search: true, sortable: true, pageSize: 25, order: { key: 'total', direction: 'desc' }, filters: [{ key: 'status', values: [] }, { key: 'total', min: 100, max: null }] } },
    ]);
    expect(planned.dropped).toEqual([
      { title: 'Unread', kind: 'query', reason: 'resource', detail: 'ch2' },
      { title: 'No SQL', kind: 'query', reason: 'empty' },
    ]);
    const block = planQueryBlock(queries);
    expect(block).toContain('- orders-db (id: db1, PostgreSQL)');
    expect(block).toContain('database: shop; other databases: analytics; names without a schema resolve in public');
    expect(block).toContain('orders ~900 rows: id bigint, total numeric');
    expect(block).toContain('its tables could not be read (connection refused); plan no query widget on it');
    expect(planQueryBlock([])).toBe('');
  });

  it('relates two databases in one query and drops it when one of them cannot be read', () => {
    const errorsPerOrder = { resourceId: 'db1', sql: "SELECT date_trunc('minute', created_at) AS at, count(*) AS orders FROM orders GROUP BY 1", view: 'line', x: 'at', y: ['orders', 'b.errors', 'error_rate'], combine: 'join', computed: [' error_rate = {b.errors} / {orders} ', '={orders}'] };
    const further = { resourceId: 'events', sql: 'SELECT toStartOfMinute(ts) AS minute, count() AS errors FROM events GROUP BY minute;', database: '', join: 'full' as const, keys: [{ left: 'at', right: 'b.minute' }], bucketSec: 45 };
    const planned = planChanges(plan([add('query', { title: 'Errors per order', ...errorsPerOrder }, { sources: [further] }), add('query', { title: 'Half readable', resourceId: 'db1', sql: 'SELECT 1 AS n' }, { sources: [{ ...further, resourceId: 'ch2' }] })]), catalog, NEW_BOARD, ANYTHING);
    expect(widgetsOf(planned)).toHaveLength(1);
    expect(widgetsOf(planned)[0]).toMatchObject({
      alias: 'a',
      combine: 'join',
      sources: [{ alias: 'b', resourceId: 'ch1', query: 'ch.sql', params: { sql: 'SELECT toStartOfMinute(ts) AS minute, count() AS errors FROM events GROUP BY minute' }, join: { type: 'full', keys: [{ left: 'at', right: 'minute' }], bucketSec: 60 } }],
      computed: [{ key: 'error_rate', expr: '{b.errors} / {orders}' }],
    });
    expect(planned.dropped).toEqual([{ title: 'Half readable', kind: 'query', reason: 'resource', detail: 'ch2' }]);
  });

  it('shows nobody what their role does not cover', () => {
    const planned = planChanges(plan([add('costs'), add('query', { title: 'Sales', resourceId: 'db1', sql: 'SELECT 1' }), add('incidents')]), catalog, NEW_BOARD, { allowed: (kind) => kind !== 'costs', sql: false });
    expect(widgetsOf(planned).map((widget) => widget.kind)).toEqual(['incidents']);
    expect(planned.dropped).toEqual([
      { title: '', kind: 'costs', reason: 'access', detail: 'costs' },
      { title: 'Sales', kind: 'query', reason: 'access', detail: 'query' },
    ]);
  });

  it('stops at the most a request may add and at the room a board has', () => {
    const many = Array.from({ length: 30 }, () => add('incidents'));
    expect(planChanges(plan(many), catalog, NEW_BOARD, ANYTHING).changes).toHaveLength(16);
    const full = board(Array.from({ length: MAX_WIDGETS - 1 }, (_, index) => ({ ...note, id: `w${index + 1}` })));
    const planned = planChanges(plan([remove('w1', 'text'), ...many.slice(0, 4)]), catalog, full, ANYTHING);
    expect(planned.changes.map((change) => change.action)).toEqual(['remove', 'add', 'add']);
    expect(planned.dropped.map((item) => item.reason)).toEqual(['full', 'full']);
  });
});

describe('a board changed in words', () => {
  const current = board([chart, errors, note, orders]);

  it('changes only the settings that are named and leaves out what stays the same', () => {
    const planned = planChanges(
      plan([update('w1', 'metric', { w: 12, style: 'line', keys: ['consumer.ORDERS/fulfiller.backlog'] }, { reason: 'Wider.' }), update('w2', 'stat', { warn: 1, title: '' }), update('w3', 'text', { title: 'Note' })], { summary: 'Made the chart wider.' }),
      catalog,
      current,
      ANYTHING,
    );
    expect(planned.changes).toHaveLength(1);
    expect(updateOf(planned)).toMatchObject({ before: { ...chart, col: 0, row: 0 }, widget: { ...chart, w: 12, style: 'line' }, place: null, settings: ['w', 'style'], reason: 'Wider.' });
    expect(planned).toMatchObject({ name: null, description: null, range: null, dropped: [] });
  });

  it('clears a setting with null, reads numbers and switches written as text, and tells what it could not read', () => {
    const planned = planChanges(plan([update('w2', 'stat', { crit: null, warn: '2.5', compare: 'true', aggregate: 'MAX' }), update('w1', 'metric', { style: 'zigzag', severity: 'CRIT' }), update('w3', 'text', { markdown: ' New text ' })]), catalog, current, ANYTHING);
    expect(planned.changes.map((change) => change.action === 'update' && change.settings)).toEqual([['aggregate', 'warn', 'crit', 'compare'], ['markdown']]);
    expect(widgetsOf(planned)).toMatchObject([{ crit: null, warn: 2.5, compare: true, aggregate: 'max' }, { markdown: 'New text' }]);
    expect(planned.dropped).toEqual([{ title: 'Backlog', kind: 'metric', reason: 'invalid', detail: 'style, severity' }]);
  });

  it('merges several changes of one widget, lets a removal win and ignores widgets that do not exist', () => {
    const planned = planChanges(plan([update('w1', 'metric', { w: 8 }), update('w1', 'metric', { h: 3 }, { reason: 'Bigger.' }), update('w3', 'text', { title: 'Later' }), remove('w3', 'text', 'Not needed.'), remove('w3', 'text'), remove('w9', 'text'), update(' w8 ', 'metric', { title: 'Gone' })]), catalog, current, ANYTHING);
    expect(planned.changes.map((change) => [change.action, change.widget.id, change.reason])).toEqual([
      ['update', 'w1', 'Bigger.'],
      ['remove', 'w3', 'Not needed.'],
    ]);
    expect(updateOf(planned).settings).toEqual(['w', 'h']);
    expect(planned.dropped).toEqual([
      { title: '', kind: 'text', reason: 'widget', detail: 'w9' },
      { title: 'Gone', kind: 'metric', reason: 'widget', detail: 'w8' },
    ]);
  });

  it('turns a widget into another kind and carries over what both know', () => {
    const planned = planChanges(plan([update('w2', 'gauge', { max: 20, h: 2 }), update('w1', 'heatmap', { days: 14 })]), catalog, current, ANYTHING);
    expect(planned.changes.map((change) => change.action === 'update' && change.settings)).toEqual([['kind'], ['kind']]);
    expect(widgetsOf(planned)).toMatchObject([
      { id: 'w2', kind: 'gauge', resourceId: 'r2', key: 'api.error_pct', warn: 1, crit: 5, max: 20, min: 0 },
      { id: 'w1', kind: 'heatmap', title: 'Backlog', resourceId: 'r1', key: 'consumer.ORDERS/fulfiller.backlog', days: 14, layout: 'week' },
    ]);
    const refused = planChanges(plan([update('w3', 'costs')]), catalog, current, { allowed: (kind) => kind !== 'costs', sql: true });
    expect(refused).toMatchObject({ changes: [], dropped: [{ title: 'Note', reason: 'access', detail: 'costs' }] });
  });

  it('drops metrics the new resource does not have and refuses a change that would leave nothing to show', () => {
    const rates = { ...chart, resourceId: 'r2', keys: ['api.error_pct', 'api.rate.2xx'] };
    const planned = planChanges(plan([update('w1', 'metric', { resourceId: 'admin-api' })]), catalog, board([rates]), ANYTHING);
    expect(updateOf(planned)).toMatchObject({ widget: { resourceId: 'r4', keys: ['api.error_pct'] }, settings: ['resourceId', 'keys'] });
    expect(planChanges(plan([update('w1', 'metric', { resourceId: 'r1' })]), catalog, board([rates]), ANYTHING)).toMatchObject({ changes: [], dropped: [{ title: 'Backlog', reason: 'keys', detail: 'api.error_pct, api.rate.2xx' }] });
  });

  it('lets an unfinished widget stay unfinished when only its size changes', () => {
    const blank: Widget = { ...note, markdown: '' } as Widget;
    expect(updateOf(planChanges(plan([update('w3', 'text', { w: 12 })]), catalog, board([blank]), ANYTHING)).settings).toEqual(['w']);
  });

  it('keeps the data of a query while its drawing changes, and SQL for those who may write it', () => {
    const drawn = planChanges(plan([update('w4', 'query', { search: true, pageSize: 25, columns: ['total=Toplam'] })]), catalog, current, { ...ANYTHING, sql: false });
    expect(updateOf(drawn)).toMatchObject({ settings: ['columns', 'search', 'pageSize'], widget: { params: orders.kind === 'query' ? orders.params : {}, tools: { search: true, pageSize: 25 } } });
    expect(readsAnew(updateOf(drawn).settings)).toBe(false);
    const rewritten = [update('w4', 'query', { sql: 'SELECT status, count(*) AS n FROM orders GROUP BY status', view: 'bar', x: 'status', y: ['n'] })];
    const planned = updateOf(planChanges(plan(rewritten), catalog, current, ANYTHING));
    expect(planned).toMatchObject({ settings: ['sql', 'view', 'x', 'y'], widget: { view: 'bar', x: 'status', y: ['n'], params: { sql: 'SELECT status, count(*) AS n FROM orders GROUP BY status' } } });
    expect(readsAnew(planned.settings)).toBe(true);
    expect(planChanges(plan(rewritten), catalog, current, { ...ANYTHING, sql: false })).toMatchObject({ changes: [], dropped: [{ title: 'Orders', reason: 'access' }] });
  });

  it('names, describes and opens the board anew only when that is new', () => {
    const same = planChanges(plan([], { name: 'Operations', range: '6h' }), catalog, current, ANYTHING);
    expect(same).toMatchObject({ name: null, description: null, range: null });
    expect(planSize(same)).toBe(0);
    const other = planChanges(plan([], { name: 'Night shift', description: 'For whoever is on call.', range: '24h' }), catalog, current, ANYTHING);
    expect(other).toMatchObject({ name: 'Night shift', description: 'For whoever is on call.', range: '24h' });
    expect(planSize(other)).toBe(3);
    expect(planSize(choosePlan(other, new Set(['name', 'range'])))).toBe(1);
  });

  it('moves a widget without touching its settings, and not when it is there already', () => {
    const planned = planChanges(plan([update('w3', 'text', { col: 0, row: 0 }), update('w1', 'metric', { col: 0, row: 0 })]), catalog, current, ANYTHING);
    expect(planned.changes).toHaveLength(1);
    expect(updateOf(planned)).toMatchObject({ widget: { id: 'w3' }, settings: [], place: { col: 0, row: 0 } });
  });
});

describe('the board after the changes', () => {
  const current = board([chart, errors, note, orders]);
  const places = (widgets: readonly PlacedWidget[]) => Object.fromEntries(widgets.map((widget) => [widget.id, `${widget.col},${widget.row} ${widget.w}x${widget.h}`]));

  it('removes, resizes, moves and adds in one go and says what to point at', () => {
    expect(places(current.widgets)).toEqual({ w1: '0,0 6x2', w2: '6,0 3x1', w3: '6,1 6x1', w4: '0,2 12x2' });
    const planned = planChanges(plan([remove('w3', 'text'), update('w1', 'metric', { w: 9 }), add('stat', { resourceId: 'r2', keys: ['api.latency_p99'], w: 3, h: 1, col: 9, row: 0 }), add('incidents', { w: 12 })]), catalog, current, ANYTHING);
    const { widgets, touched } = applyChanges(current.widgets, planned.changes);
    expect(touched).toEqual(['w1', 'w5', 'w6']);
    expect(idsOf(widgets).sort()).toEqual(['w1', 'w2', 'w4', 'w5', 'w6']);
    const at = places(widgets);
    expect(at.w5).toBe('9,0 3x1');
    expect(at.w1).toMatch(/^0,\d 9x2$/);
    expect(at.w6).toMatch(/ 12x2$/);
    const cells = widgets.flatMap((widget) => Array.from({ length: widget.w * widget.h }, (_, index) => `${widget.col + (index % widget.w)}:${widget.row + Math.floor(index / widget.w)}`));
    expect(new Set(cells).size).toBe(cells.length);
  });

  it('applies only the changes someone keeps', () => {
    const planned = planChanges(plan([remove('w3', 'text'), remove('w4', 'query'), update('w2', 'stat', { title: 'Errors' })]), catalog, current, ANYTHING);
    expect(planned.changes.map(changeKey)).toEqual(['remove:w3', 'remove:w4', 'update:w2']);
    const kept = choosePlan(planned, new Set(['remove:w4']));
    expect(planSize(kept)).toBe(2);
    expect(widgetsAfter(current.widgets, kept.changes)).toBe(3);
    const { widgets } = applyChanges(current.widgets, kept.changes);
    expect(idsOf(widgets).sort()).toEqual(['w1', 'w2', 'w4']);
    expect(widgets.find((widget) => widget.id === 'w2')?.title).toBe('Errors');
    expect(applyChanges(current.widgets, [])).toEqual({ widgets: current.widgets, touched: [] });
  });

  it('lays a new board out in the order Claude lists its widgets', () => {
    const planned = planChanges(plan([add('stat', { resourceId: 'r2', keys: ['api.error_pct'], w: 4, h: 1 }), add('stat', { resourceId: 'r2', keys: ['api.latency_p99'], w: 8, h: 1 }), add('metric', { resourceId: 'r2', keys: ['api.error_pct'], w: 12 })]), catalog, NEW_BOARD, ANYTHING);
    expect(places(applyChanges([], planned.changes).widgets)).toEqual({ w1: '0,0 4x1', w2: '4,0 8x1', w3: '0,1 12x2' });
  });

  it('never grows a board past its limit', () => {
    const full = board(Array.from({ length: MAX_WIDGETS }, (_, index) => ({ ...note, id: `w${index + 1}` })));
    const extra: PlannedChange = { action: 'add', widget: { ...note, id: 'w99' }, place: null, reason: '' };
    expect(widgetsAfter(full.widgets, [extra])).toBe(MAX_WIDGETS + 1);
    expect(applyChanges(full.widgets, [extra]).widgets).toHaveLength(MAX_WIDGETS);
  });
});

describe('what Claude is told', () => {
  it('lists every source in a compact form Claude can expand', () => {
    const block = planSourcesBlock(sources, (id) => `doc:${id}`);
    expect(block).toContain('- nats-prod (id: r1, kind: nats)');
    expect(block).toContain('  consumer.ORDERS/fulfiller.{backlog, ack_rate}');
    expect(block).toContain('  js.{storage_pct}');
    expect(block).toContain('  rel.rel1.{backlog} (relation billing-worker → nats-prod (ORDERS/billing))');
    expect(block).toContain('  other keys: custom.thing');
    expect(block).toContain('  api.rate.{2xx, 5xx}');
    expect(block).toContain('  no metrics recorded yet');
    expect(block).toContain('- consumer.<name>.backlog: doc:consumer.backlog');
    expect(block).toContain('- api.rate.<class>: doc:api.rate');
    expect(block).toContain('- API availability (id: s1)');
    expect(block).toContain('- Platform on call (id: o1)');
    expect(block).toContain('Cost budgets: none');
    expect(block.startsWith('<dashboard_sources>') && block.endsWith('</dashboard_sources>')).toBe(true);
  });

  it('describes the board as it stands, without the settings that have their usual value', () => {
    const ready = widgetSchema.parse({ id: 'w5', kind: 'query', title: '', w: 6, h: 2, resourceId: 'db1', query: 'pg.activity', params: {}, view: 'table' });
    const secret: Widget = { ...chart, id: 'w6', title: 'Vault', resourceId: 'hidden' };
    const block = currentBoardBlock(board([chart, errors, orders, ready, secret], { description: 'For the shift.' }), catalog, (widget) => `auto ${widget.kind}`);
    const lines = block.split('\n');
    expect(lines.slice(0, 4)).toEqual(['<current_board>', 'name: Operations', 'description: For the shift.', 'opens with the last: 6h']);
    const told = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(told[0]).toEqual({ id: 'w1', kind: 'metric', title: 'Backlog', w: 6, h: 2, resourceId: 'r1', keys: ['consumer.ORDERS/fulfiller.backlog'], col: 0, row: 0 });
    expect(told[1]).toMatchObject({ id: 'w2', shownAs: 'auto stat', title: '', keys: ['api.error_pct'], warn: 1, crit: 5 });
    expect(told[2]).toMatchObject({ id: 'w4', sql: 'SELECT id, status, total FROM orders', view: 'table' });
    expect(told[3]).toMatchObject({ id: 'w5', reads: 'pg.activity' });
    expect(told[3].note).toContain('ready-made query');
    expect(Object.keys(told[4]).sort()).toEqual(['col', 'h', 'id', 'kind', 'note', 'row', 'title', 'w']);
    expect(block).not.toContain('hidden');
  });

  it('asks for a reply every engine can parse', () => {
    const schema = JSON.parse(DASHBOARD_PLAN_JSON_SCHEMA) as { required: string[] };
    expect(schema.required.sort()).toEqual(['changes', 'description', 'gaps', 'name', 'range', 'summary']);
    for (const key of Object.keys(dashboardPlanSchema.shape.changes.element.shape)) expect(DASHBOARD_PLAN_JSON_SHAPE).toContain(`"${key}"`);
    expect(dashboardPlanSchema.safeParse(plan([add('stat', { keys: ['a'], warn: 1, compare: true, crit: null, title: 'x' })])).success).toBe(true);
  });

  it('names every setting in the format, yet reads past one it does not know', () => {
    const { schema } = betaZodOutputFormat(dashboardPlanSchema);
    for (const told of [JSON.stringify(schema), DASHBOARD_PLAN_JSON_SCHEMA]) expect(told).toContain(`"enum":${JSON.stringify(SETTING_NAMES)}`);
    const answer = dashboardPlanSchema.parse(plan([update('w1', 'metric', { w: 12, chart: 'area' })]));
    expect(updateOf(planChanges(answer, catalog, board([chart]), ANYTHING)).settings).toEqual(['w']);
  });

  it('explains every setting and every kind, and offers only what the project has', () => {
    const options = { empty: false, fresh: false, room: 16, language: 'tr' as const, sql: true, kinds: WIDGET_KINDS };
    const all = planInstruction(options);
    for (const name of SETTING_NAMES) expect(all, name).toMatch(new RegExp(`\\b${name}\\b`));
    for (const kind of WIDGET_KINDS) expect(all, kind).toContain(`\n- ${kind}: `);
    expect(all).toContain('read it out of the request');
    expect(all).toContain('<current_board>');
    expect(all).toContain('Add at most 16 widgets');
    expect(all).toContain('in Turkish');
    const few = planInstruction({ ...options, sql: false, kinds: ['metric', 'stat', 'query'], language: 'en' });
    expect(few).not.toContain('\n- query: ');
    expect(few).not.toContain('\n- slo: ');
    expect(few).toContain('so never add one');
    expect(few).toContain('in English');
    const fresh = planInstruction({ ...options, empty: true, fresh: true });
    expect(fresh).toContain('design the whole board');
    expect(fresh).not.toContain('<current_board>');
    expect(planInstruction({ ...options, empty: true })).toContain('<current_board>');
  });

  it('says why nothing could be used', () => {
    const dropped: PlannedBoard['dropped'] = [
      { title: 'Lag', kind: 'metric', reason: 'keys', detail: 'worker.lag' },
      { title: 'Orders', kind: 'query', reason: 'query', detail: 'relation "orders" does not exist' },
      { title: '', kind: 'stat', reason: 'keys' },
    ];
    const summary = 'Claude proposed 3 changes and none could be used: 2 used metric keys the resource does not record; 1 had SQL that failed when it was tried.';
    expect(dropSummary(dropped)).toBe(summary);
    expect(dropSummary([])).toBe('Claude proposed no change.');
    expect(dropReport({ summary: '', dropped, gaps: ['No processing time.'] }).split('\n')).toEqual([summary, '- Lag: used metric keys the resource does not record (worker.lag)', '- Orders: had SQL that failed when it was tried (relation "orders" does not exist)', '- Untitled widget: used metric keys the resource does not record', '', 'Gaps:', '- No processing time.']);
  });
});

describe('settings of a widget', () => {
  const NOTHING = { resources: [], relations: [], slos: [], checks: [], budgets: [], schedules: [] };
  const samples: Partial<Record<WidgetKind, Record<string, unknown>>> = {
    metric: { resourceId: 'r2', keys: ['api.error_pct', 'api.rate.5xx'], style: 'bars', compare: true, summary: true, warn: 0.5, crit: 2 },
    stat: { resourceId: 'r2', key: 'api.latency_p99', aggregate: 'max', direction: 'below', compare: true, warn: 100, crit: 50 },
    gauge: { resourceId: 'r1', key: 'js.storage_pct', aggregate: 'avg', min: 5, max: 95, warn: 70, crit: 90 },
    ranking: { resourceKind: 'api', key: 'api.error_pct', resourceIds: ['r4'], aggregate: 'max', order: 'asc', limit: 7 },
    heatmap: { resourceId: 'r2', key: 'api.error_pct', aggregate: 'max', days: 7, layout: 'days' },
    resources: { resourceIds: ['r3'], search: true },
    states: { scope: 'chosen', resourceIds: ['r1'], checkIds: ['c1'] },
    check: { checkId: 'c1' },
    slo: { sloId: 's1' },
    findings: { resourceId: 'r2', severity: 'CRIT', limit: 12, search: true, paging: true },
    incidents: { scope: 'recent', limit: 4, search: true },
    oncall: { scheduleIds: ['o1'] },
    deploys: { resourceId: 'r2', limit: 9, paging: true },
    pipelines: { filter: 'failed', limit: 8 },
    security: { resourceId: 'r1' },
    certificates: { days: 60, limit: 10 },
    costs: { period: '12m', groupBy: 'service', metric: 'gross' },
    text: { markdown: 'Read **this** first.' },
    query: {
      resourceId: 'db1',
      query: 'pg.sql',
      params: { sql: 'SELECT status, created, total FROM orders', database: 'analytics' },
      view: 'bar',
      x: 'status',
      y: ['total'],
      split: 'created',
      aggregate: 'sum',
      unit: 'bytes',
      refresh: '15m',
      min: 1,
      max: 9,
      warn: 3,
      crit: 4,
      direction: 'below',
      top: 12,
      order: 'asc',
      wrap: true,
      columns: [{ key: 'total', label: 'Total', hidden: false }, { key: 'created', label: '', hidden: true }],
      computed: [{ key: 'share', expr: '{total} / 100' }],
      tools: { search: true, sortable: true, pageSize: 50, order: { key: 'total', direction: 'desc' }, filters: [{ key: 'status', values: ['paid', 'open'], text: '', min: null, max: null }, { key: 'total', values: [], text: '', min: 10, max: 20 }] },
    },
  };
  const sampleOf = (kind: WidgetKind): Widget => widgetSchema.parse({ ...blankWidget(kind, 'w1', NOTHING), title: 'Sample', w: 5, h: 3, ...samples[kind] });

  it.each(WIDGET_KINDS.filter((kind) => kind !== 'budget'))('writes back every setting it tells about a %s widget', (kind) => {
    const sample = sampleOf(kind);
    const given = new Map(readSettings(sample));
    const patched = patchWidget(emptyWidget(kind, 'w1', given, catalog), { given, sources: [] }, catalog, false);
    if (isDrop(patched)) throw new Error(JSON.stringify(patched));
    expect(patched.unread).toEqual([]);
    expect(patched.widget).toEqual(sample);
  });

  it.each(['en', 'tr'] as const)('tells people what changes in words (%s)', (locale) => {
    const named = { resources: sources.resources.map(({ id, name, kind }) => ({ id, name, kind })), relations: [], slos: [...sources.slos], checks: [...sources.checks], budgets: [], schedules: [...sources.schedules] };
    for (const kind of WIDGET_KINDS) {
      const before = { ...blankWidget(kind, 'w1', NOTHING), col: 0, row: 0 } as PlacedWidget;
      const widget = kind === 'budget' ? { ...before, title: 'Other' } : sampleOf(kind);
      const settings = readSettings(widget).map(([name]) => name) as ChangedSetting[];
      const lines = changeLines(locale, { action: 'update', before, widget, place: { col: 6, row: 2 }, settings: ['kind', ...settings, 'sources'], reason: '' }, named);
      expect(lines).toHaveLength(settings.length + 3);
      for (const line of lines) {
        for (const text of [line.label, line.before, line.after]) expect(text, `${kind}.${line.name}`).not.toMatch(/^[a-z]+(\.[A-Za-z0-9]+)+$|undefined|null/);
        if (line.name !== 'computed') expect(`${line.label} ${line.before} ${line.after}`, `${kind}.${line.name}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('names resources, metrics, limits and columns the way the board does', () => {
    const named = { resources: sources.resources.map(({ id, name, kind }) => ({ id, name, kind })), relations: [], slos: [], checks: [], budgets: [], schedules: [] };
    const say = (before: Widget, change: PlanChange) => {
      const planned = updateOf(planChanges(plan([change]), catalog, board([before]), ANYTHING));
      return changeLines('tr', planned, named).map((line) => `${line.label}: ${line.before} → ${line.after}`);
    };
    expect(say(errors, update('w2', 'stat', { crit: 7.5, warn: null, w: 6, resourceId: 'admin-api', col: 3 }))).toEqual(['Başlık: edge-api · Hata yüzdesi → admin-api · Hata yüzdesi', 'Genişlik: 3/12 → 6/12', 'Kaynak: edge-api → admin-api', 'Uyarı eşiği: %1 → —', 'Kritik eşik: %5 → %7,5', 'Yer: 1. satır, 1. sütun → 1. satır, 4. sütun'].slice(1));
    expect(say({ ...orders, id: 'w4' }, update('w4', 'query', { columns: ['total=Tutar'], search: true, orderBy: 'total desc', filters: ['status=paid|open', 'total=1000..'] }))).toEqual(['Sütun adları: — → total: Tutar', 'Arama kutusu: Hayır → Evet', 'Açılış sırası: Sorgunun döndürdüğü gibi → Tutar · Azalan', 'Filtreler: — → status: paid, open, Tutar: 1.000 – ']);
  });

  it('fits a query to the columns that really come back', () => {
    const table: QueryTable = {
      columns: [{ key: 'status' }, { key: 'total' }, { key: 'at', unit: 'time' }],
      rows: [
        { status: 'Paid', total: 10, at: 1_700_000_000_000 },
        { status: 'Open', total: 30, at: 1_700_000_100_000 },
        { status: 'Paid', total: 20, at: 1_700_000_200_000 },
      ],
      truncated: false,
    } as QueryTable;
    const asked = widgetsOf(planChanges(plan([add('query', { resourceId: 'db1', sql: 'SELECT 1', columns: ['total=Amount', 'ghost=Ghost'], filters: ['status=paid|gone', 'ghost', 'total=15'], orderBy: 'ghost desc' })]), catalog, NEW_BOARD, ANYTHING))[0] as WidgetOf<'query'>;
    const fitted = fitQuery(asked, table, ['kind']);
    expect(fitted.columns.map((column) => [column.key, column.label])).toEqual([['status', ''], ['total', 'Amount'], ['at', '']]);
    expect(fitted.tools.order).toBeNull();
    expect(fitted.tools.filters).toMatchObject([{ key: 'status', values: ['Paid'] }, { key: 'total', values: [], min: 15, max: 15 }]);
  });
});

describe('metric key stems', () => {
  it('splits a key into its stem and the measure', () => {
    expect(metricStem(describeMetric('consumer.A/b.ack_pending'))).toEqual({ stem: 'consumer.A/b', leaf: 'ack_pending' });
    expect(metricStem(describeMetric('api.rate.5xx'))).toEqual({ stem: 'api.rate', leaf: '5xx' });
    expect(metricStem(describeMetric('pg.tps'))).toEqual({ stem: 'pg', leaf: 'tps' });
    expect(metricStem(describeMetric('redis.cmd.client|list.p99'))).toEqual({ stem: 'redis.cmd.client|list', leaf: 'p99' });
    expect(metricStem(describeMetric('ch.disk.default.used_pct'))).toEqual({ stem: 'ch.disk.default', leaf: 'used_pct' });
    expect(metricStem(describeMetric('custom.thing'))).toBeNull();
    expect(metricPattern(describeMetric('consumer.A/b.ack_pending'))).toBe('consumer.<name>.ack_pending');
    expect(metricPattern(describeMetric('redis.cmd.get.usec'))).toBe('redis.cmd.<name>.usec');
    expect(metricPattern(describeMetric('api.rate.2xx'))).toBe('api.rate.<class>');
    expect(metricPattern(describeMetric('server.cpu'))).toBe('server.cpu');
  });
});

it('reads a list whose usual limits are filled in', () => {
  expect(widgetsOf(planChanges(plan([add('incidents', { search: true })]), catalog, NEW_BOARD, ANYTHING))[0]).toMatchObject({ ...PLAIN_LIST, search: true });
});
