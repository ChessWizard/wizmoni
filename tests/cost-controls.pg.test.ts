import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as StoreModule from '@/services/metrics/store';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

type Point = { at: number; avg: number; min: number; max: number };

const fake = vi.hoisted(() => ({
  inventory: new Map<string, { disks: unknown[]; addresses: unknown[]; instances: unknown[] } | string>(),
  calls: [] as string[],
  series: new Map<string, Record<string, { at: number; avg: number; min: number; max: number }[]>>(),
}));

vi.mock('@/services/gcp/inventory', () => ({
  computeInventory: vi.fn(async (_credentialId: string | null, project: string) => {
    fake.calls.push(project);
    const value = fake.inventory.get(project);
    if (typeof value === 'string') throw new Error(value);
    return value ?? { disks: [], addresses: [], instances: [] };
  }),
}));

vi.mock('@/services/metrics/store', async (importOriginal) => ({
  ...(await importOriginal<typeof StoreModule>()),
  readWindow: vi.fn(async (resourceId: string, keys: string[], window: { from: number; to: number; tier: string; bucketSec: number }) => {
    const stored = fake.series.get(resourceId) ?? {};
    const series = Object.fromEntries(keys.map((key) => [key, (stored[key] ?? []).filter((point) => point.at >= window.from && point.at < window.to)]));
    return { from: window.from, to: window.to, bucketSec: window.bucketSec, tiers: [window.tier], series };
  }),
}));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-13T12:00:00Z');

function hourly(from: number, to: number, value: (at: number) => number): Point[] {
  const out: Point[] = [];
  for (let at = from; at < to; at += HOUR) {
    const v = value(at);
    out.push({ at, avg: v, min: v, max: v });
  }
  return out;
}

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

