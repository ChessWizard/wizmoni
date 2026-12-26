import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLAIMS, claimsOf } from '@/core/auth/claims';
import { capClaims, capGrants, exceptionCount, initialsOf, levelAllowed, rebase } from '@/core/auth/drafts';
import type { Role } from '@/core/auth/roles';
import { DEFAULT_ASSISTANT, FULL_ACCESS } from '@/core/claude/access';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const session = vi.hoisted(() => ({ user: null as unknown }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<typeof SessionModule>()), currentUser: async () => session.user }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

describe('drafts of a person access', () => {
  it('keeps exceptions when the role under them changes', () => {
    const editor = { ...DEFAULT_CLAIMS.EDITOR, incidents: 'operate' as const };
    const moved = rebase(editor, DEFAULT_CLAIMS.EDITOR, DEFAULT_CLAIMS.SUPPORT);
    expect(moved).toEqual({ ...DEFAULT_CLAIMS.SUPPORT, incidents: 'operate' });
    expect(exceptionCount(editor, DEFAULT_CLAIMS.EDITOR, FULL_ACCESS, FULL_ACCESS)).toBe(1);
  });

  it('caps what is copied from someone else at the level of the person handing it out', () => {
    const own = claimsOf('ADMIN', {}, { costs: 'view' });
    const { claims, capped } = capClaims(own, DEFAULT_CLAIMS.ADMIN, [DEFAULT_CLAIMS.VIEWER]);
    expect(capped).toEqual(['costs']);
    expect(claims.costs).toBe('view');
    expect(levelAllowed('operate', 'costs', own, [DEFAULT_CLAIMS.VIEWER])).toBe(false);
    expect(levelAllowed('operate', 'costs', own, [{ ...DEFAULT_CLAIMS.VIEWER, costs: 'configure' }])).toBe(true);
    expect(capGrants({ ...FULL_ACCESS, data: false }, FULL_ACCESS, [DEFAULT_ASSISTANT.VIEWER]).data).toBe(false);
  });

  it('makes initials from a name, and from the address when there is none', () => {
    expect(initialsOf('Ada Byron Lovelace', 'ada@example.test')).toBe('AL');
    expect(initialsOf('Deniz', 'deniz@example.test')).toBe('DE');
    expect(initialsOf(' ', 'kaan@example.test')).toBe('KA');
  });
});

