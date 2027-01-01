import { describe, expect, it } from 'vitest';
import type { DashboardSources, Widget, WidgetKind } from '@/core/dashboards/model';
import { WIDGET_KINDS, widgetSchema } from '@/core/dashboards/model';
import type { QueryTable, QueryView } from '@/core/dashboards/query';
import { QUERY_VIEWS } from '@/core/dashboards/query';
import type { ReportBlock, ReportSnapshot } from '@/core/reports/model';
import type { WidgetPayload } from '@/services/dashboards/data';
import type { WidgetSeries } from '@/services/dashboards/measures';
import type { CostsData } from '@/services/dashboards/records';
import type { WidgetData } from '@/services/dashboards/widgets';
import { reportBlock } from '@/services/reports/build';
import { reportContext } from '@/services/reports/parts';
import { renderReport } from '@/services/reports/render';
import type { Locale } from '@/shared/i18n/config';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FROM = Date.UTC(2026, 11, 21);
const TO = Date.UTC(2026, 11, 28);
const at = (day: number, hour = 0) => Date.UTC(2026, 11, day, hour);

const SOURCES: DashboardSources = {
  resources: [
    { id: 'r1', name: 'Orders API', kind: 'api' },
    { id: 'r2', name: 'Orders database', kind: 'postgres' },
  ],
  relations: [],
  slos: [],
  checks: [],
  budgets: [],
  schedules: [{ id: 'o1', name: 'Platform' }],
};

const contextOf = (locale: Locale = 'en', custom = false) => reportContext({ locale, timeZone: 'Europe/Istanbul', sources: SOURCES, from: FROM, to: TO, custom, safeErrors: false });
const make = (kind: WidgetKind, settings: Record<string, unknown> = {}): Widget => widgetSchema.parse({ id: 'w1', kind, w: 6, h: 2, ...settings });

function series(values: Record<string, number[]>, given: { before?: Record<string, number[]>; from?: number; stepMs?: number } = {}): { kind: 'series'; series: WidgetSeries } {
  const { from = FROM, stepMs = 6 * HOUR } = given;
  const points = (list: number[], start: number) => list.map((avg, index) => ({ at: start + index * stepMs, avg, min: avg - 1, max: avg + 1 }));
  const all = (source: Record<string, number[]>, start: number) => Object.fromEntries(Object.entries(source).map(([key, list]) => [key, points(list, start)]));
  return {
    kind: 'series',
    series: {
      range: '7d',
      from,
      to: TO,
      bucketSec: stepMs / 1000,
      tiers: ['1h'],
      series: all(values, from),
      ...(given.before ? { previous: { from: from - 7 * DAY, to: from, series: all(given.before, from - 7 * DAY) } } : {}),
    },
  };
}

const data = (value: WidgetData): WidgetPayload => ({ kind: 'data', data: value });
const block = (widget: Widget, payload: WidgetPayload, context = contextOf()): ReportBlock => {
  const made = reportBlock(context, widget, payload);
  if (!made) throw new Error('no block');
  return made;
};
const texts = (made: ReportBlock) => made.table?.rows.map((row) => row.map((cell) => cell.t)) ?? [];
const facts = (made: ReportBlock) => Object.fromEntries((made.facts ?? []).map((fact) => [fact.label, fact.value]));

