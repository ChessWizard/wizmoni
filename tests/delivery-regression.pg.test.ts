import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as NotifyModule from '@/services/notifications/notify';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'delivery-regression-secret-0123456789ab';
const TOKEN = 'github_pat_11REGRESSION0000_abcdefghijklmnopqrstuvwxyz0123';
const MINUTE = 60_000;
const OLD_SHA = 'a'.repeat(40);
const NEW_SHA = 'b'.repeat(40);

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  notices: [] as { projectId: string; kind: string; params?: Record<string, unknown> }[],
  calls: [] as { method: string; path: string }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

vi.mock('@/services/notifications/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof NotifyModule>()),
  notify: vi.fn(async (input: { projectId: string; kind: string; params?: Record<string, unknown> }) => {
    fake.notices.push({ projectId: input.projectId, kind: input.kind, params: input.params });
  }),
}));

type Shape = (offsetMin: number) => Record<string, number>;

const wobble = (offset: number) => ((offset % 5) + 5) % 5 - 2;

const shapes: Record<string, Shape> = {
  confirmed: (offset) => ({ 'api.latency_p95': (offset <= 0 ? 100 : 220) + wobble(offset), 'api.request_rate': 10 + wobble(offset) * 0.1, 'api.error_pct': 0 }),
  recovers: (offset) => ({ 'api.latency_p95': (offset <= 0 || offset >= 40 ? 100 : 220) + wobble(offset), 'api.request_rate': 10 + wobble(offset) * 0.1, 'api.error_pct': 0 }),
  busier: (offset) => ({ 'api.latency_p95': (offset <= 0 ? 100 : 220) + wobble(offset), 'api.request_rate': (offset <= 0 ? 10 : 25) + wobble(offset) * 0.1, 'api.error_pct': 0 }),
  warmup: (offset) => ({ 'api.latency_p95': (offset <= 0 || offset >= 25 ? 100 : 400) + wobble(offset), 'api.request_rate': 10 + wobble(offset) * 0.1, 'api.error_pct': 0 }),
};

