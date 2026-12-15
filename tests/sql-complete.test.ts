import { describe, expect, it } from 'vitest';
import type { QuerySchema } from '@/core/sql/complete';
import { completeSql, findTable, quoteIdent, schemaOutline, tableRef, tableSnippet, tablesInStatement, timeColumn } from '@/core/sql/complete';

const pg: QuerySchema = {
  dialect: 'postgres',
  databases: ['app', 'reports'],
  database: 'app',
  home: 'public',
  truncated: false,
  at: 0,
  tables: [
    { schema: 'public', name: 'users', kind: 'table', rows: 1200, columns: [{ name: 'id', type: 'bigint' }, { name: 'name', type: 'text' }, { name: 'created_at', type: 'timestamp with time zone' }] },
    { schema: 'public', name: 'orders', kind: 'table', rows: 50_000, columns: [{ name: 'id', type: 'bigint' }, { name: 'user_id', type: 'bigint' }, { name: 'total', type: 'numeric(12,2)' }, { name: 'placed_on', type: 'date' }] },
    { schema: 'audit', name: 'events', kind: 'view', rows: null, columns: [{ name: 'Kind', type: 'text' }, { name: 'at', type: 'timestamp without time zone' }] },
  ],
};

const ch: QuerySchema = {
  dialect: 'clickhouse',
  databases: ['default', 'logs'],
  database: null,
  home: 'default',
  truncated: false,
  at: 0,
  tables: [
    { schema: 'logs', name: 'requests', kind: 'table', rows: 9_000_000, columns: [{ name: 'timestamp', type: "DateTime64(3, 'UTC')" }, { name: 'status', type: 'UInt16' }, { name: 'path', type: 'String' }] },
    { schema: 'default', name: 'daily', kind: 'table', rows: 30, columns: [{ name: 'day', type: 'Date' }, { name: 'hits', type: 'UInt64' }] },
  ],
};

function complete(text: string, schema: QuerySchema | null = pg, explicit = false) {
  const caret = text.indexOf('|');
  const clean = text.replace('|', '');
  return completeSql(clean, caret < 0 ? clean.length : caret, schema, schema?.dialect ?? 'postgres', explicit);
}

describe('SQL identifiers', () => {
  it('quotes only what needs quoting, per dialect', () => {
    expect(quoteIdent('users', 'postgres')).toBe('users');
    expect(quoteIdent('Users', 'postgres')).toBe('"Users"');
    expect(quoteIdent('order', 'postgres')).toBe('"order"');
    expect(quoteIdent('a"b', 'postgres')).toBe('"a""b"');
    expect(quoteIdent('Events', 'clickhouse')).toBe('Events');
    expect(quoteIdent('my-table', 'clickhouse')).toBe('`my-table`');
  });

  it('qualifies tables outside the connection home', () => {
    expect(tableRef(pg.tables[0], 'postgres', 'public')).toBe('users');
    expect(tableRef(pg.tables[2], 'postgres', 'public')).toBe('audit.events');
    expect(tableRef(ch.tables[0], 'clickhouse', 'default')).toBe('logs.requests');
    expect(tableRef(ch.tables[1], 'clickhouse', 'default')).toBe('daily');
  });

  it('finds tables by plain or qualified names', () => {
    expect(findTable(pg, ['users'])?.name).toBe('users');
    expect(findTable(pg, ['audit', 'events'])?.schema).toBe('audit');
    expect(findTable(pg, ['public', 'events'])).toBeNull();
    expect(findTable(ch, ['logs', 'requests'])?.rows).toBe(9_000_000);
  });

  it('reads tables and aliases from a statement without losing a join', () => {
    const uses = tablesInStatement('SELECT * FROM users JOIN orders o ON o.user_id = users.id', pg);
    expect(uses.map((use) => [use.table.name, use.alias])).toEqual([
      ['users', null],
      ['orders', 'o'],
    ]);
    expect(tablesInStatement('SELECT * FROM audit.events AS e WHERE e.at > now()', pg).map((use) => use.alias)).toEqual(['e']);
  });
});

