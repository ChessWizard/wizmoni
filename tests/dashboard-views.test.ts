import { describe, expect, it } from 'vitest';
import type { QueryTable, QueryView } from '@/core/dashboards/query';
import {
  EMPTY_LABEL,
  HEAT_COLUMNS,
  HEAT_ROWS,
  MAX_CARDS,
  MAX_STEPS,
  QUERY_VIEWS,
  cardData,
  dayKeys,
  funnelData,
  heatData,
  isDayColumn,
  labelTimes,
  rankData,
  resolveMapping,
  wholeDay,
} from '@/core/dashboards/query';

const none = { x: null, y: [], split: null };

const SALES: QueryTable = {
  columns: [{ key: 'city' }, { key: 'orders', unit: 'number' }, { key: 'revenue', unit: 'number' }],
  rows: [
    { city: 'Ankara', orders: '12', revenue: 340.5 },
    { city: 'Izmir', orders: 7, revenue: 120 },
    { city: 'Ankara', orders: 3, revenue: 80 },
    { city: null, orders: 1, revenue: 5 },
    { city: 'Bursa', orders: null, revenue: 60 },
  ],
  truncated: false,
};

const HOURS: QueryTable = {
  columns: [{ key: 'day', unit: 'time' }, { key: 'hour', unit: 'number' }, { key: 'orders', unit: 'number' }],
  rows: [
    { day: '2026-12-02', hour: 9, orders: 4 },
    { day: '2026-12-01', hour: 10, orders: 6 },
    { day: '2026-12-01', hour: 9, orders: 2 },
    { day: '2026-12-01', hour: 9, orders: 3 },
    { day: '2026-12-02', hour: 2, orders: null },
  ],
  truncated: false,
};

describe('the columns a view reads', () => {
  it('are found for every view when none was chosen', () => {
    const picked = (table: QueryTable, view: QueryView) => resolveMapping(table, view, none);
    expect(picked(SALES, 'gauge')).toEqual({ x: null, y: ['orders'], split: null });
    expect(picked(SALES, 'cards')).toEqual({ x: null, y: ['orders', 'revenue'], split: null });
    expect(picked(SALES, 'ranking')).toEqual({ x: 'city', y: ['orders'], split: null });
    expect(picked(SALES, 'funnel')).toEqual({ x: 'city', y: ['orders'], split: null });
    expect(picked(HOURS, 'area')).toEqual({ x: 'day', y: ['hour', 'orders'], split: null });
    expect(picked(HOURS, 'heatmap')).toEqual({ x: 'day', y: ['orders'], split: 'hour' });
    expect(QUERY_VIEWS).toHaveLength(11);
  });

  it('keep the chosen ones and never read one column twice', () => {
    expect(resolveMapping(SALES, 'cards', { x: 'city', y: ['revenue', 'orders'], split: null })).toEqual({ x: 'city', y: ['revenue'], split: null });
    expect(resolveMapping(SALES, 'ranking', { x: 'city', y: ['revenue', 'orders'], split: 'city' })).toEqual({ x: 'city', y: ['revenue'], split: null });
    expect(resolveMapping(HOURS, 'heatmap', { x: 'hour', y: [], split: 'hour' })).toEqual({ x: 'hour', y: ['orders'], split: 'day' });
    expect(resolveMapping(HOURS, 'heatmap', { x: 'hour', y: ['orders'], split: 'day' })).toEqual({ x: 'hour', y: ['orders'], split: 'day' });
    expect(resolveMapping(HOURS, 'heatmap', { x: 'gone', y: ['gone'], split: 'gone' })).toEqual({ x: 'day', y: ['orders'], split: 'hour' });
    const thin: QueryTable = { columns: [{ key: 'orders', unit: 'number' }], rows: [{ orders: 1 }], truncated: false };
    expect(resolveMapping(thin, 'heatmap', none)).toEqual({ x: null, y: ['orders'], split: null });
  });
});

