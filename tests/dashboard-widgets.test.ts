import { describe, expect, it } from 'vitest';
import type { Access, Claims } from '@/core/auth/claims';
import { DEFAULT_CLAIMS, FULL_CLAIMS } from '@/core/auth/claims';
import { blankWidget, forResource, starterKeys, starterValue } from '@/core/dashboards/blank';
import type { DashboardSources, Widget, WidgetKind } from '@/core/dashboards/model';
import {
  DEFAULT_SIZE,
  LIST_MAX,
  STARTER_KEYS,
  WIDGET_GROUPS,
  WIDGET_KINDS,
  comparesPeriods,
  needsAccess,
  readWidgetQuery,
  seriesRequestOf,
  widgetAllowed,
  widgetKeys,
  widgetQueryOf,
  widgetQueryParams,
  widgetRefs,
  widgetSchema,
} from '@/core/dashboards/model';
import { RESOURCE_KINDS } from '@/core/resources/kinds';
import type { Locale } from '@/shared/i18n/config';
import { widgetTitle } from '@/shared/i18n/dashboard-text';

const SOURCES: DashboardSources = {
  resources: [
    { id: 'r1', name: 'Orders API', kind: 'api' },
    { id: 'r2', name: 'Orders database', kind: 'postgres' },
    { id: 'r3', name: 'Shop API', kind: 'api' },
  ],
  relations: [],
  slos: [{ id: 's1', name: 'Checkout works' }],
  checks: [{ id: 'k1', name: 'Shop front page' }],
  budgets: [{ id: 'b1', name: 'Cloud budget' }],
  schedules: [
    { id: 'o1', name: 'Platform' },
    { id: 'o2', name: 'Payments' },
  ],
};
const NOTHING: DashboardSources = { resources: [], relations: [], slos: [], checks: [], budgets: [], schedules: [] };

const make = (kind: WidgetKind, settings: Record<string, unknown> = {}): Widget => widgetSchema.parse({ id: 'w1', kind, w: 6, h: 2, ...settings });
const measured = { resourceId: 'r1', key: 'api.error_pct' };

const EXAMPLES: Record<WidgetKind, Widget> = {
  metric: make('metric', { resourceId: 'r1', keys: ['api.error_pct'] }),
  stat: make('stat', measured),
  gauge: make('gauge', measured),
  ranking: make('ranking', { resourceKind: 'api', key: 'api.error_pct', resourceIds: ['r1', 'r3'], aggregate: 'max', order: 'asc', limit: 5 }),
  heatmap: make('heatmap', { ...measured, days: 90, layout: 'days' }),
  resources: make('resources', { resourceIds: ['r1'] }),
  states: make('states', { scope: 'chosen', resourceIds: ['r2'], checkIds: ['k1'] }),
  check: make('check', { checkId: 'k1' }),
  slo: make('slo', { sloId: 's1' }),
  findings: make('findings', { severity: 'CRIT' }),
  incidents: make('incidents', { scope: 'recent' }),
  oncall: make('oncall', { scheduleIds: ['o1'] }),
  deploys: make('deploys', { resourceId: 'r3', limit: 4 }),
  pipelines: make('pipelines', { filter: 'failed', paging: true }),
  security: make('security', { resourceId: 'r1' }),
  certificates: make('certificates', { days: null }),
  costs: make('costs', { period: 'mtd', groupBy: 'service', metric: 'gross' }),
  budget: make('budget', { budgetId: 'b1' }),
  query: make('query', { resourceId: 'r2', query: 'pg.sql', params: { sql: 'SELECT 1' } }),
  text: make('text', { markdown: 'Hello' }),
};

