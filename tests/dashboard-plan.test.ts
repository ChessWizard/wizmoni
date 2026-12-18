import { describe, expect, it } from 'vitest';
import type { Widget } from '@/core/dashboards/model';
import { MAX_WIDGETS } from '@/core/dashboards/model';
import type { DashboardPlan, PlannedWidget, PlanSources } from '@/core/dashboards/plan';
import { DASHBOARD_PLAN_JSON_SCHEMA, DASHBOARD_PLAN_JSON_SHAPE, dashboardPlanSchema, dropReport, dropSummary, expandKey, matchKeys, mergePlan, planCatalog, planInstruction, planQueryBlock, planSourcesBlock, planWidgets } from '@/core/dashboards/plan';
import type { PlanQuerySource } from '@/core/dashboards/plan';
import { describeMetric, metricPattern, metricStem } from '@/core/metrics/catalog';

const sources: PlanSources = {
  resources: [
    { id: 'r1', name: 'nats-prod', kind: 'nats', keys: ['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate', 'js.storage_pct', 'rel.rel1.backlog', 'custom.thing'] },
    { id: 'r2', name: 'edge-api', kind: 'api', keys: ['api.error_pct', 'api.latency_p99', 'api.rate.2xx', 'api.rate.5xx'] },
    { id: 'r3', name: 'fresh', kind: 'redis', keys: [] },
  ],
  relations: new Map([['rel1', 'billing-worker → nats-prod (ORDERS/billing)']]),
  slos: [{ id: 's1', name: 'API availability' }],
  checks: [{ id: 'c1', name: 'Login page' }],
  budgets: [],
};

function planned(patch: Partial<PlannedWidget>): PlannedWidget {
  return {
    kind: 'metric',
    title: '',
    reason: '',
    w: 6,
    h: 2,
    resourceId: null,
    keys: [],
    aggregate: null,
    direction: null,
    warn: null,
    crit: null,
    severity: null,
    scope: null,
    limit: null,
    targetId: null,
    resourceIds: [],
    markdown: null,
    sql: null,
    database: null,
    view: null,
    x: null,
    y: [],
    split: null,
    columns: [],
    unit: null,
    refresh: null,
    sources: [],
    combine: null,
    computed: [],
    ...patch,
  };
}

function plan(widgets: PlannedWidget[]): DashboardPlan {
  return { name: '  Queues  ', summary: 'What backs up and why.', gaps: [' ', 'Consumer processing time is not measured.'], widgets };
}

