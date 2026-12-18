import { describe, expect, it } from 'vitest';
import type { CombinePart, ExtraSource } from '@/core/dashboards/combine';
import { MAX_COMBINED_ROWS, SOURCE_COLUMN, checkSources, combineTables, extraSourceSchema, joinValue, nextAlias, parseExpr, suggestKeys } from '@/core/dashboards/combine';
import { queryDefinitionSchema } from '@/core/dashboards/model';
import type { QueryTable } from '@/core/dashboards/query';

function table(rows: Record<string, unknown>[], units: Record<string, 'time' | 'number'> = {}): QueryTable {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return { columns: keys.map((key) => (units[key] ? { key, unit: units[key] } : { key })), rows, truncated: false };
}

function source(alias: string, join: Partial<ExtraSource['join']> = {}, rename: Record<string, string> = {}): ExtraSource {
  return extraSourceSchema.parse({ alias, resourceId: `r-${alias}`, query: 'pg.sql', join, rename });
}

const customers = table([
  { id: 1, name: 'Acme' },
  { id: 2, name: 'Globex' },
  { id: 3, name: 'Initech' },
]);
const orders = table([
  { customer_id: '1', total: 10 },
  { customer_id: '1', total: 5 },
  { customer_id: '2', total: 7 },
  { customer_id: '9', total: 1 },
]);

