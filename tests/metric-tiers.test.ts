import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETENTION,
  RANGES,
  RANGE_KEYS,
  expiredPartitions,
  isRange,
  partitionName,
  partitionStart,
  periodEnd,
  periodStart,
  periodsCovering,
  planSeries,
  retentionCutoff,
  normalizeRetention,
  retentionProblem,
  rollupWindow,
} from '@/core/metrics/tiers';

const at = (text: string) => Date.parse(text);

describe('partition periods', () => {
  it('starts days at UTC midnight, weeks on Monday and months on the first', () => {
    const thursday = at('2026-12-03T15:30:00Z');
    expect(new Date(periodStart('day', thursday)).toISOString()).toBe('2026-12-03T00:00:00.000Z');
    expect(new Date(periodStart('week', thursday)).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(new Date(periodStart('month', thursday)).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(new Date(periodStart('week', at('2026-12-06T23:59:59Z'))).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(new Date(periodStart('week', at('2026-12-07T00:00:00Z'))).toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });

  it('ends a month on the next month, across the year', () => {
    expect(new Date(periodEnd('month', at('2026-12-01T00:00:00Z'))).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(new Date(periodEnd('month', at('2027-02-01T00:00:00Z'))).toISOString()).toBe('2027-03-01T00:00:00.000Z');
  });

  it('lists every period a window touches', () => {
    const days = periodsCovering('day', at('2026-12-01T23:00:00Z'), at('2026-12-03T01:00:00Z'));
    expect(days.map((start) => new Date(start).toISOString().slice(0, 10))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('names partitions by their start and reads the start back', () => {
    const start = at('2026-11-30T00:00:00Z');
    expect(partitionName('1m', start)).toBe('frames_1m_p20261130');
    expect(partitionStart('1m', 'frames_1m_p20261130')).toBe(start);
    expect(partitionStart('1m', 'frames_1m_p20261201')).toBeNull();
    expect(partitionStart('raw', 'frames_1m_p20261130')).toBeNull();
    expect(partitionStart('raw', 'something_else')).toBeNull();
  });
});

describe('retention', () => {
  it('needs coarser tiers to outlive finer ones', () => {
    expect(retentionProblem(DEFAULT_RETENTION)).toBeNull();
    expect(retentionProblem({ rawDays: 30, minuteDays: 14, hourDays: 0 })).toBe('settings.retention.order');
    expect(retentionProblem({ rawDays: 7, minuteDays: 90, hourDays: 30 })).toBe('settings.retention.order');
    expect(retentionProblem({ rawDays: 7, minuteDays: 90, hourDays: 90 })).toBeNull();
  });

  it('keeps everything forever unless a limit is set, and forever outlives any number of days', () => {
    expect(DEFAULT_RETENTION).toEqual({ rawDays: 0, minuteDays: 0, hourDays: 0 });
    expect(retentionProblem({ rawDays: 0, minuteDays: 30, hourDays: 0 })).toBe('settings.retention.order');
    expect(retentionProblem({ rawDays: 14, minuteDays: 0, hourDays: 365 })).toBe('settings.retention.order');
    expect(retentionProblem({ rawDays: 14, minuteDays: 0, hourDays: 0 })).toBeNull();
    for (const tier of ['raw', '1m', '1h'] as const) expect(retentionCutoff(DEFAULT_RETENTION, tier, Date.UTC(2030, 0, 1))).toBeNull();
  });

  it('raises a coarser tier to the finer one, forever included', () => {
    expect(normalizeRetention({ rawDays: 0, minuteDays: 30, hourDays: 365 })).toEqual({ rawDays: 0, minuteDays: 0, hourDays: 0 });
    expect(normalizeRetention({ rawDays: 30, minuteDays: 14, hourDays: 20 })).toEqual({ rawDays: 30, minuteDays: 30, hourDays: 30 });
    expect(normalizeRetention({ rawDays: 14, minuteDays: 30, hourDays: 0 })).toEqual({ rawDays: 14, minuteDays: 30, hourDays: 0 });
  });

  it('keeps hourly rollups forever at zero', () => {
    const now = at('2026-12-10T00:00:00Z');
    expect(retentionCutoff({ rawDays: 14, minuteDays: 90, hourDays: 0 }, '1h', now)).toBeNull();
    expect(new Date(retentionCutoff({ rawDays: 14, minuteDays: 90, hourDays: 0 }, 'raw', now) ?? 0).toISOString()).toBe('2026-11-26T00:00:00.000Z');
  });

  it('drops only partitions that end at or before the cutoff', () => {
    const names = ['frames_raw_p20261124', 'frames_raw_p20261125', 'frames_raw_p20261126', 'frames_raw_p20261127', 'not_ours'];
    expect(expiredPartitions('raw', names, at('2026-11-26T12:00:00Z'))).toEqual(['frames_raw_p20261124', 'frames_raw_p20261125']);
    expect(expiredPartitions('raw', names, null)).toEqual([]);
  });
});

describe('chart ranges', () => {
  it('knows its ranges', () => {
    expect(RANGE_KEYS).toEqual(['15m', '1h', '6h', '24h', '7d', '30d', '90d', '1y']);
    expect(isRange('30d')).toBe(true);
    expect(isRange('toString')).toBe(false);
    expect(isRange(null)).toBe(false);
  });

  it('keeps every range to a readable number of points', () => {
    for (const key of RANGE_KEYS) {
      const { seconds, bucketSec } = RANGES[key];
      expect(seconds / bucketSec).toBeLessThanOrEqual(400);
      expect(seconds / bucketSec).toBeGreaterThanOrEqual(24);
    }
  });

  it('reads a long range from hourly rollups and the newest part from finer tiers', () => {
    const now = at('2026-12-10T10:30:20Z');
    const segments = planSeries('7d', now, { '1m': at('2026-12-10T10:27:00Z'), '1h': at('2026-12-10T10:00:00Z') });
    expect(segments.map((segment) => [segment.tier, new Date(segment.from).toISOString(), new Date(segment.to).toISOString()])).toEqual([
      ['1h', '2026-12-03T10:30:20.000Z', '2026-12-10T10:00:00.000Z'],
      ['1m', '2026-12-10T10:00:00.000Z', '2026-12-10T10:27:00.000Z'],
      ['raw', '2026-12-10T10:27:00.000Z', '2026-12-10T10:30:20.000Z'],
    ]);
  });

  it('falls back to finer tiers when nothing is rolled up yet', () => {
    const now = at('2026-12-10T10:30:00Z');
    const segments = planSeries('24h', now, { '1m': null, '1h': null });
    expect(segments).toEqual([{ tier: 'raw', from: now - 86_400_000, to: now }]);
  });

  it('reads short ranges straight from raw frames', () => {
    const now = at('2026-12-10T10:30:00Z');
    expect(planSeries('1h', now, { '1m': now, '1h': now }).map((segment) => segment.tier)).toEqual(['raw']);
  });
});

describe('rollup windows', () => {
  it('starts at the oldest frame the first time and stops at the newest complete bucket', () => {
    const window = rollupWindow({ granularitySec: 60, watermark: null, oldest: at('2026-12-10T08:00:42Z'), newest: at('2026-12-10T08:05:30Z'), maxBuckets: 360 });
    expect(window && [new Date(window.from).toISOString(), new Date(window.to).toISOString()]).toEqual(['2026-12-10T08:00:00.000Z', '2026-12-10T08:05:00.000Z']);
  });

  it('continues from the watermark in bounded steps', () => {
    const window = rollupWindow({ granularitySec: 3600, watermark: at('2026-12-01T00:00:00Z'), oldest: null, newest: at('2026-12-20T00:00:00Z'), maxBuckets: 168 });
    expect(window && new Date(window.to).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('has nothing to do when caught up or empty', () => {
    expect(rollupWindow({ granularitySec: 60, watermark: at('2026-12-10T08:05:00Z'), oldest: null, newest: at('2026-12-10T08:05:59Z'), maxBuckets: 10 })).toBeNull();
    expect(rollupWindow({ granularitySec: 60, watermark: null, oldest: null, newest: at('2026-12-10T08:05:00Z'), maxBuckets: 10 })).toBeNull();
  });
});
