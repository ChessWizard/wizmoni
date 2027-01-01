import { describe, expect, it } from 'vitest';
import type { StripInput } from '@/core/dashboards/shapes';
import { barSpan, changeOf, checkStrip, gaugeScale, gaugeShare, gaugeZones, hourGrid, hourProfile, outageSpans, resourceStrip, stateKeys, stateRuns } from '@/core/dashboards/shapes';
import { foldPoints, stackSeries } from '@/core/format/stack';
import type { Bucket } from '@/core/status/signals';
import { timeTicks } from '@/core/time/ticks';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ISTANBUL = 'Europe/Istanbul';
const at = (day: number, hour = 0, minute = 0) => Date.UTC(2026, 11, day, hour, minute);
const flat = (value: number): Bucket => ({ avg: value, min: value, max: value });

describe('the scale of a dial', () => {
  it('ends where the unit ends, or at a round number above the marks', () => {
    expect(gaugeScale('percent', 0, null, [42, 75, 90])).toEqual({ min: 0, max: 100 });
    expect(gaugeScale('ratio', 0, null, [0.99, null])).toEqual({ min: 0, max: 1 });
    expect(gaugeScale('percent', 0, null, [140])).toEqual({ min: 0, max: 200 });
    expect(gaugeScale('other', 0, null, [830, 1_000])).toEqual({ min: 0, max: 1_500 });
    expect(gaugeScale('other', 0, null, [null, 0])).toEqual({ min: 0, max: 1 });
  });

  it('follows the chosen ends when they make a scale', () => {
    expect(gaugeScale('percent', 20, 60, [90])).toEqual({ min: 20, max: 60 });
    expect(gaugeScale('percent', 20, 10, [30])).toEqual({ min: 20, max: 100 });
  });

  it('is split by the thresholds, whichever side is bad', () => {
    const scale = { min: 0, max: 200 };
    expect(gaugeZones(scale, null, null, 'above')).toEqual([]);
    expect(gaugeZones(scale, 100, 150, 'above')).toEqual([
      { from: 0, to: 0.5, tone: 'ok' },
      { from: 0.5, to: 0.75, tone: 'warn' },
      { from: 0.75, to: 1, tone: 'crit' },
    ]);
    expect(gaugeZones(scale, 100, 50, 'below')).toEqual([
      { from: 0, to: 0.25, tone: 'crit' },
      { from: 0.25, to: 0.5, tone: 'warn' },
      { from: 0.5, to: 1, tone: 'ok' },
    ]);
    expect(gaugeZones(scale, null, 150, 'above').map((zone) => zone.tone)).toEqual(['ok', 'crit']);
    expect(gaugeZones(scale, 100, null, 'below').map((zone) => zone.tone)).toEqual(['warn', 'ok']);
    expect(gaugeZones(scale, 180, 150, 'above').map((zone) => zone.tone)).toEqual(['ok', 'crit']);
    expect(gaugeZones(scale, 100, 900, 'above').map((zone) => zone.tone)).toEqual(['ok', 'warn']);
  });

  it('keeps the hand inside and hides it without a value', () => {
    expect(gaugeShare(50, { min: 0, max: 200 })).toBe(0.25);
    expect(gaugeShare(500, { min: 0, max: 200 })).toBe(1);
    expect(gaugeShare(-1, { min: 0, max: 200 })).toBe(0);
    expect(gaugeShare(null, { min: 0, max: 200 })).toBeNull();
  });
});

