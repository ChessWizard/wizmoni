import { describe, expect, it } from 'vitest';
import { MAX_WINDOW_DAYS, isDashboardWindow, readDashboardWindow } from '@/core/dashboards/model';
import { resolvePeriod } from '@/features/dashboards/components/board-period';

const now = Date.UTC(2026, 11, 16, 12, 0);
const day = 86_400_000;

describe('custom dashboard time range', () => {
  it('reads a past window from the request and stops it at now', () => {
    expect(readDashboardWindow(String(now - 45 * day), String(now - day), now)).toEqual({ from: now - 45 * day, to: now - day });
    expect(readDashboardWindow(now - 2 * day, now + 5 * day, now)).toEqual({ from: now - 2 * day, to: now });
    expect(readDashboardWindow(now - (MAX_WINDOW_DAYS + 1) * day, now, now)).toBeNull();
    expect(readDashboardWindow(now - day, now - 2 * day, now)).toBeNull();
    expect(readDashboardWindow(now + day, now + 2 * day, now)).toBeNull();
    expect(readDashboardWindow('x', now, now)).toBeNull();
    expect(readDashboardWindow(null, now, now)).toBeNull();
    expect(isDashboardWindow('30d')).toBe(false);
    expect(isDashboardWindow({ from: 1, to: 2 })).toBe(true);
  });

  it('turns the picked dates into a window in the viewer time zone', () => {
    expect(resolvePeriod('2026-10-01', '2026-11-30', 'Europe/Istanbul', now)).toEqual({ from: Date.UTC(2026, 8, 30, 21, 0), to: Date.UTC(2026, 10, 30, 21, 0), startDate: '2026-10-01', endDate: '2026-11-30' });
    expect(resolvePeriod('2026-12-15T09:30', '2026-12-15T10:29', 'UTC', now)).toMatchObject({ from: Date.UTC(2026, 11, 15, 9, 30), to: Date.UTC(2026, 11, 15, 10, 30) });
    expect(resolvePeriod('2026-12-10', '2026-12-01', 'UTC', now)).toEqual({ error: 'dashboards.period.error.order' });
    expect(resolvePeriod('2026-12-20', '2026-12-21', 'UTC', now)).toEqual({ error: 'dashboards.period.error.future' });
    expect(resolvePeriod('2024-01-01', '2026-12-01', 'UTC', now)).toEqual({ error: 'dashboards.period.error.tooLong' });
    expect(resolvePeriod('', '2026-12-01', 'UTC', now)).toEqual({ error: 'dashboards.period.error' });
  });
});