describe.skipIf(!url)('Regression watch, confirmation and regression-triggered rollback on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;
  const deployAt = Math.floor((Date.now() - 5 * 86_400_000) / MINUTE) * MINUTE;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init: RequestInit = {}) => {
        const target = new URL(String(input));
        fake.calls.push({ method: init.method ?? 'GET', path: target.pathname });
        if (target.hostname === 'api.github.com' && init.method === 'POST' && target.pathname === '/repos/acme/shop/actions/runs/1001/rerun') return new Response(null, { status: 201 });
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: { 'content-type': 'application/json' } });
      }),
    );
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    process.env.AUTH_SECRET = originalSecret;
    if (!prisma) return;
    const resources = await prisma.resource.findMany({ where: { projectId: { in: projects } }, select: { id: true } });
    if (resources.length) {
      const { deleteResourceMetrics } = await import('@/services/metrics/store');
      await deleteResourceMetrics(resources.map((resource) => resource.id));
    }
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  async function frames(resourceId: string, shape: Shape) {
    const { writeFrame } = await import('@/services/metrics/store');
    for (let offset = -30; offset <= 75; offset += 1) await writeFrame(resourceId, deployAt + offset * MINUTE, shape(offset));
  }

  it('confirms a lasting regression, clears warm-up, recovery and traffic shifts, and rolls the deploy back through a flow', async () => {
    const { regressionTick, regressionWatch } = await import('@/services/delivery/regression');
    const { encryptSecret } = await import('@/services/auth/crypto');
    await import('@/services/flows/runner');

    const project = await prisma.project.create({ data: { slug: `regress-${suffix}`, name: `regress ${suffix}` } });
    const quiet = await prisma.project.create({ data: { slug: `regress-off-${suffix}`, name: `regress off ${suffix}`, deliverySettings: { regression: { enabled: false } } } });
    projects.push(project.id, quiet.id);

    const resource = async (projectId: string, name: string) => prisma.resource.create({ data: { projectId, kind: 'service', name: `${name}-${suffix}`, config: {} } });
    const confirmed = await resource(project.id, 'confirmed');
    const recovers = await resource(project.id, 'recovers');
    const busier = await resource(project.id, 'busier');
    const warmup = await resource(project.id, 'warmup');
    const ignored = await resource(quiet.id, 'ignored');

    await frames(confirmed.id, shapes.confirmed);
    await frames(recovers.id, shapes.recovers);
    await frames(busier.id, shapes.busier);
    await frames(warmup.id, shapes.warmup);
    await frames(ignored.id, shapes.confirmed);

    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub', secret: encryptSecret(TOKEN) } });
    const repository = await prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name: 'shop', defaultBranch: 'main' } });
    const run = (number: number, sha: string, startedAt: number) =>
      prisma.pipelineRun.create({
        data: { projectId: project.id, repositoryId: repository.id, externalId: String(1000 + number), number, workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml', event: 'push', branch: 'main', sha, status: 'completed', conclusion: 'success', startedAt: new Date(startedAt), finishedAt: new Date(startedAt + 5 * MINUTE), deployedAt: new Date(startedAt + 5 * MINUTE) },
      });
    const oldRun = await run(1, OLD_SHA, deployAt - 86_400_000);
    const newRun = await run(2, NEW_SHA, deployAt - 6 * MINUTE);
    await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: confirmed.id, at: new Date(deployAt - 86_400_000 + 5 * MINUTE), source: 'github', revision: OLD_SHA, pipelineRunId: oldRun.id } });
    const deploy = await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: confirmed.id, at: new Date(deployAt), source: 'github', revision: NEW_SHA, pipelineRunId: newRun.id } });
    for (const other of [recovers, busier, warmup]) await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: other.id, at: new Date(deployAt), source: 'manual', revision: NEW_SHA } });
    await prisma.deployMarker.create({ data: { projectId: quiet.id, resourceId: ignored.id, at: new Date(deployAt), source: 'manual', revision: NEW_SHA } });
    const link = await prisma.repoLink.create({ data: { projectId: project.id, repositoryId: repository.id, resourceId: confirmed.id, workflow: 'deploy.yml' } });

    const flow = (name: string, trigger: object, action: object, dryRun: boolean) =>
      prisma.flow.create({ data: { projectId: project.id, name: `${name} ${suffix}`, enabled: true, dryRun, trigger, action, cooldownSec: 0, token: `${name}-${suffix}-${Math.random().toString(36).slice(2)}` } });
    const rehearsal = await flow('rehearsal', { type: 'regression', resourceIds: [] }, { type: 'rollback', linkId: '@regressed' }, true);
    const live = await flow('live', { type: 'regression', resourceIds: [confirmed.id] }, { type: 'rollback', linkId: '@regressed' }, false);
    const elsewhere = await flow('elsewhere', { type: 'regression', resourceIds: [recovers.id] }, { type: 'rollback', linkId: link.id }, true);

    const before = await regressionTick(deployAt + 39 * MINUTE);
    expect(await prisma.deployCheck.count({ where: { projectId: { in: [project.id, quiet.id] } } })).toBe(0);
    expect(before).toBeGreaterThanOrEqual(0);

    await regressionTick(deployAt + 41 * MINUTE);
    const first = await prisma.deployCheck.findMany({ where: { projectId: { in: [project.id, quiet.id] } } });
    const statusOf = (rows: typeof first, resourceId: string) => rows.find((row) => row.resourceId === resourceId)?.status;
    expect(first).toHaveLength(4);
    expect(statusOf(first, confirmed.id)).toBe('suspect');
    expect(statusOf(first, recovers.id)).toBe('suspect');
    expect(statusOf(first, busier.id)).toBe('inconclusive');
    expect(statusOf(first, warmup.id)).toBe('ok');
    expect(statusOf(first, ignored.id)).toBeUndefined();
    const suspect = first.find((row) => row.resourceId === confirmed.id)!;
    expect(suspect.confirmAt?.getTime()).toBe(deployAt + 70 * MINUTE);
    expect(suspect.settleMin).toBe(10);
    expect(suspect.windowMin).toBe(30);
    const busy = first.find((row) => row.resourceId === busier.id)!;
    expect(busy.loadChangePct).toBeGreaterThan(100);
    const busyResults = busy.results as { key: string; regressed: boolean; note: string | null }[];
    expect(busyResults.find((result) => result.key === 'api.latency_p95')).toMatchObject({ regressed: false, note: 'load' });
    const warm = first.find((row) => row.resourceId === warmup.id)!;
    expect((warm.results as { key: string; note: string | null }[]).find((result) => result.key === 'api.latency_p95')?.note).toBe('warmup');
    expect(fake.notices.filter((notice) => notice.kind === 'delivery.regression')).toHaveLength(0);

    const pending = await regressionWatch(project.id, 7, deployAt + 41 * MINUTE);
    expect(pending.counts.suspect).toBe(2);
    expect(pending.counts.inconclusive).toBe(1);

    await regressionTick(deployAt + 69 * MINUTE);
    expect(await prisma.deployCheck.count({ where: { projectId: project.id, status: 'suspect' } })).toBe(2);

    await regressionTick(deployAt + 71 * MINUTE);
    const final = await prisma.deployCheck.findMany({ where: { projectId: project.id } });
    expect(statusOf(final, confirmed.id)).toBe('regressed');
    expect(statusOf(final, recovers.id)).toBe('recovered');
    const lasting = final.find((row) => row.resourceId === confirmed.id)!;
    expect(lasting.initial).not.toBeNull();
    expect((lasting.results as { key: string; confirm?: number | null; regressed: boolean }[]).find((result) => result.key === 'api.latency_p95')).toMatchObject({ regressed: true });
    const regressions = fake.notices.filter((notice) => notice.kind === 'delivery.regression');
    expect(regressions).toHaveLength(1);
    expect(regressions[0].projectId).toBe(project.id);

    await vi.waitFor(
      async () => {
        expect(await prisma.flowRun.count({ where: { flowId: { in: [rehearsal.id, live.id] } } })).toBe(2);
      },
      { timeout: 10_000, interval: 100 },
    );
    const rehearsed = await prisma.flowRun.findFirstOrThrow({ where: { flowId: rehearsal.id } });
    expect(rehearsed.outcome).toBe('DRY_RUN');
    expect(rehearsed.reasonKey).toBe('flow.reason.rollback');
    expect(rehearsed.detail).toMatchObject({ cause: 'regression', action: 'rollback', params: { number: 1, revision: OLD_SHA.slice(0, 7) } });
    const acted = await prisma.flowRun.findFirstOrThrow({ where: { flowId: live.id } });
    expect(acted.outcome).toBe('ACTED');
    expect(fake.calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/repos/acme/shop/actions/runs/1001/rerun' }]);
    expect((await prisma.pipelineRun.findUniqueOrThrow({ where: { id: oldRun.id } })).status).toBe('queued');
    expect(await prisma.flowRun.count({ where: { flowId: elsewhere.id } })).toBe(0);
    expect(deploy.id).toBe(lasting.deployId);

    const watch = await regressionWatch(project.id, 7, deployAt + 71 * MINUTE);
    expect(watch.counts).toMatchObject({ regressed: 1, recovered: 1, inconclusive: 1, ok: 1, suspect: 0 });
    expect(watch.pending).toHaveLength(0);
    expect((await regressionWatch(quiet.id, 7, deployAt + 71 * MINUTE)).pending).toHaveLength(0);
  });

  it('keeps watch settings per project and rejects rollbacks of the regressed deploy without a regression trigger', async () => {
    const { saveRegressionSettingsAction, regressionSettingsAction } = await import('@/features/delivery/regression-actions');
    const { saveFlowAction } = await import('@/features/flows/actions');
    const project = await prisma.project.create({ data: { slug: `regress-set-${suffix}`, name: `regress settings ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `regress-other-${suffix}`, name: `regress other ${suffix}` } });
    projects.push(project.id, other.id);
    const foreign = await prisma.resource.create({ data: { projectId: other.id, kind: 'service', name: `foreign-${suffix}`, config: {} } });
    const admin = await prisma.user.create({ data: { email: `regress-admin-${suffix}@example.test`, name: `admin ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    const viewer = await prisma.user.create({ data: { email: `regress-viewer-${suffix}@example.test`, name: `viewer ${suffix}`, passwordHash: 'x', allProjects: true, role: 'VIEWER' } });
    users.push(admin.id, viewer.id);

    fake.user = { id: viewer.id, email: viewer.email, name: viewer.name, role: 'VIEWER', locale: null };
    expect(await regressionSettingsAction(project.id)).toMatchObject({ canConfigure: false, config: { enabled: true, settleMin: 10, windowMin: 30, confirmMin: 30, loadTolerancePct: 50 } });
    await expect(saveRegressionSettingsAction(project.id, { enabled: true, settleMin: 5, windowMin: 20, confirmMin: 0, loadTolerancePct: 80, rules: {} })).rejects.toThrow();

    fake.user = { id: admin.id, email: admin.email, name: admin.name, role: 'ADMIN', locale: null };
    expect(await saveRegressionSettingsAction(project.id, { enabled: true, settleMin: 500, windowMin: 20, confirmMin: 0, loadTolerancePct: 80, rules: {} })).toEqual({ error: 'delivery.watch.settings.invalid' });
    const saved = await saveRegressionSettingsAction(project.id, { enabled: true, settleMin: 5, windowMin: 20, confirmMin: 0, loadTolerancePct: 80, rules: { 'api.latency_p95': { enabled: false, relativePct: 25, absolute: 20 }, 'made.up': { enabled: false, relativePct: 1, absolute: 1 } } });
    expect(saved).toMatchObject({ ok: true, config: { settleMin: 5, windowMin: 20, confirmMin: 0, loadTolerancePct: 80 } });
    expect(Object.keys((saved as { config: { rules: Record<string, unknown> } }).config.rules)).toEqual(['api.latency_p95']);
    expect(await regressionSettingsAction(project.id)).toMatchObject({ canConfigure: true, config: { settleMin: 5, windowMin: 20 } });
    expect((await regressionSettingsAction(other.id)).config.settleMin).toBe(10);
    const audited = await prisma.auditEvent.findFirst({ where: { projectId: project.id, kind: 'delivery.watch.settings' } });
    expect(audited).not.toBeNull();

    const base = { name: 'Auto rollback', condition: null, cooldownSec: 300, dryRun: true, enabled: true };
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'interval', everySec: 60 }, action: { type: 'rollback', linkId: '@regressed' } })).toEqual({ error: 'flow.rollback.needsRegression' });
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'regression', resourceIds: [foreign.id] }, action: { type: 'rollback', linkId: '@regressed' } })).toEqual({ error: 'flow.error.resource' });
    const created = await saveFlowAction(project.id, null, { ...base, trigger: { type: 'regression', resourceIds: [] }, action: { type: 'rollback', linkId: '@regressed' } });
    expect(created).toMatchObject({ id: expect.any(String) });
  });
});