describe('combining the rows of several sources', () => {
  it('matches rows across sources by value, whatever type each database returned', () => {
    const parts: CombinePart[] = [
      { alias: 'a', table: customers, source: null },
      { alias: 'b', table: orders, source: source('b', { type: 'left', keys: [{ left: 'id', right: 'customer_id' }] }) },
    ];
    const left = combineTables(parts, 'join');
    expect(left.table.columns.map((column) => column.key)).toEqual(['id', 'name', 'b.customer_id', 'b.total']);
    expect(left.table.rows.map((row) => [row.name, row['b.total']])).toEqual([
      ['Acme', 10],
      ['Acme', 5],
      ['Globex', 7],
      ['Initech', null],
    ]);
    expect(left.notes[1]).toMatchObject({ alias: 'b', rows: 4, matched: 2, unmatched: 1, needsKeys: false, missingKeys: [] });

    parts[1].source = source('b', { type: 'inner', keys: [{ left: 'id', right: 'customer_id' }] });
    expect(combineTables(parts, 'join').table.rows).toHaveLength(3);

    parts[1].source = source('b', { type: 'full', keys: [{ left: 'id', right: 'customer_id' }] });
    const full = combineTables(parts, 'join').table.rows;
    expect(full).toHaveLength(5);
    expect(full.at(-1)).toMatchObject({ id: '9', name: null, 'b.total': 1 });
  });

  it('compares text without case unless asked, and on several columns at once', () => {
    const left = table([{ region: 'EU', tier: 'gold', users: 3 }, { region: 'us', tier: 'Gold', users: 4 }]);
    const right = table([{ area: 'eu', level: 'GOLD', cost: 30 }, { area: 'US', level: 'gold', cost: 40 }]);
    const keys = [{ left: 'region', right: 'area' }, { left: 'tier', right: 'level' }];
    const loose = combineTables([{ alias: 'a', table: left, source: null }, { alias: 'b', table: right, source: source('b', { type: 'inner', keys }) }], 'join');
    expect(loose.table.rows.map((row) => row['b.cost'])).toEqual([30, 40]);
    const strict = combineTables([{ alias: 'a', table: left, source: null }, { alias: 'b', table: right, source: source('b', { type: 'inner', keys, caseSensitive: true }) }], 'join');
    expect(strict.table.rows).toHaveLength(0);
  });

  it('lines up time series of different databases on one axis when times are rounded', () => {
    const pg = table([{ at: '2026-12-18T10:00:05Z', requests: 100 }, { at: '2026-12-18T10:01:02Z', requests: 120 }], { at: 'time' });
    const ch = table([{ minute: '2026-12-18 10:00:00', errors: 2 }, { minute: '2026-12-18 10:02:00', errors: 5 }], { minute: 'time' });
    const result = combineTables(
      [
        { alias: 'a', table: pg, source: null },
        { alias: 'b', table: ch, source: source('b', { type: 'full', keys: [{ left: 'at', right: 'minute' }], bucketSec: 60 }) },
      ],
      'join',
      [{ key: 'error_pct', expr: '{b.errors} / {requests} * 100' }],
    );
    expect(result.table.rows.map((row) => [row.requests, row['b.errors'], row.error_pct])).toEqual([
      [100, 2, 2],
      [120, null, null],
      [null, 5, null],
    ]);
    expect(result.table.rows[2].at).toBe('2026-12-18 10:02:00');
    expect(result.table.columns.at(-1)).toEqual({ key: 'error_pct', unit: 'number' });
  });

  it('leaves a source out and says why until its matching columns are chosen or exist', () => {
    const waiting = combineTables([{ alias: 'a', table: customers, source: null }, { alias: 'b', table: orders, source: source('b') }], 'join');
    expect(waiting.table.rows).toEqual(customers.rows);
    expect(waiting.notes[1]).toMatchObject({ needsKeys: true, matched: null });
    const wrong = combineTables([{ alias: 'a', table: customers, source: null }, { alias: 'b', table: orders, source: source('b', { keys: [{ left: 'customer', right: 'nope' }] }) }], 'join');
    expect(wrong.notes[1].missingKeys).toEqual(['customer', 'b.nope']);
  });

  it('joins a third source to the columns the second one brought', () => {
    const products = table([{ sku: 'x', price: 3 }]);
    const lines = table([{ order: 1, sku: 'x' }]);
    const stock = table([{ item: 'X', qty: 9 }]);
    const result = combineTables(
      [
        { alias: 'a', table: lines, source: null },
        { alias: 'b', table: products, source: source('b', { keys: [{ left: 'sku', right: 'sku' }] }) },
        { alias: 'c', table: stock, source: source('c', { keys: [{ left: 'b.sku', right: 'item' }] }) },
      ],
      'join',
    );
    expect(result.table.rows).toEqual([{ order: 1, sku: 'x', 'b.sku': 'x', 'b.price': 3, 'c.item': 'X', 'c.qty': 9 }]);
  });

  it('stacks sources under one another, lining up renamed columns and naming each row’s source', () => {
    const eu = table([{ host: 'a', cpu: 10 }]);
    const us = table([{ server: 'b', load: 20 }]);
    const result = combineTables(
      [
        { alias: 'a', table: eu, source: null },
        { alias: 'us', table: us, source: source('us', {}, { server: 'host', load: 'cpu' }) },
      ],
      'union',
    );
    expect(result.table.columns.map((column) => column.key)).toEqual([SOURCE_COLUMN, 'host', 'cpu']);
    expect(result.table.rows).toEqual([
      { [SOURCE_COLUMN]: 'a', host: 'a', cpu: 10 },
      { [SOURCE_COLUMN]: 'us', host: 'b', cpu: 20 },
    ]);
  });

  it('caps a combined result and marks it as cut', () => {
    const many = table(Array.from({ length: 200 }, (_, index) => ({ k: 1, n: index })));
    const result = combineTables([{ alias: 'a', table: many, source: null }, { alias: 'b', table: many, source: source('b', { keys: [{ left: 'k', right: 'k' }] }) }], 'join');
    expect(result.table.rows).toHaveLength(MAX_COMBINED_ROWS);
    expect(result.table.truncated).toBe(true);
  });
});

