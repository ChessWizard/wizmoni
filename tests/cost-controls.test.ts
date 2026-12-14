import { describe, expect, it } from 'vitest';
import type { BudgetDefinition } from '@/core/costs/budgets';
import { budgetHits, budgetInputSchema, evaluateBudget, readThresholds, scopedRows } from '@/core/costs/budgets';
import type { CostRow } from '@/core/costs/query';
import { addDays, buildReport, parseCostQuery } from '@/core/costs/query';
import type { BilledLine, GceDisk, GceInstance } from '@/core/costs/savings';
import { idleAddresses, idleDisks, monthlyCost, oversize, percentile, stoppedVms } from '@/core/costs/savings';
import { costSettingsInput, readCostSettings, volumeKeysFor } from '@/core/costs/settings';
import { dailyVolumes, lastCompleteCostDay, localDay, monthlyAt, unitDays, unitShares, unitSummary } from '@/core/costs/unit';

function row(day: string, cost: number, extra: Partial<CostRow> = {}): CostRow {
  return { day, cost, credits: 0, currency: 'USD', resourceId: 'r1', resourceName: 'api', kind: 'api', service: 'Cloud Run', sku: 'CPU', region: 'europe-west4', account: 'prod', source: 'billing', origin: 'billing', ...extra };
}

function daily(from: string, to: string, cost: number, extra: Partial<CostRow> = {}): CostRow[] {
  const out: CostRow[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) out.push(row(day, cost, extra));
  return out;
}

function budget(extra: Partial<BudgetDefinition> = {}): BudgetDefinition {
  return { id: 'b1', name: 'Production', amount: 300, currency: 'USD', scope: 'project', resourceId: null, service: null, thresholds: [50, 90, 100], forecast: true, enabled: true, ...extra };
}

const money = (value: number) => `$${value.toFixed(2)}`;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-13T12:00:00Z');

describe('budget input', () => {
  it('normalises what the form sends', () => {
    const value = budgetInputSchema.parse({ name: ' Prod ', amount: 500, currency: 'usd', scope: 'project', resourceId: 'r1', service: 'Cloud Run', thresholds: [100, 50, 50, 80] });
    expect(value).toMatchObject({ name: 'Prod', currency: 'USD', resourceId: null, service: null, thresholds: [50, 80, 100], forecast: true, enabled: true });
  });

  it('needs the target of a narrow budget and sane thresholds', () => {
    const messages = (input: unknown) => {
      const parsed = budgetInputSchema.safeParse(input);
      return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
    };
    const base = { name: 'x', amount: 10, currency: 'USD', thresholds: [100] };
    expect(messages({ ...base, scope: 'resource' })).toContain('costs.budget.error.resource');
    expect(messages({ ...base, scope: 'service', service: '' })).toContain('costs.budget.error.service');
    expect(messages({ ...base, scope: 'project', amount: 0 })).toContain('costs.budget.error.amount');
    expect(messages({ ...base, scope: 'project', thresholds: [1, 2, 3, 4, 5, 6, 7] })).toContain('costs.budget.error.thresholds');
    expect(messages({ ...base, scope: 'project', thresholds: [12.5] })).toContain('costs.budget.error.thresholds');
    expect(messages({ ...base, scope: 'project', currency: 'dollars' })).toContain('costs.error.currency');
  });

  it('reads stored thresholds defensively', () => {
    expect(readThresholds([90, 'x', 50, 90, -1])).toEqual([50, 90]);
    expect(readThresholds(null)).toEqual([50, 90, 100]);
  });
});

