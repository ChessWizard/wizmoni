import { describe, expect, it } from 'vitest';
import type { DashboardSources } from '@/core/dashboards/model';
import { readWidgets } from '@/core/dashboards/model';
import { retainedPlan } from '@/core/metrics/tiers';
import { MAX_REPORT_DAYS, customWindow, dateInput, parseDateInput, periodPresets, reportFileName, requestedWindow, sendReportSchema } from '@/core/reports/model';
import { reportBlock } from '@/services/reports/build';
import { reportContext } from '@/services/reports/parts';

const IST = 'Europe/Istanbul';
const NOW = Date.UTC(2026, 11, 15, 12, 0);
const DAY = 86_400_000;

describe('custom report periods', () => {
  it('reads whole days in the chosen time zone and includes the end day', () => {
    expect(customWindow({ startDate: '2026-11-01', endDate: '2026-11-30', timeZone: IST, now: NOW })).toEqual({ from: Date.UTC(2026, 9, 31, 21, 0), to: Date.UTC(2026, 10, 30, 21, 0) });
    expect(customWindow({ startDate: '2026-11-01', endDate: '2026-11-30', timeZone: 'UTC', now: NOW })).toEqual({ from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 11, 1) });
  });

  it('includes the end minute of a timed period', () => {
    expect(customWindow({ startDate: '2026-12-14T09:30', endDate: '2026-12-14T17:45', timeZone: IST, now: NOW })).toEqual({ from: Date.UTC(2026, 11, 14, 6, 30), to: Date.UTC(2026, 11, 14, 14, 46) });
    expect(customWindow({ startDate: '2026-12-14T09:30', endDate: '2026-12-14T09:30', timeZone: IST, now: NOW })).toEqual({ from: Date.UTC(2026, 11, 14, 6, 30), to: Date.UTC(2026, 11, 14, 6, 31) });
    expect(customWindow({ startDate: '2026-12-01T00:00', endDate: '2026-12-01T23:59', timeZone: IST, now: NOW })).toEqual(customWindow({ startDate: '2026-12-01', endDate: '2026-12-01', timeZone: IST, now: NOW }));
  });

  it('stops a period that runs into the future at now', () => {
    expect(customWindow({ startDate: '2026-12-15', endDate: '2026-12-31', timeZone: IST, now: NOW })).toEqual({ from: Date.UTC(2026, 11, 14, 21, 0), to: NOW });
  });

  it('follows daylight saving changes', () => {
    const spring = customWindow({ startDate: '2026-03-29', endDate: '2026-03-29', timeZone: 'Europe/Berlin', now: NOW });
    expect(spring).toEqual({ from: Date.UTC(2026, 2, 28, 23, 0), to: Date.UTC(2026, 2, 29, 22, 0) });
    const autumn = customWindow({ startDate: '2026-10-25', endDate: '2026-10-25', timeZone: 'Europe/Berlin', now: NOW });
    expect(autumn && 'to' in autumn ? autumn.to - autumn.from : 0).toBe(25 * 3_600_000);
  });

  it('rejects dates it cannot read and periods out of bounds', () => {
    const error = (startDate: string | null, endDate: string | null, timeZone = IST) => {
      const result = customWindow({ startDate, endDate, timeZone, now: NOW });
      return 'error' in result ? result.error : null;
    };
    expect(error('2026-02-30', '2026-03-01')).toBe('dashboards.report.error.dates');
    expect(error('2026-13-01', '2026-12-01')).toBe('dashboards.report.error.dates');
    expect(error('yesterday', '2026-12-01')).toBe('dashboards.report.error.dates');
    expect(error('2026-12-01T24:00', '2026-12-02')).toBe('dashboards.report.error.dates');
    expect(error('2026-12-01', null)).toBe('dashboards.report.error.dates');
    expect(error('2026-12-01', '2026-12-02', 'Mars/Olympus')).toBe('dashboards.report.error.dates');
    expect(error('2026-12-10', '2026-12-09')).toBe('dashboards.report.error.order');
    expect(error('2026-12-10T10:00', '2026-12-10T09:59')).toBe('dashboards.report.error.order');
    expect(error('2026-12-16', '2026-12-20')).toBe('dashboards.report.error.future');
    expect(error('2025-01-01', '2026-01-05')).toBe('dashboards.report.error.tooLong');
    expect(error('2025-01-01', '2026-01-01')).toBeNull();
    expect(MAX_REPORT_DAYS).toBe(366);
  });

  it('parses only plain dates and minutes', () => {
    expect(parseDateInput(' 2026-12-14T09:30 ')).toEqual({ year: 2026, month: 12, day: 14, hour: 9, minute: 30, timed: true });
    expect(parseDateInput('2026-12-14 09:30')?.timed).toBe(true);
    expect(parseDateInput('2026-12-14')).toEqual({ year: 2026, month: 12, day: 14, hour: 0, minute: 0, timed: false });
    expect(parseDateInput('2026-12-14T09:30:00Z')).toBeNull();
    expect(parseDateInput('1969-12-31')).toBeNull();
    expect(parseDateInput(undefined)).toBeNull();
  });

  it('offers calendar presets in the viewer zone', () => {
    const now = Date.UTC(2026, 11, 15, 21, 30);
    expect(dateInput(now, IST)).toBe('2026-12-16T00:30');
    expect(periodPresets(now, IST)).toEqual([
      { key: 'today', startDate: '2026-12-16T00:00', endDate: '2026-12-16T23:59' },
      { key: 'yesterday', startDate: '2026-12-15T00:00', endDate: '2026-12-15T23:59' },
      { key: 'thisWeek', startDate: '2026-12-14T00:00', endDate: '2026-12-16T23:59' },
      { key: 'lastWeek', startDate: '2026-12-07T00:00', endDate: '2026-12-13T23:59' },
      { key: 'thisMonth', startDate: '2026-12-01T00:00', endDate: '2026-12-16T23:59' },
      { key: 'lastMonth', startDate: '2026-11-01T00:00', endDate: '2026-11-30T23:59' },
    ]);
    const newYear = Date.UTC(2027, 0, 1, 9, 0);
    expect(Object.fromEntries(periodPresets(newYear, IST).map((preset) => [preset.key, `${preset.startDate}/${preset.endDate}`]))).toMatchObject({
      yesterday: '2026-12-31T00:00/2026-12-31T23:59',
      thisWeek: '2026-12-28T00:00/2027-01-01T23:59',
      lastWeek: '2026-12-21T00:00/2026-12-27T23:59',
      lastMonth: '2026-12-01T00:00/2026-12-31T23:59',
    });
    for (const preset of periodPresets(now, IST)) {
      const window = customWindow({ ...preset, timeZone: IST, now });
      expect('from' in window && window.to <= now && window.from < window.to).toBe(true);
    }
  });

  it('reads startDate and endDate from a query string', () => {
    expect(requestedWindow(new URLSearchParams('format=pdf&range=7d'), IST, NOW)).toBeNull();
    expect(requestedWindow(new URLSearchParams('startDate=2026-11-01&endDate=2026-11-30'), IST, NOW)).toEqual({ from: Date.UTC(2026, 9, 31, 21, 0), to: Date.UTC(2026, 10, 30, 21, 0) });
    expect(requestedWindow(new URLSearchParams('startDate=2026-11-01'), IST, NOW)).toEqual({ error: 'dashboards.report.error.dates' });
    expect(sendReportSchema.parse({ channelId: 'c', range: '24h', formats: ['pdf'], timeZone: IST, startDate: '2026-11-01', endDate: '2026-11-30' })).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-30' });
  });

  it('names custom period files after the period', () => {
    const base = { title: 'Ödeme Özeti', generatedAt: NOW, timeZone: IST, range: 'custom' as const };
    expect(reportFileName({ ...base, from: Date.UTC(2026, 9, 31, 21, 0), to: Date.UTC(2026, 10, 30, 21, 0) }, 'pdf')).toBe('odeme-ozeti-2026-11-01_2026-11-30.pdf');
    expect(reportFileName({ ...base, from: Date.UTC(2026, 11, 13, 21, 0), to: Date.UTC(2026, 11, 14, 21, 0) }, 'xlsx')).toBe('odeme-ozeti-2026-12-14.xlsx');
    expect(reportFileName({ ...base, from: Date.UTC(2026, 11, 14, 6, 30), to: Date.UTC(2026, 11, 14, 14, 46) }, 'zip')).toBe('odeme-ozeti-2026-12-14-09-30_2026-12-14-17-45.zip');
    expect(reportFileName({ title: 'Ödeme Özeti', generatedAt: Date.UTC(2026, 11, 15, 21, 30), timeZone: IST, range: '24h' }, 'pdf')).toBe('odeme-ozeti-2026-12-16-00-30.pdf');
  });
});

