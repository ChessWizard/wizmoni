import { describe, expect, it } from 'vitest';
import { LIST_MAX, PLAIN_LIST, readWidgets, readWidgetQuery, starterWidgets, widgetQueryOf, widgetQueryParams, widgetSchema } from '@/core/dashboards/model';
import type { QueryTable } from '@/core/dashboards/query';
import { EMPTY_LABEL } from '@/core/dashboards/query';
import type { FilterWords, TableFilter } from '@/core/dashboards/table';
import { MAX_TABLE_FILTERS, NO_TOOLS, choiceText, emptyFilter, filterChoices, filterKind, filterKinds, filterOn, filterRows, filterText, fitTools, hasWords, nextOrder, openingRows, pageOf, searchTexts, sortRows, tableToolsSchema, wordsOf } from '@/core/dashboards/table';

const CITIES = ['Istanbul', 'İzmir', 'Ankara', 'Iğdır'];
const START = Date.UTC(2026, 11, 1, 9, 0, 0);
const HOUR = 3_600_000;

function orders(count = 24): QueryTable {
  return {
    columns: [
      { key: 'id' },
      { key: 'city' },
      { key: 'total' },
      { key: 'items' },
      { key: 'created_at', unit: 'time' },
      { key: 'paid', unit: 'bool' },
      { key: 'size', unit: 'bytes' },
      { key: 'note' },
    ],
    rows: Array.from({ length: count }, (_, index) => ({
      id: `A-${index + 1}`,
      city: index % 7 === 6 ? null : CITIES[index % CITIES.length],
      total: String((index * 37) % 100) + '.50',
      items: (index % 3) + 1,
      created_at: new Date(START + index * HOUR).toISOString(),
      paid: index % 2 === 0,
      size: index * 1024 * 1024,
      note: `Leave parcel ${index} with the neighbour if nobody answers the door at number ${index * 3}`,
    })),
    truncated: false,
  };
}

const column = (table: QueryTable, key: string) => table.columns.find((item) => item.key === key)!;
const ids = (rows: readonly Record<string, unknown>[]) => rows.map((row) => row.id);
const filter = (key: string, patch: Partial<TableFilter>): TableFilter => ({ ...emptyFilter(key), ...patch });

describe('the control a column is filtered with', () => {
  it('follows what the column holds', () => {
    const table = orders();
    expect(table.columns.map((item) => [item.key, filterKind(table, item)])).toEqual([
      ['id', 'text'],
      ['city', 'choice'],
      ['total', 'number'],
      ['items', 'choice'],
      ['created_at', 'time'],
      ['paid', 'bool'],
      ['size', 'number'],
      ['note', 'text'],
    ]);
  });

  it('offers few different numbers as values only when they repeat', () => {
    const table = orders(6);
    expect(filterKind(table, column(table, 'items'))).toBe('number');
  });

  it('counts the values, most frequent first, and names the empty ones', () => {
    const table = orders();
    const cities = filterChoices(table.rows, 'city', 'choice');
    expect(cities[0]).toEqual({ value: 'Iğdır', count: 6 });
    expect(cities.find((item) => item.value === EMPTY_LABEL)?.count).toBe(3);
    expect(cities.reduce((sum, item) => sum + item.count, 0)).toBe(24);
    expect(filterChoices(table.rows, 'paid', 'bool')).toEqual([
      { value: 'false', count: 12 },
      { value: 'true', count: 12 },
    ]);
  });
});