describe('budget status', () => {
  const rows = daily('2026-11-01', '2026-12-12', 10);

  it('warns from the forecast before the spend gets there', () => {
    const status = evaluateBudget(budget(), rows, '2026-12-13');
    expect(status).toMatchObject({ month: '2026-12', spent: 120, forecast: 310, reached: null, next: 50, level: 'warn', forecastOver: true, runRate: 10, lastMonth: 300, lastDataDay: '2026-12-12', daysLeft: 18 });
    expect(status.share).toBeCloseTo(0.4);
    expect(status.perDayLeft).toBeCloseTo(180 / 19);
    expect(status.cumulative).toHaveLength(12);
    expect(status.cumulative[11]).toEqual({ day: '2026-12-12', value: 120 });
    const hits = budgetHits(budget(), status, money);
    expect(hits).toEqual([expect.objectContaining({ ruleKey: 'cost.budgetForecast', severity: 'WARN', subject: 'b1:2026-12', params: expect.objectContaining({ forecast: '$310.00', amount: '$300.00', share: 103 }) })]);
  });

  it('stays quiet on the forecast when its alert is off', () => {
    const status = evaluateBudget(budget({ forecast: false }), rows, '2026-12-13');
    expect(status.level).toBe('ok');
    expect(budgetHits(budget({ forecast: false }), status, money)).toEqual([]);
  });

  it('raises the highest threshold passed, critical from 100%', () => {
    const half = evaluateBudget(budget({ amount: 200 }), rows, '2026-12-13');
    expect(half).toMatchObject({ reached: 50, next: 90, level: 'warn' });
    const halfHits = budgetHits(budget({ amount: 200 }), half, money);
    expect(halfHits.map((hit) => [hit.ruleKey, hit.subject, hit.severity])).toEqual([
      ['cost.budget', 'b1:2026-12:50', 'WARN'],
      ['cost.budgetForecast', 'b1:2026-12', 'WARN'],
    ]);
    expect(halfHits[0]).toMatchObject({ params: { threshold: 50, share: 60, spent: '$120.00' } });
    const over = evaluateBudget(budget({ amount: 100 }), rows, '2026-12-13');
    expect(over).toMatchObject({ reached: 100, level: 'crit', remaining: -20, perDayLeft: null });
    expect(budgetHits(budget({ amount: 100 }), over, money).map((hit) => [hit.subject, hit.severity])).toEqual([
      ['b1:2026-12:50', 'WARN'],
      ['b1:2026-12:90', 'WARN'],
      ['b1:2026-12:100', 'CRIT'],
    ]);
    expect(budgetHits(budget({ amount: 100, enabled: false }), over, money)).toEqual([]);
  });

  it('counts credits, keeps other currencies out and says so', () => {
    const mixed = [...daily('2026-12-01', '2026-12-10', 10, { credits: -2 }), row('2026-12-05', 50, { currency: 'EUR' })];
    const status = evaluateBudget(budget({ amount: 1000 }), mixed, '2026-12-13');
    expect(status.spent).toBe(80);
    expect(status.otherCurrencies).toEqual(['EUR']);
  });

  it('has no level without recent data', () => {
    const status = evaluateBudget(budget(), daily('2026-09-01', '2026-09-30', 10), '2026-12-13');
    expect(status.level).toBe('none');
    expect(budgetHits(budget(), status, money)).toEqual([]);
  });

  it('projects entered prices from today and the bill from its last day', () => {
    const rates = daily('2026-12-01', '2026-12-13', 5, { origin: 'rate', source: 'rate' });
    const status = evaluateBudget(budget({ amount: 1000 }), [...daily('2026-12-01', '2026-12-11', 10), ...rates], '2026-12-13');
    expect(status.spent).toBe(110 + 65);
    expect(status.forecast).toBe(110 + 10 * 20 + 65 + 5 * 18);
    const report = buildReport([...daily('2026-12-01', '2026-12-11', 10), ...rates], parseCostQuery({ range: 'mtd' }, '2026-12-13'), '2026-12-13');
    expect(report.month.forecast).toBe(status.forecast);
  });

  it('narrows rows to the scope, a cluster with its members', () => {
    const scoped = [row('2026-12-01', 1, { resourceId: 'c1' }), row('2026-12-01', 2, { resourceId: 'm1' }), row('2026-12-01', 4, { resourceId: 'x' }), row('2026-12-01', 8, { resourceId: null, service: 'Networking' })];
    expect(scopedRows(scoped, { scope: 'resource', resourceId: 'c1', service: null }, new Set(['c1', 'm1'])).map((item) => item.cost)).toEqual([1, 2]);
    expect(scopedRows(scoped, { scope: 'resource', resourceId: 'x', service: null }, null).map((item) => item.cost)).toEqual([4]);
    expect(scopedRows(scoped, { scope: 'service', resourceId: null, service: 'Networking' }, null).map((item) => item.cost)).toEqual([8]);
    expect(scopedRows(scoped, { scope: 'project', resourceId: null, service: null }, null)).toHaveLength(4);
  });
});

