import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIGEST_KEYS, HISTORY_TOOLS, compact, historyQuerySchema, minuteOf, queryWindow, windowSpanMs, windowStats } from '@/core/claude/history';
import { HISTORY_INSTRUCTION } from '@/core/claude/prompts';
import { assistantSettingsSchema } from '@/core/claude/scopes';
import { planSeries, planWindow, windowPlan } from '@/core/metrics/tiers';
import { RESOURCE_KINDS } from '@/core/resources/kinds';

/**
 * The assistant reads the collected history, not only the present: a digest of every
 * resource's main metrics over the last day, week, month and everything stored, and in
 * API conversations any stored metric over any window through two tools.
 */
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

describe('window summaries', () => {
  it('averages the buckets, keeps the extremes and says when the peak was', () => {
    const stats = windowStats([
      { at: NOW - 2 * HOUR, avg: 10, min: 5, max: 12 },
      { at: NOW - HOUR, avg: 30, min: 20, max: 90 },
      { at: NOW, avg: 20, min: 1, max: 25 },
    ]);
    expect(stats).toEqual([20, 1, 90, 20, '2026-12-03T11:00Z']);
    expect(windowStats([])).toBeNull();
  });

  it('rounds to four significant figures', () => {
    expect(compact(1234.5678)).toBe(1235);
    expect(compact(0.000123456)).toBe(0.0001235);
    expect(compact(Number.NaN)).toBe(0);
    expect(minuteOf(NOW + 59_999)).toBe('2026-12-03T12:00Z');
  });

  it('spans everything stored for the "all" window', () => {
    expect(windowSpanMs('24h', null, NOW)).toBe(24 * HOUR);
    expect(windowSpanMs('all', NOW - 40 * 24 * HOUR, NOW)).toBe(40 * 24 * HOUR);
    expect(windowSpanMs('all', null, NOW)).toBeNull();
  });

  it('names only metrics the collectors store, for every kind', () => {
    const flatten = readFileSync(join(__dirname, '..', 'src/core/metrics/flatten.ts'), 'utf8');
    for (const kind of RESOURCE_KINDS) {
      expect(DIGEST_KEYS[kind].length, kind).toBeGreaterThan(0);
      for (const key of DIGEST_KEYS[kind]) expect(flatten.includes(`'${key}'`), key).toBe(true);
    }
  });
});

describe('reading any window', () => {
  it('reads hours from raw frames, days from minutes and longer from hours, in about the asked number of buckets', () => {
    expect(windowPlan(2 * HOUR, 120)).toEqual({ tier: 'raw', bucketSec: 60 });
    expect(windowPlan(48 * HOUR, 120)).toEqual({ tier: '1m', bucketSec: 1440 });
    expect(windowPlan(90 * 24 * HOUR, 120)).toEqual({ tier: '1h', bucketSec: 64_800 });
    expect(windowPlan(10 * 60_000, 500).bucketSec).toBe(10);
  });

  it('plans a range exactly as before', () => {
    const marks = { '1m': NOW - HOUR, '1h': NOW - 6 * HOUR };
    expect(planSeries('7d', NOW, marks)).toEqual(planWindow(NOW - 7 * 24 * HOUR, NOW, '1h', marks));
  });

  it('ends a window at an explicit time, not only at now', () => {
    const marks = { '1m': NOW - HOUR, '1h': NOW - 6 * HOUR };
    const segments = planWindow(NOW - 10 * HOUR, NOW - 2 * HOUR, '1h', marks);
    expect(segments[segments.length - 1]?.to).toBe(NOW - 2 * HOUR);
  });

  it('takes explicit times over a range, clamps to now and to the first record', () => {
    const first = NOW - 3 * 24 * HOUR;
    expect(queryWindow({ range: '7d' }, NOW, first)).toEqual({ from: first, to: NOW });
    expect(queryWindow({ range: 'all' }, NOW, first)).toEqual({ from: first, to: NOW });
    expect(queryWindow({ from: new Date(NOW - 5 * HOUR).toISOString(), to: new Date(NOW + HOUR).toISOString() }, NOW, first)).toEqual({ from: NOW - 5 * HOUR, to: NOW });
    expect(queryWindow({}, NOW, first)).toEqual({ from: NOW - 24 * HOUR, to: NOW });
    expect(queryWindow({ range: 'all' }, NOW, null)).toBeNull();
  });
});

describe('the history tools', () => {
  it('validates what Claude asks before anything is read', () => {
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: ['total.backlog'], range: '30d' }).success).toBe(true);
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: [] }).success).toBe(false);
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: Array(9).fill('x') }).success).toBe(false);
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: ['x'], range: '2y' }).success).toBe(false);
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: ['x'], from: 'yesterday' }).success).toBe(false);
    expect(historyQuerySchema.safeParse({ resource: 'nats-prod', metrics: ['x'], points: 5000 }).success).toBe(false);
  });

  it('describes two tools that stream their inputs and offers every range plus all', () => {
    expect(HISTORY_TOOLS.map((tool) => tool.name)).toEqual(['list_metrics', 'metric_history']);
    expect(HISTORY_TOOLS.every((tool) => tool.eager_input_streaming)).toBe(true);
    expect(HISTORY_TOOLS[1]?.input_schema.properties.range?.enum).toContain('all');
  });

  it('is on by default and asks analyses to compare with the past', () => {
    expect(assistantSettingsSchema.parse({}).history).toBe(true);
    expect(HISTORY_INSTRUCTION).toContain('past week and month');
  });
});