describe('rankings', () => {
  const mapping = { x: 'city', y: ['orders'], split: null };

  it('add up equal names and put the largest first', () => {
    expect(rankData(SALES, mapping, 10)).toEqual({
      rows: [
        { label: 'Ankara', value: 15 },
        { label: 'Izmir', value: 7 },
        { label: EMPTY_LABEL, value: 1 },
      ],
      more: 0,
    });
  });

  it('can start with the smallest and say how many are left out', () => {
    expect(rankData(SALES, { ...mapping, y: ['revenue'] }, 2, 'asc')).toEqual({
      rows: [
        { label: EMPTY_LABEL, value: 5 },
        { label: 'Bursa', value: 60 },
      ],
      more: 2,
    });
    expect(rankData(SALES, none, 5)).toEqual({ rows: [], more: 0 });
  });
});

describe('funnels', () => {
  const funnel = (values: (number | null)[]) => funnelData({ columns: [{ key: 'step' }, { key: 'people', unit: 'number' }], rows: values.map((people, index) => ({ step: `Step ${index + 1}`, people })), truncated: false }, { x: 'step', y: ['people'], split: null });

  it('keep the order of the rows and compare with the first and the previous step', () => {
    expect(funnel([200, 100, 25])).toEqual([
      { label: 'Step 1', value: 200, ofFirst: null, ofPrevious: null },
      { label: 'Step 2', value: 100, ofFirst: 0.5, ofPrevious: 0.5 },
      { label: 'Step 3', value: 25, ofFirst: 0.125, ofPrevious: 0.25 },
    ]);
  });

  it('compare with nothing after an empty step and stop at the most steps a funnel can show', () => {
    expect(funnel([0, 5])[1]).toMatchObject({ ofFirst: null, ofPrevious: null });
    expect(funnel([10, 0, 4])[2]).toMatchObject({ ofFirst: 0.4, ofPrevious: null });
    expect(funnel([10, null, 4]).map((step) => step.label)).toEqual(['Step 1', 'Step 3']);
    expect(funnel(Array.from({ length: 20 }, () => 1))).toHaveLength(MAX_STEPS);
  });
});

describe('value cards', () => {
  it('show one card per value column, reduced the chosen way', () => {
    const mapping = { x: null, y: ['orders', 'revenue'], split: null };
    expect(cardData(SALES, mapping, 'sum').cards).toEqual([
      { label: 'orders', column: true, value: 23, key: 'orders' },
      { label: 'revenue', column: true, value: 605.5, key: 'revenue' },
    ]);
    expect(cardData(SALES, mapping, 'first').cards.map((card) => card.value)).toEqual([12, 340.5]);
    expect(cardData(SALES, mapping, 'count').cards.map((card) => card.value)).toEqual([1, 60]);
  });

  it('show one card per name when a column names them', () => {
    const { cards, more } = cardData(SALES, { x: 'city', y: ['orders'], split: null }, 'first');
    expect(cards.map((card) => [card.label, card.value, card.column])).toEqual([
      ['Ankara', 15, false],
      ['Izmir', 7, false],
      [EMPTY_LABEL, 1, false],
    ]);
    expect(more).toBe(0);
    expect(cardData(SALES, { x: 'city', y: [], split: null }, 'first')).toEqual({ cards: [], more: 0 });
    const many: QueryTable = { columns: [{ key: 'name' }, { key: 'value', unit: 'number' }], rows: Array.from({ length: MAX_CARDS + 3 }, (_, index) => ({ name: `n${index}`, value: index })), truncated: false };
    expect(cardData(many, { x: 'name', y: ['value'], split: null }, 'first')).toMatchObject({ cards: { length: MAX_CARDS }, more: 3 });
  });
});

