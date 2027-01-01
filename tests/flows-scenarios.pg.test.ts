import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as NotifyModule from '@/services/notifications/notify';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MINUTE = 60_000;
const RATE_KEY = 'consumer.EVENTS/sender-group.ack_rate';

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  notices: [] as { projectId: string; kind: string; params?: Record<string, unknown> }[],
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

describe.skipIf(!url)('Adaptive SLO limits, SLO gates and deploy-triggered flows on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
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

  async function setup(name: string) {
    const project = await prisma.project.create({ data: { slug: `${name}-${suffix}`, name: `${name} ${suffix}` } });
    projects.push(project.id);
    return project;
  }

  const flow = (projectId: string, name: string, data: { trigger: object; action: object; condition?: object }) =>
    prisma.flow.create({ data: { projectId, name, enabled: true, dryRun: false, cooldownSec: 0, trigger: data.trigger, action: data.action, condition: data.condition, token: `${name}-${suffix}-${Math.random().toString(36).slice(2)}` } });

  it('moves a threshold SLO limit with the rate, keeps its history, holds small changes and falls back without data', async () => {
    const { runFlow } = await import('@/services/flows/runner');
    const { writeFrame } = await import('@/services/metrics/store');
    const project = await setup('slo-limit');
    const nats = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: `nats-${suffix}`, config: {} } });
    const silent = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: `silent-${suffix}`, config: {} } });
    const now = Date.now();
    for (let minute = 14; minute >= 0; minute -= 1) await writeFrame(nats.id, now - minute * MINUTE, { [RATE_KEY]: minute === 14 ? 0.3 : minute % 2 ? 0.28 : 0.32, 'consumer.EVENTS/sender-group.backlog': 2 });
    const evaluatedUntil = new Date(Math.floor(now / MINUTE) * MINUTE);
    const slo = await prisma.slo.create({
      data: { projectId: project.id, name: `Webhook delay ${suffix}`, objective: 99, windowDays: 28, indicator: { kind: 'threshold', sourceId: nats.id, key: 'consumer.EVENTS/sender-group.backlog', op: 'below', value: 60 }, alerting: {}, evaluatedUntil },
    });
    await prisma.sloSample.createMany({ data: [1, 2, 3].map((minute) => ({ sloId: slo.id, at: new Date(evaluatedUntil.getTime() - minute * MINUTE), good: 1, total: 1 })) });

    const action = { type: 'slo_limit', sloId: slo.id, sourceId: nats.id, key: RATE_KEY, windowSec: 900, factor: 60, min: 10, max: 120, minChangePct: 20, fallback: 60 };
    const adaptive = await flow(project.id, 'adaptive', { trigger: { type: 'schedule', cron: '*/15 * * * *', timeZone: 'UTC' }, action });

    const first = await runFlow(adaptive.id, { type: 'schedule' });
    expect(first).toMatchObject({ outcome: 'ACTED', reasonKey: 'flow.reason.sloLimit', detail: { params: { previous: 60, next: 18, average: 0.3, windowMin: 15, change: 70 } } });
    expect(first?.detail.outcome).toMatchObject({ previous: 60, next: 18, source: 'rate' });
    const after = await prisma.slo.findUniqueOrThrow({ where: { id: slo.id } });
    expect(after.indicator).toMatchObject({ kind: 'threshold', key: 'consumer.EVENTS/sender-group.backlog', op: 'below', value: 18 });
    expect(after.evaluatedUntil?.getTime()).toBe(evaluatedUntil.getTime());
    expect(await prisma.sloSample.count({ where: { sloId: slo.id } })).toBe(3);
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'flow.acted' } })).toBe(1);

    const second = await runFlow(adaptive.id, { type: 'schedule' });
    expect(second).toMatchObject({ outcome: 'SKIPPED', reasonKey: 'flow.reason.sloLimitSteady', detail: { params: { previous: 18, next: 18, change: 0 } } });

    await prisma.flow.update({ where: { id: adaptive.id }, data: { action: { ...action, sourceId: silent.id } } });
    expect(await runFlow(adaptive.id, { type: 'schedule' })).toMatchObject({ outcome: 'ACTED', reasonKey: 'flow.reason.sloLimitFallback', detail: { params: { previous: 18, next: 60 } } });
    expect(await runFlow(adaptive.id, { type: 'schedule' })).toMatchObject({ outcome: 'SKIPPED', reasonKey: 'flow.reason.sloLimitFallbackHeld' });
    expect(fake.notices.filter((notice) => notice.projectId === project.id && notice.kind === 'flow.acted')).toHaveLength(2);
    expect((await prisma.slo.findUniqueOrThrow({ where: { id: slo.id } })).indicator).toMatchObject({ value: 60 });
    expect(await prisma.flowRun.count({ where: { flowId: adaptive.id } })).toBe(4);

    await prisma.flow.update({ where: { id: adaptive.id }, data: { dryRun: true, action: { ...action, factor: 200 } } });
    expect(await runFlow(adaptive.id, { type: 'schedule' })).toMatchObject({ outcome: 'SKIPPED', reasonKey: 'flow.reason.sloLimitSteady', detail: { params: { next: 60, change: 0 } } });
    await prisma.flow.update({ where: { id: adaptive.id }, data: { action: { ...action, factor: 100 } } });
    expect(await runFlow(adaptive.id, { type: 'schedule' })).toMatchObject({ outcome: 'DRY_RUN', reasonKey: 'flow.reason.sloLimit', detail: { params: { next: 30, change: 50 } } });
    await prisma.flow.update({ where: { id: adaptive.id }, data: { action: { ...action, factor: 400 } } });
    expect(await runFlow(adaptive.id, { type: 'schedule' })).toMatchObject({ outcome: 'DRY_RUN', detail: { params: { next: 120 } } });
    expect((await prisma.slo.findUniqueOrThrow({ where: { id: slo.id } })).indicator).toMatchObject({ value: 60 });
  });

  it('gates a flow on the SLO error budget and runs deploy flows with the deploy values', async () => {
    const { deployTriggerTick, runFlow } = await import('@/services/flows/runner');
    const { recordDeploy } = await import('@/services/deploys/record');
    const project = await setup('slo-gate');
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: `api-${suffix}`, config: {} } });
    const other = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: `other-${suffix}`, config: {} } });
    const evaluatedUntil = new Date(Math.floor(Date.now() / MINUTE) * MINUTE);
    const slo = await prisma.slo.create({ data: { projectId: project.id, name: `Availability ${suffix}`, objective: 99, windowDays: 28, indicator: { kind: 'check', checkId: 'none' }, alerting: {}, evaluatedUntil } });
    await prisma.sloSample.createMany({ data: Array.from({ length: 100 }, (_, index) => ({ sloId: slo.id, at: new Date(evaluatedUntil.getTime() - (index + 1) * MINUTE), good: index < 1 ? 0 : 1, total: 1 })) });

    const gated = await flow(project.id, 'gated', { trigger: { type: 'external' }, action: { type: 'notify', severity: 'INFO', message: 'go' }, condition: { kind: 'slo', sloId: slo.id, minRemainingPct: 50 } });
    expect(await runFlow(gated.id, { type: 'external' })).toMatchObject({ outcome: 'SKIPPED', reasonKey: 'flow.reason.sloGateClosed', detail: { value: 0, params: { remaining: 0, min: 50 } } });
    await prisma.flow.update({ where: { id: gated.id }, data: { condition: { kind: 'slo', sloId: slo.id, minRemainingPct: -10 } } });
    expect(await runFlow(gated.id, { type: 'external' })).toMatchObject({ outcome: 'ACTED', detail: { conditionValue: 0 } });
    await prisma.flow.update({ where: { id: gated.id }, data: { condition: { kind: 'slo', sloId: 'gone', minRemainingPct: 0 } } });
    expect(await runFlow(gated.id, { type: 'external' })).toMatchObject({ outcome: 'SKIPPED', reasonKey: 'flow.reason.sloGateMissing' });

    const onApi = await flow(project.id, 'on-api', { trigger: { type: 'deploy', resourceIds: [api.id] }, action: { type: 'notify', severity: 'INFO', message: 'landed {{deploy.version}} on {{deploy.resource}}' } });
    const onAny = await flow(project.id, 'on-any', { trigger: { type: 'deploy', resourceIds: [] }, action: { type: 'notify', severity: 'INFO', message: '{{deploy.revision}}' } });
    await recordDeploy({ projectId: project.id, resourceId: api.id, source: 'api', version: 'v1.4.0', revision: 'abc1234' });
    await deployTriggerTick(Date.now() + 5_000);
    await vi.waitFor(async () => expect(await prisma.flowRun.count({ where: { flowId: { in: [onApi.id, onAny.id] } } })).toBe(2), { timeout: 5_000, interval: 50 });
    expect((await prisma.flowRun.findFirstOrThrow({ where: { flowId: onApi.id } })).detail).toMatchObject({ cause: 'deploy', params: { message: `landed v1.4.0 on api-${suffix}` } });
    expect((await prisma.flowRun.findFirstOrThrow({ where: { flowId: onAny.id } })).detail).toMatchObject({ params: { message: 'abc1234' } });

    await recordDeploy({ projectId: project.id, resourceId: other.id, source: 'manual', version: 'v2' });
    await deployTriggerTick(Date.now() + 5_000);
    await deployTriggerTick(Date.now() + 5_000);
    await vi.waitFor(async () => expect(await prisma.flowRun.count({ where: { flowId: onAny.id } })).toBe(2), { timeout: 5_000, interval: 50 });
    expect(await prisma.flowRun.count({ where: { flowId: onApi.id } })).toBe(1);
  });

  it('refuses flows whose targets do not fit', async () => {
    const { saveFlowAction } = await import('@/features/flows/actions');
    const project = await setup('slo-save');
    const admin = await prisma.user.create({ data: { email: `flows-admin-${suffix}@example.test`, name: `admin ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    users.push(admin.id);
    fake.user = { id: admin.id, email: admin.email, name: admin.name, role: 'ADMIN', locale: null };
    const source = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: `src-${suffix}`, config: {} } });
    const check = await prisma.slo.create({ data: { projectId: project.id, name: `check ${suffix}`, objective: 99, windowDays: 28, indicator: { kind: 'check', checkId: 'none' }, alerting: {} } });
    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub', secret: 'unused' } });
    const repository = await prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name: 'shop', defaultBranch: 'main' } });
    const base = { name: 'x', cooldownSec: 0, dryRun: true, enabled: false, condition: null };

    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'interval', everySec: 900 }, action: { type: 'slo_limit', sloId: check.id, sourceId: source.id, key: RATE_KEY } })).toEqual({ error: 'slo.error.notThreshold' });
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'interval', everySec: 900 }, action: { type: 'slo_limit', sloId: check.id, sourceId: source.id, key: RATE_KEY, min: 200, max: 100 } })).toEqual({ error: 'flow.sloLimit.error.range' });
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'external' }, action: { type: 'notify', message: 'x' }, condition: { kind: 'slo', sloId: 'nope', minRemainingPct: 10 } })).toEqual({ error: 'slo.error.missing' });
    const promote = { type: 'pipeline' as const, repositoryId: repository.id, workflow: 'deploy-prod.yml', ref: 'main', inputs: { version: '{{deploy.version}}' } };
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'schedule', cron: '0 10 * * 1-5', timeZone: 'UTC' }, action: promote })).toEqual({ error: 'flow.pipeline.needsDeploy' });
    expect(await saveFlowAction(project.id, null, { ...base, trigger: { type: 'deploy', resourceIds: [source.id] }, action: promote, condition: { kind: 'slo', sloId: check.id, minRemainingPct: 30 } })).toMatchObject({ id: expect.any(String) });
  });
});
