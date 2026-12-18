import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('resources with settings that cannot be read', () => {
  let prisma: typeof Client;
  const suffix = Math.random().toString(36).slice(2, 8);
  let projectId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= 'test-secret-that-is-long-enough-for-wizmoni';
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('keeps them out of every list, names them for the panel and still opens them for editing', async () => {
    const { clusterMembers, getResource, getResourceDraft, invalidResources, listResources } = await import('@/services/resources/repo');
    const project = await prisma.project.create({ data: { slug: `ri-${suffix}`, name: `Invalid ${suffix}` } });
    projectId = project.id;
    const cluster = await prisma.resource.create({ data: { projectId, kind: 'cluster', name: 'cache-cluster', config: { memberKind: 'redis' } } });
    const good = await prisma.resource.create({ data: { projectId, kind: 'postgres', name: 'good-db', config: { address: 'db.internal' } } });
    const bad = await prisma.resource.create({ data: { projectId, kind: 'postgres', name: 'bad-db', config: { url: 'postgres://old' } } });
    const goodCache = await prisma.resource.create({ data: { projectId, kind: 'redis', name: 'cache-a', config: { platform: 'self_managed', address: 'redis://cache-a:6379' }, clusterId: cluster.id } });
    await prisma.resource.create({ data: { projectId, kind: 'redis', name: 'cache-b', config: { platform: 'self_managed' }, clusterId: cluster.id } });

    const listed = await listResources(projectId);
    expect(listed.map((resource) => resource.name)).toContain('good-db');
    expect(listed.map((resource) => resource.name)).not.toContain('bad-db');
    expect((await clusterMembers(cluster.id)).map((resource) => resource.id)).toEqual([goodCache.id]);
    expect(await getResource(bad.id)).toBeNull();
    expect((await getResource(good.id))?.config).toMatchObject({ address: 'db.internal', port: 5432 });

    const invalid = await invalidResources(projectId);
    expect(invalid.map((resource) => resource.name).sort()).toEqual(['bad-db', 'cache-b']);
    const badRow = invalid.find((resource) => resource.id === bad.id);
    expect(badRow).toMatchObject({ name: 'bad-db', kind: 'postgres' });
    expect(badRow?.issue).toMatch(/^address: /);

    const draft = await getResourceDraft(bad.id);
    expect(draft).toMatchObject({ name: 'bad-db', kind: 'postgres', config: { url: 'postgres://old' } });
    expect(draft?.configIssue).toMatch(/^address: /);
    expect((await getResourceDraft(good.id))?.configIssue).toBeNull();
  });
});
