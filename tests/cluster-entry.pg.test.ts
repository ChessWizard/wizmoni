import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

type Role = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null } }));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/panel/locale', () => ({ getLocale: vi.fn(async () => 'en'), getTheme: vi.fn(async () => 'dark') }));

describe.skipIf(!url)('marking the entry streams of a NATS cluster on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function user(name: string, role: Role) {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('keeps the marked streams in the cluster config, only for people who may configure it, and audits each change', async () => {
    const { setEntryStreamAction } = await import('@/features/resources/actions');
    const project = await prisma.project.create({ data: { slug: `ce-${suffix}`, name: `cluster entry ${suffix}` } });
    projects.push(project.id);
    const admin = await user('ce-admin', 'ADMIN');
    const viewer = await user('ce-viewer', 'VIEWER');
    const cluster = await prisma.resource.create({ data: { projectId: project.id, kind: 'cluster', name: 'bus', config: { memberKind: 'nats', quorum: 2, note: 'main bus' } } });
    const redis = await prisma.resource.create({ data: { projectId: project.id, kind: 'cluster', name: 'cache', config: { memberKind: 'redis', quorum: null, note: '' } } });
    const configOf = async (id: string) => (await prisma.resource.findUniqueOrThrow({ where: { id } })).config as Record<string, unknown>;

    fake.user = viewer;
    await expect(setEntryStreamAction(cluster.id, { stream: 'INGEST', entry: true })).rejects.toThrow();
    expect((await configOf(cluster.id)).entryStreams).toBeUndefined();

    fake.user = admin;
    expect(await setEntryStreamAction(cluster.id, { stream: 'INGEST', entry: true })).toEqual({ entryStreams: ['INGEST'] });
    expect(await setEntryStreamAction(cluster.id, { stream: 'INGEST', entry: true })).toEqual({ entryStreams: ['INGEST'] });
    expect(await setEntryStreamAction(cluster.id, { stream: 'EVENTS', entry: true })).toEqual({ entryStreams: ['INGEST', 'EVENTS'] });
    expect(await configOf(cluster.id)).toMatchObject({ memberKind: 'nats', quorum: 2, note: 'main bus', entryStreams: ['INGEST', 'EVENTS'] });
    expect(await setEntryStreamAction(cluster.id, { stream: 'INGEST', entry: false })).toEqual({ entryStreams: ['EVENTS'] });
    expect(await setEntryStreamAction(cluster.id, { stream: ' ', entry: true })).toEqual({ error: 'form.error.invalid' });
    expect(await setEntryStreamAction(redis.id, { stream: 'INGEST', entry: true })).toEqual({ error: 'cluster.error.missing' });

    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: 'cluster.entryStreams.changed' }, orderBy: { at: 'asc' } });
    expect(audits).toHaveLength(4);
    expect(audits.every((entry) => entry.userId === admin.id)).toBe(true);
    expect(audits.at(-1)?.detail).toMatchObject({ name: 'bus', stream: 'INGEST', entry: false, entryStreams: ['EVENTS'] });
  });
});