describe('calculated columns', () => {
  it('reads formulas with precedence, parentheses and minus, and gives empty cells instead of errors', () => {
    const base = table([{ a: 6, b: 3, c: null }, { a: 1, b: 0, c: 2 }]);
    const result = combineTables([{ alias: 'a', table: base, source: null }], 'join', [
      { key: 'x', expr: '{a} + {b} * 2' },
      { key: 'y', expr: '-({a} - {b}) / 3' },
      { key: 'z', expr: '{a} / {b}' },
      { key: 'w', expr: '{c} + 1' },
      { key: 'chain', expr: '{x} * 10' },
    ]);
    expect(result.table.rows.map((row) => [row.x, row.y, row.z, row.w, row.chain])).toEqual([
      [12, -1, 2, null, 120],
      [1, -1 / 3, null, 3, 10],
    ]);
    expect(result.computedErrors).toEqual([]);
  });

  it('reports formulas it cannot read, unknown columns and names already taken', () => {
    const result = combineTables([{ alias: 'a', table: table([{ a: 1 }]), source: null }], 'join', [
      { key: 'bad', expr: '{a} +' },
      { key: 'ghost', expr: '{nope} * 2' },
      { key: 'a', expr: '{a}' },
      { key: 'code', expr: 'process.exit()' },
    ]);
    expect(result.computedErrors).toEqual([
      { key: 'bad', error: 'dashboards.combine.error.expr', columns: [] },
      { key: 'ghost', error: 'dashboards.combine.error.unknownColumn', columns: ['nope'] },
      { key: 'a', error: 'dashboards.combine.error.computedKey', columns: [] },
      { key: 'code', error: 'dashboards.combine.error.expr', columns: [] },
    ]);
    expect(parseExpr('({a}')).toBeNull();
    expect(parseExpr('2 ** 3')).toBeNull();
  });
});

describe('finding the columns that relate two sources', () => {
  it('suggests columns whose values overlap and whose names look alike', () => {
    const suggestions = suggestKeys(customers, orders);
    expect(suggestions[0]).toMatchObject({ left: 'id', right: 'customer_id', time: false });
    expect(suggestions[0].overlap).toBeCloseTo(2 / 3);
    const times = suggestKeys(table([{ at: '2026-12-18T10:00:05Z', v: 1 }, { at: '2026-12-18T10:01:05Z', v: 2 }], { at: 'time' }), table([{ ts: '2026-12-18T10:00:40Z', w: 7 }, { ts: '2026-12-18T10:01:30Z', w: 8 }], { ts: 'time' }));
    expect(times[0]).toMatchObject({ left: 'at', right: 'ts', time: true, bucketSec: 60, overlap: 1 });
  });

  it('normalises values the way matching does', () => {
    const plain = { time: false, bucketSec: 0, caseSensitive: false };
    expect(joinValue(5, plain)).toBe(joinValue('5', plain));
    expect(joinValue(' Acme ', plain)).toBe(joinValue('acme', plain));
    expect(joinValue('007', plain)).not.toBe(joinValue(7, plain));
    expect(joinValue('', plain)).toBeNull();
    expect(joinValue('2026-12-18T10:00:59Z', { ...plain, bucketSec: 60 })).toBe(joinValue('2026-12-18 10:00:00', { ...plain, bucketSec: 60 }));
  });
});

describe('the widget definition', () => {
  it('keeps old single-source widgets as they were and names further sources uniquely', () => {
    const old = queryDefinitionSchema.parse({ resourceId: 'r1', query: 'pg.sql', params: {}, member: null, refresh: '5m' });
    expect(old).toMatchObject({ alias: 'a', sources: [], combine: 'join', computed: [] });
    expect(nextAlias(['a', 'b'])).toBe('c');
    expect(checkSources([source('b'), source('b')], 'a')).toBe('dashboards.combine.error.aliasTaken');
    expect(checkSources([source('a')], 'a')).toBe('dashboards.combine.error.aliasTaken');
    expect(checkSources([source('b'), source('c')], 'a')).toBeNull();
    expect(extraSourceSchema.safeParse({ alias: 'B!', resourceId: 'r', query: 'pg.sql' }).success).toBe(false);
    expect(queryDefinitionSchema.safeParse({ ...old, sources: Array.from({ length: 5 }, (_, index) => ({ alias: `s${index}`, resourceId: 'r', query: 'pg.sql' })) }).success).toBe(false);
  });
});