describe('hours laid out as a map', () => {
  const points = [
    { at: at(14, 21), avg: 10, max: 30 },
    { at: at(21, 21), avg: 20, max: 40 },
    { at: at(22, 6), avg: 5, max: 6 },
    { at: at(22, 7), avg: Number.NaN, max: Number.NaN },
  ];

  it('folds the weeks onto the clock of the reader, Monday first', () => {
    const grid = hourGrid(points, ISTANBUL, 'week', 'avg');
    expect([grid.columns.length, grid.rows.map((row) => ('weekday' in row ? row.weekday : -1))]).toEqual([24, [1, 2, 3, 4, 5, 6, 0]]);
    expect(grid.cells[1][0]).toBe(15);
    expect(grid.cells[1][9]).toBe(5);
    expect(grid.cells[1][10]).toBeNull();
    expect(hourGrid(points, 'UTC', 'week', 'max').cells[0][21]).toBe(40);
  });

  it('shows every day as a column with its hours below each other', () => {
    const grid = hourGrid(points, ISTANBUL, 'days', 'max');
    expect(grid.columns).toEqual([{ day: '2026-12-15' }, { day: '2026-12-22' }]);
    expect(grid.rows).toHaveLength(24);
    expect(grid.cells[0]).toEqual([30, 40]);
    expect(grid.cells[9]).toEqual([null, 6]);
  });

  it('stays empty without a value and sums a day up per hour', () => {
    expect(hourGrid([{ at: at(14), avg: Number.NaN, max: Number.NaN }], 'UTC', 'week', 'avg')).toEqual({ columns: [], rows: [], cells: [] });
    const profile = hourProfile(points, 'UTC', 'avg');
    expect([profile.length, profile[21], profile[6], profile[7]]).toEqual([24, 15, 5, null]);
    expect(hourProfile(points, 'UTC', 'max')[21]).toBe(40);
  });
});

describe('the state of a resource over time', () => {
  const input = (given: Partial<StripInput>): StripInput => ({
    kind: 'api',
    limits: { slowMs: null, errorPct: 1, health: true, consumes: false },
    from: at(24),
    bucketMs: 10 * MINUTE,
    carryMs: 5 * MINUTE,
    buckets: [],
    down: [],
    unreadable: [],
    ...given,
  });
  const up = { 'health.up': flat(1) };

  it('reads up, partly up, down and errors from what was measured', () => {
    const { marks, up: share } = resourceStrip(input({ buckets: [up, { 'health.up': { avg: 0.5, min: 0, max: 1 } }, { 'health.up': flat(0) }, { ...up, 'api.error_pct': flat(9), 'api.request_rate': flat(3) }] }));
    expect(marks).toEqual(['up', 'partial', 'down', 'errors']);
    expect(share).toBe((1 + 0.5 + 0 + 1) / 4);
  });

  it('calls a slow address slow', () => {
    expect(resourceStrip(input({ kind: 'endpoint', limits: { slowMs: 800, errorPct: null, health: false, consumes: false }, buckets: [{ 'endpoint.up': flat(1), 'endpoint.latency_ms': flat(1_200) }] })).marks).toEqual(['slow']);
  });

  it('counts a bucket nothing was read in as down only while a problem was recorded', () => {
    const buckets = [up, null, null, null, up];
    expect(resourceStrip(input({ buckets })).marks).toEqual(['up', 'up', 'none', 'none', 'up']);
    const outage = resourceStrip(input({ buckets, down: [{ from: at(24, 0, 22), to: at(24, 0, 40) }] }));
    expect(outage.marks).toEqual(['up', 'up', 'down', 'down', 'up']);
    expect(outage.up).toBe(3 / 5);
  });

  it('ends an outage where its record ends, not where the next reading comes', () => {
    const strip = (buckets: StripInput['buckets'], to: number) => resourceStrip(input({ buckets, down: [{ from: at(24), to }], carryMs: 30 * MINUTE })).marks;
    expect(strip([null, null, null, up], at(24, 0, 10))).toEqual(['down', 'none', 'none', 'up']);
    expect(strip([null, up, null, up], at(24, 0, 15))).toEqual(['down', 'partial', 'up', 'up']);
  });

  it('marks a bucket the outage only touched as partly up, by the time it took', () => {
    const strip = resourceStrip(input({ buckets: [up, up], down: [{ from: at(24, 0, 5), to: at(24, 0, 10) }] }));
    expect(strip).toEqual({ marks: ['partial', 'up'], up: 0.75 });
  });

  it('does not blame a resource while its health address could not be read', () => {
    const strip = resourceStrip(input({ buckets: [{ 'health.up': flat(0) }, up], unreadable: [{ from: at(24), to: at(24, 0, 10) }] }));
    expect(strip).toEqual({ marks: ['none', 'up'], up: 1 });
  });

  it('counts a kind without a state of its own as up whenever it was read', () => {
    expect(stateKeys('redis')).toEqual([]);
    expect(resourceStrip(input({ kind: 'redis', buckets: [{}, null, null] })).marks).toEqual(['up', 'up', 'none']);
  });

  it('carries a reading over the time until the next one is due', () => {
    expect(resourceStrip(input({ buckets: [up, null, null, null, null], carryMs: 30 * MINUTE })).marks).toEqual(['up', 'up', 'up', 'up', 'none']);
    expect(resourceStrip(input({ buckets: [null, up] })).marks).toEqual(['none', 'up']);
  });
});

