import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { FlowDefinition } from '@/core/deployflow/model';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('release changes, diagnoses and digest on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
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
    await prisma.$disconnect();
  });

  async function setup(tag: string) {
    const project = await prisma.project.create({ data: { slug: `dfc-${tag}-${suffix}`, name: `Release ${tag} ${suffix}` } });
    projects.push(project.id);
    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub' } });
    const repo = (name: string) => prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name, defaultBranch: 'main' } });
    const resource = (name: string, kind = 'api') => prisma.resource.create({ data: { projectId: project.id, kind, name, config: {} } });
    const db = await resource('orders-db', 'postgres');
    const api = await resource('orders-api');
    const web = await resource('shop-web');
    const repos = { db: await repo('orders-db'), api: await repo('orders-api'), web: await repo('shop-web') };
    const link = (resourceId: string, repositoryId: string) => prisma.repoLink.create({ data: { projectId: project.id, repositoryId, resourceId, workflow: '.github/workflows/deploy.yml' } });
    const links = { db: await link(db.id, repos.db.id), api: await link(api.id, repos.api.id), web: await link(web.id, repos.web.id) };
    const deployed = (repositoryId: string, sha: string) =>
      prisma.pipelineRun.create({ data: { projectId: project.id, repositoryId, externalId: `ext-${sha}-${Math.random()}`, number: 1, workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml', event: 'push', branch: 'main', sha, status: 'completed', conclusion: 'success', deployedAt: new Date(), startedAt: new Date() } });
    await deployed(repos.db.id, 'main');
    await deployed(repos.api.id, 'a1b2c3d4e5f6');
    const definition: FlowDefinition = {
      steps: [
        { id: 'db', name: 'db', kind: 'deploy', linkId: links.db.id, ref: null, inputs: {}, needs: [], onFailure: 'stop', timeoutMin: 60 },
        { id: 'api', name: 'api', kind: 'deploy', linkId: links.api.id, ref: null, inputs: {}, needs: ['db'], onFailure: 'stop', timeoutMin: 60 },
        { id: 'web', name: 'web', kind: 'deploy', linkId: links.web.id, ref: null, inputs: {}, needs: ['api'], onFailure: 'stop', timeoutMin: 60 },
      ],
      parallel: 2,
      rollbackOnFailure: false,
    } as FlowDefinition;
    return { project, definition, links };
  }

  it('compares what runs now with what ships for each selected deploy', async () => {
    const { collectChanges } = await import('@/services/deployflow/changes');
    const { project, definition } = await setup('changes');
    const asked: string[] = [];
    const collected = await collectChanges(project.id, definition, [], async (repository, from, to) => {
      asked.push(`${repository.name}:${from}..${to}`);
      return {
        commits: [
          { sha: 'c1', title: 'Old', author: 'a' },
          { sha: 'c2', title: 'New', author: 'b' },
        ],
        files: [
          { filename: 'migrations/002_refunds.sql', status: 'added', additions: 4, deletions: 0, patch: '+ALTER TABLE orders' },
          { filename: 'src/refunds.ts', status: 'modified', additions: 10, deletions: 2, patch: null },
        ],
        totalCommits: 2,
        truncated: false,
      };
    });
    const byStep = Object.fromEntries(collected.steps.map((item) => [item.stepId, item]));
    expect(asked).toEqual(['orders-api:a1b2c3d4e5f6..main']);
    expect(byStep.db.state).toBe('same');
    expect(byStep.web.state).toBe('firstDeploy');
    expect(byStep.api.state).toBe('changes');
    expect(byStep.api.commits.map((commit) => commit.sha)).toEqual(['c2', 'c1']);
    expect(byStep.api.signals).toEqual([{ signal: 'migration', files: ['migrations/002_refunds.sql'] }]);
    expect(collected.patches.get('api')?.get('migrations/002_refunds.sql')).toBe('+ALTER TABLE orders');
    const only = await collectChanges(project.id, definition, ['web'], async () => null);
    expect(only.steps.map((item) => item.stepId)).toEqual(['web']);
    const failing = await collectChanges(project.id, definition, ['api'], async () => {
      throw new Error('rate limited');
    });
    expect(failing.steps[0]).toMatchObject({ state: 'error', error: expect.stringContaining('rate limited') });
  });

  it('lists flows, runs with failed steps and diagnoses, and schedules for the assistant', async () => {
    const { releaseDigest } = await import('@/services/deployflow/digest');
    const { flowDiagnoses } = await import('@/services/deployflow/diagnosis');
    const { project, definition } = await setup('digest');
    const flow = await prisma.deployFlow.create({ data: { projectId: project.id, name: 'Orders release', definition: definition as object } });
    const steps = { db: { status: 'success' }, api: { status: 'failure', error: 'deployflow.run.error.pipeline' }, web: { status: 'skipped' } };
    const run = await prisma.deployFlowRun.create({ data: { projectId: project.id, flowId: flow.id, name: 'Orders release', definition: definition as object, steps, status: 'failure', trigger: 'manual', startedAt: new Date(), endedAt: new Date() } });
    await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', kind: 'deployflow-diagnosis', status: 'SUCCEEDED', summary: 'The api migration failed.', input: { runId: run.id }, actions: { summary: 'The api migration failed.', failedStep: 'api', cause: 'pipeline', explanation: 'e', actions: [], retry: 'afterFix', rollback: null } } });
    await prisma.deploySchedule.create({ data: { projectId: project.id, flowId: flow.id, name: 'Nightly', cron: '0 2 * * *', timeZone: 'UTC', enabled: true, nextRunAt: new Date(Date.now() + 3_600_000) } });
    const digest = await releaseDigest(project, { flow: 'orders' });
    expect(digest.flows.map((item) => item.name)).toEqual(['Orders release']);
    expect(digest.recentRuns[0]).toMatchObject({ status: 'failure', succeeded: '1/3', diagnosis: 'The api migration failed.' });
    expect(digest.recentRuns[0].failedSteps).toEqual([{ name: 'api', kind: 'deploy', error: expect.any(String), detail: null }]);
    expect(digest.schedules[0]).toMatchObject({ name: 'Nightly', when: 'cron 0 2 * * * UTC', runs: 'flow Orders release' });
    expect((await releaseDigest(project, { flow: 'nothing' })).recentRuns).toEqual([]);
    const views = await flowDiagnoses(project.id, run.id);
    expect(views).toHaveLength(1);
    expect(views[0].diagnosis?.retry).toBe('afterFix');
  });
});