describe('metric tiers for a custom period', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0);
  const kept = { rawDays: 14, minuteDays: 30, hourDays: 365 };
  const forever = { rawDays: 0, minuteDays: 0, hourDays: 0 };

  it('reads the finest tier that still holds the period', () => {
    expect(retainedPlan({ from: now - 2 * 3_600_000, to: now }, 240, kept, now)).toEqual({ tier: 'raw', bucketSec: 30 });
    expect(retainedPlan({ from: now - 20 * DAY, to: now - 20 * DAY + 2 * 3_600_000 }, 240, kept, now)).toEqual({ tier: '1m', bucketSec: 60 });
    expect(retainedPlan({ from: now - 61 * DAY, to: now - 60 * DAY }, 240, kept, now)).toEqual({ tier: '1h', bucketSec: 3600 });
    expect(retainedPlan({ from: now - 61 * DAY, to: now - 60 * DAY }, 240, forever, now)).toEqual({ tier: '1m', bucketSec: 360 });
  });

  it('keeps a year to about the requested number of points', () => {
    const plan = retainedPlan({ from: now - 366 * DAY, to: now }, 240, forever, now);
    expect(plan).toEqual({ tier: '1h', bucketSec: 133_200 });
    expect((366 * DAY) / 1000 / plan.bucketSec).toBeLessThanOrEqual(240);
  });
});