describe('SQL completion', () => {
  it('offers tables after FROM and replaces the whole word', () => {
    const result = complete('SELECT * FROM us|');
    expect(result?.items[0]).toMatchObject({ label: 'users', insert: 'users', kind: 'table' });
    expect(result).toMatchObject({ from: 14, to: 16 });
    const middle = complete('SELECT * FROM or|ders');
    expect(middle).toMatchObject({ from: 14, to: 20 });
  });

  it('opens on its own right after FROM, and only there', () => {
    expect(complete('SELECT * FROM |')?.items.map((item) => item.label)).toEqual(expect.arrayContaining(['users', 'orders', 'audit.events', 'audit']));
    expect(complete('SELECT * |')).toBeNull();
    expect(complete('SELECT * |', pg, true)?.items.length).toBeGreaterThan(0);
  });

  it('offers the columns of the tables in the statement first', () => {
    const result = complete('SELECT na| FROM users');
    expect(result?.items[0]).toMatchObject({ label: 'name', kind: 'column' });
    const joined = complete('SELECT u| FROM users JOIN orders o ON true');
    expect(joined?.items.map((item) => item.label)).toContain('user_id');
  });

  it('offers columns after an alias or a table and a dot', () => {
    expect(complete('SELECT o.| FROM orders o')?.items.map((item) => item.label)).toEqual(['id', 'user_id', 'total', 'placed_on']);
    expect(complete('SELECT users.cr| FROM users')?.items[0]).toMatchObject({ label: 'created_at', insert: 'created_at' });
    expect(complete('SELECT e.K| FROM audit.events e')?.items[0]).toMatchObject({ label: 'Kind', insert: '"Kind"' });
  });

  it('offers the tables of a schema or database after its name and a dot', () => {
    expect(complete('SELECT * FROM audit.|')?.items[0]).toMatchObject({ label: 'events', insert: 'events', kind: 'table' });
    expect(complete('SELECT * FROM logs.re|', ch)?.items[0]).toMatchObject({ label: 'requests', insert: 'requests' });
  });

  it('offers keywords, functions and the time variables', () => {
    expect(complete('SELECT * FROM users ORD|')?.items[0]).toMatchObject({ label: 'ORDER BY', kind: 'keyword' });
    expect(complete('SELECT toStartOfH|', ch)?.items[0]).toMatchObject({ label: 'toStartOfHour', insert: 'toStartOfHour(', kind: 'function' });
    expect(complete('SELECT * FROM users WHERE created_at > {{f|')?.items[0]).toMatchObject({ label: '{{from}}', insert: '{{from}}' });
  });

  it('stays quiet inside strings and comments, and once a word is complete', () => {
    expect(complete("SELECT * FROM users WHERE name = 'us|")).toBeNull();
    expect(complete('SELECT * FROM users -- us|')).toBeNull();
    expect(complete('SELECT * FROM users|')).toBeNull();
    expect(complete('SELECT * FROM users|', pg, true)?.items[0].label).toBe('users');
  });

  it('works without a schema', () => {
    expect(complete('SEL|', null)?.items[0].label).toBe('SELECT');
    expect(complete('SELECT * FROM |', null)).toBeNull();
  });
});

describe('table snippets', () => {
  it('picks the most likely time column', () => {
    expect(timeColumn(pg.tables[0])?.name).toBe('created_at');
    expect(timeColumn(pg.tables[1])?.name).toBe('placed_on');
    expect(timeColumn(ch.tables[0])?.name).toBe('timestamp');
    expect(timeColumn({ schema: 'public', name: 'plain', kind: 'table', rows: 0, columns: [{ name: 'id', type: 'integer' }, { name: 'span', type: 'daterange' }] })).toBeNull();
  });

  it('writes ready queries for a table', () => {
    expect(tableSnippet(pg.tables[0], pg, 'rows')).toBe('SELECT *\nFROM users\nLIMIT 100');
    expect(tableSnippet(pg.tables[2], pg, 'count')).toBe('SELECT count(*) AS count\nFROM audit.events');
    expect(tableSnippet(pg.tables[0], pg, 'series')).toContain("date_trunc('hour', created_at)");
    expect(tableSnippet(pg.tables[0], pg, 'series')).toContain('BETWEEN to_timestamp({{from}}) AND to_timestamp({{to}})');
    expect(tableSnippet(pg.tables[1], pg, 'series')).toContain("date_trunc('day', placed_on)");
    expect(tableSnippet(ch.tables[0], ch, 'series')).toContain('toStartOfHour(timestamp) AS time');
    expect(tableSnippet(ch.tables[0], ch, 'count')).toBe('SELECT count() AS count\nFROM logs.requests');
    expect(tableSnippet(ch.tables[1], ch, 'series')).toContain('BETWEEN toDate(toDateTime({{from}})) AND toDate(toDateTime({{to}}))');
    expect(tableSnippet({ schema: 'public', name: 'plain', kind: 'table', rows: 0, columns: [{ name: 'id', type: 'integer' }] }, pg, 'series')).toBeNull();
  });

  it('outlines the largest tables first for the planner', () => {
    const outline = schemaOutline(pg, 2, 2);
    const lines = outline.split('\n');
    expect(lines[0]).toBe('orders ~50000 rows: id bigint, user_id bigint, …+2');
    expect(lines[1]).toBe('users ~1200 rows: id bigint, name text, …+1');
    expect(lines[2]).toBe('…and 1 more tables');
    expect(schemaOutline(pg)).toContain('audit.events (view): Kind text, at timestamp without time zone');
  });
});
