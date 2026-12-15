import { describe, expect, it } from 'vitest';
import { readWidgets, widgetRefs, widgetSchema } from '@/core/dashboards/model';
import type { QueryTable } from '@/core/dashboards/query';
import { MAX_SLICES, OTHER, aggregateOf, arrangeColumns, barData, columnLabel, columnSettingsFor, fillWindow, lineSeries, moveColumn, numberOf, pieData, prettyValue, queryWindow, resolveMapping, tableOf, timeOf, usesWindow, visibleColumns } from '@/core/dashboards/query';

const TABLE: QueryTable = {
  columns: [{ key: 'minute', unit: 'time' }, { key: 'status' }, { key: 'count', unit: 'number' }, { key: 'p95', unit: 'ms' }],
  rows: [
    { minute: '2026-12-15 10:01:00', status: 'ok', count: '10', p95: 120 },
    { minute: '2026-12-15 10:00:00', status: 'ok', count: '7', p95: 80 },
    { minute: '2026-12-15 10:00:00', status: 'failed', count: '2', p95: 300 },
    { minute: '2026-12-15 10:01:00', status: 'failed', count: null, p95: 310 },
  ],
  truncated: false,
};

describe('dashboard query results', () => {
  it('fills the time range variables with minute-aligned Unix seconds', () => {
    const window = queryWindow(3_600, Date.UTC(2026, 11, 15, 10, 30, 42));
    expect(window).toEqual({ from: Date.UTC(2026, 11, 15, 9, 30) / 1000, to: Date.UTC(2026, 11, 15, 10, 30) / 1000 });
    const params = { sql: 'SELECT * FROM t WHERE at >= to_timestamp({{from}}) AND at < to_timestamp({{ to }})', limit: '500' };
    expect(usesWindow(params)).toBe(true);
    expect(usesWindow({ sql: 'SELECT 1' })).toBe(false);
    expect(fillWindow(params, window)).toEqual({ sql: `SELECT * FROM t WHERE at >= to_timestamp(${window.from}) AND at < to_timestamp(${window.to})`, limit: '500' });
  });

  it('reads numbers and times as the databases write them', () => {
    expect(numberOf('12345678901234')).toBe(12345678901234);
    expect(numberOf(' -1.5e3 ')).toBe(-1500);
    expect(numberOf('12 apples')).toBeNull();
    expect(numberOf(true)).toBeNull();
    expect(timeOf('2026-12-15 10:00:00')).toBe(Date.UTC(2026, 11, 15, 10));
    expect(timeOf('2026-12-15T10:00:00.000Z')).toBe(Date.UTC(2026, 11, 15, 10));
    expect(timeOf('2026-12-15 13:00:00+03')).toBe(Date.UTC(2026, 11, 15, 10));
    expect(timeOf('2026-12-15')).toBe(Date.UTC(2026, 11, 15));
    expect(timeOf(1_797_336_000)).toBe(1_797_336_000_000);
    expect(timeOf(42)).toBeNull();
    expect(timeOf('soon')).toBeNull();
  });

  it('turns documents and messages into rows and columns', () => {
    const doc = tableOf({ type: 'json', value: { server: { name: 'n1', connections: 4 }, up: true, routes: [1, 2] } });
    expect(doc.rows).toEqual([{ 'server.name': 'n1', 'server.connections': 4, up: true, routes: [1, 2] }]);
    expect(doc.columns).toContainEqual({ key: 'server.connections', unit: 'number' });
    const list = tableOf({ type: 'json', value: [{ name: 'A', msgs: 1 }, { name: 'B', msgs: 2, extra: 'x' }] });
    expect(list.columns.map((column) => column.key)).toEqual(['name', 'msgs', 'extra']);
    const messages = tableOf({ type: 'messages', stream: 'S', messages: [{ seq: 1, subject: 'a', time: '2026-12-15T10:00:00Z', size: 9, headers: {}, preview: '{}', encoding: 'json' }], firstSeq: 1, lastSeq: 1, olderSeq: null, newerSeq: null });
    expect(messages.rows).toEqual([{ seq: 1, subject: 'a', time: '2026-12-15T10:00:00Z', size: 9, preview: '{}' }]);
  });

  it('picks sensible columns for each view and drops ones the result no longer has', () => {
    expect(resolveMapping(TABLE, 'line', { x: null, y: [], split: null })).toEqual({ x: 'minute', y: ['count', 'p95'], split: null });
    expect(resolveMapping(TABLE, 'line', { x: 'minute', y: ['count', 'gone'], split: 'status' })).toEqual({ x: 'minute', y: ['count'], split: 'status' });
    expect(resolveMapping(TABLE, 'bar', { x: null, y: [], split: null })).toEqual({ x: 'minute', y: ['count', 'p95'], split: null });
    expect(resolveMapping(TABLE, 'pie', { x: 'status', y: [], split: 'minute' })).toEqual({ x: 'status', y: ['count'], split: null });
    expect(resolveMapping(TABLE, 'number', { x: null, y: ['p95'], split: null })).toEqual({ x: null, y: ['p95'], split: null });
    expect(resolveMapping(TABLE, 'table', { x: null, y: ['status', 'gone'], split: null })).toEqual({ x: null, y: ['status'], split: null });
  });

  it('charts a key and value list whose values are mostly numbers, skipping the rest', () => {
    const stats: QueryTable = { columns: [{ key: 'key', unit: 'code' }, { key: 'value', unit: 'code' }], rows: [{ key: 'dataset.bytes', value: '164632' }, { key: 'overhead.total', value: '982272' }, { key: 'db.0', value: '{"keys":2}' }, { key: 'clients.normal', value: '0' }, { key: 'peak.allocated', value: '1148768' }], truncated: false };
    const mapping = resolveMapping(stats, 'pie', { x: null, y: [], split: null });
    expect(mapping).toEqual({ x: 'key', y: ['value'], split: null });
    expect(pieData(stats, mapping).map((slice) => slice.label)).toEqual(['peak.allocated', 'overhead.total', 'dataset.bytes']);
    expect(resolveMapping({ ...stats, rows: [...stats.rows, { key: 'mode', value: 'standalone' }, { key: 'os', value: 'Linux' }] }, 'pie', { x: null, y: [], split: null }).y).toEqual([]);
  });

  it('draws one series per column, or one per value of the split column, in time order', () => {
    const plain = lineSeries(TABLE, { x: 'minute', y: ['p95'], split: null });
    expect(plain).toEqual([{ label: 'p95', points: [{ at: Date.UTC(2026, 11, 15, 10), value: 80 }, { at: Date.UTC(2026, 11, 15, 10), value: 300 }, { at: Date.UTC(2026, 11, 15, 10, 1), value: 120 }, { at: Date.UTC(2026, 11, 15, 10, 1), value: 310 }] }]);
    const split = lineSeries(TABLE, { x: 'minute', y: ['count'], split: 'status' });
    expect(split.map((series) => [series.label, series.points.map((point) => point.value)])).toEqual([
      ['ok', [7, 10]],
      ['failed', [2]],
    ]);
  });

  it('adds up bars by category and folds small split values into Other', () => {
    const bars = barData(TABLE, { x: 'status', y: ['count'], split: null });
    expect(bars.series).toEqual(['count']);
    expect(bars.categories).toEqual([
      { label: 'ok', values: { count: 17 }, total: 17 },
      { label: 'failed', values: { count: 2 }, total: 2 },
    ]);
    const wide: QueryTable = { columns: [{ key: 'day' }, { key: 'kind' }, { key: 'n', unit: 'number' }], rows: Array.from({ length: 10 }, (_, index) => ({ day: 'mon', kind: `k${index}`, n: 10 - index })), truncated: false };
    const folded = barData(wide, { x: 'day', y: ['n'], split: 'kind' });
    expect(folded.series).toHaveLength(8);
    expect(folded.series.at(-1)).toBe(OTHER);
    expect(folded.categories[0].values[OTHER]).toBe(3 + 2 + 1);
    expect(folded.categories[0].total).toBe(55);
  });

  it('keeps the largest slices and adds up the rest, skipping zero and negative values', () => {
    const table: QueryTable = { columns: [{ key: 'name' }, { key: 'v', unit: 'number' }], rows: [...Array.from({ length: 12 }, (_, index) => ({ name: `s${index}`, v: 12 - index })), { name: 'neg', v: -5 }, { name: 'zero', v: 0 }], truncated: false };
    const slices = pieData(table, { x: 'name', y: ['v'], split: null });
    expect(slices).toHaveLength(MAX_SLICES);
    expect(slices[0]).toEqual({ label: 's0', value: 12 });
    expect(slices.at(-1)).toEqual({ label: OTHER, value: 5 + 4 + 3 + 2 + 1 });
  });

  it('turns a column into one number', () => {
    expect(aggregateOf(TABLE, 'count', 'first')).toBe(10);
    expect(aggregateOf(TABLE, 'count', 'last')).toBe(2);
    expect(aggregateOf(TABLE, 'count', 'sum')).toBe(19);
    expect(aggregateOf(TABLE, 'p95', 'avg')).toBe(202.5);
    expect(aggregateOf(TABLE, 'p95', 'min')).toBe(80);
    expect(aggregateOf(TABLE, 'p95', 'max')).toBe(310);
    expect(aggregateOf(TABLE, undefined, 'count')).toBe(4);
    expect(aggregateOf(TABLE, 'status', 'sum')).toBeNull();
  });

  it('stores a query widget with its defaults and counts its resource', () => {
    const parsed = widgetSchema.parse({ id: 'w1', kind: 'query', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'SELECT 1' } });
    expect(parsed).toMatchObject({ view: 'table', refresh: '5m', member: null, x: null, y: [], split: null, aggregate: 'first', unit: 'auto', direction: 'above' });
    expect(widgetSchema.safeParse({ id: 'w1', kind: 'query', w: 6, h: 2, resourceId: 'r1', query: '' }).success).toBe(false);
    expect(widgetSchema.safeParse({ id: 'w1', kind: 'query', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'x'.repeat(20_001) } }).success).toBe(false);
    expect(readWidgets([parsed, { ...parsed, id: 'w2', view: 'radar' }])).toHaveLength(1);
    expect(widgetRefs([parsed]).resources).toEqual(['r1']);
  });
});

