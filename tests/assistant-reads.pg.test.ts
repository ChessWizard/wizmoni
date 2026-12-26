import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('assistant read tools on PostgreSQL', () => {
  let prisma: typeof Client;
  const suffix = Math.random().toString(36).slice(2, 8);
  let projectId: string | null = null;
  let userId: string | null = null;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('answers pipelines, pull requests, deploy checks, tests, jobs, costs and dashboards', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('no network in tests');
      }),
    );
    const { consoleTools } = await import('@/services/claude/console-tools');
    const user = await prisma.user.create({ data: { email: `reads-${suffix}@example.test`, name: 'Reader', passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    userId = user.id;
    const project = await prisma.project.create({ data: { slug: `reads-${suffix}`, name: `Reads ${suffix}` } });
    projectId = project.id;
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: {} } });
    const credential = await prisma.credential.create({ data: { projectId: project.id, kind: 'github', name: 'GitHub' } });
    const repo = await prisma.codeRepository.create({ data: { projectId: project.id, credentialId: credential.id, owner: 'acme', name: 'orders', defaultBranch: 'main' } });
    await prisma.repoLink.create({ data: { projectId: project.id, repositoryId: repo.id, resourceId: api.id, workflow: 'deploy.yml' } });
    const failed = await prisma.pipelineRun.create({ data: { projectId: project.id, repositoryId: repo.id, externalId: `f-${suffix}`, number: 41, workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml', event: 'push', branch: 'main', sha: 'a'.repeat(40), status: 'completed', conclusion: 'failure', startedAt: new Date(Date.now() - 600_000), finishedAt: new Date(Date.now() - 300_000) } });
    await prisma.pipelineRun.create({ data: { projectId: project.id, repositoryId: repo.id, externalId: `s-${suffix}`, number: 42, workflow: 'Deploy', workflowPath: '.github/workflows/deploy.yml', event: 'push', branch: 'main', sha: 'b'.repeat(40), status: 'completed', conclusion: 'success', deployedAt: new Date(), startedAt: new Date(Date.now() - 200_000), finishedAt: new Date() } });
    await prisma.analysis.create({ data: { projectId: project.id, engine: 'api', kind: 'run', status: 'SUCCEEDED', summary: 'The migration step timed out.', input: { runId: failed.id } } });
    await prisma.testRun.create({ data: { projectId: project.id, name: 'checkout smoke', type: 'http', target: 'existing', status: 'completed', verdict: 'failed', plan: {} } });
    const source = await prisma.costSource.create({ data: { projectId: project.id, kind: 'gcp_billing', name: 'Billing', config: {} } });
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    await prisma.costLine.create({ data: { projectId: project.id, sourceId: source.id, day, account: 'acct', service: 'Cloud Run', sku: 'cpu', resourceName: 'orders-api', globalName: 'orders-api', region: 'europe-west1', currency: 'USD', cost: 12.5, credits: 0 } });
    await prisma.dashboard.create({
      data: {
        projectId: project.id,
        name: 'Orders overview',
        range: '24h',
        widgets: [
          { id: 'w1', kind: 'text', title: 'Notes', w: 12, h: 1, text: 'hello' },
          { id: 'w2', kind: 'findings', title: 'Open findings', w: 6, h: 2, resourceId: null, severity: 'all', limit: 6 },
        ],
      },
    });
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'reads', engine: 'api', createdById: user.id } });
    const tools = consoleTools(project, session.id, user.id);
    const read = async (name: string, input: Record<string, unknown> = {}) => {
      const result = await tools.run(name, input);
      return { error: Boolean(result.isError), body: result.isError ? result.content : JSON.parse(result.content) };
    };

    const pipelines = await read('list_pipelines', { status: 'failed' });
    expect(pipelines.body.runs).toHaveLength(1);
    expect(pipelines.body.runs[0]).toMatchObject({ repository: 'acme/orders', number: 41, diagnosis: 'The migration step timed out.' });
    expect(pipelines.body.lastSevenDays.runs).toBe(2);
    expect((await read('list_pipelines', { repository: 'ghost' })).error).toBe(true);

    const pulls = await read('list_pull_requests');
    expect(pulls.error).toBe(false);
    expect(pulls.body.pullRequests).toEqual([]);
    expect(pulls.body.unreadable[0].repository).toBe('acme/orders');

    const checks = await read('list_deploy_checks');
    expect(checks.body.checks).toEqual([]);

    const tests = await read('list_test_runs', { scenario: 'checkout' });
    expect(tests.body.recent[0]).toMatchObject({ name: 'checkout smoke', verdict: 'failed' });

    const jobs = await read('list_job_runs');
    expect(jobs.body.jobs).toEqual([]);
    expect((await read('list_job_runs', { resource: 'orders-api' })).error).toBe(true);

    const costs = await read('get_costs', { range: '7d', groupBy: 'service' });
    expect(costs.body.total).toBeCloseTo(12.5);
    expect(costs.body.groups[0]).toMatchObject({ name: 'Cloud Run', total: 12.5 });

    const dashboards = await read('list_dashboards');
    expect(dashboards.body.dashboards[0]).toMatchObject({ name: 'Orders overview', widgets: 2 });
    const board = await read('read_dashboard', { dashboard: 'orders' });
    expect(board.body.dashboard).toBe('Orders overview');
    expect(board.body.widgets.map((widget: { id: string }) => widget.id)).toEqual(['w2']);
    expect((await read('read_dashboard', { dashboard: 'nothing' })).error).toBe(true);
  });

  it('describes the environments without a single value, and only to people who may see them', async () => {
    const { consoleTools } = await import('@/services/claude/console-tools');
    const { createEnvironment, importEntries } = await import('@/services/environments/manage');
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId! } });
    const filled = [
      {
        name: 'Production',
        stage: 'production' as const,
        entries: [
          { key: 'DB_PASSWORD', type: 'password' as const, value: 'hunter2short' },
          { key: 'MAIL_KEY', type: 'token' as const, value: 'mail-key-0123456789abcdef' },
          { key: 'PUBLIC_NAME', type: 'config' as const, value: 'orders shop' },
        ],
      },
      { name: 'Staging', stage: 'staging' as const, entries: [{ key: 'PUBLIC_NAME', type: 'config' as const, value: 'orders test' }] },
    ];
    for (const { entries, ...environment } of filled) {
      const made = await createEnvironment(project.id, { ...environment, description: '', protected: false, revealable: false, storeId: null });
      await importEntries(made, { entries, overwrite: true }, null);
    }
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'environments', engine: 'api', createdById: userId! } });
    const answer = await consoleTools(project, session.id, userId!).run('list_environments', {});
    expect(answer.isError).toBeFalsy();
    for (const value of ['hunter2short', 'orders shop', 'orders test', 'mail-key-0123456789abcdef']) expect(answer.content).not.toContain(value);
    const body = JSON.parse(answer.content);
    const production = body.environments.find((item: { name: string }) => item.name === 'Production');
    expect(production).toMatchObject({ stage: 'production', secrets: ['DB_PASSWORD', 'MAIL_KEY'], variables: ['PUBLIC_NAME'], targets: [] });
    expect(production.attention.map((item: { name: string }) => item.name)).toContain('DB_PASSWORD');
    expect(body.environments.find((item: { name: string }) => item.name === 'Staging').onlyInOtherEnvironments).toEqual(['DB_PASSWORD', 'MAIL_KEY']);
    expect((await consoleTools(project, session.id, userId!).run('list_environments', { environment: 'nowhere' })).isError).toBe(true);
    const outsider = await prisma.user.create({ data: { email: `reads-out-${suffix}@example.test`, name: 'Outsider', passwordHash: 'x', allProjects: true, role: 'VIEWER' } });
    try {
      expect((await consoleTools(project, session.id, outsider.id).run('list_environments', {})).isError).toBe(true);
    } finally {
      await prisma.user.delete({ where: { id: outsider.id } });
    }
  });
});
