import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const state = vi.hoisted(() => ({ user: null as unknown, cookies: {} as Record<string, string>, revalidated: [] as string[] }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<typeof SessionModule>()), currentUser: async () => state.user }));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => state.revalidated.push(path) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (state.cookies[name] ? { value: state.cookies[name] } : undefined) }),
}));

describe.skipIf(!url)('the look of the console on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const domain = 'appearance.example.test';
  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    save: (await import('@/features/appearance/actions')).saveAppearanceAction,
    panel: await import('@/services/panel/appearance'),
    GET: (await import('@/app/api/appearance/route')).GET,
  });
  const signIn = async (name: string, role: Role) => {
    const { prisma } = await load();
    const user = await prisma.user.create({ data: { email: `${name}@${domain}`, name, role, passwordHash: 'x', allProjects: true } });
    state.user = { id: user.id, role: user.role, name: user.name, email: user.email, claims: {} };
    return user;
  };
  const clean = async () => {
    const { prisma } = await load();
    await prisma.setting.deleteMany({ where: { key: 'appearance' } });
    await prisma.auditEvent.deleteMany({ where: { kind: 'settings.appearance' } });
    await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
    state.user = null;
    state.cookies = {};
    state.revalidated = [];
  };
  beforeEach(clean);
  afterAll(clean);

  it('lets the owner change it for everyone and writes down who did', async () => {
    const { save, panel, prisma } = await load();
    const owner = await signIn('Olivia', 'OWNER');
    expect(await save({ look: 'terminal', mode: 'light' })).toEqual({ ok: 'appearance.saved' });
    expect(await panel.storedAppearance()).toMatchObject({ look: 'terminal', mode: 'light', changedBy: 'Olivia' });
    expect(state.revalidated).toEqual(['/']);
    const event = await prisma.auditEvent.findFirstOrThrow({ where: { kind: 'settings.appearance' } });
    expect(event.userId).toBe(owner.id);
    expect(event.detail).toEqual({ look: 'terminal', mode: 'light', from: 'observatory' });
  });

  it('refuses everyone else, and a look that does not exist', async () => {
    const { save, prisma } = await load();
    for (const role of ['ADMIN', 'DEVELOPER', 'VIEWER'] as const) {
      await signIn(role.toLowerCase(), role);
      expect(await save({ look: 'glass', mode: 'dark' })).toEqual({ error: 'appearance.error.owner' });
    }
    state.user = null;
    expect(await save({ look: 'glass', mode: 'dark' })).toEqual({ error: 'appearance.error.owner' });
    await signIn('owner', 'OWNER');
    expect(await save({ look: 'neon', mode: 'dark' })).toEqual({ error: 'form.error.invalid' });
    expect(await prisma.setting.count({ where: { key: 'appearance' } })).toBe(0);
  });

  it('answers open consoles with what is saved, never with what the owner is trying', async () => {
    const { save, panel, GET } = await load();
    expect((await GET()).status).toBe(401);
    await signIn('owner', 'OWNER');
    await save({ look: 'report', mode: 'system' });
    state.cookies = { wizmoni_look: 'glass', wizmoni_theme: 'dark' };
    expect(await panel.shownAppearance()).toEqual({ saved: 'report', mode: 'system', preview: 'glass', ownMode: true });
    await signIn('dev', 'DEVELOPER');
    expect(await panel.shownAppearance()).toEqual({ saved: 'report', mode: 'system', preview: null, ownMode: true });
    const response = await GET();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ look: 'report', mode: 'system' });
  });
});
