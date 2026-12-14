import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const bq = vi.hoisted(() => ({ rows: [] as Record<string, string | null>[], calls: [] as { sql: string; params: unknown[] }[] }));
vi.mock('@/services/gcp/bigquery', () => ({
  bigQuery: vi.fn(async (_credential: string, _project: string, sql: string, params: unknown[]) => {
    bq.calls.push({ sql, params });
    return { rows: bq.rows, bytesProcessed: 1000, bytesBilled: 10_485_760 };
  }),
}));

describe.skipIf(!url)('costs on PostgreSQL', () => {
  let prisma: typeof Client;
  let projectId = '';
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    const project = await prisma.project.create({ data: { slug: `cost-test-${Date.now()}`, name: 'cost test' } });
    projectId = project.id;
    const gcp = await prisma.credential.create({ data: { projectId, kind: 'gcp-service-account', name: 'gcp' } });
    const docker = await prisma.credential.create({ data: { projectId, kind: 'docker-engine', name: 'host-1' } });
    ids.gcp = gcp.id;
    ids.docker = docker.id;
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'edge', credentialId: gcp.id, config: { platform: 'cloud_run_service', cloudRun: { project: 'prod', region: 'europe-west4', name: 'edge' } } } });
    const small = await prisma.resource.create({ data: { projectId, kind: 'worker', name: 'small', credentialId: docker.id, config: { platform: 'docker', docker: { container: 'small', composeProject: '', composeService: '' } } } });
    const big = await prisma.resource.create({ data: { projectId, kind: 'worker', name: 'big', credentialId: docker.id, config: { platform: 'docker', docker: { container: 'big', composeProject: '', composeService: '' } } } });
    ids.api = api.id;
    ids.small = small.id;
    ids.big = big.id;
    await prisma.resourceState.create({ data: { resourceId: small.id, derived: { platformInfo: { cpuLimit: '1', memoryLimit: '512Mi', instances: 1 } } } });
    await prisma.resourceState.create({ data: { resourceId: big.id, derived: { platformInfo: { cpuLimit: '3', memoryLimit: '1Gi', instances: 1 } } } });
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.delete({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('syncs the export, matches resources, spreads entered prices and honours assignments', async () => {
    const { syncCostSource } = await import('@/services/costs/sync');
    const { costReport } = await import('@/services/costs/read');
    const { parseCostQuery } = await import('@/core/costs/query');
    const now = Date.parse('2026-12-10T12:00:00Z');
    const line = (day: string, resource: string, service: string, cost: string, credits = '0') => ({ day, account: 'prod', service, sku: 'CPU', resource_name: resource, global_name: '', region: 'europe-west4', currency: 'USD', cost, credits, usage_amount: '1', unit: 'hour' });
    bq.rows = [line('2026-12-08', 'edge', 'Cloud Run', '4', '-1'), line('2026-12-09', 'edge', 'Cloud Run', '6'), line('2026-12-09', 'lb-1', 'Cloud Load Balancing', '2')];
    const source = await prisma.costSource.create({
      data: { projectId, kind: 'gcp-billing-export', name: 'billing', credentialId: ids.gcp, config: { table: 'prod-billing.billing.gcp_billing_export_resource_v1_X', jobProject: 'prod-billing', location: '', projects: [], timeZone: 'UTC', backfillDays: 30, maxGb: 5 } },
    });
    const outcome = await syncCostSource(source.id, 'auto', now);
    expect(outcome).toMatchObject({ lines: 3, from: '2026-11-10', to: '2026-12-10', error: null });
    expect(bq.calls[0].params).toContainEqual({ name: 'from_day', type: 'STRING', value: '2026-11-10' });
    expect(bq.calls[0].params).toContainEqual({ name: 'to_day', type: 'STRING', value: '2026-12-11' });
    const stored = await prisma.costSource.findUniqueOrThrow({ where: { id: source.id } });
    expect(stored.lastFullAt?.getTime()).toBe(now);
    expect(Number(stored.lastBytes)).toBe(10_485_760);

    bq.rows = [line('2026-12-09', 'edge', 'Cloud Run', '8')];
    await syncCostSource(source.id, 'recent', now);
    expect(await prisma.costLine.count({ where: { sourceId: source.id } })).toBe(1);
    bq.rows = [line('2026-12-08', 'edge', 'Cloud Run', '4', '-1'), line('2026-12-09', 'edge', 'Cloud Run', '6'), line('2026-12-09', 'lb-1', 'Cloud Load Balancing', '2')];
    await syncCostSource(source.id, 'full', now);

    await prisma.costRate.create({ data: { projectId, name: 'docker host', credentialId: ids.docker, monthly: (365 / 12) * 8, currency: 'USD', split: 'cpu', startsOn: new Date('2026-12-09T00:00:00Z') } });

    const query = parseCostQuery({ range: 'custom', from: '2026-12-08', to: '2026-12-10', group: 'resource' }, '2026-12-10');
    const first = await costReport(projectId, query, now);
    const total = (id: string) => first.report.groups.find((group) => group.key === id)?.total ?? 0;
    expect(total(ids.api)).toBeCloseTo(9);
    expect(total(ids.small)).toBeCloseTo(2 * 8 * 0.25);
    expect(total(ids.big)).toBeCloseTo(2 * 8 * 0.75);
    expect(first.report.unassigned).toBeCloseTo(2);
    expect(first.unassignedItems).toEqual([{ key: 'prod/lb-1', label: 'lb-1', service: 'Cloud Load Balancing', account: 'prod', total: 2 }]);
    expect(first.report.credits).toBeCloseTo(-1);
    expect(first.report.origins.rate).toBeCloseTo(16);

    await prisma.costAssignment.create({ data: { projectId, sourceId: source.id, key: 'prod/lb-1', resourceId: ids.api } });
    const second = await costReport(projectId, query, now);
    expect(second.report.groups.find((group) => group.key === ids.api)?.total).toBeCloseTo(11);
    expect(second.report.unassigned).toBe(0);

    const scoped = await costReport(projectId, parseCostQuery({ range: 'custom', from: '2026-12-08', to: '2026-12-10', group: 'service', r: ids.api }, '2026-12-10'), now);
    expect(scoped.report.groups.map((group) => [group.key, group.total])).toEqual([
      ['Cloud Run', 9],
      ['Cloud Load Balancing', 2],
    ]);
    expect(scoped.unassignedItems).toEqual([]);
  });
});
