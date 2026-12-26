import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '@/services/auth/session';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MINUTE = 60_000;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'en'),
  getTheme: vi.fn(async () => 'dark'),
}));

describe.skipIf(!url)('password protected shared dashboards', () => {
  let prisma: typeof Client;
  let projectId = '';
  let dashboardId = '';
  let resourceId = '';
  let userId = '';
  let token = '';
  const now = Date.now();
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { secret: process.env.AUTH_SECRET, url: process.env.WIZMONI_URL };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'share-password-pg-test-secret-long-enough';
    process.env.WIZMONI_URL = 'https://panel.example.com';
    ({ prisma } = await import('@/services/db/client'));
    const { writeFrame } = await import('@/services/metrics/store');
    const user = await prisma.user.create({ data: { email: `share-pw-${suffix}@example.com`, name: 'Share Owner', passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    userId = user.id;
    projectId = (await prisma.project.create({ data: { slug: `share-pw-${suffix}`, name: 'Share Project' } })).id;
    resourceId = (await prisma.resource.create({ data: { projectId, kind: 'postgres', name: 'orders-db', config: {} } })).id;
    for (const [minutes, load] of [
      [600, 900],
      [180, 10],
      [150, 20],
      [30, 5000],
    ] as const)
      await writeFrame(resourceId, now - minutes * MINUTE, { 'pg.connections': load });
    dashboardId = (
      await prisma.dashboard.create({
        data: {
          projectId,
          name: 'Orders',
          range: '6h',
          createdById: userId,
          widgets: [
            { id: 'w1', kind: 'text', title: 'Notes', w: 3, h: 1, body: 'hello' },
            { id: 'w2', kind: 'metric', title: '', w: 6, h: 2, resourceId, keys: ['pg.connections'] },
          ],
        },
      })
    ).id;
  });

  afterAll(async () => {
    process.env.AUTH_SECRET = saved.secret;
    process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (resourceId) {
      const { deleteResourceMetrics } = await import('@/services/metrics/store');
      await deleteResourceMetrics([resourceId]).catch(() => undefined);
    }
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const save = async (input: Record<string, unknown>) => {
    const { shareInputSchema } = await import('@/core/dashboards/share');
    const { saveShare } = await import('@/services/dashboards/share');
    return saveShare(dashboardId, shareInputSchema.parse({ access: 'public', ...input }), userId);
  };

  const widget = async (id: string, query = '', cookie = '', ip = '198.51.100.10') => {
    const route = await import('@/app/api/shared/[token]/widget/[widgetId]/route');
    return route.GET(new Request(`http://localhost/api/shared/${token}/widget/${id}${query}`, { headers: { cookie, 'x-real-ip': ip } }), { params: Promise.resolve({ token, widgetId: id }) });
  };

  const unlock = async (password: string, ip = '198.51.100.10') => {
    const route = await import('@/app/api/shared/[token]/unlock/route');
    return route.POST(new Request(`https://localhost/api/shared/${token}/unlock`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify({ password }) }), { params: Promise.resolve({ token }) });
  };

  const cookieOf = (response: Response) => (response.headers.get('set-cookie') ?? '').split(';')[0];

  it('keeps a locked share closed until the password is given', async () => {
    const view = await save({ password: 'correct horse battery' });
    expect(view.passwordSet).toBe(true);
    token = view.path.split('/').pop() ?? '';
    const row = await prisma.dashboardShare.findUniqueOrThrow({ where: { dashboardId } });
    expect(row.passwordHash).toMatch(/^scrypt\$/);
    expect(row.passwordHash).not.toContain('correct horse');

    const closed = await widget('w1');
    expect(closed.status).toBe(403);
    expect(await closed.json()).toEqual({ error: 'dashboards.share.denied.password' });

    const wrong = await unlock('wrong password');
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('set-cookie')).toBeNull();

    const right = await unlock('correct horse battery');
    expect(right.status).toBe(200);
    const header = right.headers.get('set-cookie') ?? '';
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('Max-Age=43200');
    expect((await widget('w1', '', cookieOf(right))).status).toBe(200);
    expect((await widget('w1', '', `${cookieOf(right)}x`)).status).toBe(403);

    const kept = await save({});
    expect(kept.passwordSet).toBe(true);
    expect((await widget('w1', '', cookieOf(right))).status).toBe(200);

    await save({ password: 'another long secret' });
    expect((await widget('w1', '', cookieOf(right))).status).toBe(403);

    const { rotateShare } = await import('@/services/dashboards/share');
    const rotated = await rotateShare(dashboardId);
    expect(rotated?.passwordSet).toBe(true);
    token = rotated?.path.split('/').pop() ?? '';

    const cleared = await save({ password: null });
    expect(cleared.passwordSet).toBe(false);
    expect((await widget('w1')).status).toBe(200);
  });

  it('stops guessing after ten wrong passwords from one address', async () => {
    await save({ password: 'guess me if you can' });
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await unlock(`nope-${attempt}-xx`, '198.51.100.77')).status).toBe(401);
    const blocked = await unlock('guess me if you can', '198.51.100.77');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: 'dashboards.share.unlock.tooMany' });
    expect((await unlock('guess me if you can', '198.51.100.78')).status).toBe(200);
    await save({ password: null });
  });

  it('reads a custom start and end date when the range may change', async () => {
    const from = now - 200 * MINUTE;
    const to = now - 120 * MINUTE;
    const custom = await widget('w2', `?from=${from}&to=${to}`);
    expect(custom.status).toBe(200);
    const body = (await custom.json()) as { kind: string; series: { from: number; to: number; series: Record<string, { avg: number }[]> } };
    expect(body.kind).toBe('series');
    expect(body.series.from).toBe(from);
    expect(body.series.to).toBe(to);
    const values = body.series.series['pg.connections'].map((point) => point.avg);
    expect(values).toEqual(expect.arrayContaining([10, 20]));
    expect(values).not.toContain(5000);
    expect(values).not.toContain(900);

    expect((await widget('w2', `?from=${to}&to=${from}`)).status).toBe(400);
    expect((await widget('w2', `?from=${now - 400 * 86_400_000}&to=${now}`)).status).toBe(400);

    await save({ allowRange: false });
    const fixed = await widget('w2', `?from=${from}&to=${to}`);
    expect(fixed.status).toBe(200);
    const preset = (await fixed.json()) as { series: { range: string; series: Record<string, { avg: number }[]> } };
    expect(preset.series.range).toBe('6h');
    expect(preset.series.series['pg.connections'].map((point) => point.avg)).toContain(5000);
    await save({ allowRange: true });
  });
});