describe.skipIf(!url)('cost controls on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function project(name: string): Promise<{ id: string; slug: string }> {
    const created = await prisma.project.create({ data: { slug: `cost-ctl-${name}-${suffix}`, name: `cost ${name}` } });
    projects.push(created.id);
    return { id: created.id, slug: created.slug };
  }

  async function lines(projectId: string, sourceId: string, list: string[], make: (day: string) => { account?: string; service?: string; resourceName?: string; globalName?: string; cost: number; credits?: number }) {
    await prisma.costLine.createMany({
      data: list.map((day) => {
        const line = make(day);
        return {
          projectId,
          sourceId,
          day: new Date(`${day}T00:00:00Z`),
          account: line.account ?? 'prod',
          service: line.service ?? 'Cloud Run',
          sku: 'CPU',
          resourceName: line.resourceName ?? 'edge',
          globalName: line.globalName ?? '',
          region: 'europe-west4',
          currency: 'USD',
          cost: line.cost,
          credits: line.credits ?? 0,
        };
      }),
    });
  }

  async function source(projectId: string, credentialId: string | null, projectsList: string[] = []) {
    return prisma.costSource.create({
      data: { projectId, kind: 'gcp-billing-export', name: 'billing', credentialId, config: { table: 'b.billing.gcp_billing_export_resource_v1_X', jobProject: 'b', location: '', projects: projectsList, timeZone: 'UTC', backfillDays: 30, maxGb: 5 } },
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  it('turns budgets and an unusual day into findings and clears them', async () => {
    const { saveBudget, deleteBudget, budgetRows, costAlertTick } = await import('@/services/costs/budgets');
    const { writeCostSettings } = await import('@/services/costs/settings');
    const { budgetInputSchema } = await import('@/core/costs/budgets');
    const { id: projectId } = await project('alerts');
    const credential = await prisma.credential.create({ data: { projectId, kind: 'gcp-service-account', name: 'gcp' } });
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'edge', credentialId: credential.id, config: { platform: 'cloud_run_service', cloudRun: { project: 'prod', region: 'europe-west4', name: 'edge' } } } });
    const billing = await source(projectId, credential.id);
    await lines(projectId, billing.id, days('2026-11-01', '2026-12-12'), (day) => ({ cost: day === '2026-12-11' ? 40 : 10 }));

    const whole = await saveBudget(projectId, null, budgetInputSchema.parse({ name: 'Whole', amount: 200, currency: 'usd', scope: 'project', thresholds: [50, 90, 100] }));
    const edge = await saveBudget(projectId, null, budgetInputSchema.parse({ name: 'Edge', amount: 1000, currency: 'USD', scope: 'resource', resourceId: api.id, thresholds: [80] }));
    const storage = await saveBudget(projectId, null, budgetInputSchema.parse({ name: 'Storage', amount: 50, currency: 'USD', scope: 'service', service: 'Cloud Storage', thresholds: [100] }));
    expect(await saveBudget(projectId, null, budgetInputSchema.parse({ name: 'Whole', amount: 1, currency: 'USD', scope: 'project', thresholds: [100] }))).toEqual({ error: 'costs.budget.error.taken' });
    expect(await saveBudget(projectId, null, budgetInputSchema.parse({ name: 'Elsewhere', amount: 1, currency: 'USD', scope: 'resource', resourceId: 'nope', thresholds: [100] }))).toEqual({ error: 'costs.budget.error.resource' });
    if (!('id' in whole) || !('id' in edge) || !('id' in storage)) throw new Error('budgets not saved');

    const rows = await budgetRows(projectId, NOW);
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(byName.get('Whole')?.status).toMatchObject({ spent: 150, level: 'warn', reached: 50, forecastOver: true });
    expect(byName.get('Edge')?.status).toMatchObject({ spent: 150, level: 'ok' });
    expect(byName.get('Edge')?.resourceName).toBe('edge');
    expect(byName.get('Storage')?.status.level).toBe('none');

    await costAlertTick(NOW);
    const open = await prisma.finding.findMany({ where: { projectId, source: 'cost', status: 'OPEN' }, orderBy: { ruleKey: 'asc' } });
    expect(open.map((finding) => [finding.ruleKey, finding.scopeKey, finding.severity])).toEqual([
      ['cost.anomaly', 'anomaly:project', 'WARN'],
      ['cost.budget', `budget:${whole.id}`, 'WARN'],
      ['cost.budgetForecast', `budget:${whole.id}`, 'WARN'],
    ]);
    expect(open[0].params).toMatchObject({ day: '2026-12-11', total: '40.00 USD', baseline: '10.00 USD', ratio: 4 });
    expect(open[1].params).toMatchObject({ budget: 'Whole', threshold: 50, share: 75, spent: '150.00 USD', amount: '200.00 USD', month: '2026-12' });

    await writeCostSettings(projectId, { anomalyAlerts: false });
    await deleteBudget(projectId, whole.id);
    await costAlertTick(NOW);
    expect(await prisma.finding.count({ where: { projectId, source: 'cost', status: 'OPEN' } })).toBe(0);
    expect(await prisma.costBudget.count({ where: { projectId } })).toBe(2);
  });

  it('scans for idle disks, unused addresses, stopped VMs and oversized services and keeps decisions', async () => {
    const { scanSavings, savingRows, dismissSaving, restoreSaving, savingsTick, scanTargets } = await import('@/services/costs/savings');
    const { costSettings } = await import('@/services/costs/settings');
    const { id: projectId } = await project('savings');
    const credential = await prisma.credential.create({ data: { projectId, kind: 'gcp-service-account', name: 'gcp', meta: { label: 'gcp', project: 'prod-a' } } });
    const nats = await prisma.resource.create({ data: { projectId, kind: 'nats', name: 'nats-1', credentialId: credential.id, config: { host: 'gce', gce: { project: 'prod-a', zone: 'europe-west4-a', instance: 'nats-1', disks: ['nats-data'] } } } });
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'edge', credentialId: credential.id, config: { platform: 'cloud_run_service', cloudRun: { project: 'prod-a', region: 'europe-west4', name: 'edge' } } } });
    await prisma.resourceState.create({ data: { resourceId: api.id, derived: { platformInfo: { instances: 4, manualInstances: 4, minInstances: null, maxInstances: null, scalingMode: 'MANUAL', cpuLimit: '1', memoryLimit: '512Mi' } } } });
    fake.series.set(api.id, { 'platform.cpu': hourly(NOW - 14 * DAY, NOW, () => 14), 'platform.memory': hourly(NOW - 14 * DAY, NOW, () => 10) });
    const billing = await source(projectId, credential.id, ['prod-b']);
    const month = days('2026-11-12', '2026-12-12');
    await lines(projectId, billing.id, month, () => ({ account: 'prod-a', service: 'Compute Engine', resourceName: 'orphan', cost: 1 }));
    await lines(projectId, billing.id, month, () => ({ account: 'prod-a', service: 'Cloud Run', resourceName: 'edge', cost: 10 }));

    const old = new Date(NOW - 40 * DAY).toISOString();
    fake.inventory.set('prod-a', {
      disks: [
        { name: 'orphan', zone: 'https://x/zones/europe-west4-a', sizeGb: '100', creationTimestamp: old, selfLink: 'https://x/projects/prod-a/zones/europe-west4-a/disks/orphan' },
        { name: 'nats-data', zone: 'https://x/zones/europe-west4-a', sizeGb: '500', users: ['https://x/instances/nats-1'], creationTimestamp: old, selfLink: 'https://x/projects/prod-a/zones/europe-west4-a/disks/nats-data' },
      ],
      addresses: [{ name: 'spare-ip', status: 'RESERVED', addressType: 'EXTERNAL', region: 'https://x/regions/europe-west4', creationTimestamp: old, address: '34.0.0.1' }],
      instances: [{ name: 'nats-1', status: 'TERMINATED', zone: 'https://x/zones/europe-west4-a', machineType: 'https://x/machineTypes/e2-standard-2', lastStopTimestamp: old, disks: [{ source: 'https://x/projects/prod-a/zones/europe-west4-a/disks/nats-data', boot: true }] }],
    });
    fake.inventory.set('prod-b', '403 Required permission compute.disks.list');

    expect((await scanTargets(projectId)).map((target) => target.account).sort()).toEqual(['prod-a', 'prod-b']);
    const first = await scanSavings(projectId, NOW);
    expect(first).toMatchObject({ found: 4, accounts: ['prod-a'], errors: [{ account: 'prod-b', message: expect.stringContaining('403') }] });
    const settings = await costSettings(projectId);
    expect(settings.lastScan).toMatchObject({ at: NOW, found: 4, accounts: ['prod-a'] });

    const rows = await savingRows(projectId);
    const byKind = new Map(rows.map((row) => [row.kind, row]));
    expect(byKind.get('idle-disk')).toMatchObject({ name: 'orphan', monthly: Math.round(1 * (365 / 12) * 100) / 100, currency: 'USD', resourceId: null });
    expect(byKind.get('idle-address')).toMatchObject({ name: 'spare-ip', monthly: null });
    expect(byKind.get('stopped-vm')).toMatchObject({ name: 'nats-1', resourceId: nats.id, resourceName: 'nats-1', detail: expect.objectContaining({ disks: ['nats-data'], diskGb: 500 }) });
    const oversized = byKind.get('oversized');
    expect(oversized).toMatchObject({ resourceId: api.id, detail: expect.objectContaining({ action: 'instances', from: 4, to: 2, saveShare: 0.5 }) });
    expect(oversized?.monthly).toBeCloseTo(Math.round(10 * (365 / 12) * 0.5 * 100) / 100, 1);

    const disk = byKind.get('idle-disk');
    if (!disk) throw new Error('no disk');
    expect(await dismissSaving(projectId, disk.id, 'Ops', 'kept for audit')).toEqual({ name: 'orphan' });
    await scanSavings(projectId, NOW + HOUR);
    const kept = (await savingRows(projectId)).find((row) => row.kind === 'idle-disk');
    expect(kept).toMatchObject({ dismissedBy: 'Ops', note: 'kept for audit', firstSeenAt: NOW, lastSeenAt: NOW + HOUR });
    expect(kept?.dismissedAt).not.toBeNull();
    expect(await restoreSaving(projectId, disk.id)).toEqual({ name: 'orphan' });
    expect((await savingRows(projectId)).find((row) => row.kind === 'idle-disk')?.dismissedAt).toBeNull();

    fake.inventory.set('prod-a', '500 backend error');
    await prisma.resourceState.update({ where: { resourceId: api.id }, data: { derived: {} } });
    await scanSavings(projectId, NOW + 2 * HOUR);
    expect((await savingRows(projectId)).map((row) => row.kind).sort()).toEqual(['idle-address', 'idle-disk', 'oversized', 'stopped-vm']);
    await prisma.resourceState.update({ where: { resourceId: api.id }, data: { derived: { platformInfo: { instances: 4, manualInstances: 4, minInstances: null, maxInstances: null, scalingMode: 'MANUAL', cpuLimit: '1', memoryLimit: '512Mi' } } } });

    fake.inventory.set('prod-a', { disks: [], addresses: [], instances: [] });
    fake.series.set(api.id, { 'platform.cpu': hourly(NOW - 14 * DAY, NOW, () => 60), 'platform.memory': hourly(NOW - 14 * DAY, NOW, () => 10) });
    await scanSavings(projectId, NOW + 3 * HOUR);
    expect(await savingRows(projectId)).toEqual([]);

    const mine = () => fake.calls.filter((call) => call === 'prod-a').length;
    const calls = mine();
    await savingsTick(NOW + 4 * HOUR);
    expect(mine()).toBe(calls);
    await savingsTick(NOW + 28 * HOUR);
    expect(mine()).toBe(calls + 1);
    expect(await dismissSaving(projectId, 'missing', 'Ops', null)).toBeNull();
  });

  it('works out the cost per 1,000 messages from the bill and the chosen rate', async () => {
    const { unitCostReport } = await import('@/services/costs/unit');
    const { writeCostSettings } = await import('@/services/costs/settings');
    const { id: projectId } = await project('unit');
    const credential = await prisma.credential.create({ data: { projectId, kind: 'gcp-service-account', name: 'gcp' } });
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'edge', credentialId: credential.id, config: { platform: 'cloud_run_service', cloudRun: { project: 'prod', region: 'europe-west4', name: 'edge' } } } });
    const worker = await prisma.resource.create({ data: { projectId, kind: 'worker', name: 'fulfiller', credentialId: credential.id, config: { platform: 'cloud_run_service', cloudRun: { project: 'prod', region: 'europe-west4', name: 'fulfiller' } } } });
    const billing = await source(projectId, credential.id);
    await lines(projectId, billing.id, days('2026-11-20', '2026-12-12'), (day) => ({ cost: day >= '2026-12-05' ? 12 : 10 }));
    await lines(projectId, billing.id, days('2026-11-20', '2026-12-12'), () => ({ resourceName: 'fulfiller', cost: 6 }));
    fake.series.set(api.id, { 'api.request_rate': hourly(Date.parse('2026-11-15T00:00:00Z'), NOW, () => 100) });
    fake.series.set(worker.id, { 'worker.ack_rate': hourly(Date.parse('2026-11-15T00:00:00Z'), NOW, () => 50) });

    const report = await unitCostReport(projectId, '7d', NOW);
    expect(report).toMatchObject({ from: '2026-12-05', to: '2026-12-11', timeZone: 'UTC', currency: 'USD', hasCosts: true, source: { resourceId: api.id, key: 'api.request_rate', auto: true } });
    expect(report.current).toMatchObject({ days: 7, cost: 7 * 18, volume: 7 * 8_640_000, perDay: 8_640_000 });
    expect(report.current.unit).toBeCloseTo((18 / 8_640_000) * 1000, 6);
    expect(report.previous.unit).toBeCloseTo((16 / 8_640_000) * 1000, 6);
    expect(report.change).toBeCloseTo(0.125, 3);
    expect(report.days.at(-1)).toMatchObject({ day: '2026-12-11', counted: true });
    expect(report.resources.map((row) => [row.label, row.share])).toEqual([
      ['edge', expect.closeTo(12 / 18, 5)],
      ['fulfiller', expect.closeTo(6 / 18, 5)],
    ]);
    expect(report.options.map((option) => option.key).sort()).toEqual(['api.request_rate', 'worker.ack_rate', 'worker.arrival_rate']);

    await writeCostSettings(projectId, { volume: { resourceId: worker.id, key: 'worker.ack_rate' } });
    const chosen = await unitCostReport(projectId, '7d', NOW);
    expect(chosen.source).toMatchObject({ resourceId: worker.id, key: 'worker.ack_rate', auto: false });
    expect(chosen.current.unit).toBeCloseTo((18 / 4_320_000) * 1000, 6);

    fake.series.set(worker.id, { 'worker.ack_rate': hourly(Date.parse('2026-11-15T00:00:00Z'), NOW, (at) => (new Date(at).getUTCHours() < 6 && new Date(at).toISOString().startsWith('2026-12-10') ? Number.NaN : 50)).filter((point) => Number.isFinite(point.avg)) });
    const gap = await unitCostReport(projectId, '7d', NOW);
    expect(gap.days.find((day) => day.day === '2026-12-10')).toMatchObject({ counted: false, unit: null });
    expect(gap.current.days).toBe(6);
  });
});