describe('dashboard plan', () => {
  it('keeps what fits the project, fills defaults and explains what it dropped', () => {
    const board = planWidgets(
      plan([
        planned({ kind: 'stat', title: 'JetStream storage', reason: 'Storage fills first.', w: 2, h: 1, resourceId: 'r1', keys: ['js.storage_pct'], warn: 75, crit: 90 }),
        planned({ kind: 'metric', resourceId: 'r1', keys: ['consumer.ORDERS/fulfiller.backlog', 'nope', 'consumer.ORDERS/fulfiller.backlog'] }),
        planned({ kind: 'metric', title: 'Ghost', resourceId: 'r9', keys: ['api.error_pct'] }),
        planned({ kind: 'metric', title: 'Wrong keys', resourceId: 'r2', keys: ['api.nothing'] }),
        planned({ kind: 'slo', title: 'Missing SLO', targetId: 'zzz' }),
        planned({ kind: 'findings', resourceId: 'r9', limit: 50, h: 7, w: 5 }),
        planned({ kind: 'text', title: 'Empty note', markdown: '   ' }),
        planned({ kind: 'resources', w: 12, h: 1, resourceIds: ['r1', 'r9', 'r1'] }),
        planned({ kind: 'check', targetId: 'c1', w: 3, h: 1 }),
      ]),
      planCatalog(sources),
      [{ id: 'w3' }],
      40,
    );
    expect(board.name).toBe('Queues');
    expect(board.gaps).toEqual(['Consumer processing time is not measured.']);
    expect(board.widgets.map((widget) => widget.id)).toEqual(['w4', 'w5', 'w6', 'w7', 'w8']);
    expect(board.widgets[0]).toMatchObject({ kind: 'stat', w: 3, h: 1, key: 'js.storage_pct', aggregate: 'last', direction: 'above', warn: 75, crit: 90 });
    expect(board.widgets[1]).toMatchObject({ kind: 'metric', keys: ['consumer.ORDERS/fulfiller.backlog'] });
    expect(board.widgets[2]).toMatchObject({ kind: 'findings', resourceId: null, limit: 20, h: 3, severity: 'all' });
    expect(board.widgets[3]).toMatchObject({ kind: 'resources', resourceIds: ['r1'] });
    expect(board.widgets[4]).toMatchObject({ kind: 'check', checkId: 'c1' });
    expect(board.notes).toEqual({ w4: 'Storage fills first.' });
    expect(board.dropped).toEqual([
      { title: 'Ghost', reason: 'resource', detail: 'r9' },
      { title: 'Wrong keys', reason: 'keys', detail: 'api.nothing' },
      { title: 'Missing SLO', reason: 'target', detail: 'zzz' },
      { title: 'Empty note', reason: 'empty' },
    ]);
  });

  it('accepts keys written in brace form, with quotes or another case, and resources and targets named instead of id', () => {
    expect(expandKey(' `consumer.ORDERS/fulfiller.{backlog, ack_rate}` ')).toEqual(['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate']);
    expect(expandKey('a.{b,c}.{d}')).toEqual(['a.b.d', 'a.c.d']);
    expect(matchKeys(['API.ERROR_PCT', 'api.rate.{2xx, 4xx}'], new Set(sources.resources[1].keys))).toEqual({ found: ['api.error_pct', 'api.rate.2xx'], missing: ['api.rate.4xx'] });
    const board = planWidgets(
      plan([
        planned({ kind: 'metric', title: 'Rates', resourceId: 'r2', keys: ['api.rate.{2xx, 5xx}'] }),
        planned({ kind: 'stat', title: 'Errors', w: 3, h: 1, resourceId: 'Edge-API', keys: ['"api.error_pct"'] }),
        planned({ kind: 'slo', title: 'Availability', w: 3, h: 1, targetId: 'api availability' }),
        planned({ kind: 'resources', w: 12, h: 1, resourceIds: ['nats-prod', 'r2', 'nope'] }),
        planned({ kind: 'metric', title: 'Unknown', resourceId: 'r2', keys: ['api.rate.{4xx}', 'api.queue'] }),
      ]),
      planCatalog(sources),
      [],
      40,
    );
    expect(board.widgets).toMatchObject([
      { kind: 'metric', resourceId: 'r2', keys: ['api.rate.2xx', 'api.rate.5xx'] },
      { kind: 'stat', resourceId: 'r2', key: 'api.error_pct' },
      { kind: 'slo', sloId: 's1' },
      { kind: 'resources', resourceIds: ['r1', 'r2'] },
    ]);
    expect(board.dropped).toEqual([{ title: 'Unknown', reason: 'keys', detail: 'api.rate.4xx, api.queue' }]);
  });

  it('describes why nothing could be used', () => {
    const dropped = [
      { title: 'Lag', reason: 'keys' as const, detail: 'worker.lag' },
      { title: 'Orders', reason: 'query' as const, detail: 'relation "orders" does not exist' },
      { title: '', reason: 'keys' as const },
    ];
    expect(dropSummary(dropped)).toBe('Claude proposed 3 widgets and none could be used: 2 used metric keys the resource does not record; 1 had SQL that failed when it was tried.');
    expect(dropSummary([])).toBe('Claude proposed no widget.');
    expect(dropReport(dropped, ['No processing time.']).split('\n')).toEqual([
      'Claude proposed 3 widgets and none could be used: 2 used metric keys the resource does not record; 1 had SQL that failed when it was tried.',
      '- Lag: used metric keys the resource does not record (worker.lag)',
      '- Orders: had SQL that failed when it was tried (relation "orders" does not exist)',
      '- Untitled widget: used metric keys the resource does not record',
      '',
      'Gaps:',
      '- No processing time.',
    ]);
  });

  it('stops at the room the board has left', () => {
    const many = Array.from({ length: 5 }, () => planned({ kind: 'incidents' }));
    const board = planWidgets(plan(many), planCatalog(sources), [], 2);
    expect(board.widgets).toHaveLength(2);
    expect(board.dropped.map((item) => item.reason)).toEqual(['full', 'full', 'full']);
    expect(planWidgets(plan(Array.from({ length: 30 }, () => planned({ kind: 'incidents' }))), planCatalog(sources), [], 40).widgets).toHaveLength(16);
  });

  it('adds to a board without clashing ids, or replaces it', () => {
    const current: Widget[] = [
      { id: 'w1', kind: 'incidents', title: '', w: 6, h: 2, scope: 'active', limit: 6 },
      { id: 'w2', kind: 'text', title: '', w: 6, h: 1, markdown: 'hi' },
    ];
    const proposal: Widget[] = [{ id: 'w1', kind: 'findings', title: '', w: 6, h: 2, resourceId: null, severity: 'all', limit: 6 }];
    expect(mergePlan(current, proposal, 'append').map((widget) => widget.id)).toEqual(['w1', 'w2', 'w3']);
    expect(mergePlan(current, proposal, 'replace')).toEqual(proposal);
    const full = Array.from({ length: MAX_WIDGETS }, (_, index) => ({ ...current[1], id: `w${index + 1}` }));
    expect(mergePlan(full, proposal, 'append')).toHaveLength(MAX_WIDGETS);
  });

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
    expect(block).toContain('Cost budgets: none');
    expect(block.startsWith('<dashboard_sources>') && block.endsWith('</dashboard_sources>')).toBe(true);
  });

  it('asks for a reply every engine can parse', () => {
    const schema = JSON.parse(DASHBOARD_PLAN_JSON_SCHEMA) as { required: string[]; properties: Record<string, { items?: { required: string[]; properties: Record<string, unknown> } }> };
    expect(schema.required.sort()).toEqual(['gaps', 'name', 'summary', 'widgets']);
    const item = schema.properties.widgets.items;
    expect(item?.required.sort()).toEqual(Object.keys(item?.properties ?? {}).sort());
    for (const key of Object.keys(dashboardPlanSchema.shape.widgets.element.shape)) expect(DASHBOARD_PLAN_JSON_SHAPE).toContain(`"${key}"`);
    expect(planInstruction('new', 12, 'tr')).toContain('At most 12 widgets');
    expect(planInstruction('new', 12, 'tr')).toContain('in Turkish');
    expect(planInstruction('append', 4, 'en')).toContain('<current_board>');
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

  it('turns planned SQL into query widgets only on databases whose tables it read', () => {
    const queries: PlanQuerySource[] = [
      { id: 'db1', name: 'orders-db', dialect: 'postgres', schema: { dialect: 'postgres', databases: ['shop', 'analytics'], database: 'shop', home: 'public', truncated: false, at: 0, tables: [{ schema: 'public', name: 'orders', kind: 'table', rows: 900, columns: [{ name: 'id', type: 'bigint' }, { name: 'total', type: 'numeric' }] }] }, error: null },
      { id: 'db2', name: 'events', dialect: 'clickhouse', schema: null, error: 'connection refused' },
    ];
    const board = planWidgets(
      plan([
        planned({ kind: 'query', title: 'Orders', resourceId: 'db1', sql: ' SELECT count(*) AS orders FROM orders; ', database: ' analytics ', view: 'number', y: ['orders', 'orders'], columns: [{ key: 'orders', label: ' Orders ' }, { key: 'orders', label: 'Again' }, { key: 'x', label: ' ' }], unit: 'number', refresh: '15m', aggregate: 'sum' }),
        planned({ kind: 'query', title: 'Table', resourceId: 'db1', sql: 'SELECT * FROM orders', y: ['id'] }),
        planned({ kind: 'query', title: 'Unread', resourceId: 'db2', sql: 'SELECT 1' }),
        planned({ kind: 'query', title: 'No SQL', resourceId: 'db1', sql: '  ' }),
        planned({ kind: 'stat', title: 'Wide aggregate', resourceId: 'r1', keys: ['js.storage_pct'], aggregate: 'sum' }),
      ]),
      planCatalog(sources, queries),
      [],
      40,
    );
    expect(board.widgets.map((widget) => widget.kind)).toEqual(['query', 'query', 'stat']);
    expect(board.widgets[0]).toMatchObject({ query: 'pg.sql', params: { sql: 'SELECT count(*) AS orders FROM orders', database: 'analytics' }, view: 'number', y: ['orders'], columns: [{ key: 'orders', label: 'Orders', hidden: false }], unit: 'number', refresh: '15m', aggregate: 'sum', wrap: false });
    expect(board.widgets[1]).toMatchObject({ view: 'table', y: [], aggregate: 'first', unit: 'auto', refresh: '5m', params: { sql: 'SELECT * FROM orders' } });
    expect(board.widgets[2]).toMatchObject({ kind: 'stat', aggregate: 'last' });
    expect(board.dropped).toEqual([
      { title: 'Unread', reason: 'resource', detail: 'db2' },
      { title: 'No SQL', reason: 'empty' },
    ]);
    const block = planQueryBlock(queries);
    expect(block).toContain('- orders-db (id: db1, PostgreSQL)');
    expect(block).toContain('database: shop; other databases: analytics; names without a schema resolve in public');
    expect(block).toContain('orders ~900 rows: id bigint, total numeric');
    expect(block).toContain('its tables could not be read (connection refused); plan no query widget on it');
    expect(planQueryBlock([])).toBe('');
    expect(planInstruction('new', 8, 'en', true)).toContain('- query: the result of one read-only SQL SELECT');
    expect(planInstruction('new', 8, 'en')).toContain('- query: not available here');
  });
  it('plans a query that relates two databases and keeps it only when every source is readable', () => {
    const shop = { dialect: 'postgres' as const, databases: ['shop'], database: 'shop', home: 'public', truncated: false, at: 0, tables: [{ schema: 'public', name: 'orders', kind: 'table' as const, rows: 9, columns: [{ name: 'id', type: 'bigint' }] }] };
    const queries: PlanQuerySource[] = [
      { id: 'db1', name: 'orders-db', dialect: 'postgres', schema: shop, error: null },
      { id: 'ch1', name: 'events', dialect: 'clickhouse', schema: { ...shop, dialect: 'clickhouse' }, error: null },
      { id: 'ch2', name: 'down', dialect: 'clickhouse', schema: null, error: 'refused' },
    ];
    const board = planWidgets(
      plan([
        planned({
          kind: 'query',
          title: 'Errors per order',
          resourceId: 'db1',
          sql: 'SELECT date_trunc(\'minute\', created_at) AS at, count(*) AS orders FROM orders GROUP BY 1',
          view: 'line',
          x: 'at',
          y: ['orders', 'b.errors', 'error_rate'],
          sources: [{ resourceId: 'events', sql: 'SELECT toStartOfMinute(ts) AS minute, count() AS errors FROM events GROUP BY minute;', database: null, join: 'full', keys: [{ left: 'at', right: 'b.minute' }], bucketSec: 45 }],
          combine: 'join',
          computed: [{ key: ' error_rate ', expr: ' {b.errors} / {orders} ' }, { key: '', expr: '{orders}' }],
        }),
        planned({ kind: 'query', title: 'Half readable', resourceId: 'db1', sql: 'SELECT 1 AS n', sources: [{ resourceId: 'ch2', sql: 'SELECT 1 AS n', database: null, join: null, keys: [], bucketSec: null }] }),
      ]),
      planCatalog(sources, queries),
      [],
      40,
    );
    expect(board.widgets).toHaveLength(1);
    expect(board.widgets[0]).toMatchObject({
      alias: 'a',
      combine: 'join',
      sources: [{ alias: 'b', resourceId: 'ch1', query: 'ch.sql', params: { sql: 'SELECT toStartOfMinute(ts) AS minute, count() AS errors FROM events GROUP BY minute' }, join: { type: 'full', keys: [{ left: 'at', right: 'minute' }], bucketSec: 60, caseSensitive: false }, rename: {} }],
      computed: [{ key: 'error_rate', expr: '{b.errors} / {orders}' }],
    });
    expect(board.dropped).toEqual([{ title: 'Half readable', reason: 'resource', detail: 'ch2' }]);
    expect(planInstruction('new', 8, 'en', true)).toContain('A query widget can also read up to 4 more databases');
  });
});