describe('query column settings', () => {
  const table: QueryTable = {
    columns: [{ key: 'id', unit: 'number' }, { key: 'name' }, { key: 'payload' }, { key: 'created_at', unit: 'time' }],
    rows: [{ id: 1, name: 'a', payload: '{"k":[1,2]}', created_at: '2026-12-15T10:00:00Z' }],
    truncated: false,
  };

  it('orders, renames and hides columns, keeping new ones at the end', () => {
    const settings = [
      { key: 'name', label: 'Customer', hidden: false },
      { key: 'gone', label: 'Old', hidden: false },
      { key: 'id', label: '  ', hidden: true },
    ];
    expect(arrangeColumns(table, settings).map((column) => [column.key, column.label, column.hidden])).toEqual([
      ['name', 'Customer', false],
      ['id', 'id', true],
      ['payload', 'payload', false],
      ['created_at', 'created_at', false],
    ]);
    expect(visibleColumns(table, settings).map((column) => column.key)).toEqual(['name', 'payload', 'created_at']);
    expect(columnLabel('name', settings)).toBe('Customer');
    expect(columnLabel('id', settings)).toBe('id');
  });

  it('reads the older column choice when there are no settings', () => {
    expect(visibleColumns(table, [], ['created_at', 'id']).map((column) => column.key)).toEqual(['id', 'created_at']);
    expect(visibleColumns(table, []).map((column) => column.key)).toEqual(['id', 'name', 'payload', 'created_at']);
    expect(columnSettingsFor(table, [], ['id'])).toEqual([
      { key: 'id', label: '', hidden: false },
      { key: 'name', label: '', hidden: true },
      { key: 'payload', label: '', hidden: true },
      { key: 'created_at', label: '', hidden: true },
    ]);
  });

  it('moves a column within bounds', () => {
    const settings = columnSettingsFor(table, []);
    expect(moveColumn(settings, 'created_at', 0).map((item) => item.key)).toEqual(['created_at', 'id', 'name', 'payload']);
    expect(moveColumn(settings, 'id', 99).map((item) => item.key)).toEqual(['name', 'payload', 'created_at', 'id']);
    expect(moveColumn(settings, 'missing', 0)).toEqual(settings);
  });

  it('shows long and structured values in full', () => {
    expect(prettyValue('{"k":[1,2]}')).toEqual({ text: '{\n  "k": [\n    1,\n    2\n  ]\n}', json: true });
    expect(prettyValue({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}', json: true });
    expect(prettyValue('[not json')).toEqual({ text: '[not json', json: false });
    expect(prettyValue(null)).toEqual({ text: '', json: false });
    expect(prettyValue(42)).toEqual({ text: '42', json: false });
  });

  it('keeps column settings in the widget schema', () => {
    const parsed = readWidgets([{ id: 'q', kind: 'query', title: '', w: 6, h: 2, resourceId: 'r', query: 'pg.sql', params: { sql: 'SELECT 1' }, columns: [{ key: 'id', label: 'ID' }] }]);
    const widget = parsed[0] as Extract<(typeof parsed)[number], { kind: 'query' }>;
    expect(widget.columns).toEqual([{ key: 'id', label: 'ID', hidden: false }]);
    expect(widget.wrap).toBe(false);
  });
});
