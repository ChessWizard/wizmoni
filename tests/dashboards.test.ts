import { describe, expect, it } from 'vitest';
import type { Widget } from '@/core/dashboards/model';
import {
  MAX_WIDGETS,
  STARTER_KEYS,
  aggregatePoints,
  dashboardInputSchema,
  duplicateWidget,
  formatMetric,
  metricUnit,
  moveBy,
  moveWidget,
  nearestHeight,
  nearestWidth,
  nextWidgetId,
  readWidgetQuery,
  readWidgets,
  removeWidget,
  replaceWidget,
  resizeWidget,
  starterWidgets,
  statTone,
  stepHeight,
  stepWidth,
  widgetQueryOf,
  widgetQueryParams,
  widgetRefs,
  widgetSchema,
} from '@/core/dashboards/model';

const metric: Widget = { id: 'w1', kind: 'metric', title: '', w: 6, h: 2, resourceId: 'r1', keys: ['server.cpu'] };
const stat: Widget = { id: 'w2', kind: 'stat', title: 'Disk', w: 3, h: 1, resourceId: 'r2', key: 'js.storage_pct', aggregate: 'last', warn: 75, crit: 90, direction: 'above' };
const text: Widget = { id: 'w3', kind: 'text', title: '', w: 12, h: 1, markdown: '# Hi' };