describe('the state of a check over time', () => {
  it('tells a failed run between good ones from a stretch that failed', () => {
    expect(checkStrip([flat(1), { avg: 0.75, min: 0, max: 1 }, flat(0), null, null], 10 * MINUTE, 5 * MINUTE)).toEqual({ marks: ['up', 'partial', 'down', 'down', 'none'], up: (1 + 0.75 + 0 + 0) / 4 });
    expect(checkStrip([null, null], 10 * MINUTE, 5 * MINUTE)).toEqual({ marks: ['none', 'none'], up: null });
  });
});

describe('recorded outages', () => {
  const rules = new Set(['api.down']);
  const event = (kind: string, when: number, findingId = 'f1', ruleKey = 'api.down') => ({ incidentId: 'i1', kind, at: when, findingId, resourceId: 'r1', ruleKey });

  it('come from the open problem and from the incidents it took part in earlier', () => {
    const spans = outageSpans([{ resourceId: 'r1', ruleKey: 'api.down', from: at(24, 5), to: null }], [event('finding.resolved', at(24, 2)), event('created', at(24, 1))], rules, at(24), at(24, 6));
    expect(spans.get('r1')).toEqual([
      { from: at(24, 1), to: at(24, 2) },
      { from: at(24, 5), to: at(24, 6) },
    ]);
  });

  it('are cut to the window, joined when they touch, and never invented', () => {
    const spans = outageSpans(
      [
        { resourceId: 'r1', ruleKey: 'api.down', from: at(23), to: at(24, 1) },
        { resourceId: 'r1', ruleKey: 'api.down', from: at(24, 1), to: at(24, 2) },
        { resourceId: 'r1', ruleKey: 'api.errors', from: at(24, 3), to: at(24, 4) },
        { resourceId: 'r2', ruleKey: 'api.down', from: at(20), to: at(21) },
      ],
      [event('finding.resolved', at(24, 5)), event('created', at(24, 5), 'f2', 'api.errors'), event('finding.resolved', at(24, 6), 'f2', 'api.errors')],
      rules,
      at(24),
      at(25),
    );
    expect([...spans]).toEqual([['r1', [{ from: at(24), to: at(24, 2) }]]]);
  });
});

describe('small helpers of the board', () => {
  it('join neighbouring buckets of the same state', () => {
    expect(stateRuns(['up', 'up', 'down', 'up'], at(24), 10 * MINUTE, at(24, 0, 35))).toEqual([
      { mark: 'up', from: at(24), to: at(24, 0, 20) },
      { mark: 'down', from: at(24, 0, 20), to: at(24, 0, 30) },
      { mark: 'up', from: at(24, 0, 30), to: at(24, 0, 35) },
    ]);
  });

  it('compare only with something there was', () => {
    expect(changeOf(150, 100)).toBe(0.5);
    expect(changeOf(-50, -100)).toBe(0.5);
    expect(changeOf(1, 0)).toBeNull();
    expect(changeOf(null, 10)).toBeNull();
    expect(changeOf(10, null)).toBeNull();
  });

  it('keep zero on the same place for every bar', () => {
    expect(barSpan(50, [100, 50])).toEqual({ from: 0, width: 0.5 });
    expect(barSpan(-50, [150, -50])).toEqual({ from: 0, width: 0.25 });
    expect(barSpan(150, [150, -50])).toEqual({ from: 0.25, width: 0.75 });
    expect(barSpan(0, [0, 0])).toEqual({ from: 0, width: 0 });
  });
});