describe('the kinds of widgets', () => {
  it('stand in exactly one group and all have a size of their own', () => {
    expect(WIDGET_KINDS).toHaveLength(20);
    expect(new Set(WIDGET_KINDS).size).toBe(20);
    expect(Object.keys(DEFAULT_SIZE).sort()).toEqual([...WIDGET_KINDS].sort());
    expect(Object.values(WIDGET_GROUPS).flat()).toEqual([...WIDGET_KINDS]);
  });

  it('read what they need: a series, a list of their own, a query or nothing', () => {
    expect(seriesRequestOf(EXAMPLES.gauge)).toEqual({ resourceId: 'r1', keys: ['api.error_pct'], compare: false, days: null });
    expect(seriesRequestOf(EXAMPLES.heatmap)).toEqual({ resourceId: 'r1', keys: ['api.error_pct'], compare: false, days: 90 });
    expect(seriesRequestOf(make('stat', { ...measured, compare: true }))?.compare).toBe(true);
    for (const kind of WIDGET_KINDS) {
      const ways = [seriesRequestOf(EXAMPLES[kind]) !== null, widgetQueryOf(EXAMPLES[kind]) !== null].filter(Boolean).length;
      expect(ways, kind).toBe(kind === 'query' || kind === 'text' ? 0 : 1);
    }
  });

  it('draw the period before only where two lines can be told apart', () => {
    const metric = (style: string) => make('metric', { resourceId: 'r1', keys: ['api.error_pct'], style, compare: true }) as Extract<Widget, { kind: 'metric' }>;
    expect(['area', 'line', 'stacked', 'bars'].map((style) => comparesPeriods(metric(style)))).toEqual([true, true, false, false]);
    expect(seriesRequestOf(metric('stacked'))?.compare).toBe(false);
  });

  it('send their settings through the address and get them back', () => {
    for (const kind of WIDGET_KINDS) {
      const query = widgetQueryOf(EXAMPLES[kind]);
      if (query) expect(readWidgetQuery(new URLSearchParams(widgetQueryParams(query).toString())), kind).toEqual(query);
    }
    expect(widgetQueryOf(EXAMPLES.deploys)).toEqual({ kind: 'deploys', resourceId: 'r3', limit: 4, search: false, paging: false });
  });

  it('fall back to a plain list for a broken address and refuse one that cannot be read', () => {
    expect(readWidgetQuery(new URLSearchParams({ kind: 'deploys', settings: '{broken' }))).toEqual({ kind: 'deploys', resourceId: null, limit: 6, search: false, paging: false });
    expect(readWidgetQuery(new URLSearchParams({ kind: 'deploys', settings: JSON.stringify({ limit: LIST_MAX + 1 }) }))).toBeNull();
    expect(readWidgetQuery(new URLSearchParams({ kind: 'costs', settings: JSON.stringify({ kind: 'oncall', groupBy: 'service' }) }))).toMatchObject({ kind: 'costs', groupBy: 'service' });
    expect(readWidgetQuery(new URLSearchParams({ kind: 'ranking' }))).toBeNull();
    expect(readWidgetQuery(new URLSearchParams({ kind: 'text' }))).toBeNull();
  });

  it('name everything a board points at', () => {
    expect(widgetRefs(Object.values(EXAMPLES))).toEqual({ resources: ['r1', 'r3', 'r2'], slos: ['s1'], checks: ['k1'], budgets: ['b1'], schedules: ['o1'] });
    expect(widgetRefs([make('states', { scope: 'all', resourceIds: ['r9'], checkIds: ['k9'] })])).toEqual({ resources: [], slos: [], checks: [], budgets: [], schedules: [] });
    expect(widgetKeys(EXAMPLES.metric)).toEqual(['api.error_pct']);
    expect(widgetKeys(EXAMPLES.ranking)).toEqual(['api.error_pct']);
    expect(widgetKeys(EXAMPLES.costs)).toEqual([]);
  });

  it('refuse settings outside what they offer', () => {
    const wrong: [WidgetKind, Record<string, unknown>][] = [
      ['heatmap', { ...measured, days: 30 }],
      ['certificates', { days: 45 }],
      ['ranking', { resourceKind: 'spaceship', key: 'api.error_pct' }],
      ['ranking', { resourceKind: 'api', key: 'api.error_pct', limit: 51 }],
      ['states', { resourceIds: Array.from({ length: 51 }, (_, index) => `r${index}`) }],
      ['metric', { resourceId: 'r1', keys: ['api.error_pct'], style: 'pie' }],
      ['costs', { period: 'custom' }],
    ];
    for (const [kind, settings] of wrong) expect(widgetSchema.safeParse({ id: 'w1', kind, w: 6, h: 2, ...settings }).success, `${kind} ${JSON.stringify(settings)}`).toBe(false);
  });
});

describe('who may see which widget', () => {
  const access = (claims: Claims): Access => ({ role: 'VIEWER', claims });

  it('follows the rights for the area the widget reads', () => {
    const without = (change: Partial<Claims>) => WIDGET_KINDS.filter((kind) => !widgetAllowed(access({ ...FULL_CLAIMS, ...change }), kind));
    expect(without({})).toEqual([]);
    expect(without({ costs: 'none' })).toEqual(['costs']);
    expect(without({ security: 'none' })).toEqual(['security', 'certificates']);
    expect(without({ resources: 'none' })).toEqual(['metric', 'stat', 'gauge', 'ranking', 'heatmap']);
    expect(without({ delivery: 'none' })).toEqual(['pipelines']);
    expect(without({ 'reliability.deploys': 'off' })).toEqual(['deploys']);
    expect(without({ 'incidents.oncall': 'off' })).toEqual(['oncall']);
    expect(WIDGET_KINDS.filter((kind) => widgetAllowed(access(DEFAULT_CLAIMS.VIEWER), kind))).toContain('metric');
  });

  it('asks on a shared board for the rights of whoever shared it, except for the metrics it always showed', () => {
    expect(WIDGET_KINDS.filter(needsAccess)).toEqual(['oncall', 'deploys', 'pipelines', 'security', 'certificates', 'costs']);
  });
});

