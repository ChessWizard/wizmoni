import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('Paged flow and backup run history on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const base = Date.UTC(2026, 10, 1, 12);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  async function project(name: string) {
    const created = await prisma.project.create({ data: { slug: `${name}-${suffix}`, name: `${name} ${suffix}` } });
    projects.push(created.id);
    return created;
  }

  async function walk<T extends { id: string }>(read: (cursor: string | null) => Promise<{ items: T[]; next: string | null }>): Promise<{ pages: number[]; items: T[] }> {
    const pages: number[] = [];
    const items: T[] = [];
    let cursor: string | null = null;
    do {
      const page = await read(cursor);
      pages.push(page.items.length);
      items.push(...page.items);
      cursor = page.next;
    } while (cursor && pages.length < 20);
    return { pages, items };
  }

  it('pages flow runs newest first without repeating rows that share a time, per flow and per project', async () => {
    const { flowRunsPage } = await import('@/services/flows/history');
    const owner = await project('history-flows');
    const stranger = await project('history-flows-other');
    const flow = (projectId: string, name: string) => prisma.flow.create({ data: { projectId, name, trigger: { type: 'external' }, action: { type: 'notify', severity: 'INFO', message: 'x' }, token: `${name}-${suffix}-${Math.random().toString(36).slice(2)}` } });
    const first = await flow(owner.id, 'first');
    const second = await flow(owner.id, 'second');
    const foreign = await flow(stranger.id, 'foreign');
    const rows = Array.from({ length: 65 }, (_, index) => ({ flowId: index % 3 === 0 ? second.id : first.id, projectId: owner.id, outcome: 'DRY_RUN' as const, reasonKey: 'flow.reason.notify', detail: { cause: 'interval', params: { index } }, at: new Date(base - Math.floor(index / 4) * 60_000) }));
    await prisma.flowRun.createMany({ data: rows });
    await prisma.flowRun.createMany({ data: Array.from({ length: 5 }, () => ({ flowId: foreign.id, projectId: stranger.id, outcome: 'ACTED' as const, reasonKey: 'flow.reason.notify', detail: {}, at: new Date(base) })) });

    const all = await walk((cursor) => flowRunsPage(owner.id, { cursor }));
    expect(all.pages).toEqual([30, 30, 5]);
    expect(new Set(all.items.map((item) => item.id)).size).toBe(65);
    expect(all.items.every((item, index) => index === 0 || all.items[index - 1].at >= item.at)).toBe(true);
    expect(all.items.every((item) => item.flowId !== foreign.id)).toBe(true);
    expect(all.items[0]).toMatchObject({ outcome: 'DRY_RUN', reasonKey: 'flow.reason.notify', cause: 'interval', error: null });
    expect(all.items[0].params.flow).toBeDefined();

    const only = await walk((cursor) => flowRunsPage(owner.id, { flowId: second.id, cursor, size: 10 }));
    expect(only.items).toHaveLength(22);
    expect(only.pages).toEqual([10, 10, 2]);
    expect(only.items.every((item) => item.flowId === second.id && item.flowName === 'second')).toBe(true);

    expect((await flowRunsPage(owner.id, { flowId: foreign.id })).items).toEqual([]);
    expect((await flowRunsPage(owner.id, { cursor: 'not-a-cursor' })).items).toHaveLength(30);
  });

  it('pages backup runs newest first, per policy and per project', async () => {
    const { backupRunsPage } = await import('@/services/backups/history');
    const owner = await project('history-backups');
    const stranger = await project('history-backups-other');
    const resource = await prisma.resource.create({ data: { projectId: owner.id, kind: 'postgres', name: `db-${suffix}`, config: {} } });
    const foreignResource = await prisma.resource.create({ data: { projectId: stranger.id, kind: 'postgres', name: `db-other-${suffix}`, config: {} } });
    const policy = (projectId: string, resourceId: string, name: string) => prisma.backupPolicy.create({ data: { projectId, resourceId, name, strategy: 'pg_dump', options: {} } });
    const nightly = await policy(owner.id, resource.id, 'nightly');
    const hourly = await policy(owner.id, resource.id, 'hourly');
    const foreign = await policy(stranger.id, foreignResource.id, 'foreign');
    await prisma.backupRun.createMany({
      data: Array.from({ length: 45 }, (_, index) => ({ projectId: owner.id, policyId: index % 2 ? hourly.id : nightly.id, trigger: 'schedule', status: index === 0 ? ('RUNNING' as const) : ('SUCCEEDED' as const), startedAt: new Date(base - Math.floor(index / 3) * 3_600_000), bytes: BigInt(1024 * (index + 1)), items: [{ name: 'dump.sql', bytes: 1024, location: 'local://dump.sql' }], destinations: [{ name: 'local', kind: 'local', location: '/backups/dump.sql', verified: true, manifest: { encrypted: true } }] })),
    });
    await prisma.backupRun.create({ data: { projectId: stranger.id, policyId: foreign.id, trigger: 'manual', status: 'FAILED', startedAt: new Date(base), error: 'boom' } });

    const all = await walk((cursor) => backupRunsPage(owner.id, { cursor }));
    expect(all.pages).toEqual([30, 15]);
    expect(new Set(all.items.map((item) => item.id)).size).toBe(45);
    expect(all.items.every((item, index) => index === 0 || all.items[index - 1].startedAt >= item.startedAt)).toBe(true);
    expect(all.items.some((item) => item.policyId === foreign.id)).toBe(false);
    const sample = all.items.find((item) => item.status === 'SUCCEEDED')!;
    expect(sample.bytes).toBeGreaterThan(0);
    expect(sample.destinations[0]).toEqual({ name: 'local', kind: 'local', location: '/backups/dump.sql', verified: true, encrypted: true });

    const hourlyRuns = await walk((cursor) => backupRunsPage(owner.id, { policyId: hourly.id, cursor }));
    expect(hourlyRuns.items).toHaveLength(22);
    expect(hourlyRuns.items.every((item) => item.policyName === 'hourly')).toBe(true);
    expect((await backupRunsPage(owner.id, { policyId: foreign.id })).items).toEqual([]);
  });
});
