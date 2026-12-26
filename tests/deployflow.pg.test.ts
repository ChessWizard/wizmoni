import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { FlowDefinition } from '@/core/deployflow/model';
import type { RunnerDeps } from '@/services/deployflow/runner';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MINUTE = 60_000;

describe.skipIf(!url)('release flows on PostgreSQL', () => {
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
      await prisma.notification.deleteMany({ where: { projectId: { in: projects } } }).catch(() => undefined);
      await prisma.project.deleteMany({ where: { id: { in: projects } } });
    }
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  async function setup(tag: string) {
    const project = await prisma.project.create({ data: { slug: `df-${tag}-${suffix}`, name: `Flows ${tag} ${suffix}` } });
    projects.push(project.id);
    const user = await prisma.user.create({ data: { email: `df-${tag}-${suffix}@example.test`, name: `Release ${tag}`, passwordHash: 'x', allProjects: true, role: 'DEVELOPER' } });
    users.push(user.id);
    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub' } });
    const repo = (name: string) => prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name, defaultBranch: 'main' } });
    const resource = (name: string, kind = 'api') => prisma.resource.create({ data: { projectId: project.id, kind, name, config: {} } });
    const db = await resource('orders-db', 'postgres');
    const api = await resource('orders-api');
    const web = await resource('shop-web');
    const [dbRepo, apiRepo, webRepo] = [await repo('orders-db'), await repo('orders-api'), await repo('shop-web')];
    const link = (resourceId: string, repositoryId: string) => prisma.repoLink.create({ data: { projectId: project.id, repositoryId, resourceId, workflow: 'deploy.yml' } });
    const links = { db: await link(db.id, dbRepo.id), api: await link(api.id, apiRepo.id), web: await link(web.id, webRepo.id) };
    await prisma.relation.create({ data: { projectId: project.id, fromId: api.id, toId: db.id, kind: 'uses', config: {} } });
    await prisma.relation.create({ data: { projectId: project.id, fromId: web.id, toId: api.id, kind: 'uses', config: {} } });
    const scenario = await prisma.testScenario.create({ data: { projectId: project.id, resourceId: api.id, name: 'checkout', type: 'http' } });
    return { project, user, resources: { db, api, web }, repos: { db: dbRepo, api: apiRepo, web: webRepo }, links, scenario };
  }

  function fakes(projectId: string, options: { testVerdict?: string; failDeploy?: string } = {}) {
    const calls = { deploys: [] as string[], tests: [] as string[], rollbacks: [] as string[], cancelled: [] as string[], notes: [] as string[], syncs: 0 };
    let number = 0;
    const deps: RunnerDeps = {
      startDeploy: async (_projectId, input) => {
        calls.deploys.push(input.linkId as string);
        if (input.linkId === options.failDeploy) throw Object.assign(new Error('delivery.error.dispatch'), { key: 'delivery.error.dispatch' });
        number += 1;
        const run = await prisma.pipelineRun.create({ data: { projectId, repositoryId: input.repositoryId, externalId: `ext-${suffix}-${number}-${Math.random()}`, number, workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml', event: 'workflow_dispatch', branch: 'main', status: 'in_progress', startedAt: new Date() } });
        return { repository: 'acme/x', repositoryId: input.repositoryId, workflow: input.workflow, ref: input.ref ?? 'main', inputs: [], runId: run.id, url: `https://ci.example.test/${run.id}`, resourceId: null };
      },
      startTest: async (_projectId, scenarioId) => {
        calls.tests.push(scenarioId);
        const run = await prisma.testRun.create({ data: { projectId, scenarioId, name: 'checkout', type: 'http', target: 'existing', status: 'completed', verdict: options.testVerdict ?? 'passed', plan: {} } });
        return { id: run.id, target: 'existing' } as Awaited<ReturnType<RunnerDeps['startTest']>>;
      },
      sync: async () => {
        calls.syncs += 1;
        return null as unknown as Awaited<ReturnType<RunnerDeps['sync']>>;
      },
      rollback: async (_projectId, linkId) => {
        calls.rollbacks.push(linkId);
        return { runId: 'rb', revision: 'abc123', resource: { id: 'r', name: 'r' }, repository: 'acme/x' };
      },
      cancelPipeline: async (runId) => {
        calls.cancelled.push(runId);
        return undefined as unknown as Awaited<ReturnType<RunnerDeps['cancelPipeline']>>;
      },
      notify: async (input) => {
        calls.notes.push(input.titleKey);
        return undefined as unknown as Awaited<ReturnType<RunnerDeps['notify']>>;
      },
    };
    return { deps, calls };
  }

  const finishPipelines = (projectId: string, conclusion = 'success') => prisma.pipelineRun.updateMany({ where: { projectId, status: 'in_progress' }, data: { status: 'completed', conclusion, finishedAt: new Date() } });
  const states = async (runId: string) => {
    const row = await prisma.deployFlowRun.findUniqueOrThrow({ where: { id: runId } });
    return { status: row.status, error: row.error, steps: row.steps as Record<string, { status: string; error: string | null; detail: string | null; rolledBack: boolean; pipelineRunId: string | null; decidedBy: string | null }> };
  };
  const summary = (steps: Record<string, { status: string }>) => Object.fromEntries(Object.entries(steps).map(([id, state]) => [id, state.status]));

  it('ships a release in dependency order, runs its test, waits for approval and finishes', async () => {
    const { saveFlow } = await import('@/services/deployflow/flows');
    const { advanceRun, decideApproval, startFlowRun } = await import('@/services/deployflow/runner');
    const { runView } = await import('@/services/deployflow/view');
    const { project, user, links, scenario } = await setup('main');
    const { deps, calls } = fakes(project.id);
    const definition: FlowDefinition = {
      parallel: 4,
      rollbackOnFailure: false,
      steps: [
        { id: 'db', name: 'Migrate DB', kind: 'deploy', linkId: links.db.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'api', name: 'Deploy API', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'checkout', name: 'Checkout', kind: 'test', scenarioId: scenario.id, needs: ['api'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'approve', name: 'Go live', kind: 'approval', note: 'Look at the dashboard', needs: ['checkout'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'web', name: 'Deploy web', kind: 'deploy', linkId: links.web.id, ref: null, inputs: {}, needs: ['approve'], onFailure: 'stop', timeoutMin: 60 },
      ],
    };
    const flow = await saveFlow(project.id, null, { name: `Weekly ${suffix}`, description: '', definition }, user.id);
    await expect(saveFlow(project.id, null, { name: `Weekly ${suffix}`, description: '', definition }, user.id)).rejects.toMatchObject({ key: 'deployflow.error.nameTaken' });

    const started = await startFlowRun(project.id, { flowId: flow.id, selection: [], trigger: 'manual', userId: user.id, acceptWarnings: false });
    expect(started.issues.filter((issue) => issue.level !== 'info')).toEqual([]);
    await expect(startFlowRun(project.id, { flowId: flow.id, selection: [], trigger: 'manual', userId: user.id, acceptWarnings: false })).rejects.toMatchObject({ key: 'deployflow.error.busy' });

    const t0 = Date.now();
    expect(await advanceRun(started.id, t0, deps)).toBe('running');
    expect(calls.deploys).toEqual([links.db.id]);
    expect(summary((await states(started.id)).steps)).toMatchObject({ db: 'running', api: 'pending' });

    await advanceRun(started.id, t0 + 1000, deps);
    expect(calls.deploys).toEqual([links.db.id]);
    await finishPipelines(project.id);
    await advanceRun(started.id, t0 + 2000, deps);
    expect(calls.deploys).toEqual([links.db.id, links.api.id]);

    await finishPipelines(project.id);
    await advanceRun(started.id, t0 + 3000, deps);
    expect(calls.tests).toEqual([scenario.id]);
    await advanceRun(started.id, t0 + 4000, deps);
    const waiting = await states(started.id);
    expect(summary(waiting.steps)).toMatchObject({ db: 'success', api: 'success', checkout: 'success', approve: 'waiting', web: 'pending' });
    expect(calls.notes).toEqual(['deployflow.notify.approval']);

    const view = await runView(project.id, started.id);
    expect(view?.labels.db.target).toContain('orders-db');
    expect(await decideApproval(project.id, started.id, 'web', true, user.id)).toBe(false);
    expect(await decideApproval('elsewhere', started.id, 'approve', true, user.id)).toBe(false);
    expect(await decideApproval(project.id, started.id, 'approve', true, user.id)).toBe(true);
    expect(await decideApproval(project.id, started.id, 'approve', true, user.id)).toBe(false);

    await advanceRun(started.id, t0 + 5000, deps);
    expect(calls.deploys).toEqual([links.db.id, links.api.id, links.web.id]);
    await finishPipelines(project.id);
    expect(await advanceRun(started.id, t0 + 6000, deps)).toBe('success');
    const done = await states(started.id);
    expect(done.status).toBe('success');
    expect(done.steps.approve.decidedBy).toBe(user.id);
    expect(calls.notes).toEqual(['deployflow.notify.approval', 'deployflow.notify.succeeded']);
    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'deployflow.' } }, select: { kind: true } });
    expect(audits.map((event) => event.kind).sort()).toEqual(['deployflow.run.finished', 'deployflow.run.started', 'deployflow.step.approved']);
  });

  it('stops after a failed deploy, cancels what was waiting and rolls back what already shipped', async () => {
    const { advanceRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, links } = await setup('fail');
    const { deps, calls } = fakes(project.id);
    const definition: FlowDefinition = {
      parallel: 4,
      rollbackOnFailure: true,
      steps: [
        { id: 'db', name: 'DB', kind: 'deploy', linkId: links.db.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'api', name: 'API', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'web', name: 'Web', kind: 'deploy', linkId: links.web.id, ref: null, inputs: {}, needs: ['api'], onFailure: 'stop', timeoutMin: 60 },
      ],
    };
    const started = await startFlowRun(project.id, { definition, name: 'Hotfix', selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    const t0 = Date.now();
    await advanceRun(started.id, t0, deps);
    await finishPipelines(project.id);
    await advanceRun(started.id, t0 + 1000, deps);
    await finishPipelines(project.id, 'failure');
    expect(await advanceRun(started.id, t0 + 2000, deps)).toBe('failure');
    const after = await states(started.id);
    expect(summary(after.steps)).toEqual({ db: 'success', api: 'failure', web: 'cancelled' });
    expect(after.error).toBe('deployflow.run.pipeline.failure');
    expect(calls.rollbacks).toEqual([links.db.id]);
    expect(after.steps.db).toMatchObject({ rolledBack: true, detail: 'rollback:abc123' });
    expect(calls.notes).toEqual(['deployflow.notify.failed']);
  });

  it('runs only the chosen steps of a partial release and blocks or warns before starting', async () => {
    const { advanceRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, links, resources, repos } = await setup('partial');
    const { deps, calls } = fakes(project.id);
    const definition: FlowDefinition = {
      parallel: 4,
      rollbackOnFailure: false,
      steps: [
        { id: 'db', name: 'DB', kind: 'deploy', linkId: links.db.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'api', name: 'API', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'verify', name: 'Verify API', kind: 'gate', resourceId: resources.api.id, check: 'findings', minutes: 5, severity: 'CRIT', needs: ['api'], onFailure: 'stop', timeoutMin: 60 },
      ],
    };
    await expect(startFlowRun(project.id, { definition, name: 'Partial', selection: ['api', 'verify'], trigger: 'manual', userId: user.id, acceptWarnings: false })).rejects.toMatchObject({ key: 'deployflow.error.warnings' });
    await expect(startFlowRun(project.id, { definition, name: 'Partial', selection: ['ghost'], trigger: 'manual', userId: user.id, acceptWarnings: true })).rejects.toMatchObject({ key: 'deployflow.error.preflight' });

    const started = await startFlowRun(project.id, { definition, name: 'Partial', selection: ['api', 'verify'], trigger: 'manual', userId: user.id, acceptWarnings: true });
    const t0 = Date.now();
    await advanceRun(started.id, t0, deps);
    expect(calls.deploys).toEqual([links.api.id]);
    expect(summary((await states(started.id)).steps)).toEqual({ db: 'skipped', api: 'running', verify: 'pending' });
    await finishPipelines(project.id);
    await advanceRun(started.id, t0 + 1000, deps);
    expect((await states(started.id)).steps.verify.status).toBe('running');
    expect(await advanceRun(started.id, t0 + 3 * MINUTE, deps)).toBe('running');
    expect(await advanceRun(started.id, t0 + 7 * MINUTE, deps)).toBe('success');

    const busy = await prisma.pipelineRun.create({ data: { projectId: project.id, repositoryId: repos.api.id, externalId: `busy-${suffix}`, number: 99, workflow: 'Deploy', event: 'push', status: 'in_progress', startedAt: new Date() } });
    await prisma.finding.create({ data: { projectId: project.id, resourceId: resources.api.id, ruleKey: 'api.errors.high', fingerprint: `f-${suffix}`, subject: 'errors', severity: 'CRIT', params: {}, evidence: {} } });
    const { preflightFacts } = await import('@/services/deployflow/facts');
    const { preflight } = await import('@/core/deployflow/preflight');
    const checked = preflight(definition, await preflightFacts(project.id), []);
    expect(checked.issues.map((issue) => `${issue.key.split('.').pop()}:${issue.step}`)).toEqual(expect.arrayContaining(['busyRepository:api', 'criticalFindings:api']));
    expect(busy.id).toBeTruthy();
  });

  it('fails a findings check when a critical finding opens and cancels a run on request', async () => {
    const { advanceRun, cancelFlowRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, links, resources } = await setup('cancel');
    const { deps, calls } = fakes(project.id);
    const gate: FlowDefinition = {
      parallel: 2,
      rollbackOnFailure: false,
      steps: [{ id: 'watch', name: 'Watch', kind: 'gate', resourceId: resources.web.id, check: 'findings', minutes: 10, severity: 'CRIT', needs: [], onFailure: 'stop', timeoutMin: 60 }],
    };
    const watched = await startFlowRun(project.id, { definition: gate, name: 'Watch', selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    const t0 = Date.now();
    await advanceRun(watched.id, t0, deps);
    await prisma.finding.create({ data: { projectId: project.id, resourceId: resources.web.id, ruleKey: 'web.down', fingerprint: `w-${suffix}`, subject: 'down', severity: 'CRIT', params: {}, evidence: {} } });
    expect(await advanceRun(watched.id, t0 + MINUTE, deps)).toBe('failure');
    expect((await states(watched.id)).steps.watch).toMatchObject({ status: 'failure', error: 'deployflow.run.gateFinding', detail: 'web.down' });

    const long: FlowDefinition = {
      parallel: 2,
      rollbackOnFailure: false,
      steps: [
        { id: 'db', name: 'DB', kind: 'deploy', linkId: links.db.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'pause', name: 'Pause', kind: 'wait', minutes: 30, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
      ],
    };
    const run = await startFlowRun(project.id, { definition: long, name: 'Long', selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    await advanceRun(run.id, t0, deps);
    const pipelineRunId = (await states(run.id)).steps.db.pipelineRunId;
    expect(pipelineRunId).toBeTruthy();
    expect(await cancelFlowRun('elsewhere', run.id, user.id, true, t0, deps)).toBeNull();
    expect(await cancelFlowRun(project.id, run.id, user.id, true, t0 + 1000, deps)).toEqual({ stopped: 1, failed: 0 });
    expect(calls.cancelled).toEqual([pipelineRunId]);
    const after = await states(run.id);
    expect(after.status).toBe('cancelled');
    expect(summary(after.steps)).toEqual({ db: 'cancelled', pause: 'cancelled' });
    expect(await advanceRun(run.id, t0 + 2000, deps)).toBe('cancelled');
    expect(await cancelFlowRun(project.id, run.id, user.id, true, t0 + 3000, deps)).toBeNull();
  });

  it('records a step that cannot start and keeps concurrent advances from starting it twice', async () => {
    const { advanceRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, links } = await setup('race');
    const { deps, calls } = fakes(project.id, { failDeploy: links.web.id });
    const definition: FlowDefinition = {
      parallel: 4,
      rollbackOnFailure: false,
      steps: [
        { id: 'api', name: 'API', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'web', name: 'Web', kind: 'deploy', linkId: links.web.id, ref: null, inputs: {}, needs: [], onFailure: 'continue', timeoutMin: 60 },
      ],
    };
    const run = await startFlowRun(project.id, { definition, name: 'Race', selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    const t0 = Date.now();
    await Promise.all([advanceRun(run.id, t0, deps), advanceRun(run.id, t0, deps), advanceRun(run.id, t0, deps)]);
    expect(calls.deploys.filter((id) => id === links.api.id)).toHaveLength(1);
    expect(calls.deploys.filter((id) => id === links.web.id)).toHaveLength(1);
    expect((await states(run.id)).steps.web).toMatchObject({ status: 'failure', error: 'delivery.error.dispatch' });
    await finishPipelines(project.id);
    expect(await advanceRun(run.id, t0 + 1000, deps)).toBe('failure');
  });

  it('starts a saved flow once when several starts race, and stops a deploy that went out after a cancel', async () => {
    const { advanceRun, cancelFlowRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, links } = await setup('once');
    const definition: FlowDefinition = {
      parallel: 2,
      rollbackOnFailure: false,
      steps: [{ id: 'api', name: 'API', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 }],
    };
    const flow = await prisma.deployFlow.create({ data: { projectId: project.id, name: 'Once', definition: definition as object } });
    const attempts = await Promise.allSettled([1, 2, 3].map(() => startFlowRun(project.id, { flowId: flow.id, selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true })));
    const started = attempts.filter((attempt) => attempt.status === 'fulfilled');
    expect(started).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected').map((attempt) => (attempt as PromiseRejectedResult).reason.key)).toEqual(['deployflow.error.busy', 'deployflow.error.busy']);
    expect(await prisma.deployFlowRun.count({ where: { flowId: flow.id, status: 'running' } })).toBe(1);
    const runId = (started[0] as PromiseFulfilledResult<{ id: string }>).value.id;

    const { deps, calls } = fakes(project.id);
    const dispatch = deps.startDeploy;
    deps.startDeploy = async (projectId, input, userId) => {
      await cancelFlowRun(project.id, runId, user.id, true, Date.now(), deps);
      return dispatch(projectId, input, userId);
    };
    const t0 = Date.now();
    await advanceRun(runId, t0, deps);
    const pipeline = await prisma.pipelineRun.findFirstOrThrow({ where: { projectId: project.id } });
    expect(calls.cancelled).toEqual([pipeline.id]);
    const after = await states(runId);
    expect(after.status).toBe('cancelled');
    expect(after.steps.api.pipelineRunId).toBeNull();
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'deployflow.run.orphanCancelled' } })).toBe(1);

    deps.startDeploy = dispatch;
    const again = await startFlowRun(project.id, { flowId: flow.id, selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    await cancelFlowRun(project.id, again.id, user.id, false, t0 + 10, deps);
    expect(await advanceRun(again.id, t0 + 20, deps)).toBe('cancelled');
    expect((await states(again.id)).status).toBe('cancelled');
    expect(calls.deploys).toHaveLength(1);
  });

  it('gives a test step time to start before calling it failed', async () => {
    const { advanceRun, startFlowRun } = await import('@/services/deployflow/runner');
    const { project, user, scenario } = await setup('grace');
    const { deps } = fakes(project.id);
    const definition: FlowDefinition = {
      parallel: 2,
      rollbackOnFailure: false,
      steps: [{ id: 'checkout', name: 'Checkout', kind: 'test', scenarioId: scenario.id, needs: [], onFailure: 'stop', timeoutMin: 60 }],
    };
    const run = await startFlowRun(project.id, { definition, name: 'Grace', selection: [], trigger: 'manual', userId: user.id, acceptWarnings: true });
    const t0 = Date.now();
    const row = await prisma.deployFlowRun.findUniqueOrThrow({ where: { id: run.id } });
    const steps = row.steps as Record<string, Record<string, unknown>>;
    await prisma.deployFlowRun.update({ where: { id: run.id }, data: { steps: { ...steps, checkout: { ...steps.checkout, status: 'running', startedAt: t0 } }, version: { increment: 1 } } });
    expect(await advanceRun(run.id, t0 + 60_000, deps)).toBe('running');
    expect((await states(run.id)).steps.checkout.status).toBe('running');
    expect(await advanceRun(run.id, t0 + 6 * 60_000, deps)).toBe('failure');
    expect((await states(run.id)).steps.checkout).toMatchObject({ status: 'failure', error: 'deployflow.run.startFailed' });
  });
});