describe('report blocks for a custom period', () => {
  const sources: DashboardSources = { resources: [{ id: 'r1', name: 'orders-db', kind: 'postgres' }], relations: [], slos: [{ id: 'slo1', name: 'Ödeme' }], checks: [{ id: 'c1', name: 'Ana sayfa' }], budgets: [], schedules: [] };
  const from = Date.UTC(2026, 9, 31, 21, 0);
  const to = Date.UTC(2026, 10, 30, 21, 0);
  const context = reportContext({ locale: 'tr', timeZone: IST, sources, from, to, custom: true, safeErrors: false });
  const live = reportContext({ locale: 'tr', timeZone: IST, sources, from, to, safeErrors: false });
  const [findings, incidents, slo, check, resources, bound, unbound] = readWidgets([
    { id: 'f', kind: 'findings', title: '', w: 6, h: 2 },
    { id: 'i', kind: 'incidents', title: '', w: 6, h: 2, scope: 'recent' },
    { id: 'o', kind: 'slo', title: '', w: 3, h: 1, sloId: 'slo1' },
    { id: 'c', kind: 'check', title: '', w: 3, h: 1, checkId: 'c1' },
    { id: 'r', kind: 'resources', title: '', w: 6, h: 2 },
    { id: 'q1', kind: 'query', title: 'Bağlı', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'SELECT 1 WHERE at >= to_timestamp({{from}})' }, view: 'table' },
    { id: 'q2', kind: 'query', title: 'Serbest', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'SELECT 1' }, view: 'table' },
  ]);
  const finding = (resolvedAt: number | null) => ({ id: `f${resolvedAt}`, ruleKey: 'consumer.redelivery', params: {}, severity: 'CRIT' as const, status: resolvedAt ? 'RESOLVED' : 'OPEN', resourceName: 'orders-db', since: from + DAY, resolvedAt });

  it('lists findings active in the period with when they cleared', () => {
    const block = reportBlock(context, findings, { kind: 'data', data: { kind: 'findings', items: [finding(from + 2 * DAY), finding(null)], total: 2 } });
    expect(block?.table?.columns.map((column) => column.label)).toEqual(['Önem', 'Bulgu', 'Kaynak', 'Başlangıç', 'Çözüldü']);
    expect(block?.table?.rows[0][4].v).toBe(from + 2 * DAY);
    expect(block?.table?.rows[1][4].t).toBe('—');
    expect(block?.note).toBe('Dönem içinde herhangi bir anda etkin olan bulgular');
    expect(reportBlock(context, findings, { kind: 'data', data: { kind: 'findings', items: [], total: 0 } })?.paragraphs).toEqual(['Bu dönemde etkin bulgu yoktu.']);
    expect(reportBlock(live, findings, { kind: 'data', data: { kind: 'findings', items: [finding(null)], total: 1 } })?.table?.columns).toHaveLength(4);
  });

  it('counts incidents that started and resolved in the period', () => {
    const item = { id: 'i1', number: 12, title: 'Ödeme yavaş', leadRuleKey: null, leadParams: {}, severity: 'WARN' as const, status: 'RESOLVED', startedAt: from + DAY, resolvedAt: from + DAY + 3_600_000, owner: 'Ayşe' };
    const block = reportBlock(context, incidents, { kind: 'data', data: { kind: 'incidents', items: [item], open: 0, acknowledged: 0, period: { started: 3, resolved: 2 } } });
    expect(block?.note).toBe('Dönemde 3 olay başladı, 2 olay çözüldü');
    expect(block?.table?.columns.map((column) => column.label)).toContain('Çözüldü');
    expect(block?.table?.rows[0]).toHaveLength(7);
    expect(reportBlock(context, incidents, { kind: 'data', data: { kind: 'incidents', items: [], open: 0, acknowledged: 0, period: { started: 0, resolved: 0 } } })?.paragraphs).toEqual(['Bu dönemde etkin olay yoktu.']);
  });

  it('shows the SLI of the period next to the budget at its end', () => {
    const data = { kind: 'slo' as const, found: true, id: 'slo1', name: 'Ödeme', enabled: true, objective: 99.9, windowDays: 30, sli: 0.9995, remaining: 0.5, hoursLeft: 120, firing: [] };
    const block = reportBlock(context, slo, { kind: 'data', data: { ...data, periodSli: 0.998 } });
    expect(block?.facts?.map((fact) => fact.label)).toEqual(['Dönem içi SLI', 'Kalan hata bütçesi', 'Tükenmeye kalan süre']);
    expect(block?.facts?.[0].tone).toBe('crit');
    expect(block?.note).toBe('SLI ve hata bütçesi dönem sonu itibarıyladır.');
    expect(reportBlock(live, slo, { kind: 'data', data })?.facts?.map((fact) => fact.label)).toContain('Tetiklenen alarmlar');
  });

  it('reports uptime and latency of a check over the period', () => {
    const data = { kind: 'check' as const, found: true, id: 'c1', name: 'Ana sayfa', checkKind: 'http', target: 'https://example.com', enabled: true, lastOk: true, failures: 0, failAfter: 3, latencyMs: 80, lastRunAt: to, lastError: null, uptime24h: 1 };
    const tone = (uptime: number | null) => reportBlock(context, check, { kind: 'data', data: { ...data, period: { uptime, latencyAvg: 120.4, latencyMax: 900 } } })?.value?.tone;
    expect(tone(1)).toBe('ok');
    expect(tone(0.995)).toBe('warn');
    expect(tone(0.9)).toBe('crit');
    expect(tone(null)).toBeNull();
    const block = reportBlock(context, check, { kind: 'data', data: { ...data, period: { uptime: 0.995, latencyAvg: 120.4, latencyMax: 900 } } });
    expect(block?.value?.caption).toBe('http · dönem içi erişilebilirlik');
    expect(block?.facts?.map((fact) => fact.value)).toEqual(['https://example.com', '120 ms', '900 ms']);
  });

  it('marks what a custom period cannot narrow', () => {
    const run = { kind: 'query' as const, run: { table: { columns: [{ key: 'n', unit: 'number' as const }], rows: [{ n: 1 }], truncated: false }, ms: 4, ranAt: to, ranOn: ['orders-db'], failures: [], cached: false, window: { from: from / 1000, to: to / 1000 } } };
    expect(reportBlock(context, unbound, run)?.note).toContain('sorgu {{from}} ya da {{to}} kullanmadığı için rapor anındaki sonucu gösterir');
    expect(reportBlock(context, bound, run)?.note).not.toContain('{{from}}');
    expect(reportBlock(live, unbound, run)?.note).not.toContain('{{from}}');
    const state = reportBlock(context, resources, { kind: 'data', data: { kind: 'resources', items: [{ id: 'r1', name: 'orders-db', kind: 'postgres', status: 'UP', enabled: true, error: null, collectedAt: to }] } });
    expect(state?.note).toContain('durumlar raporun oluşturulduğu andakidir');
  });
});