describe('unit cost', () => {
  it('turns hourly rates into local days', () => {
    const start = Date.parse('2026-12-10T00:00:00Z');
    const points = Array.from({ length: 48 }, (_, index) => ({ at: start + index * 3_600_000, rate: 10 }));
    const utc = dailyVolumes(points, 'UTC');
    expect(utc.get('2026-12-10')).toEqual({ volume: 864_000, hours: 24 });
    const istanbul = dailyVolumes(points, 'Europe/Istanbul');
    expect(istanbul.get('2026-12-10')?.hours).toBe(21);
    expect(istanbul.get('2026-12-12')?.hours).toBe(3);
    expect(localDay(Date.parse('2026-12-10T22:30:00Z'), 'Europe/Istanbul')).toBe('2026-12-11');
  });

  it('counts only days with a bill and at least 20 hours of the metric', () => {
    const costs = new Map([
      ['2026-12-01', 50],
      ['2026-12-02', 60],
      ['2026-12-03', 70],
    ]);
    const volumes = new Map([
      ['2026-12-01', { volume: 1_000_000, hours: 24 }],
      ['2026-12-02', { volume: 500_000, hours: 12 }],
      ['2026-12-04', { volume: 1_000_000, hours: 24 }],
    ]);
    const days = unitDays(costs, volumes, '2026-12-01', '2026-12-04');
    expect(days.map((day) => day.counted)).toEqual([true, false, false, false]);
    expect(days[0]).toMatchObject({ unit: 0.05, volume: 1_000_000 });
    expect(days[1].unit).toBeNull();
    expect(unitSummary(days)).toEqual({ cost: 50, volume: 1_000_000, unit: 0.05, days: 1, perDay: 1_000_000 });
  });

  it('splits the unit cost over the groups of the counted days', () => {
    const days = unitDays(
      new Map([
        ['2026-12-01', 30],
        ['2026-12-02', 30],
      ]),
      new Map([
        ['2026-12-01', { volume: 1_000_000, hours: 24 }],
        ['2026-12-02', { volume: 2_000_000, hours: 24 }],
      ]),
      '2026-12-01',
      '2026-12-02',
    );
    const shares = unitShares(
      [
        { key: 'a', label: 'api', resourceId: 'a', kind: 'api', byDay: new Map([['2026-12-01', 20], ['2026-12-02', 20], ['2026-11-30', 999]]) },
        { key: 'b', label: 'db', resourceId: 'b', kind: 'postgres', byDay: new Map([['2026-12-01', 10], ['2026-12-02', 10]]) },
        { key: 'c', label: 'idle', resourceId: null, kind: null, byDay: new Map() },
      ],
      days,
    );
    expect(shares.map((share) => share.key)).toEqual(['a', 'b']);
    expect(shares[0]).toMatchObject({ cost: 40, unit: 0.013333, share: 0.666667 });
  });

  it('projects a month at a volume and leaves the half-written bill day out', () => {
    expect(monthlyAt(0.02, 50_000_000)).toBe(30416.67);
    expect(lastCompleteCostDay('2026-12-12', '2026-12-13')).toBe('2026-12-11');
    expect(lastCompleteCostDay('2026-12-13', '2026-12-13')).toBe('2026-12-12');
    expect(lastCompleteCostDay('2026-12-08', '2026-12-13')).toBe('2026-12-08');
    expect(lastCompleteCostDay(null, '2026-12-13')).toBe('2026-12-12');
  });
});

describe('cost settings', () => {
  it('fills defaults and drops a broken stored value', () => {
    expect(readCostSettings({})).toEqual({ volume: null, anomalyAlerts: true, idleDays: 7, lastScan: null });
    expect(readCostSettings({ volume: { resourceId: 'r', key: 'nope' }, idleDays: 30 })).toMatchObject({ volume: null, idleDays: 30 });
    expect(costSettingsInput.safeParse({ volume: null, anomalyAlerts: true, idleDays: 0 }).success).toBe(false);
    expect(volumeKeysFor('worker')).toEqual(['worker.ack_rate', 'worker.arrival_rate']);
    expect(volumeKeysFor('postgres')).toEqual([]);
  });
});