describe.skipIf(!url)('people and access on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const domain = 'people-access.example.test';
  const load = async () => ({ prisma: (await import('@/services/db/client')).prisma, actions: await import('@/features/settings/role-actions'), settings: await import('@/features/settings/actions') });

  const person = async (name: string, role: Role, claims?: Record<string, string>) => {
    const { prisma } = await load();
    return prisma.user.create({ data: { email: `${name}@${domain}`, name, role, passwordHash: 'x', allProjects: true, ...(claims ? { claims } : {}) } });
  };
  const signIn = (user: { id: string; role: string; claims: unknown }) => {
    session.user = { id: user.id, role: user.role, claims: user.claims ?? {}, name: '', email: '' };
  };
  const clean = async () => {
    const { prisma } = await load();
    await prisma.auditEvent.deleteMany({ where: { detail: { path: ['email'], string_contains: domain } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.project.deleteMany({ where: { slug: 'people-access' } });
  };
  beforeEach(clean);
  afterAll(clean);

  it('saves a role, exceptions, assistant data and a project role together, and says what changed', async () => {
    const { prisma, actions } = await load();
    const [owner, target] = [await person('owner', 'OWNER'), await person('target', 'VIEWER')];
    await prisma.project.create({ data: { slug: 'people-access', name: 'People access' } });
    signIn(owner);
    const done = await actions.saveUserAccessAction(target.id, {
      role: 'SUPPORT',
      claims: { ...DEFAULT_CLAIMS.SUPPORT, costs: 'view' },
      assistant: { ...DEFAULT_ASSISTANT.SUPPORT, costs: true },
      projects: [{ slug: 'people-access', role: 'EDITOR' }],
    });
    expect(done).toEqual({ ok: 'people.saved' });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: target.id }, include: { memberships: true } });
    expect(saved).toMatchObject({ role: 'SUPPORT', claims: { costs: 'view' }, assistant: { costs: true } });
    expect(saved.memberships.map((member) => member.role)).toEqual(['EDITOR']);
    const [event] = await actions.personHistoryAction(target.id);
    expect(event).toMatchObject({ kind: 'claims.user', by: 'owner', change: { role: { from: 'VIEWER', to: 'SUPPORT' }, projects: [{ slug: 'people-access', from: null, to: 'EDITOR' }] } });
    expect(event.change?.claims.find((change) => change.area === 'help')).toEqual({ area: 'help', from: 'view', to: 'operate', raised: true });
  });

  it('lets an owner narrow an admin, who then cannot hand out what was taken away', async () => {
    const { prisma, actions } = await load();
    const [owner, admin, dev] = [await person('owner', 'OWNER'), await person('admin', 'ADMIN'), await person('dev', 'DEVELOPER')];
    signIn(owner);
    expect(await actions.saveUserAccessAction(admin.id, { role: 'ADMIN', claims: { ...DEFAULT_CLAIMS.ADMIN, secrets: 'view' }, assistant: { ...DEFAULT_ASSISTANT.ADMIN, data: false }, projects: [] })).toEqual({ ok: 'people.saved' });
    signIn(await prisma.user.findUniqueOrThrow({ where: { id: admin.id } }));
    expect(await actions.saveUserAccessAction(dev.id, { role: 'DEVELOPER', claims: { ...DEFAULT_CLAIMS.DEVELOPER, secrets: 'configure' }, projects: [] })).toEqual({ error: 'users.error.above' });
    expect(await actions.saveUserAccessAction(dev.id, { role: 'EDITOR', claims: DEFAULT_CLAIMS.EDITOR, assistant: { ...DEFAULT_ASSISTANT.EDITOR, data: true }, projects: [] })).toEqual({ ok: 'people.saved' });
    expect(await actions.saveUserAccessAction(dev.id, { role: 'EDITOR', claims: { ...DEFAULT_CLAIMS.EDITOR, costs: 'operate' }, assistant: DEFAULT_ASSISTANT.EDITOR, projects: [] })).toEqual({ ok: 'people.saved' });
    expect(await actions.saveUserAccessAction(dev.id, { role: 'EDITOR', claims: DEFAULT_CLAIMS.EDITOR, assistant: { ...DEFAULT_ASSISTANT.EDITOR, data: true }, projects: [] })).toEqual({ error: 'users.error.above' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: dev.id } })).claims).toEqual({ costs: 'operate' });
  });

  it('keeps an admin away from owners, other admins, their own account and the Admin role', async () => {
    const { prisma, actions, settings } = await load();
    const [owner, admin, peer, dev] = [await person('owner', 'OWNER'), await person('admin', 'ADMIN'), await person('peer', 'ADMIN'), await person('dev', 'DEVELOPER')];
    await prisma.project.create({ data: { slug: 'people-access', name: 'People access', members: { create: { userId: dev.id, role: 'ADMIN' } } } });
    signIn(admin);
    const wanted = { role: 'VIEWER' as const, claims: DEFAULT_CLAIMS.VIEWER, projects: [] };
    expect(await actions.saveUserAccessAction(owner.id, wanted)).toEqual({ error: 'users.error.role' });
    expect(await actions.saveUserAccessAction(peer.id, wanted)).toEqual({ error: 'users.error.role' });
    expect(await actions.saveUserAccessAction(admin.id, wanted)).toEqual({ error: 'users.error.self' });
    expect(await actions.saveUserAccessAction(dev.id, { role: 'ADMIN', claims: DEFAULT_CLAIMS.ADMIN, projects: [] })).toEqual({ error: 'users.error.role' });
    expect(await actions.saveUserAccessAction(dev.id, { ...wanted, projects: [{ slug: 'people-access', role: null }] })).toEqual({ error: 'members.error.above' });
    expect(await settings.setUserDisabledAction(peer.id, true)).toEqual({ error: 'users.error.role' });
    expect(await settings.resetPasswordAction(owner.id, 'long-enough-password')).toEqual({ error: 'users.error.role' });
    signIn(dev);
    await expect(actions.saveUserAccessAction(peer.id, wanted)).rejects.toThrow('forbidden');
  });

  it('stops an admin whose settings permission was taken away from managing people', async () => {
    const { actions } = await load();
    const [admin, dev] = [await person('admin', 'ADMIN', { settings: 'view' }), await person('dev', 'DEVELOPER')];
    signIn(admin);
    await expect(actions.saveUserAccessAction(dev.id, { role: 'VIEWER', claims: DEFAULT_CLAIMS.VIEWER, projects: [] })).rejects.toThrow('forbidden');
  });
});
