import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

describe.skipIf(!url)('assistant conversations: cursor pages and search on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const base = Date.UTC(2026, 11, 10, 9, 0, 0);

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

  async function chat(projectId: string, title: string, at: number, messages: [string, string][], extra: { resourceId?: string; findingId?: string } = {}) {
    const row = await prisma.chatSession.create({ data: { projectId, title, engine: 'api', ...extra } });
    for (const [index, [role, content]] of messages.entries()) await prisma.chatMessage.create({ data: { sessionId: row.id, role, content, createdAt: new Date(at - 60_000 + index * 1000) } });
    await prisma.$executeRaw`UPDATE "ChatSession" SET "updatedAt" = ${new Date(at).toISOString()}::timestamp(3) WHERE "id" = ${row.id}`;
    return row.id;
  }

  it('pages newest first without gaps or repeats, also across equal times', async () => {
    const { conversationsPage } = await import('@/services/assistant/conversations');
    const project = await prisma.project.create({ data: { slug: `convo-${suffix}`, name: `convo ${suffix}` } });
    projects.push(project.id);
    const ids: string[] = [];
    for (let index = 0; index < 23; index += 1) ids.push(await chat(project.id, `Question ${index}`, base + Math.floor(index / 3) * 60_000, [['user', `asked ${index}`]]));
    await prisma.chatSession.create({ data: { projectId: project.id, title: '…', engine: 'api' } });

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await conversationsPage(project.id, { cursor, size: 5 });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.next;
      pages += 1;
    } while (cursor && pages < 20);
    expect(pages).toBe(5);
    expect(new Set(seen).size).toBe(23);
    expect(seen.sort()).toEqual([...ids].sort());

    const first = await conversationsPage(project.id, { size: 5 });
    const times = first.items.map((item) => item.updatedAt);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(first.items[0]).toMatchObject({ title: expect.stringMatching(/^Question (21|22)$/), messages: 1, engine: 'api', match: null });
    expect(await conversationsPage(project.id, { cursor: 'not-a-cursor', size: 5 })).toMatchObject({ items: first.items });
  });

  it('searches titles and message text, case-insensitively, with every word required and a snippet around the hit', async () => {
    const { conversationsPage } = await import('@/services/assistant/conversations');
    const project = await prisma.project.create({ data: { slug: `convo-search-${suffix}`, name: `convo search ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `convo-other-${suffix}`, name: `convo other ${suffix}` } });
    projects.push(project.id, other.id);
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'orders-api', config: {} } });
    const long = `${'Background noise about queues. '.repeat(12)}The orders-api p95 latency doubled after the deploy. ${'More text afterwards. '.repeat(12)}`;
    const latency = await chat(project.id, 'Why is checkout slow?', base + 5 * 60_000, [
      ['user', 'Why is checkout slow?'],
      ['assistant', long],
    ], { resourceId: api.id });
    const title = await chat(project.id, 'Latency budget for payments', base + 4 * 60_000, [['user', 'What budget do we have?']]);
    const percent = await chat(project.id, 'Disk at 50% on fulfiller', base + 3 * 60_000, [['user', 'Is 50% usage fine for snake_case_volume?']]);
    await chat(project.id, 'Unrelated', base + 2 * 60_000, [['user', 'Nothing to see']]);
    await chat(other.id, 'Latency elsewhere', base + 6 * 60_000, [['user', 'latency in another project']]);

    const byLatency = await conversationsPage(project.id, { query: 'LATENCY' });
    expect(byLatency.items.map((item) => item.id)).toEqual([latency, title]);
    expect(byLatency.items[0].scope).toBe('orders-api');
    const snippet = byLatency.items[0].match;
    expect(snippet?.role).toBe('assistant');
    expect(snippet?.text.startsWith('…')).toBe(true);
    expect(snippet?.text.endsWith('…')).toBe(true);
    expect(snippet?.text).toContain('p95 latency doubled');
    expect(snippet?.text.length).toBeLessThan(200);
    expect(byLatency.items[1].match).toBeNull();

    expect((await conversationsPage(project.id, { query: 'latency  deploy' })).items.map((item) => item.id)).toEqual([latency]);
    expect((await conversationsPage(project.id, { query: 'latency payments' })).items.map((item) => item.id)).toEqual([title]);
    expect((await conversationsPage(project.id, { query: 'latency nowhere' })).items).toEqual([]);
    expect((await conversationsPage(project.id, { query: '50%' })).items.map((item) => item.id)).toEqual([percent]);
    expect((await conversationsPage(project.id, { query: 'snake_case' })).items.map((item) => item.id)).toEqual([percent]);
    expect((await conversationsPage(project.id, { query: '5_%' })).items).toEqual([]);

    const paged = await conversationsPage(project.id, { query: 'latency', size: 1 });
    expect(paged.items.map((item) => item.id)).toEqual([latency]);
    const rest = await conversationsPage(project.id, { query: 'latency', size: 1, cursor: paged.next });
    expect(rest.items.map((item) => item.id)).toEqual([title]);
    expect(rest.next).toBeNull();
  });

  it('lets project members list and search through the action, and nobody else', async () => {
    const actions = await import('@/features/assistant/actions');
    const project = await prisma.project.create({ data: { slug: `convo-act-${suffix}`, name: `convo act ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `convo-act-other-${suffix}`, name: `convo act other ${suffix}`, restricted: true } });
    projects.push(project.id, other.id);
    const created = await prisma.user.create({ data: { email: `convo-viewer-${suffix}@example.test`, name: `viewer ${suffix}`, passwordHash: 'x', allProjects: true, role: 'VIEWER' } });
    users.push(created.id);
    fake.user = { id: created.id, email: created.email, name: created.name, role: 'VIEWER', locale: null };
    const id = await chat(project.id, 'Capacity of the fulfiller workers', base, [['user', 'How many workers do we need?']]);

    const listed = await actions.listConversationsAction(project.id, { query: 'workers' });
    expect(listed.items.map((item) => item.id)).toEqual([id]);
    expect(listed.items[0].match?.text).toContain('workers');
    expect(await actions.listConversationsAction(project.id, { query: 'x'.repeat(400) })).toEqual({ items: [], next: null });
    await expect(actions.listConversationsAction(other.id, {})).rejects.toThrow('forbidden');
  });
});