describe('dashboard widgets', () => {
  it('fill defaults and reject what a board cannot hold', () => {
    const parsed = widgetSchema.parse({ id: 'a', kind: 'findings', w: 6, h: 2 });
    expect(parsed).toMatchObject({ title: '', resourceId: null, severity: 'all', limit: 6 });
    expect(widgetSchema.safeParse({ id: 'a', kind: 'metric', w: 5, h: 2, resourceId: 'r', keys: ['x'] }).error?.issues[0].message).toBe('dashboards.error.size');
    expect(widgetSchema.safeParse({ id: 'a', kind: 'metric', w: 6, h: 2, resourceId: 'r', keys: [] }).error?.issues[0].message).toBe('dashboards.error.keys');
    expect(widgetSchema.safeParse({ id: 'a', kind: 'metric', w: 6, h: 2, resourceId: 'r', keys: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(false);
    expect(widgetSchema.safeParse({ id: 'a', kind: 'stat', w: 3, h: 1, resourceId: 'r', key: 'bad key' }).error?.issues[0].message).toBe('dashboards.error.key');
    expect(widgetSchema.safeParse({ id: 'a', kind: 'stat', w: 3, h: 1, resourceId: 'r', key: 'consumer.AUDIT/audit-writer.backlog' }).success).toBe(true);
    expect(widgetSchema.safeParse({ id: 'a', kind: 'metric', w: 6, h: 2, resourceId: 'r', keys: ['redis.cmd.client|list.p99'] }).success).toBe(true);
    expect(widgetSchema.safeParse({ id: 'a', kind: 'stat', w: 3, h: 1, resourceId: 'r', key: 'a\u0007b' }).success).toBe(false);
    expect(widgetSchema.safeParse({ id: 'a b', kind: 'text', w: 6, h: 1 }).success).toBe(false);
    expect(widgetSchema.safeParse({ id: 'a', kind: 'chart', w: 6, h: 1 }).success).toBe(false);
  });

  it('validate a whole dashboard: name, size, unique ids and the range', () => {
    const ok = dashboardInputSchema.parse({ name: '  Orders  ', description: '', widgets: [metric, stat] });
    expect(ok).toMatchObject({ name: 'Orders', description: null, range: '6h' });
    expect(dashboardInputSchema.safeParse({ name: '', widgets: [] }).error?.issues[0].message).toBe('dashboards.error.name');
    expect(dashboardInputSchema.safeParse({ name: 'x', widgets: [metric, metric] }).error?.issues[0].message).toBe('dashboards.error.duplicate');
    const many = Array.from({ length: MAX_WIDGETS + 1 }, (_, index) => ({ ...text, id: `t${index}` }));
    expect(dashboardInputSchema.safeParse({ name: 'x', widgets: many }).error?.issues[0].message).toBe('dashboards.error.tooMany');
    expect(dashboardInputSchema.safeParse({ name: 'x', range: '90d', widgets: [] }).success).toBe(false);
  });

  it('read stored widgets leniently: skip broken ones and repeated ids', () => {
    expect(readWidgets(null)).toEqual([]);
    const read = readWidgets([metric, { id: 'bad', kind: 'metric' }, { ...stat, id: 'w1' }, text]);
    expect(read.map((widget) => widget.id)).toEqual(['w1', 'w3']);
  });

  it('move, resize, duplicate, replace and remove without touching the rest', () => {
    const list = [metric, stat, text];
    expect(moveWidget(list, 0, 2).map((widget) => widget.id)).toEqual(['w2', 'w3', 'w1']);
    expect(moveWidget(list, 2, -5).map((widget) => widget.id)).toEqual(['w3', 'w1', 'w2']);
    expect(moveWidget(list, 1, 1)).toBe(list);
    expect(moveBy(list, 'w3', -1).map((widget) => widget.id)).toEqual(['w1', 'w3', 'w2']);
    expect(moveBy(list, 'nope', 1)).toBe(list);
    const resized = resizeWidget(list, 'w2', 6, 2);
    expect(resized[1]).toMatchObject({ w: 6, h: 2 });
    expect(resized[0]).toBe(list[0]);
    const copied = duplicateWidget(list, 'w1');
    expect(copied.map((widget) => widget.id)).toEqual(['w1', 'w4', 'w2', 'w3']);
    expect(copied[1]).toMatchObject({ kind: 'metric', keys: ['server.cpu'] });
    expect(replaceWidget(list, { ...text, markdown: 'new' })[2]).toMatchObject({ markdown: 'new' });
    expect(replaceWidget(list, { ...text, id: 'w9' }).map((widget) => widget.id)).toEqual(['w1', 'w2', 'w3', 'w9']);
    expect(removeWidget(list, 'w2').map((widget) => widget.id)).toEqual(['w1', 'w3']);
    const full = Array.from({ length: MAX_WIDGETS }, (_, index) => ({ ...text, id: `w${index + 1}` }));
    expect(duplicateWidget(full, 'w1')).toBe(full);
    expect(replaceWidget(full, { ...text, id: 'w99' })).toBe(full);
  });

  it('snap sizes to the supported widths and heights', () => {
    expect(nextWidgetId([{ id: 'w2' }, { id: 'x7' }, { id: 'w10' }])).toBe('w11');
    expect(nextWidgetId([])).toBe('w1');
    expect(stepWidth(6, 1)).toBe(8);
    expect(stepWidth(12, 1)).toBe(12);
    expect(stepWidth(3, -1)).toBe(3);
    expect(stepHeight(2, -1)).toBe(1);
    expect(nearestWidth(5.2)).toBe(6);
    expect(nearestWidth(10.4)).toBe(12);
    expect(nearestWidth(0)).toBe(3);
    expect(nearestHeight(2.4)).toBe(2);
    expect(nearestHeight(9)).toBe(3);
  });

  it('build a starter board from the first four standalone resources', () => {
    const widgets = starterWidgets([
      { id: 'b', kind: 'redis', name: 'cache' },
      { id: 'a', kind: 'nats', name: 'bus' },
      { id: 'm', kind: 'nats', name: 'bus-2', clusterId: 'c' },
      { id: 'e', kind: 'endpoint', name: 'site' },
    ]);
    expect(widgets.slice(0, 3).map((widget) => widget.kind)).toEqual(['resources', 'findings', 'incidents']);
    expect(widgets.filter((widget) => widget.kind === 'stat').map((widget) => (widget as { resourceId: string }).resourceId)).toEqual(['a', 'b']);
    expect(widgets.filter((widget) => widget.kind === 'metric').map((widget) => (widget as { resourceId: string }).resourceId)).toEqual(['a', 'b', 'e']);
    expect(new Set(widgets.map((widget) => widget.id)).size).toBe(widgets.length);
    expect(dashboardInputSchema.safeParse({ name: 'Starter', widgets }).success).toBe(true);
    for (const keys of Object.values(STARTER_KEYS)) expect(keys.length).toBeGreaterThan(0);
  });

  it('pick a unit for each metric key and format it per locale', () => {
    expect(metricUnit('js.storage_pct')).toBe('pct');
    expect(metricUnit('server.cpu')).toBe('pct');
    expect(metricUnit('server.up')).toBe('ratio');
    expect(metricUnit('server.mem')).toBe('bytes');
    expect(metricUnit('total.in_bytes_rate')).toBe('bytesRate');
    expect(metricUnit('endpoint.latency_ms')).toBe('ms');
    expect(metricUnit('ch.replica_delay')).toBe('sec');
    expect(metricUnit('pg.tps')).toBe('rate');
    expect(metricUnit('worker.backlog')).toBe('count');
    expect(formatMetric(42.5, 'pct', 'en-US')).toBe('42.5%');
    expect(formatMetric(42.5, 'pct', 'tr-TR')).toBe('%42,5');
    expect(formatMetric(3.25, 'ms', 'en-US')).toBe('3.3 ms');
    expect(formatMetric(null, 'count', 'en-US')).toBe('—');
    expect(formatMetric(Number.NaN, 'rate', 'en-US')).toBe('—');
  });

  it('reduce points and colour single values by thresholds', () => {
    const points = [
      { avg: 10, min: 5, max: 20 },
      { avg: 30, min: 25, max: 50 },
      { avg: Number.NaN, min: Number.NaN, max: Number.NaN },
    ];
    expect(aggregatePoints(points, 'last')).toBe(30);
    expect(aggregatePoints(points, 'avg')).toBe(20);
    expect(aggregatePoints(points, 'min')).toBe(5);
    expect(aggregatePoints(points, 'max')).toBe(50);
    expect(aggregatePoints([], 'avg')).toBeNull();
    expect(statTone(95, 75, 90, 'above')).toBe('crit');
    expect(statTone(80, 75, 90, 'above')).toBe('warn');
    expect(statTone(10, 75, 90, 'above')).toBe('ok');
    expect(statTone(0.95, 0.99, 0.9, 'below')).toBe('warn');
    expect(statTone(0.85, 0.99, 0.9, 'below')).toBe('crit');
    expect(statTone(5, null, null, 'above')).toBeNull();
    expect(statTone(null, 1, 2, 'above')).toBeNull();
  });

  it('round-trip the data queries of server-backed widgets through the URL', () => {
    const widgets: Widget[] = [
      { id: 'a', kind: 'findings', title: '', w: 6, h: 2, resourceId: 'r1', severity: 'CRIT', limit: 8 },
      { id: 'b', kind: 'incidents', title: '', w: 6, h: 2, scope: 'recent', limit: 5 },
      { id: 'c', kind: 'slo', title: '', w: 4, h: 1, sloId: 's1' },
      { id: 'd', kind: 'check', title: '', w: 4, h: 1, checkId: 'k1' },
      { id: 'e', kind: 'resources', title: '', w: 12, h: 1, resourceIds: ['r1', 'r2'] },
      { id: 'f', kind: 'budget', title: '', w: 4, h: 1, budgetId: 'b1' },
    ];
    for (const widget of widgets) {
      const query = widgetQueryOf(widget);
      expect(query).not.toBeNull();
      expect(readWidgetQuery(widgetQueryParams(query!))).toEqual(query);
    }
    expect(widgetQueryOf(metric)).toBeNull();
    expect(readWidgetQuery(new URLSearchParams('kind=findings&limit=500&severity=nope'))).toEqual({ kind: 'findings', resourceId: null, severity: 'all', limit: 6 });
    expect(readWidgetQuery(new URLSearchParams('kind=slo'))).toBeNull();
    expect(readWidgetQuery(new URLSearchParams('kind=users'))).toBeNull();
    expect(widgetRefs([metric, stat, ...widgets])).toEqual({ resources: ['r1', 'r2'], slos: ['s1'], checks: ['k1'], budgets: ['b1'] });
  });
});