describe('savings', () => {
  const old = new Date(NOW - 30 * DAY).toISOString();
  const recent = new Date(NOW - 2 * DAY).toISOString();

  it('finds disks attached to nothing for long enough', () => {
    const disks: GceDisk[] = [
      { name: 'orphan', zone: 'https://x/zones/europe-west4-a', sizeGb: '200', type: 'https://x/diskTypes/pd-ssd', creationTimestamp: old, selfLink: 'https://x/zones/europe-west4-a/disks/orphan' },
      { name: 'detached', zone: 'https://x/zones/europe-west4-a', sizeGb: '50', creationTimestamp: old, lastAttachTimestamp: old, lastDetachTimestamp: recent },
      { name: 'used', zone: 'https://x/zones/europe-west4-a', users: ['https://x/instances/vm'], creationTimestamp: old },
      { name: 'regional', region: 'https://x/regions/europe-west4', sizeGb: '10', creationTimestamp: old, lastAttachTimestamp: old, lastDetachTimestamp: old },
    ];
    const items = idleDisks('prod', disks, NOW, 7);
    expect(items.map((item) => item.name)).toEqual(['orphan', 'regional']);
    expect(items[0]).toMatchObject({ key: 'https://x/zones/europe-west4-a/disks/orphan', location: 'europe-west4-a', detail: { sizeGb: 200, type: 'pd-ssd', neverAttached: true } });
    expect(items[1]).toMatchObject({ key: 'idle-disk:prod/europe-west4/regional', detail: { neverAttached: false } });
  });

  it('finds reserved external addresses and long-stopped VMs', () => {
    const addresses = idleAddresses(
      'prod',
      [
        { name: 'spare', status: 'RESERVED', addressType: 'EXTERNAL', region: 'https://x/regions/europe-west4', creationTimestamp: old, address: '34.1.2.3' },
        { name: 'busy', status: 'IN_USE', creationTimestamp: old },
        { name: 'inside', status: 'RESERVED', addressType: 'INTERNAL', creationTimestamp: old },
        { name: 'fresh', status: 'RESERVED', creationTimestamp: recent },
      ],
      NOW,
      7,
    );
    expect(addresses.map((item) => item.name)).toEqual(['spare']);
    const disks: GceDisk[] = [{ name: 'boot', sizeGb: '20', selfLink: 'https://x/disks/boot' }];
    const instances: GceInstance[] = [
      { name: 'old-vm', status: 'TERMINATED', zone: 'https://x/zones/europe-west4-b', machineType: 'https://x/machineTypes/e2-standard-4', lastStopTimestamp: old, disks: [{ source: 'https://x/disks/boot', boot: true }] },
      { name: 'running', status: 'RUNNING', lastStopTimestamp: old },
      { name: 'just-stopped', status: 'TERMINATED', lastStopTimestamp: recent },
    ];
    const vms = stoppedVms('prod', instances, disks, NOW, 7);
    expect(vms).toHaveLength(1);
    expect(vms[0]).toMatchObject({ name: 'old-vm', location: 'europe-west4-b', detail: { machineType: 'e2-standard-4', disks: ['boot'], diskGb: 20 } });
  });

  it('suggests fewer instances, a lower minimum or a smaller size only with enough history', () => {
    const base = { instances: 6, minInstances: null, maxInstances: null, manualInstances: 6, scalingMode: 'MANUAL', cpuLimit: '2', memoryLimit: '1Gi', cpuPeak: 21, memoryPeak: 14, hours: 300, target: 0.7 };
    expect(oversize(base)).toMatchObject({ need: 0.3, action: { type: 'instances', from: 6, to: 2 }, saveShare: expect.closeTo(2 / 3, 5) });
    expect(oversize({ ...base, hours: 100 })).toBeNull();
    expect(oversize({ ...base, cpuPeak: 50 })).toBeNull();
    expect(oversize({ ...base, manualInstances: null, scalingMode: 'AUTOMATIC', instances: 4, minInstances: 4, maxInstances: 20 })).toMatchObject({ action: { type: 'minInstances', from: 4, to: 2 } });
    expect(oversize({ ...base, manualInstances: 1, instances: 1 })).toMatchObject({ action: { type: 'size', cpu: { from: 2, to: 1 }, memory: { from: 1024 ** 3, to: 1024 ** 3 / 2 } } });
    expect(oversize({ ...base, manualInstances: 2, instances: 2, cpuLimit: '0.25', memoryLimit: '256Mi' })).toBeNull();
    expect(percentile([5, 1, 9, 3, 7, 2, 8, 4, 6, 10], 0.95)).toBe(10);
    expect(percentile([], 0.95)).toBeNull();
  });

  it('prices an item from its own lines on the bill', () => {
    const lines: BilledLine[] = [
      { day: '2026-12-01', account: 'prod', service: 'Compute Engine', resourceName: 'orphan', globalName: '', cost: 1, credits: 0, currency: 'USD' },
      { day: '2026-12-02', account: 'prod', service: 'Compute Engine', resourceName: 'x', globalName: '//compute.googleapis.com/projects/prod/zones/a/disks/orphan', cost: 1, credits: -0.2, currency: 'USD' },
      { day: '2026-12-02', account: 'other', service: 'Compute Engine', resourceName: 'orphan', globalName: '', cost: 50, credits: 0, currency: 'USD' },
      { day: '2026-12-02', account: 'prod', service: 'Cloud Storage', resourceName: 'orphan', globalName: '', cost: 50, credits: 0, currency: 'USD' },
      { day: '2026-12-02', account: 'prod', service: 'Cloud Run', resourceName: 'api', globalName: '', cost: 6, credits: 0, currency: 'USD', resourceId: 'r1' },
    ];
    expect(monthlyCost({ kind: 'idle-disk', name: 'orphan', account: 'prod', resourceId: null, detail: {} }, lines)).toEqual({ monthly: Math.round((1.8 / 2) * (365 / 12) * 100) / 100, currency: 'USD' });
    expect(monthlyCost({ kind: 'oversized', name: 'api', account: '', resourceId: 'r1', detail: {} }, lines)).toEqual({ monthly: Math.round(6 * (365 / 12) * 100) / 100, currency: 'USD' });
    expect(monthlyCost({ kind: 'idle-address', name: 'spare', account: 'prod', resourceId: null, detail: {} }, lines)).toBeNull();
  });
});