describe('filters', () => {
  const table = orders();
  const kinds = filterKinds(table, table.columns.map((item) => item.key));
  const kept = (...filters: TableFilter[]) => filterRows(table.rows, filters, kinds);

  it('let everything through while they are empty', () => {
    expect(filterOn(emptyFilter('city'))).toBe(false);
    expect(filterOn(filter('city', { text: '   ' }))).toBe(false);
    expect(filterOn(filter('total', { min: 0 }))).toBe(true);
    expect(kept(emptyFilter('city'), emptyFilter('total'))).toBe(table.rows);
  });

  it('keep the chosen values, the empty one included', () => {
    expect(kept(filter('city', { values: ['İzmir'] })).every((row) => row.city === 'İzmir')).toBe(true);
    expect(kept(filter('city', { values: [EMPTY_LABEL] })).map((row) => row.city)).toEqual([null, null, null]);
    expect(kept(filter('paid', { values: ['true'] }))).toHaveLength(12);
  });

  it('compare numbers kept as text, and times', () => {
    expect(kept(filter('total', { min: 50, max: 60 })).map((row) => row.total)).toEqual(expect.arrayContaining(['55.50', '59.50']));
    expect(kept(filter('total', { min: 50, max: 60 })).every((row) => Number(row.total) >= 50 && Number(row.total) <= 60)).toBe(true);
    expect(ids(kept(filter('created_at', { min: START + 2 * HOUR, max: START + 3 * HOUR })))).toEqual(['A-3', 'A-4']);
  });

  it('take a column of whole days as days, wherever the reader is', () => {
    const days: QueryTable = { columns: [{ key: 'day', unit: 'time' }], rows: ['2026-12-01', '2026-12-02', '2026-12-03'].map((day) => ({ day })), truncated: false };
    const day = filterKinds(days, ['day']);
    expect(day.get('day')).toBe('day');
    const bounds = filter('day', { min: Date.UTC(2026, 11, 2), max: Date.UTC(2026, 11, 2) });
    expect(filterRows(days.rows, [bounds], day)).toEqual([{ day: '2026-12-02' }]);
    expect(sortRows(days.rows, { key: 'day', direction: 'desc' }, days, 'en').map((row) => row.day)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
  });

  it('find a text without minding case and Turkish letters', () => {
    expect(kept(filter('note', { text: 'NEIGHBOUR' }))).toHaveLength(24);
    expect(kept(filter('city', { text: 'izmir' })).every((row) => row.city === 'İzmir')).toBe(true);
    expect(kept(filter('city', { text: 'igdir' })).length).toBeGreaterThan(0);
  });

  it('work together, and skip a column the result no longer has', () => {
    expect(ids(kept(filter('paid', { values: ['true'] }), filter('created_at', { max: START + 4 * HOUR })))).toEqual(['A-1', 'A-3', 'A-5']);
    expect(kept(filter('gone', { text: 'x' }))).toBe(table.rows);
  });
});

describe('a filter in words', () => {
  const words: FilterWords = { yes: 'Yes', no: 'No', empty: '(empty)', some: (count) => `${count} values`, value: (value) => `#${value}` };

  it('names values, texts and bounds', () => {
    expect(filterText(filter('paid', { values: ['true'] }), 'bool', words)).toBe('Yes');
    expect(filterText(filter('city', { values: ['İzmir', EMPTY_LABEL] }), 'choice', words)).toBe('İzmir, (empty)');
    expect(filterText(filter('city', { values: ['a', 'b', 'c'] }), 'choice', words)).toBe('3 values');
    expect(filterText(filter('note', { text: ' door ' }), 'text', words)).toBe('“door”');
    expect(filterText(filter('total', { min: 5 }), 'number', words)).toBe('≥ #5');
    expect(filterText(filter('total', { max: 9 }), 'number', words)).toBe('≤ #9');
    expect(filterText(filter('total', { min: 5, max: 9 }), 'number', words)).toBe('#5 – #9');
    expect(choiceText('true', 'choice', words)).toBe('true');
  });
});

describe('the search box', () => {
  const table = orders();
  const find = (text: string, locale = 'en-GB', timeZone = 'UTC') => {
    const texts = searchTexts(table.rows, table.columns, locale, timeZone);
    const words = wordsOf(text);
    return table.rows.filter((_, index) => hasWords(texts[index], words));
  };

  it('finds stored values, shown values and several words in any order', () => {
    expect(ids(find('a-12'))).toEqual(['A-12']);
    expect(ids(find('door parcel 23'))).toContain('A-24');
    expect(find('zzz')).toHaveLength(0);
    expect(find('  ')).toHaveLength(24);
  });

  it('finds a size the way the table writes it, and a time in the zone of the reader', () => {
    expect(ids(find('5.0 MB', 'en-US')).length + ids(find('5 MB', 'en-US')).length).toBeGreaterThan(0);
    expect(ids(find('09:00:00', 'en-GB', 'UTC'))).toEqual(['A-1']);
    expect(ids(find('12:00:00', 'tr-TR', 'Europe/Istanbul'))).toEqual(['A-1']);
    expect(ids(find('2026-12-02', 'en-GB', 'Europe/Istanbul'))[0]).toBe('A-13');
    expect(ids(find('2 Ara 2026 00:00:00', 'tr-TR', 'Europe/Istanbul'))).toEqual(['A-13']);
  });

  it('looks only at the columns the table shows', () => {
    const texts = searchTexts(table.rows, [column(table, 'city')], 'en-GB', 'UTC');
    expect(texts.some((text) => text.includes('neighbour'))).toBe(false);
  });
});

describe('sorting', () => {
  const table = orders(5);

  it('orders numbers by size, words by the language and keeps empty values last', () => {
    expect(sortRows(table.rows, { key: 'total', direction: 'asc' }, table).map((row) => row.total)).toEqual(['0.50', '11.50', '37.50', '48.50', '74.50']);
    expect(sortRows(table.rows, { key: 'total', direction: 'desc' }, table)[0].total).toBe('74.50');
    const words: QueryTable = { columns: [{ key: 'name' }], rows: ['Çınar', null, 'Zeynep', 'Cem', 'file 10', 'file 9', ''].map((name) => ({ name })), truncated: false };
    expect(sortRows(words.rows, { key: 'name', direction: 'asc' }, words, 'tr').map((row) => row.name)).toEqual(['Cem', 'Çınar', 'file 9', 'file 10', 'Zeynep', null, '']);
    expect(sortRows(words.rows, { key: 'name', direction: 'desc' }, words, 'tr').map((row) => row.name)).toEqual(['Zeynep', 'file 10', 'file 9', 'Çınar', 'Cem', null, '']);
  });

  it('keeps the order of equal rows and of a table without a column to sort by', () => {
    const many = orders(9);
    expect(ids(sortRows(many.rows, { key: 'items', direction: 'desc' }, many))).toEqual(['A-3', 'A-6', 'A-9', 'A-2', 'A-5', 'A-8', 'A-1', 'A-4', 'A-7']);
    expect(sortRows(table.rows, null, table)).toBe(table.rows);
    expect(sortRows(table.rows, { key: 'gone', direction: 'asc' }, table)).toBe(table.rows);
  });

  it('goes up, down and back with every click on a header', () => {
    const up = nextOrder(null, 'total');
    const down = nextOrder(up, 'total');
    expect([up, down, nextOrder(down, 'total'), nextOrder(down, 'city')]).toEqual([{ key: 'total', direction: 'asc' }, { key: 'total', direction: 'desc' }, null, { key: 'city', direction: 'asc' }]);
  });
});

describe('pages', () => {
  it('stay inside the rows there are', () => {
    const rows = Array.from({ length: 23 }, (_, index) => index);
    expect(pageOf(rows, 0, 10)).toMatchObject({ page: 0, pages: 3, start: 0, total: 23 });
    expect(pageOf(rows, 2, 10).rows).toEqual([20, 21, 22]);
    expect(pageOf(rows, 9, 10).page).toBe(2);
    expect(pageOf(rows, -4, 10).page).toBe(0);
    expect(pageOf([], 3, 10)).toEqual({ rows: [], page: 0, pages: 1, start: 0, total: 0 });
  });
});

describe('what a board stores about its tables', () => {
  it('opens a table with its stored filters and order', () => {
    const table = orders();
    const tools = tableToolsSchema.parse({ order: { key: 'total', direction: 'desc' }, filters: [{ key: 'paid', values: ['true'] }, { key: 'city', values: ['Ankara'] }] });
    const rows = openingRows(table, tools);
    expect(rows.every((row) => row.paid === true && row.city === 'Ankara')).toBe(true);
    expect(rows.map((row) => Number(row.total))).toEqual([...rows.map((row) => Number(row.total))].sort((a, b) => b - a));
    expect(openingRows(table, NO_TOOLS)).toBe(table.rows);
  });

  it('drops what a changed query no longer returns', () => {
    const tools = tableToolsSchema.parse({ search: true, order: { key: 'gone' }, filters: [{ key: 'city' }, { key: 'gone' }] });
    expect(fitTools(tools, orders())).toEqual({ ...NO_TOOLS, search: true, filters: [emptyFilter('city')] });
  });

  it('reads boards saved before the tools existed and refuses odd values', () => {
    const [old] = readWidgets([{ id: 'w1', kind: 'query', w: 6, h: 2, resourceId: 'r1', query: 'select 1' }]);
    expect(old).toMatchObject({ kind: 'query', tools: NO_TOOLS });
    expect(readWidgets([{ id: 'w1', kind: 'findings', w: 6, h: 2 }, { id: 'w2', kind: 'incidents', w: 6, h: 2 }, { id: 'w3', kind: 'resources', w: 6, h: 2 }])).toEqual([
      expect.objectContaining({ kind: 'findings', ...PLAIN_LIST }),
      expect.objectContaining({ kind: 'incidents', ...PLAIN_LIST }),
      expect.objectContaining({ kind: 'resources', search: false }),
    ]);
    expect(tableToolsSchema.safeParse({ pageSize: 33 }).success).toBe(false);
    expect(tableToolsSchema.safeParse({ filters: Array.from({ length: MAX_TABLE_FILTERS + 1 }, (_, index) => ({ key: `c${index}` })) }).success).toBe(false);
  });

  it('reads more entries for a list that is searched or paged', () => {
    const list = (patch: object) => widgetSchema.parse({ id: 'w1', kind: 'findings', w: 6, h: 2, limit: 8, ...patch });
    expect(widgetQueryOf(list({}))).toMatchObject({ limit: 8 });
    for (const patch of [{ search: true }, { paging: true }]) {
      const query = widgetQueryOf(list(patch));
      expect(query).toMatchObject({ limit: LIST_MAX });
      expect(readWidgetQuery(widgetQueryParams(query!))).toEqual(query);
    }
    expect(readWidgetQuery(new URLSearchParams(`kind=incidents&limit=${LIST_MAX + 1}`))).toMatchObject({ limit: PLAIN_LIST.limit });
  });

  it('starts a new project with plain lists', () => {
    const lists = starterWidgets([]).filter((widget) => widget.kind === 'findings' || widget.kind === 'incidents');
    expect(lists.length).toBeGreaterThan(0);
    for (const widget of lists) expect(widget).toMatchObject({ search: false, paging: false });
  });
});
