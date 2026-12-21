import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as ExplorerRun from '@/services/explorer/run';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

vi.mock('@/services/explorer/run', async (original) => {
  const actual = await original<typeof ExplorerRun>();
  return {
    ...actual,
    runExplorer: vi.fn(async (input: { allow?: (permission: string) => boolean; query: string; via?: string }) => {
      if (input.allow && !input.allow(input.query === 'ch.sql' ? 'operate' : 'view')) return { error: 'explorer.error.permission', status: 403 };
      return { ranOn: ['ch-1'], ms: 4, failures: [], result: { kind: 'table', columns: ['body'], rows: [['{"order":42}']], via: input.via } };
    }),
  };
});

describe.skipIf(!url)('assistant access on PostgreSQL', () => {
  let prisma: typeof Client;
  const suffix = Math.random().toString(36).slice(2, 8);
  const ids = { users: [] as string[], project: '' };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (ids.project) await prisma.project.deleteMany({ where: { id: ids.project } });
    await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    await prisma.roleTemplate.updateMany({ where: { role: 'SUPPORT' }, data: { assistant: null as never } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it('resolves grants per person and runs SQL only when data is granted', async () => {
    const access = await import('@/services/auth/assistant-access');
    const { exploreTools } = await import('@/services/claude/explore-tools');
    const project = await prisma.project.create({ data: { slug: `aa-${suffix}`, name: `AA ${suffix}` } });
    ids.project = project.id;
    await prisma.resource.create({ data: { projectId: project.id, kind: 'clickhouse', name: 'events-ch', config: { url: 'http://ch.invalid:8123' } } });
    const support = await prisma.user.create({ data: { email: `aa-s-${suffix}@example.test`, name: 'Support', passwordHash: 'x', role: 'SUPPORT' } });
    const admin = await prisma.user.create({ data: { email: `aa-a-${suffix}@example.test`, name: 'Admin', passwordHash: 'x', role: 'ADMIN' } });
    ids.users.push(support.id, admin.id);

    const before = await access.projectAssistantGrants(support.id, project.id);
    expect(before?.grants.data).toBe(false);
    const denied = exploreTools({ project, user: { id: support.id, role: 'SUPPORT' }, grants: before!.grants, consoleAdmin: false });
    expect(denied.definitions.map((tool) => tool.name)).not.toContain('explorer_query');
    expect((await denied.run('explorer_query', { resource: 'events-ch', query: 'ch.sql', params: { sql: 'SELECT 1' } })).isError).toBe(true);

    await access.saveUserAssistant(support.id, 'SUPPORT', { ...before!.grants, data: true });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: support.id } });
    expect(stored.assistant).toEqual({ data: true });
    const after = await access.projectAssistantGrants(support.id, project.id);
    expect(after?.grants.data).toBe(true);
    const granted = exploreTools({ project, user: { id: support.id, role: 'SUPPORT' }, grants: after!.grants, consoleAdmin: false });
    const result = await granted.run('explorer_query', { resource: 'events-ch', query: 'ch.sql', params: { sql: 'SELECT body FROM requests LIMIT 1', limit: 10 } });
    expect(result.content).not.toContain('does not include');
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('order');
    expect(result.content).toContain('assistant');

    await access.saveAssistantTemplate('SUPPORT', { ...(await access.roleAssistantDefaults()).SUPPORT, audit: true }, admin.id);
    expect((await access.projectAssistantGrants(support.id, project.id))?.grants.audit).toBe(true);
    await access.resetAssistantTemplate('SUPPORT');
    expect((await access.projectAssistantGrants(support.id, project.id))?.grants.audit).toBe(false);

    const full = await access.projectAssistantGrants(admin.id, project.id);
    const adminTools = exploreTools({ project, user: { id: admin.id, role: 'ADMIN' }, grants: full!.grants, consoleAdmin: true });
    await prisma.auditEvent.create({ data: { projectId: project.id, userId: support.id, kind: 'logs.read', detail: { via: 'assistant' } } });
    const audit = await adminTools.run('search_audit', { kind: 'logs.', limit: 5 });
    expect(audit.content).toContain('Support');
  });
});