describe('heat maps of a query', () => {
  const mapping = { x: 'day', y: ['orders'], split: 'hour' };

  it('order times and numbers by value and add up rows of the same cell', () => {
    expect(heatData(HOURS, mapping)).toEqual({
      columns: [
        { label: '2026-12-01', at: Date.UTC(2026, 11, 1) },
        { label: '2026-12-02', at: Date.UTC(2026, 11, 2) },
      ],
      rows: [
        { label: '9', at: null },
        { label: '10', at: null },
      ],
      cells: [
        [5, 4],
        [6, null],
      ],
      hidden: { columns: 0, rows: 0 },
    });
  });

  it('keep words in the order of the rows', () => {
    const table: QueryTable = {
      columns: [{ key: 'city' }, { key: 'plan' }, { key: 'orders', unit: 'number' }],
      rows: [
        { city: 'Izmir', plan: 'Team', orders: 2 },
        { city: 'Ankara', plan: 'Free', orders: 4 },
      ],
      truncated: false,
    };
    const data = heatData(table, { x: 'city', y: ['orders'], split: 'plan' });
    expect([data.columns.map((item) => item.label), data.rows.map((item) => item.label)]).toEqual([
      ['Izmir', 'Ankara'],
      ['Team', 'Free'],
    ]);
  });

  it('keep the newest times and the first rows when there are too many', () => {
    const days = Array.from({ length: HEAT_COLUMNS + 5 }, (_, index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10));
    const wide: QueryTable = { columns: [{ key: 'day', unit: 'time' }, { key: 'shop' }, { key: 'orders', unit: 'number' }], rows: days.map((day) => ({ day, shop: 'a', orders: 1 })), truncated: false };
    const data = heatData(wide, { x: 'day', y: ['orders'], split: 'shop' });
    expect(data.columns).toHaveLength(HEAT_COLUMNS);
    expect(data.columns[0].label).toBe(days[5]);
    expect(data.hidden).toEqual({ columns: 5, rows: 0 });
    const tall: QueryTable = { ...wide, rows: Array.from({ length: HEAT_ROWS + 2 }, (_, index) => ({ day: days[0], shop: `shop ${index}`, orders: index })) };
    expect(heatData(tall, { x: 'day', y: ['orders'], split: 'shop' })).toMatchObject({ rows: { length: HEAT_ROWS }, hidden: { columns: 0, rows: 2 } });
  });

  it('stay empty without two columns or without a value', () => {
    const empty = { columns: [], rows: [], cells: [], hidden: { columns: 0, rows: 0 } };
    expect(heatData(HOURS, { x: 'day', y: ['orders'], split: null })).toEqual(empty);
    expect(heatData({ ...HOURS, rows: [{ day: '2026-12-01', hour: 1, orders: null }] }, mapping)).toEqual(empty);
  });
});

describe('whole days', () => {
  const DAY = Date.UTC(2026, 11, 24);

  it('are values that name no time of day, whatever the zone they carry', () => {
    for (const value of ['2026-12-24', '2026-12-24 00:00', '2026-12-24T00:00:00.000Z', '2026-12-24 00:00:00+03', '2026-12-24 00:00:00-05:30', DAY, DAY / 1000, new Date(DAY)]) expect(wholeDay(value), String(value)).toBe(DAY);
    for (const value of ['2026-12-24 00:00:01', '2026-12-24T13:00:00Z', 'soon', '', null, 12, DAY + 60_000]) expect(wholeDay(value), String(value)).toBeNull();
  });

  it('make a column of days only when no value names an hour', () => {
    const table = (values: unknown[]): QueryTable => ({ columns: [{ key: 'at', unit: 'time' }, { key: 'n', unit: 'number' }], rows: values.map((at) => ({ at, n: 1 })), truncated: false });
    expect(isDayColumn(table(['2026-12-24T00:00:00Z', null, '2026-12-25T00:00:00Z']), 'at')).toBe(true);
    expect(isDayColumn(table(['2026-12-24T00:00:00Z', '2026-12-24T01:00:00Z']), 'at')).toBe(false);
    expect(isDayColumn(table([null, '']), 'at')).toBe(false);
    expect(dayKeys(table(['2026-12-24']))).toEqual(['at']);
  });

  it('read a midnight between other hours as a moment, and a bare date always as a day', () => {
    const hourly = labelTimes(['2026-12-24 23:00:00', '2026-12-25 00:00:00']);
    expect(hourly.times.get('2026-12-25 00:00:00')).toEqual({ at: Date.UTC(2026, 11, 25), day: false });
    const daily = labelTimes(['2026-12-24 00:00:00', '2026-12-25 00:00:00', 'Total']);
    expect(daily.times.get('2026-12-25 00:00:00')).toEqual({ at: Date.UTC(2026, 11, 25), day: true });
    expect(daily.times.has('Total')).toBe(false);
    expect(labelTimes(['2026-12-24', '2026-12-25 13:00']).times.get('2026-12-24')).toEqual({ at: DAY, day: true });
  });

  it('need the year only when the labels span more than one', () => {
    expect(labelTimes(['2026-12-24', '2026-12-31']).years).toBe(false);
    expect(labelTimes(['2026-12-31', '2027-01-01']).years).toBe(true);
    expect(labelTimes([])).toEqual({ times: new Map(), years: false });
  });
});
