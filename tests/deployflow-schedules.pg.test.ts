import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { FlowDefinition } from '@/core/deployflow/model';
import type { ScheduleDeps } from '@/services/deployflow/schedules';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const HOUR = 3_600_000;

describe.skipIf(!url)('scheduled deploys on PostgreSQL', () => {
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
    if (projects.length) {
      await prisma.auditEvent.deleteMany({ where: { projectId: { in: projects } } });
      await prisma.project.deleteMany({ where: { id: { in: projects } } });
    }
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function setup(tag: string) {
    const project = await prisma.project.create({ data: { slug: `ds-${tag}-${suffix}`, name: `Schedules ${tag} ${suffix}` } });
    projects.push(project.id);
    const user = await prisma.user.create({ data: { email: `ds-${tag}-${suffix}@example.test`, name: `Night ${tag}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    users.push(user.id);
    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub' } });
    const make = async (name: string) => {
      const resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name, config: {} } });
      const repository = await prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name, defaultBranch: 'main' } });
      const link = await prisma.repoLink.create({ data: { projectId: project.id, repositoryId: repository.id, resourceId: resource.id, workflow: 'deploy.yml' } });
      return { resource, repository, link };
    };
    const db = await make('orders-db');
    const api = await make('orders-api');
    await prisma.relation.create({ data: { projectId: project.id, fromId: api.resource.id, toId: db.resource.id, kind: 'uses', config: {} } });
    return { project, user, db, api };
  }

  function fakes() {
    const calls = { started: [] as { name: string | null; flowId: string | null; trigger: string; scheduleId: string | null; steps: string[]; selection: string[] }[], advanced: [] as string[], notes: [] as { key: string; detail: string }[] };
    const deps: ScheduleDeps = {
      start: async (projectId, input) => {
        const { startFlowRun } = await import('@/services/deployflow/runner');
        const started = await startFlowRun(projectId, input);
        const row = await prisma.deployFlowRun.findUniqueOrThrow({ where: { id: started.id } });
        calls.started.push({ name: row.name, flowId: row.flowId, trigger: row.trigger, scheduleId: row.scheduleId, steps: (row.definition as FlowDefinition).steps.map((step) => `${step.id}<${step.needs.join(',')}`), selection: row.selection });
        return started;
      },
      advance: async (runId) => {
        calls.advanced.push(runId);
        return 'running';
      },
      notify: async (input) => {
        calls.notes.push({ key: input.titleKey, detail: String(input.params?.detail ?? '') });
        return undefined as unknown as Awaited<ReturnType<ScheduleDeps['notify']>>;
      },
    };
    return { deps, calls };
  }

  it('starts a project release in dependency order at its time and moves to the next night', async () => {
    const { saveSchedule, listSchedules, deployScheduleTick } = await import('@/services/deployflow/schedules');
    const { project, user, db, api } = await setup('project');
    const { deps, calls } = fakes();
    const now = Date.parse('2026-12-18T12:00:00Z');
    await expect(saveSchedule(project.id, null, { name: 'Nightly', mode: 'project', linkIds: ['nope'], timing: 'cron', cron: '0 2 * * *', timeZone: 'UTC' }, user.id, now)).rejects.toMatchObject({ key: 'deployflow.schedule.error.links' });
    await expect(saveSchedule(project.id, null, { name: 'Once', mode: 'project', linkIds: [api.link.id], timing: 'once', runAt: now - 1000, timeZone: 'UTC' }, user.id, now)).rejects.toMatchObject({ key: 'deployflow.schedule.error.past' });
    const saved = await saveSchedule(project.id, null, { name: 'Nightly', mode: 'project', linkIds: [api.link.id, db.link.id], verify: true, timing: 'cron', cron: '0 2 * * *', timeZone: 'Europe/Istanbul' }, user.id, now);
    expect(saved.nextRunAt).toBe(Date.parse('2026-12-18T23:00:00Z'));

    expect(await deployScheduleTick(now, deps)).toBe(0);
    const due = Date.parse('2026-12-18T23:00:30Z');
    expect(await Promise.all([deployScheduleTick(due, deps), deployScheduleTick(due, deps)])).toEqual(expect.arrayContaining([1, 0]));
    expect(calls.started).toHaveLength(1);
    expect(calls.started[0]).toMatchObject({ name: 'Nightly', flowId: null, trigger: 'schedule', scheduleId: saved.id, selection: [] });
    expect(calls.started[0].steps).toEqual(['deploy-orders-api<verify-orders-db', 'verify-orders-api<deploy-orders-api', 'deploy-orders-db<', 'verify-orders-db<deploy-orders-db']);
    expect(calls.advanced).toHaveLength(1);

    const [row] = await listSchedules(project.id);
    expect(row).toMatchObject({ mode: 'project', targets: ['orders-api', 'orders-db'], lastResult: 'running', lastRunId: calls.advanced[0], nextRunAt: Date.parse('2026-12-19T23:00:00Z') });

    const { advanceRun } = await import('@/services/deployflow/runner');
    await prisma.deployFlowRun.update({ where: { id: calls.advanced[0] }, data: { status: 'cancelled', endedAt: new Date() } });
    expect(await advanceRun(calls.advanced[0], due + 1000)).toBe('cancelled');
    const next = Date.parse('2026-12-19T23:00:10Z');
    await deployScheduleTick(next, deps);
    expect(calls.started).toHaveLength(2);
  });

  it('skips on an open incident, skips while the last run goes on, and calls a late run missed', async () => {
    const { saveFlow } = await import('@/services/deployflow/flows');
    const { saveSchedule, deployScheduleTick } = await import('@/services/deployflow/schedules');
    const { project, user, db, api } = await setup('skip');
    const { deps, calls } = fakes();
    const definition: FlowDefinition = {
      parallel: 4,
      rollbackOnFailure: false,
      steps: [
        { id: 'db', name: 'DB', kind: 'deploy', linkId: db.link.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'api', name: 'API', kind: 'deploy', linkId: api.link.id, ref: null, inputs: {}, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
      ],
    };
    const flow = await saveFlow(project.id, null, { name: 'Release', description: '', definition }, user.id);
    const now = Date.now();
    const schedule = await saveSchedule(project.id, null, { name: 'Hourly', mode: 'flow', flowId: flow.id, selection: ['api', 'unknown'], timing: 'cron', cron: '0 * * * *', timeZone: 'UTC' }, user.id, now);
    const stored = await prisma.deploySchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(stored.selection).toEqual(['api']);

    const incident = await prisma.incident.create({ data: { projectId: project.id, number: 1, severity: 'CRIT', title: 'api down', resourceIds: [api.resource.id], startedAt: new Date(now - 600_000) } });
    const fireAt = async (at: number) => {
      await prisma.deploySchedule.update({ where: { id: schedule.id }, data: { nextRunAt: new Date(at - 1000) } });
      await deployScheduleTick(at, deps);
      return prisma.deploySchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    };
    expect((await fireAt(now)).lastResult).toBe('skippedIncident');
    expect(calls.notes.at(-1)).toEqual({ key: 'deployflow.schedule.notify.skippedIncident', detail: 'orders-api' });
    expect(calls.started).toHaveLength(0);

    await prisma.incident.update({ where: { id: incident.id }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
    const ran = await fireAt(now + 1000);
    expect(ran.lastResult).toBe('running');
    expect(calls.started.at(-1)).toMatchObject({ flowId: flow.id, selection: ['api'] });

    expect((await fireAt(now + 2000)).lastResult).toBe('skippedBusy');
    expect(calls.notes.at(-1)?.key).toBe('deployflow.schedule.notify.skippedBusy');
    expect(ran.lastRunId).toBe(calls.advanced.at(-1));

    await prisma.deploySchedule.update({ where: { id: schedule.id }, data: { nextRunAt: new Date(now - 2 * HOUR) } });
    await deployScheduleTick(now + 3000, deps);
    const missed = await prisma.deploySchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(missed.lastResult).toBe('missed');
    expect(missed.nextRunAt!.getTime()).toBeGreaterThan(now);
    expect(calls.started).toHaveLength(1);
  });

  it('runs a one-time schedule once and turns it off', async () => {
    const { saveSchedule, deployScheduleTick } = await import('@/services/deployflow/schedules');
    const { project, user, api } = await setup('once');
    await prisma.user.update({ where: { id: user.id }, data: { locale: 'tr' } });
    const { deps, calls } = fakes();
    const now = Date.now();
    const runAt = now + HOUR;
    const saved = await saveSchedule(project.id, null, { name: 'Tonight', mode: 'project', linkIds: [api.link.id], verify: false, timing: 'once', runAt, timeZone: 'UTC' }, user.id, now);
    expect(saved.nextRunAt).toBe(runAt);
    await deployScheduleTick(runAt + 5000, deps);
    await deployScheduleTick(runAt + 15_000, deps);
    expect(calls.started).toHaveLength(1);
    expect(calls.started[0].steps).toEqual(['deploy-orders-api<']);
    const named = await prisma.deployFlowRun.findFirstOrThrow({ where: { scheduleId: saved.id } });
    expect((named.definition as FlowDefinition).steps[0].name).toBe('orders-api deploy');
    const row = await prisma.deploySchedule.findUniqueOrThrow({ where: { id: saved.id } });
    expect(row).toMatchObject({ enabled: false, nextRunAt: null, lastResult: 'running' });
    const resaved = await saveSchedule(project.id, saved.id, { name: 'Tonight', mode: 'project', linkIds: [api.link.id], verify: false, timing: 'once', runAt, timeZone: 'UTC', enabled: true }, user.id, runAt + 20_000);
    expect(resaved.nextRunAt).toBeNull();
  });
});