describe('a new widget', () => {
  it('is ready to save as it opens', () => {
    for (const kind of WIDGET_KINDS) {
      const blank = blankWidget(kind, 'w7', SOURCES);
      expect(blank, kind).toMatchObject({ id: 'w7', kind, title: '', ...DEFAULT_SIZE[kind] });
      const parsed = widgetSchema.safeParse(blank);
      expect(parsed.success ? parsed.data : parsed.error, kind).toEqual(blank);
    }
  });

  it('starts with a metric every kind of resource has', () => {
    for (const kind of RESOURCE_KINDS) {
      const about = { ...NOTHING, resources: [{ id: 'r9', name: 'Nine', kind }] };
      expect(blankWidget('metric', 'w1', about), kind).toMatchObject({ resourceId: 'r9', keys: STARTER_KEYS[kind] });
      expect(blankWidget('heatmap', 'w1', about), kind).toMatchObject({ key: STARTER_KEYS[kind][0] });
      for (const single of ['stat', 'gauge', 'ranking'] as const) expect(widgetSchema.safeParse(blankWidget(single, 'w1', about)).success, `${single} of ${kind}`).toBe(true);
    }
    expect(blankWidget('stat', 'w1', SOURCES)).toMatchObject({ key: 'api.error_pct', warn: 1, crit: 5 });
    expect(starterValue('stack')).toEqual({ key: 'stack.up', warn: null, crit: null, direction: 'above' });
  });

  it('keeps its metric when it turns to a resource of the same kind', () => {
    expect(forResource(SOURCES, 'r1', 'r3', starterValue)).toEqual({ resourceId: 'r3' });
    expect(forResource(SOURCES, 'r1', 'r2', starterValue)).toEqual({ resourceId: 'r2', key: 'pg.connections_pct', warn: 75, crit: 90, direction: 'above' });
    expect(forResource(SOURCES, 'gone', 'r1', (kind) => ({ keys: starterKeys(kind) }))).toEqual({ resourceId: 'r1', keys: ['api.request_rate'] });
    expect(forResource(SOURCES, 'r1', '', (kind) => ({ keys: starterKeys(kind) }))).toEqual({ resourceId: '', keys: [] });
  });

  it('starts with what the project has most of', () => {
    expect(blankWidget('ranking', 'w1', SOURCES)).toMatchObject({ resourceKind: 'api', key: 'api.error_pct' });
    expect(blankWidget('query', 'w1', SOURCES)).toMatchObject({ resourceId: 'r2', query: 'pg.sql', view: 'table' });
    expect(blankWidget('slo', 'w1', SOURCES)).toMatchObject({ sloId: 's1' });
  });

  it('can be drawn in a project without anything yet, but not be saved', () => {
    for (const kind of WIDGET_KINDS) expect(() => blankWidget(kind, 'w1', NOTHING), kind).not.toThrow();
    for (const kind of ['metric', 'stat', 'slo', 'check', 'budget', 'query'] as const) expect(widgetSchema.safeParse(blankWidget(kind, 'w1', NOTHING)).success, kind).toBe(false);
  });
});

describe('the title a widget gives itself', () => {
  const titles = (locale: Locale) => Object.fromEntries(WIDGET_KINDS.map((kind) => [kind, widgetTitle(locale, EXAMPLES[kind], SOURCES)]));

  it('names what it shows in both languages', () => {
    expect(titles('en')).toMatchObject({
      ranking: expect.stringMatching(/^API · /),
      heatmap: expect.stringMatching(/^Orders API · /),
      states: 'Status history',
      oncall: 'Platform',
      deploys: 'Deploys · Shop API',
      pipelines: 'Pipelines · Failed',
      security: 'Security · Orders API',
      certificates: 'Certificates and keys',
      costs: 'Costs · by service',
      slo: 'Checkout works',
      check: 'Shop front page',
      budget: 'Cloud budget',
      text: 'Note',
    });
    expect(titles('tr')).toMatchObject({ deploys: "Deploy'lar · Shop API", pipelines: "Pipeline'lar · Başarısız", costs: 'Maliyetler · servise göre', states: 'Durum geçmişi' });
    expect(titles('en').gauge).toBe(titles('en').stat);
  });

  it('keeps to the kind when there is nothing to name, and to the chosen words when there are any', () => {
    expect(widgetTitle('en', make('oncall', { scheduleIds: ['o1', 'o2'] }), SOURCES)).toBe('On call');
    expect(widgetTitle('en', make('oncall', { scheduleIds: ['gone'] }), SOURCES)).toBe('On call');
    expect(widgetTitle('en', make('costs', { groupBy: 'none' }), SOURCES)).toBe('Costs');
    expect(widgetTitle('en', make('pipelines'), SOURCES)).toBe('Pipelines');
    expect(widgetTitle('en', make('deploys', { resourceId: 'gone' }), SOURCES)).toBe('Deploys');
    expect(widgetTitle('en', make('security', { title: 'How safe are we?' }), SOURCES)).toBe('How safe are we?');
  });
});