describe('measured widgets in a report', () => {
  const chart = make('metric', { resourceId: 'r1', keys: ['api.error_pct'], compare: true, warn: 5, crit: 10 });

  it('draw the period before beside the chart and say what changed', () => {
    const made = block(chart, series({ 'api.error_pct': [2, 4, 6] }, { before: { 'api.error_pct': [1, 2, 3] } }));
    expect(made.chart).toMatchObject({ type: 'line', from: FROM, to: TO });
    const lines = made.chart?.type === 'line' ? made.chart.series : [];
    expect(lines.map((line) => line.points[0])).toEqual([
      [FROM, 2],
      [FROM, 1],
    ]);
    expect(lines[1].label).toContain('before');
    expect(texts(made)[0].at(-1)).toBe('+100%');
    expect(made.data?.columns).toHaveLength(3);
    expect(made.note).toContain('5');
  });

  it('tell how a single value moved, and where a dial stands', () => {
    const stat = block(make('stat', { resourceId: 'r1', key: 'api.error_pct', compare: true, warn: 5, crit: 10 }), series({ 'api.error_pct': [2, 6] }, { before: { 'api.error_pct': [1, 8] } }));
    expect(stat.value).toMatchObject({ text: '6%', tone: 'warn' });
    expect(stat.value?.caption).toContain('-25% against the period before');
    expect(stat.progress).toBeUndefined();
    const gauge = block(make('gauge', { resourceId: 'r1', key: 'api.error_pct', max: 20, crit: 10 }), series({ 'api.error_pct': [2, 5] }));
    expect([gauge.progress, gauge.note]).toEqual([{ ratio: 0.25, tone: 'ok' }, '0% – 20%']);
    expect(block(make('gauge', { resourceId: 'r1', key: 'api.error_pct' }), series({ 'api.error_pct': [] })).value?.text).toBe('—');
  });

  it('sum a heat map up: the busiest hour, a day profile and the full grid', () => {
    const hours = Array.from({ length: 48 }, (_, index) => (index === 30 ? 90 : 10));
    const payload = series({ 'api.request_rate': hours }, { from: at(21), stepMs: HOUR });
    const week = block(make('heatmap', { resourceId: 'r1', key: 'api.request_rate' }), payload);
    expect(facts(week).Highest).toMatch(/Tuesday 09:00$/);
    expect(week.chart?.type === 'bar' && [week.chart.categories.length, week.chart.series[0].values[9]]).toEqual([24, 50]);
    expect([week.table?.columns.length, week.table?.rows.length]).toEqual([8, 24]);
    const days = block(make('heatmap', { resourceId: 'r1', key: 'api.request_rate', layout: 'days', aggregate: 'max', days: 7 }), payload);
    expect(days.table?.rows.map((row) => row[0].v)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    expect(days.data?.columns).toHaveLength(25);
    expect(facts(days).Highest).toMatch(/Dec 22, 2026 09:00$/);
    expect(block(make('heatmap', { resourceId: 'r1', key: 'api.request_rate' }), series({})).paragraphs).toHaveLength(1);
  });

  it('list a ranking with what it leaves out', () => {
    const made = block(make('ranking', { resourceKind: 'api', key: 'api.error_pct' }), data({ kind: 'ranking', rows: [{ id: 'r1', name: 'Orders API', value: 7 }], more: 3, silent: 2 }));
    expect(texts(made)).toEqual([['Orders API', '7%']]);
    expect(made.table?.total).toBe(4);
    expect(made.note).toMatch(/\+3 more · .*2/);
    expect(made.title).toMatch(/^API · /);
  });

  it('count the interruptions of a status history', () => {
    const made = block(
      make('states'),
      data({
        kind: 'states',
        from: at(27),
        to: at(27, 6),
        bucketSec: 3_600,
        rows: [
          { id: 'r1', source: 'resource', kind: 'api', name: 'Orders API', marks: ['up', 'down', 'down', 'up', 'partial', 'up'], up: 0.6 },
          { id: 'k1', source: 'check', kind: 'http', name: 'Front page', marks: ['none', 'none', 'none', 'none', 'none', 'none'], up: null },
        ],
        more: 1,
      }),
    );
    expect(texts(made)).toEqual([
      ['Orders API', 'API', '60%', 'Up', '2', 'Dec 27, 2026, 7:00 AM'],
      ['Front page', 'Synthetic check', '—', 'No reading', '0', '—'],
    ]);
    expect(made.table?.total).toBe(3);
  });
});

describe('records in a report', () => {
  it('say who is on call and until when', () => {
    const items = [
      { id: 'o1', name: 'Platform', now: { name: 'Wizard', until: at(28, 6), override: true }, next: { name: 'Deniz', from: at(28, 6) } },
      { id: 'o2', name: 'Payments', now: null, next: null },
    ];
    const made = block(make('oncall'), data({ kind: 'oncall', items }), contextOf('en', true));
    expect(texts(made)).toEqual([
      ['Platform', 'Wizard (override)', 'Dec 28, 2026, 9:00 AM', 'Deniz', 'Dec 28, 2026, 9:00 AM'],
      ['Payments', 'Nobody', '—', '—', '—'],
    ]);
    expect(made.note).toContain('as of when the report was made');
  });

  it('list deploys with the check that followed, and everything known in the files', () => {
    const deploy = { id: 'd1', at: at(26, 9), resourceId: 'r1', resourceName: 'Orders API', source: 'github' as const, revision: 'abc1234', previousRevision: null, image: 'registry.acme.dev/orders:42', previousImage: null, version: '42', description: 'New cart', link: null, author: 'wizard' };
    const made = block(make('deploys'), data({ kind: 'deploys', items: [{ ...deploy, check: { status: 'regressed', loadChangePct: 35 } }, { ...deploy, id: 'd2', version: null, resourceName: null, check: null }] }));
    expect(texts(made)[0].slice(1)).toEqual(['Orders API', '42', 'GitHub Actions', 'wizard', 'Regressed']);
    expect(texts(made)[1].slice(1, 3)).toEqual(['Project-wide', 'abc1234']);
    expect(made.data?.columns).toHaveLength(10);
    expect(made.data?.rows[0].at(-1)?.t).toBe('+35%');
  });

  it('add the figures of the last week to pipelines only when they were read', () => {
    const run = { id: 'p1', workflow: 'release', number: 12, title: 'Ship it', branch: 'main', state: 'failure' as const, startedAt: at(27, 8), finishedAt: at(27, 9), durationMs: 90_000, deployed: false, url: null, repository: 'acme/shop' };
    const stats = { runs: 10, finished: 9, successPct: 88.9, medianMs: 60_000, deploys: 3, failedDeploys: 1, waiting: 0, active: 1 };
    const made = block(make('pipelines'), data({ kind: 'pipelines', items: [run], stats }));
    expect(facts(made)).toMatchObject({ Runs: '10', Succeeded: '89%', Deploys: '3' });
    expect(made.note).toContain('last 7 days');
    expect(texts(made)[0].slice(1, 6)).toEqual(['release', '#12', 'Ship it', 'main', 'acme/shop']);
    expect(block(make('pipelines'), data({ kind: 'pipelines', items: [run], stats: null })).facts).toBeUndefined();
  });

  it('show how a project stands on security', () => {
    const security = { kind: 'security' as const, passed: 45, failed: 5, crit: 1, warn: 3, info: 1, unread: 2, accepted: 4, checkedAt: at(27, 3), attacks: { active: 1, worst: 'CRIT' as const }, blocked: 6, trend: [{ at: at(26), failed: 7, crit: 2 }, { at: at(27), failed: 5, crit: 1 }] };
    const made = block(make('security'), data(security));
    expect(made.value).toMatchObject({ text: '90%', tone: 'crit' });
    expect(facts(made)).toMatchObject({ 'Active attacks': '1', 'Blocked addresses': '6', 'Could not be read': '2' });
    expect(made.chart).toMatchObject({ type: 'line', from: at(26), to: at(27) });
    const fresh = block(make('security', { resourceId: 'r1' }), data({ ...security, passed: 0, failed: 0, crit: 0, warn: 0, checkedAt: null, blocked: null, trend: [] }));
    expect(fresh.value).toMatchObject({ text: '—', tone: null });
    expect(fresh.chart).toBeUndefined();
    expect(facts(fresh)).not.toHaveProperty('Blocked addresses');
  });

  it('list what expires, and say when nothing does', () => {
    const items = [
      { id: 'c1', source: 'certificate' as const, kind: 'chain', name: 'shop.acme.test', resourceName: 'Orders API', expiresAt: at(20), daysLeft: -8 },
      { id: 'c2', source: 'key' as const, kind: 'api_key', name: 'Billing key', resourceName: null, expiresAt: at(31), daysLeft: 3 },
    ];
    const made = block(make('certificates'), data({ kind: 'certificates', items, total: 5, expired: 1, known: 9 }));
    expect(texts(made).map((row) => row[1])).toEqual(['Expired', '3']);
    expect([made.table?.total, made.note]).toEqual([5, '+3 more']);
    const none = { kind: 'certificates' as const, items: [], total: 0, expired: 0 };
    expect(block(make('certificates', { days: 30 }), data({ ...none, known: 4 })).paragraphs?.[0]).toContain('30');
    expect(block(make('certificates', { days: 30 }), data({ ...none, known: 0 })).paragraphs?.[0]).not.toContain('30');
  });

  it('write costs in the currency of the project, with days that no time zone moves', () => {
    const costs: CostsData = {
      kind: 'costs',
      connected: true,
      from: '2026-12-26',
      to: '2026-12-27',
      currency: 'EUR',
      total: 42.5,
      previous: 34,
      change: 0.25,
      buckets: [
        { key: '2026-12-26', label: '2026-12-26', start: '2026-12-26', end: '2026-12-26', total: 20, values: { r1: 15, __other__: 5 }, partial: false },
        { key: '2026-12-27', label: '2026-12-27', start: '2026-12-27', end: '2026-12-27', total: 22.5, values: { r1: 22.5 }, partial: true },
      ],
      series: ['r1', '__other__'],
      groups: [{ key: 'r1', label: 'Orders API', kind: 'api', total: 37.5, change: 0.5, share: 0.88 }],
      moreGroups: 2,
      month: { label: '2026-12', toDate: 400, forecast: 460 },
    };
    const made = block(make('costs'), data(costs));
    expect(made.value?.text).toBe('€42.50');
    expect(made.value?.caption).toContain('Dec 26, 2026 – Dec 27, 2026');
    expect(facts(made)).toMatchObject({ Change: '+25%', 'Period before': '€34.00', 'This month so far': '€400' });
    expect(texts(made)).toEqual([['Orders API', '€37.50', '88%', '+50%']]);
    expect(made.data?.columns.map((column) => column.label).slice(2)).toEqual(['Orders API', 'Other']);
    expect(made.data?.rows[1].map((cell) => cell.v)).toEqual(['2026-12-27', 22.5, 22.5, null]);
    expect(block(make('costs', { groupBy: 'none' }), data({ ...costs, series: ['none'], groups: [] })).table).toBeUndefined();
    expect(block(make('costs'), data({ ...costs, connected: false })).paragraphs).toHaveLength(1);
  });
});

describe('query views in a report', () => {
  const table: QueryTable = {
    columns: [{ key: 'day', unit: 'time' }, { key: 'city' }, { key: 'orders', unit: 'number' }, { key: 'share', unit: 'percent' }],
    rows: [
      { day: '2026-12-26', city: 'Izmir', orders: 4, share: 40 },
      { day: '2026-12-27', city: 'Izmir', orders: 6, share: 60 },
      { day: '2026-12-27', city: 'Ankara', orders: 5, share: 50 },
    ],
    truncated: false,
  };
  const show = (view: QueryView, settings: Record<string, unknown> = {}, rows = table.rows): ReportBlock =>
    block(make('query', { resourceId: 'r2', query: 'pg.sql', params: { sql: 'SELECT 1' }, view, ...settings }), {
      kind: 'query',
      run: { table: { ...table, rows }, ms: 3, ranAt: TO, ranOn: [], failures: [], cached: false, window: { from: FROM / 1000, to: TO / 1000 } },
    });

  it('write a column of days as days, in the files too', () => {
    const made = show('table');
    expect(made.table?.rows[0][0]).toEqual({ v: '2026-12-26', t: 'Dec 26, 2026' });
    const chart = show('line', { y: ['orders'], split: 'city' });
    expect(chart.chart?.type === 'line' && chart.chart.x.every((tick) => tick.at % DAY === 0)).toBe(true);
    expect(show('bar', { x: 'day', y: ['orders'] }).chart).toMatchObject({ categories: ['Dec 26, 2026', 'Dec 27, 2026'] });
  });

  it('turn a dial into a value with its scale', () => {
    const made = show('gauge', { y: ['share'], aggregate: 'max', warn: 55 });
    expect(made.value).toMatchObject({ text: '60%', tone: 'warn' });
    expect(made.progress?.ratio).toBe(0.6);
    expect(made.note).toContain('0% – 100%');
  });

  it('write cards as figures, a ranking and a funnel as bars with their shares', () => {
    expect(facts(show('cards', { x: 'city', y: ['orders'] }))).toEqual({ Izmir: '10', Ankara: '5' });
    const ranking = show('ranking', { x: 'city', y: ['orders'], top: 3 });
    expect(texts(ranking)).toEqual([['Izmir', '10'], ['Ankara', '5']]);
    const funnel = show('funnel', { x: 'city', y: ['orders'] });
    expect(texts(funnel)).toEqual([['Izmir', '10', '—', '—'], ['Ankara', '5', '50%', '50%']]);
    expect(funnel.table?.columns[0].label).toBe('Step');
  });

  it('write a heat map as a grid', () => {
    const made = show('heatmap', { x: 'day', y: ['orders'], split: 'city' });
    expect(made.table?.columns.map((column) => column.label)).toEqual(['city', 'Dec 26, 2026', 'Dec 27, 2026']);
    expect(texts(made)).toEqual([['Izmir', '4', '6'], ['Ankara', '—', '5']]);
  });

  it('say so when a view has nothing to draw', () => {
    for (const view of QUERY_VIEWS) {
      const made = show(view, {}, []);
      expect(made.paragraphs?.length ?? (made.value?.text === '—' ? 1 : 0), view).toBe(1);
    }
  });
});

describe('the files of a board with every kind of widget', () => {
  it('are written as PDF, workbook and tables', () => {
    const context = contextOf('tr');
    const measured = { resourceId: 'r1', key: 'api.error_pct' };
    const numbers = { 'api.error_pct': [1, 2, 3, 4] };
    const run: WidgetPayload = { kind: 'query', run: { table: { columns: [{ key: 'city' }, { key: 'orders', unit: 'number' }], rows: [{ city: 'İzmir', orders: 4 }, { city: 'Şanlıurfa', orders: 2 }], truncated: false }, ms: 1, ranAt: TO, ranOn: [], failures: [], cached: false, window: { from: 0, to: 1 } } };
    const board: [Widget, WidgetPayload][] = [
      [make('metric', { resourceId: 'r1', keys: ['api.error_pct'], compare: true }), series(numbers, { before: numbers })],
      [make('stat', measured), series(numbers)],
      [make('gauge', measured), series(numbers)],
      [make('heatmap', measured), series(numbers)],
      [make('ranking', { resourceKind: 'api', key: 'api.error_pct' }), data({ kind: 'ranking', rows: [{ id: 'r1', name: 'Sipariş API', value: 4 }], more: 0, silent: 0 })],
      [make('states'), data({ kind: 'states', from: FROM, to: TO, bucketSec: 86_400, rows: [{ id: 'r1', source: 'resource', kind: 'api', name: 'Sipariş API', marks: ['up', 'down'], up: 0.5 }], more: 0 })],
      [make('oncall'), data({ kind: 'oncall', items: [{ id: 'o1', name: 'Platform', now: { name: 'Çağrı', until: null, override: false }, next: null }] })],
      [make('pipelines'), data({ kind: 'pipelines', items: [], stats: null })],
      [make('text', { markdown: 'Not' }), { kind: 'text' }],
      ...QUERY_VIEWS.map((view): [Widget, WidgetPayload] => [make('query', { resourceId: 'r2', query: 'pg.sql', params: { sql: 'SELECT 1' }, view }), run]),
    ];
    const blocks = board.map(([widget, payload], index) => ({ ...block(widget, payload, context), id: `b${index}` }));
    const labels = ['title', 'page', 'rows', 'columns', 'generated', 'period', 'project', 'timeZone', 'range', 'link', 'empty', 'summary', 'details', 'widget', 'kind', 'value', 'field', 'note', 'description'] as const;
    const snapshot: ReportSnapshot = {
      version: 1,
      title: 'Mağaza',
      description: '',
      project: 'Acme',
      brand: 'wizmoni',
      numberLocale: 'tr-TR',
      timeZone: 'Europe/Istanbul',
      range: '7d',
      rangeLabel: 'Son 7 gün',
      from: FROM,
      to: TO,
      generatedAt: TO,
      generatedLabel: '28 Ara 2026',
      periodLabel: '21–28 Ara 2026',
      link: null,
      text: Object.fromEntries(labels.map((key) => [key, key])) as Record<(typeof labels)[number], string>,
      blocks,
    };
    expect(blocks.every((item) => !item.error)).toBe(true);
    for (const format of ['pdf', 'xlsx', 'csv'] as const) expect(renderReport(snapshot, format).body.length, format).toBeGreaterThan(1_000);
  });

  it('name every widget that could not be read, and why', () => {
    const settings: Partial<Record<WidgetKind, Record<string, unknown>>> = {
      metric: { resourceId: 'r1', keys: ['api.error_pct'] },
      stat: { resourceId: 'r1', key: 'api.error_pct' },
      gauge: { resourceId: 'r1', key: 'api.error_pct' },
      heatmap: { resourceId: 'r1', key: 'api.error_pct' },
      ranking: { resourceKind: 'api', key: 'api.error_pct' },
      slo: { sloId: 's1' },
      check: { checkId: 'k1' },
      budget: { budgetId: 'b1' },
      query: { resourceId: 'r2', query: 'pg.sql' },
    };
    for (const kind of WIDGET_KINDS.filter((item) => item !== 'text')) {
      const made = block(make(kind, settings[kind]), { kind: 'error', error: 'dashboards.widget.noAccess' });
      expect(made.title, kind).not.toMatch(/^$|dashboards\./);
      expect(made.error, kind).not.toContain('noAccess');
    }
  });
});
