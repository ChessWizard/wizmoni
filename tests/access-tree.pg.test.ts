import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimOverrides } from '@/core/auth/claims';
import { DEFAULT_CLAIMS, FULL_CLAIMS, allows, parseClaims } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import type { Role } from '@/core/auth/roles';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const session = vi.hoisted(() => ({ user: null as unknown }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<typeof SessionModule>()), currentUser: async () => session.user }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

describe.skipIf(!url)('the permission tree on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const domain = 'access-tree.example.test';
  const slugs = ['access-tree-one', 'access-tree-two', 'access-tree-new'];

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    claims: await import('@/services/auth/claims'),
    guard: await import('@/services/auth/guard'),
    security: await import('@/features/security/actions'),
    people: await import('@/features/settings/role-actions'),
    settings: await import('@/features/settings/actions'),
    projects: await import('@/features/projects/actions'),
    invitations: await import('@/services/auth/invitations'),
  });

  const person = async (name: string, role: Role, extra: { claims?: ClaimOverrides; allProjects?: boolean } = {}) => {
    const { prisma } = await load();
    return prisma.user.create({ data: { email: `${name}@${domain}`, name, role, passwordHash: 'x', allProjects: extra.allProjects ?? false, ...(extra.claims ? { claims: extra.claims } : {}) } });
  };
  const project = async (slug: string, restricted = false) => (await load()).prisma.project.create({ data: { slug, name: slug, restricted } });
  const signIn = async (id: string) => {
    const user = await (await load()).prisma.user.findUniqueOrThrow({ where: { id } });
    session.user = { ...user, claims: user.claims ?? {} };
  };
  const can = async (userId: string, projectId: string, feature: Feature) => {
    const { prisma, claims } = await load();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const access = await claims.projectAccess({ ...user, claims: parseClaims(user.claims) }, projectId);
    return Boolean(access && allows(access, feature));
  };
  const clean = async () => {
    const { prisma } = await load();
    await prisma.auditEvent.deleteMany({ where: { detail: { path: ['email'], string_contains: domain } } });
    await prisma.invitation.deleteMany({ where: { email: { endsWith: domain } } });
    await prisma.project.deleteMany({ where: { slug: { in: slugs } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
  };
  beforeEach(clean);
  afterAll(clean);

  it('shows a new person no project until someone adds them', async () => {
    const { prisma, claims, security, settings } = await load();
    const one = await project(slugs[0]);
    await project(slugs[1]);
    const owner = await person('owner', 'OWNER');
    await signIn(owner.id);
    expect(await settings.addUserAction({ email: `fresh@${domain}`, name: 'Fresh', role: 'DEVELOPER', password: 'a-long-enough-password' })).toHaveProperty('ok');
    const fresh = await prisma.user.findUniqueOrThrow({ where: { email: `fresh@${domain}` } });
    expect(fresh.allProjects).toBe(false);
    const asUser = { id: fresh.id, role: fresh.role, claims: null };
    expect((await claims.projectAccesses(asUser)).size).toBe(0);
    expect(await security.setMemberRoleAction(one.id, fresh.id, 'VIEWER')).toHaveProperty('ok');
    const accesses = await claims.projectAccesses(asUser);
    expect([...accesses.keys()]).toEqual([one.id]);
    expect(accesses.get(one.id)?.role).toBe('VIEWER');
  });

  it('adds people to chosen projects when they are created or invited', async () => {
    const { prisma, settings, invitations } = await load();
    const [one, two] = [await project(slugs[0]), await project(slugs[1])];
    const owner = await person('owner', 'OWNER');
    await signIn(owner.id);
    await settings.addUserAction({ email: `joined@${domain}`, name: 'Joined', role: 'VIEWER', password: 'a-long-enough-password', projects: [{ slug: slugs[0], role: 'EDITOR' }] });
    const joined = await prisma.user.findUniqueOrThrow({ where: { email: `joined@${domain}` }, include: { memberships: true } });
    expect(joined.memberships.map((member) => [member.projectId, member.role])).toEqual([[one.id, 'EDITOR']]);

    const { token } = await invitations.createInvitation({ email: `guest@${domain}`, role: 'SUPPORT', projects: [{ id: two.id, role: 'SUPPORT' }, { id: 'gone', role: 'VIEWER' }], createdById: owner.id });
    const guest = await invitations.acceptInvitation({ token, name: 'Guest', password: 'a-long-enough-password' });
    expect(guest.allProjects).toBe(false);
    expect((await prisma.projectMember.findMany({ where: { userId: guest.id } })).map((member) => [member.projectId, member.role, member.createdBy])).toEqual([[two.id, 'SUPPORT', 'owner']]);
  });

  it('refuses an admin who hands out a project role above their own', async () => {
    const { settings } = await load();
    await project(slugs[0]);
    const admin = await person('admin', 'ADMIN', { allProjects: true });
    await signIn(admin.id);
    expect(await settings.addUserAction({ email: `boss@${domain}`, name: 'Boss', role: 'VIEWER', password: 'a-long-enough-password', projects: [{ slug: slugs[0], role: 'ADMIN' }] })).toEqual({ error: 'members.error.above' });
  });

  it('closes queries for one person in one project and nowhere else', async () => {
    const { prisma, security, guard } = await load();
    const [one, two] = [await project(slugs[0]), await project(slugs[1])];
    const [owner, dev] = [await person('owner', 'OWNER'), await person('dev', 'DEVELOPER', { allProjects: true })];
    await signIn(owner.id);
    expect(await security.saveMemberClaimsAction(one.id, dev.id, { 'resources.explorer': 'off' })).toEqual({ ok: 'members.claims.saved' });
    const member = await prisma.projectMember.findUniqueOrThrow({ where: { projectId_userId: { projectId: one.id, userId: dev.id } } });
    expect(member).toMatchObject({ role: 'DEVELOPER', claims: { 'resources.explorer': 'off' } });
    expect(await can(dev.id, one.id, 'resources.explorer')).toBe(false);
    expect(await can(dev.id, one.id, 'resources.explorer.sql')).toBe(false);
    expect(await can(dev.id, one.id, 'resources.manage')).toBe(true);
    expect(await can(dev.id, two.id, 'resources.explorer')).toBe(true);
    await signIn(dev.id);
    await expect(guard.requireFeature('resources.explorer', one.id)).rejects.toThrow('forbidden');
    await expect(guard.requireFeature('resources.explorer', two.id)).resolves.toMatchObject({ id: dev.id });
  });

  it('applies limits of a project to everyone but owners', async () => {
    const { prisma, security } = await load();
    const one = await project(slugs[0]);
    const [owner, admin, dev] = [await person('owner', 'OWNER'), await person('admin', 'ADMIN', { allProjects: true }), await person('dev', 'DEVELOPER', { allProjects: true })];
    await signIn(owner.id);
    expect(await security.saveProjectLimitsAction(one.id, { 'resources.logs': 'off', costs: 'none' })).toEqual({ ok: 'members.limits.saved' });
    for (const user of [admin, dev]) {
      expect(await can(user.id, one.id, 'resources.logs')).toBe(false);
      expect(await can(user.id, one.id, 'costs.budgets')).toBe(false);
      expect(await can(user.id, one.id, 'resources.explorer')).toBe(true);
    }
    expect(await can(owner.id, one.id, 'resources.logs')).toBe(true);
    expect(await security.saveProjectLimitsAction(one.id, {})).toEqual({ ok: 'members.limits.saved' });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: one.id } })).claims).toBeNull();
    expect(await can(dev.id, one.id, 'resources.logs')).toBe(true);
  });

  it('lets nobody open for others what is closed for themselves', async () => {
    const { security, people } = await load();
    const one = await project(slugs[0]);
    const [admin, viewer] = [await person('admin', 'ADMIN', { allProjects: true, claims: { 'resources.explorer.sql': 'off' } }), await person('viewer', 'VIEWER', { allProjects: true })];
    await signIn(admin.id);
    expect(await security.saveMemberClaimsAction(one.id, viewer.id, { 'resources.explorer.sql': 'on' })).toEqual({ error: 'users.error.above' });
    expect(await security.saveMemberClaimsAction(one.id, viewer.id, { 'resources.logs': 'on' })).toEqual({ ok: 'members.claims.saved' });
    expect(await people.saveUserAccessAction(viewer.id, { role: 'VIEWER', claims: { ...DEFAULT_CLAIMS.VIEWER, 'resources.explorer.sql': 'on' }, projects: [] })).toEqual({ error: 'users.error.above' });
    expect(await security.saveMemberClaimsAction(one.id, admin.id, {})).toEqual({ error: 'members.error.forbidden' });
  });

  it('needs a role in the project before permissions can be set', async () => {
    const { security } = await load();
    const one = await project(slugs[0]);
    const [owner, outsider] = [await person('owner', 'OWNER'), await person('outsider', 'VIEWER')];
    await signIn(owner.id);
    expect(await security.saveMemberClaimsAction(one.id, outsider.id, { 'resources.logs': 'on' })).toEqual({ error: 'members.error.noAccess' });
  });

  it('saves switches, project permissions and the all-projects setting of a person together', async () => {
    const { prisma, people } = await load();
    const one = await project(slugs[0]);
    const [owner, dev] = [await person('owner', 'OWNER'), await person('dev', 'DEVELOPER', { allProjects: true })];
    await signIn(owner.id);
    const done = await people.saveUserAccessAction(dev.id, {
      role: 'DEVELOPER',
      claims: { ...DEFAULT_CLAIMS.DEVELOPER, 'resources.logs': 'off' },
      allProjects: false,
      projects: [{ slug: slugs[0], role: 'DEVELOPER', claims: { 'resources.explorer.sql': 'off', 'bots.view': 'on' as never } }],
    });
    expect(done).toEqual({ ok: 'people.saved' });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: dev.id }, include: { memberships: true } });
    expect(saved.allProjects).toBe(false);
    expect(saved.claims).toEqual({ 'resources.logs': 'off' });
    expect(saved.memberships).toMatchObject([{ projectId: one.id, role: 'DEVELOPER', claims: { 'resources.explorer.sql': 'off' } }]);
    const [event] = await people.personHistoryAction(dev.id);
    expect(event.change).toMatchObject({ allProjects: false, features: [{ feature: 'resources.logs', open: false }], projects: [{ slug: slugs[0], from: null, to: 'DEVELOPER', exceptions: { from: 0, to: 1 } }] });
  });

  it('keeps the creator of a project inside it', async () => {
    const { prisma, projects } = await load();
    const dev = await person('maker', 'ADMIN');
    await signIn(dev.id);
    await projects.createProjectAction({ name: 'Access tree new', environment: 'CLOUD' }).catch(() => undefined);
    const made = await prisma.project.findUnique({ where: { slug: slugs[2] }, include: { members: true } });
    expect(made?.members.map((member) => [member.userId, member.role])).toEqual([[dev.id, 'ADMIN']]);
  });

  it('gives owners everything whatever is stored', async () => {
    const { security } = await load();
    const one = await project(slugs[0], true);
    const owner = await person('owner', 'OWNER', { claims: { resources: 'none', 'resources.explorer': 'off' } });
    await signIn(owner.id);
    await security.saveProjectLimitsAction(one.id, { resources: 'none' });
    for (const feature of ['resources.explorer.sql', 'secrets.reveal', 'settings.project.delete'] as const) expect(await can(owner.id, one.id, feature), feature).toBe(true);
    expect(FULL_CLAIMS.resources).toBe('configure');
  });
});