describe('stacked and folded series', () => {
  it('lay every series on the ones below it, also where one has no value', () => {
    const [low, high] = stackSeries([
      { label: 'a', points: [{ at: 1, value: 2 }, { at: 3, value: 4 }] },
      { label: 'b', points: [{ at: 1, value: 5 }, { at: 2, value: 1 }, { at: 3, value: -9 }] },
    ]);
    expect(low.points).toEqual([
      { at: 1, value: 2, base: 0 },
      { at: 2, value: 0, base: 0 },
      { at: 3, value: 4, base: 0 },
    ]);
    expect(high.points).toEqual([
      { at: 1, value: 5, base: 2 },
      { at: 2, value: 1, base: 0 },
      { at: 3, value: 0, base: 4 },
    ]);
    expect(stackSeries([])).toEqual([]);
  });

  it('average the points of one step and leave empty steps out', () => {
    expect(foldPoints([{ at: 5, value: 1 }, { at: 9, value: 3 }, { at: 31, value: 8 }], 0, 10)).toEqual([
      { at: 0, value: 2 },
      { at: 30, value: 8 },
    ]);
  });
});

describe('times under a chart', () => {
  const kinds = (from: number, to: number, most: number, zone = 'UTC') => timeTicks(from, to, most, zone);

  it('fall on round clock times of the reader', () => {
    expect(kinds(at(24, 9, 7), at(24, 15, 7), 8).map((tick) => tick.at)).toEqual([10, 11, 12, 13, 14, 15].map((hour) => at(24, hour)));
    expect(kinds(at(24, 9, 7), at(24, 9, 8), 5).every((tick) => tick.kind === 'second')).toBe(true);
    const night = kinds(at(24, 18), at(25, 6), 6, ISTANBUL);
    expect(night.find((tick) => tick.kind === 'day')?.at).toBe(at(24, 21));
  });

  it('become days, Mondays and months as the stretch grows', () => {
    const week = kinds(at(1), at(8), 8, ISTANBUL);
    expect(week.every((tick) => tick.kind === 'day')).toBe(true);
    expect(week[0].at).toBe(at(1, 21));
    expect(kinds(at(1), at(1) + 40 * DAY, 7).every((tick) => new Date(tick.at).getUTCDay() === 1)).toBe(true);
    const year = kinds(Date.UTC(2026, 0, 15), Date.UTC(2026, 11, 20), 6);
    expect([year[0].kind, year.every((tick) => new Date(tick.at).getUTCDate() === 1)]).toEqual(['month', true]);
  });

  it('keep to midnight when the clocks change and never exceed what fits', () => {
    const berlin = kinds(Date.UTC(2026, 2, 27), Date.UTC(2026, 3, 1), 7, 'Europe/Berlin');
    expect(berlin.map((tick) => new Date(tick.at).getUTCHours())).toEqual([23, 23, 22, 22, 22]);
    for (const span of [2 * MINUTE, 3 * HOUR, 5 * DAY, 90 * DAY, 800 * DAY]) for (const most of [1, 3, 6, 12]) expect(kinds(at(1), at(1) + span, most, ISTANBUL).length, `${span} ${most}`).toBeLessThanOrEqual(most + 1);
    expect(kinds(at(2), at(2), 5)).toEqual([]);
    expect(kinds(at(2), at(3), 0)).toEqual([]);
  });
});
