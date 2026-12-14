import { describe, expect, it } from 'vitest';
import { billingLine, billingSql, BILLING_TABLE_PATTERN, isDetailedExport, partitionMissing } from '@/core/costs/billing';
import type { HostTarget } from '@/core/hosts/target';
import { owns, ownerOf, itemKey } from '@/core/costs/match';
import type { CostRow } from '@/core/costs/query';
import { addDays, anomaliesOf, buildReport, costQueryParams, fetchWindow, monthOutlook, OTHER, parseCostQuery, UNASSIGNED, weekStart } from '@/core/costs/query';
import { dailyOf, rateRows, shares } from '@/core/costs/rates';
import { syncWindow } from '@/services/costs/sync';

function row(day: string, cost: number, extra: Partial<CostRow> = {}): CostRow {
  return { day, cost, credits: 0, currency: 'USD', resourceId: 'r1', resourceName: 'api', kind: 'api', service: 'Cloud Run', sku: 'CPU', region: 'europe-west4', account: 'prod', source: 'billing', origin: 'billing', ...extra };
}

describe('cost query', () => {
  it('reads ranges, steps and filters from link parameters', () => {
    const query = parseCostQuery({ range: 'mtd', group: 'service', r: 'a,b', metric: 'gross' }, '2026-12-10');
    expect(query).toMatchObject({ from: '2026-12-01', to: '2026-12-10', granularity: 'day', groupBy: 'service', metric: 'gross', resources: ['a', 'b'] });
    expect(parseCostQuery({ range: '12m' }, '2026-12-10')).toMatchObject({ from: '2026-01-01', granularity: 'month' });
    expect(parseCostQuery({ range: 'custom', from: '2026-12-09', to: '2026-11-01' }, '2026-12-10')).toMatchObject({ from: '2026-11-01', to: '2026-12-09', granularity: 'day' });
    expect(parseCostQuery({ range: 'lastMonth' }, '2026-03-15')).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    const back = parseCostQuery(Object.fromEntries(costQueryParams(query)), '2026-12-10');
    expect(back).toEqual(query);
  });

  it('starts weeks on Monday', () => {
    expect(weekStart('2026-12-10')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
  });

  it('fetches the previous period and last month as well', () => {
    const query = parseCostQuery({ range: '7d' }, '2026-12-10');
    expect(fetchWindow(query, '2026-12-10')).toEqual({ from: '2026-11-01', to: '2026-12-10' });
  });
});

describe('cost report', () => {
  const today = '2026-12-10';
  const rows: CostRow[] = [];
  for (let index = 0; index < 20; index += 1) {
    const day = addDays('2026-11-21', index);
    rows.push(row(day, 10));
    rows.push(row(day, 5, { resourceId: 'r2', resourceName: 'db', kind: 'postgres', service: 'Compute Engine', sku: 'Disk' }));
    rows.push(row(day, 1, { resourceId: null, resourceName: 'lb', kind: null, service: 'Networking', credits: -0.5 }));
  }

  it('totals, groups and compares with the previous period', () => {
    const query = parseCostQuery({ range: '7d', group: 'resource' }, today);
    const report = buildReport(rows, query, today);
    expect(report.days).toBe(7);
    expect(report.total).toBeCloseTo(7 * (10 + 5 + 0.5));
    expect(report.gross).toBeCloseTo(7 * 16);
    expect(report.credits).toBeCloseTo(-3.5);
    expect(report.previousTotal).toBeCloseTo(7 * 15.5);
    expect(report.change).toBeCloseTo(0);
    expect(report.groups.map((group) => group.key)).toEqual(['r1', 'r2', UNASSIGNED]);
    expect(report.groups[0].share).toBeCloseTo(70 / 108.5);
    expect(report.unassigned).toBeCloseTo(3.5);
    expect(report.buckets).toHaveLength(7);
    expect(report.buckets[0].values.r1).toBe(10);
  });

  it('narrows to resources and leaves unassigned out of a resource view', () => {
    const query = parseCostQuery({ range: '7d', group: 'service', r: 'r2' }, today);
    const report = buildReport(rows, query, today, new Set(['r2']));
    expect(report.total).toBeCloseTo(35);
    expect(report.groups.map((group) => group.key)).toEqual(['Compute Engine']);
  });

  it('folds groups beyond the series limit into Other', () => {
    const many = Array.from({ length: 12 }, (_, index) => row('2026-12-09', 12 - index, { resourceId: `x${index}`, resourceName: `x${index}` }));
    const report = buildReport(many, parseCostQuery({ range: '7d' }, today), today);
    expect(report.series).toHaveLength(9);
    expect(report.series.at(-1)).toBe(OTHER);
    const bucket = report.buckets.find((item) => item.key === '2026-12-09');
    expect(bucket?.values[OTHER]).toBe(4 + 3 + 2 + 1);
  });

  it('keeps other currencies apart', () => {
    const report = buildReport([row('2026-12-09', 10), row('2026-12-09', 3, { currency: 'EUR' })], parseCostQuery({ range: '7d' }, today), today);
    expect(report.currency).toBe('USD');
    expect(report.total).toBe(10);
    expect(report.otherCurrencies).toEqual([{ currency: 'EUR', total: 3 }]);
  });

  it('forecasts the month from the recent run rate', () => {
    const totals = new Map<string, number>();
    for (let day = '2026-11-01'; day <= '2026-12-09'; day = addDays(day, 1)) totals.set(day, day < '2026-12-01' ? 10 : 20);
    const outlook = monthOutlook(totals, '2026-12-10', '2026-12-09');
    expect(outlook.toDate).toBe(180);
    expect(outlook.lastMonth).toBe(300);
    expect(outlook.runRate).toBe(20);
    expect(outlook.forecast).toBe(180 + 20 * 22);
  });

  it('flags a day far above its last two weeks', () => {
    const totals = new Map<string, number>();
    for (let day = '2026-11-01'; day <= '2026-11-30'; day = addDays(day, 1)) totals.set(day, 10 + (day.endsWith('5') ? 1 : 0));
    totals.set('2026-11-25', 40);
    const found = anomaliesOf(totals, '2026-11-01', '2026-11-30');
    expect(found.map((item) => item.day)).toEqual(['2026-11-25']);
    expect(found[0].ratio).toBeGreaterThan(3);
  });
});

describe('entered prices', () => {
  it('turns a monthly price into days', () => {
    expect(dailyOf(365)).toBeCloseTo(12);
  });

  it('shares by limits and falls back to equal parts', () => {
    const targets = [
      { resourceId: 'a', name: 'a', kind: 'worker', weight: 1 },
      { resourceId: 'b', name: 'b', kind: 'worker', weight: 3 },
    ];
    expect(shares(targets, 'cpu')).toEqual([0.25, 0.75]);
    expect(shares([...targets, { resourceId: 'c', name: 'c', kind: 'nats', weight: null }], 'cpu')).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it('spreads a price over its days and resources, never into the future', () => {
    const rows = rateRows(
      { id: 'p', name: 'host', monthly: 365 / 12 * 2, currency: 'EUR', split: 'equal', startsOn: '2026-12-05', endsOn: null, account: 'docker', targets: [{ resourceId: 'a', name: 'a', kind: 'worker', weight: 1 }, { resourceId: 'b', name: 'b', kind: 'worker', weight: 1 }] },
      '2026-12-01',
      '2026-12-31',
      '2026-12-10',
    );
    expect(new Set(rows.map((item) => item.day)).size).toBe(6);
    expect(rows.reduce((sum, item) => sum + item.cost, 0)).toBeCloseTo(12);
    expect(rows.every((item) => item.origin === 'rate' && item.currency === 'EUR')).toBe(true);
  });
});

describe('matching billed items to resources', () => {
  const run = { type: 'cloud_run_service', project: 'prod', region: 'europe-west4', name: 'edge' } as const;
  it('matches Cloud Run by name, region and project', () => {
    expect(owns(run, { account: 'prod', service: 'Cloud Run', resourceName: 'edge', globalName: '', region: 'europe-west4' })).toBe(true);
    expect(owns(run, { account: 'prod', service: 'Cloud Run', resourceName: '', globalName: '//run.googleapis.com/projects/prod/locations/europe-west4/services/edge', region: 'europe-west4' })).toBe(true);
    expect(owns(run, { account: 'staging', service: 'Cloud Run', resourceName: 'edge', globalName: '', region: 'europe-west4' })).toBe(false);
    expect(owns(run, { account: 'prod', service: 'Compute Engine', resourceName: 'edge', globalName: '', region: 'europe-west4' })).toBe(false);
  });

  it('matches VMs with their disks and Memorystore instances', () => {
    const vm: HostTarget = { type: 'gce', project: 'prod', zone: 'europe-west4-a', instance: 'nats-1', disks: ['nats-1-data'] };
    expect(owns(vm, { account: 'prod', service: 'Compute Engine', resourceName: 'nats-1-data', globalName: '', region: 'europe-west4' })).toBe(true);
    expect(owns(vm, { account: 'prod', service: 'Compute Engine', resourceName: '', globalName: '//compute.googleapis.com/projects/prod/zones/europe-west4-a/instances/nats-1', region: 'europe-west4' })).toBe(true);
    const redis = { type: 'memorystore', project: 'prod', region: 'europe-west4', instance: 'cache' } as const;
    expect(owns(redis, { account: 'prod', service: 'Cloud Memorystore for Redis', resourceName: '', globalName: '//redis.googleapis.com/projects/prod/locations/europe-west4/instances/cache', region: 'europe-west4' })).toBe(true);
  });

  it('lets a hand assignment win', () => {
    const item = { account: 'prod', service: 'Cloud Load Balancing', resourceName: 'lb', globalName: '', region: '' };
    expect(ownerOf(item, [{ resourceId: 'r1', host: run }], new Map([[itemKey(item), 'r9']]))).toBe('r9');
    expect(ownerOf(item, [{ resourceId: 'r1', host: run }], new Map())).toBeNull();
  });
});

describe('billing export', () => {
  it('accepts only export table names', () => {
    expect(BILLING_TABLE_PATTERN.test('acme-billing.billing_export.gcp_billing_export_resource_v1_0A1B2C_3D4E5F_6A7B8C')).toBe(true);
    expect(BILLING_TABLE_PATTERN.test('example.com:acme-billing.ds.gcp_billing_export_v1_X')).toBe(true);
    expect(BILLING_TABLE_PATTERN.test('acme.ds.users; DROP TABLE x')).toBe(false);
    expect(BILLING_TABLE_PATTERN.test('acme-billing.ds.other_table')).toBe(false);
    expect(isDetailedExport('p-roject.ds.gcp_billing_export_resource_v1_X')).toBe(true);
  });

  it('builds a parameterised query, with and without the partition filter', () => {
    const sql = billingSql('acme-billing.ds.gcp_billing_export_resource_v1_X', true);
    expect(sql).toContain('`acme-billing.ds.gcp_billing_export_resource_v1_X`');
    expect(sql).toContain('resource.global_name');
    expect(sql).toContain('_PARTITIONTIME');
    expect(sql).toContain('@from_day');
    const standard = billingSql('acme-billing.ds.gcp_billing_export_v1_X', false);
    expect(standard).not.toContain('resource.name');
    expect(standard).not.toContain('_PARTITIONTIME');
    expect(partitionMissing('Unrecognized name: _PARTITIONTIME at [17:7]')).toBe(true);
  });

  it('reads result rows', () => {
    expect(billingLine({ day: '2026-12-01', account: 'p', service: 's', sku: 'k', resource_name: 'n', global_name: 'g', region: 'r', currency: 'EUR', cost: '1.5', credits: '-0.25', usage_amount: null, unit: null })).toMatchObject({ cost: 1.5, credits: -0.25, usage: null });
    expect(billingLine({ day: 'bad' })).toBeNull();
  });

  it('reads everything first, then recent days, and the last two months once a day', () => {
    const config = { table: 'a.b.gcp_billing_export_v1_x', jobProject: 'a', location: '', projects: [], timeZone: 'UTC', backfillDays: 90, maxGb: 50 };
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(syncWindow({ lastSyncAt: null, lastFullAt: null, config }, now, 'auto')).toEqual({ from: '2026-09-11', to: '2026-12-10', full: true });
    expect(syncWindow({ lastSyncAt: new Date(now - 7 * 3_600_000), lastFullAt: new Date(now - 3_600_000), config }, now, 'auto')).toEqual({ from: '2026-12-03', to: '2026-12-10', full: false });
    expect(syncWindow({ lastSyncAt: new Date(now - 7 * 3_600_000), lastFullAt: new Date(now - 25 * 3_600_000), config }, now, 'auto')).toEqual({ from: '2026-11-01', to: '2026-12-10', full: true });
  });
});
