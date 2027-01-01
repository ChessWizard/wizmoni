import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'providers-pg-secret-0123456789abcdef';
const GL_TOKEN = 'glpat-0123456789abcdefghij';
const ARGO_TOKEN = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ sub: 'delivery:apiKey', exp: Date.parse('2027-03-01T00:00:00Z') / 1000 })).toString('base64url'), 'c2lnbmF0dXJl'].join('.');
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

type Call = { method: string; host: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: unknown };

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const CI_YAML = [
  'spec:',
  '  inputs:',
  '    environment:',
  '      options: [staging, production]',
  '      default: staging',
  '---',
  'stages: [build, test, deploy]',
  'variables:',
  '  IMAGE_TAG:',
  '    description: Image tag to deploy',
  '    value: latest',
  'build:',
  '  stage: build',
  '  script: make',
  'test:',
  '  stage: test',
  '  needs: [build]',
  '  script: make test',
  'deploy:',
  '  stage: deploy',
  '  needs: [test]',
  '  environment: production',
  '  when: manual',
  '  script: make deploy',
].join('\n');

const TRACE = ['\u001b[0Ksection_start:1765879202:step_script\r\u001b[0KExecuting "step_script" stage of the job script', '$ make deploy', 'deployed payments-api', '\u001b[0Ksection_end:1765879203:step_script\r\u001b[0K', ''].join('\n');

const gl = {
  pipelines: [] as Record<string, unknown>[],
  jobs: new Map<number, Record<string, unknown>[]>(),
  deployments: [] as Record<string, unknown>[],
  blocked: [] as Record<string, unknown>[],
  calls: [] as Call[],
};

function pipeline(id: number, patch: Record<string, unknown>) {
  return { id, iid: id - 500, status: 'success', ref: 'main', sha: SHA_A, source: 'push', web_url: `https://gitlab.example.com/platform/payments-api/-/pipelines/${id}`, user: { username: 'wizard' }, created_at: ago(90_000_000), started_at: ago(90_000_000), finished_at: ago(86_400_000), updated_at: ago(86_400_000), ...patch };
}

function job(id: number, name: string, stage: string, status: string, pipelineId: number) {
  return { id, name, stage, status, started_at: ago(86_500_000), finished_at: status === 'manual' ? null : ago(86_400_000), web_url: `https://gitlab.example.com/platform/payments-api/-/jobs/${id}`, pipeline: { id: pipelineId } };
}

function deployment(id: number, jobId: number, pipelineId: number, sha: string, finishedAt: string) {
  return { id, status: 'success', environment: 'production', sha, ref: 'main', user: { username: 'wizard' }, created_at: finishedAt, updated_at: finishedAt, deployable: { id: jobId, name: 'deploy', finished_at: finishedAt, pipeline: { id: pipelineId, sha, ref: 'main', web_url: `https://gitlab.example.com/platform/payments-api/-/pipelines/${pipelineId}` } } };
}

function gitlab(call: Call): Response {
  const { method, query } = call;
  const path = call.path.replace(/^\/api\/v4/, '');
  if (path === '/user') return json({ id: 1, username: 'deploy-bot' });
  if (path === '/personal_access_tokens/self') return json({ scopes: ['api'], expires_at: '2027-03-01' });
  if (path === '/projects/platform%2Fpayments-api') return json({ id: 42, path: 'payments-api', path_with_namespace: 'platform/payments-api', namespace: { full_path: 'platform' }, default_branch: 'main', web_url: 'https://gitlab.example.com/platform/payments-api', visibility: 'private', description: 'Payments API', ci_config_path: null });
  if (path.startsWith('/projects/platform%2Fmissing')) return json({ message: '404 Project Not Found' }, 404);
  if (path === '/projects/42/pipelines' && method === 'GET') return json(gl.pipelines);
  if (path === '/projects/42/pipeline' && method === 'POST') {
    const created = pipeline(Math.max(503, ...gl.pipelines.map((item) => Number(item.id))) + 1, { status: 'created', sha: SHA_B, source: 'api', user: { username: 'deploy-bot' }, created_at: new Date().toISOString(), started_at: null, finished_at: null, updated_at: new Date().toISOString() });
    gl.pipelines.unshift(created);
    return json(created, 201);
  }
  const single = /^\/projects\/42\/pipelines\/(\d+)$/.exec(path);
  if (single) {
    const found = gl.pipelines.find((item) => String(item.id) === single[1]);
    return found ? json(found) : json({ message: '404 Not found' }, 404);
  }
  const jobs = /^\/projects\/42\/pipelines\/(\d+)\/jobs$/.exec(path);
  if (jobs) {
    const list = gl.jobs.get(Number(jobs[1])) ?? [];
    const scope = query.get('scope[]');
    return json(scope ? list.filter((item) => item.status === scope) : list);
  }
  if (path === '/projects/42/repository/files/.gitlab-ci.yml/raw') return new Response(CI_YAML, { status: 200 });
  if (path === '/projects/42/deployments') return json(query.get('status') === 'blocked' ? gl.blocked : gl.deployments.filter((item) => item.environment === query.get('environment')));
  if (/^\/projects\/42\/deployments\/\d+\/approval$/.test(path) && method === 'POST') return json({ status: 'approved' }, 201);
  const oneJob = /^\/projects\/42\/jobs\/(\d+)$/.exec(path);
  if (oneJob) {
    const found = [...gl.jobs.values()].flat().find((item) => String(item.id) === oneJob[1]);
    return found ? json(found) : json({ message: '404 Not found' }, 404);
  }
  if (/^\/projects\/42\/jobs\/\d+\/trace$/.test(path)) return new Response(TRACE, { status: 200 });
  if (/^\/projects\/42\/jobs\/\d+\/(play|retry)$/.test(path) && method === 'POST') return json({ id: 9999, status: 'pending' });
  return json({ message: `unexpected ${method} ${call.path}` }, 500);
}

const argo = {
  app: null as null | Record<string, unknown>,
  calls: [] as Call[],
};

function argoApp() {
  const h1Start = ago(7_200_000);
  const h1End = ago(7_170_000);
  const h2Start = ago(3_600_000);
  const h2End = ago(3_570_000);
  return {
    metadata: { name: 'orders-api', namespace: 'argocd', uid: 'u-1', resourceVersion: '100' },
    spec: { project: 'default', source: { repoURL: 'https://git.example.com/orders.git', path: 'deploy', targetRevision: 'main' } },
    status: {
      sync: { status: 'Synced', revision: SHA_B },
      health: { status: 'Healthy' },
      resources: [{ group: 'apps', kind: 'Deployment', namespace: 'orders', name: 'api', syncWave: 0 }],
      history: [
        { id: 1, revision: SHA_A, deployStartedAt: h1Start, deployedAt: h1End, initiatedBy: { automated: true }, source: { repoURL: 'https://git.example.com/orders.git', targetRevision: 'main' } },
        { id: 2, revision: SHA_B, deployStartedAt: h2Start, deployedAt: h2End, initiatedBy: { username: 'wizard' }, source: { repoURL: 'https://git.example.com/orders.git', targetRevision: 'main' } },
      ],
      operationState: {
        phase: 'Succeeded',
        message: 'successfully synced (all tasks run)',
        startedAt: h2Start,
        finishedAt: h2End,
        operation: { initiatedBy: { username: 'wizard' }, sync: { revision: SHA_B } },
        syncResult: {
          revision: SHA_B,
          resources: [
            { group: 'batch', kind: 'Job', namespace: 'orders', name: 'migrate', hookType: 'PreSync', hookPhase: 'Succeeded', syncPhase: 'PreSync', message: 'job completed' },
            { group: 'apps', kind: 'Deployment', namespace: 'orders', name: 'api', status: 'Synced', syncPhase: 'Sync', message: 'deployment.apps/api configured' },
          ],
        },
      },
    },
  };
}

function argocd(call: Call): Response {
  const { method, query } = call;
  const path = call.path.replace(/^\/api\/v1/, '');
  if (path === '/session/userinfo') return json({ loggedIn: true, username: 'delivery' });
  if (path === '/applications/orders-api' && method === 'GET') return argo.app && query.get('appNamespace') === 'argocd' ? json(argo.app) : json({ message: 'permission denied' }, 403);
  if (path === '/applications/missing-app') return json({ message: 'not found' }, 404);
  if (path === '/applications/orders-api/sync' && method === 'POST' && argo.app) {
    const body = call.body as { revision?: string };
    const status = argo.app.status as Record<string, unknown>;
    argo.app = {
      ...argo.app,
      metadata: { ...(argo.app.metadata as Record<string, unknown>), resourceVersion: '101' },
      status: { ...status, operationState: { phase: 'Running', message: 'one or more tasks are running', startedAt: new Date().toISOString(), operation: { initiatedBy: { username: 'delivery' }, sync: { revision: body.revision ?? 'main' } } } },
    };
    return json(argo.app);
  }
  if (path === '/applications/orders-api/rollback' && method === 'POST') return json(argo.app);
  if (path.startsWith('/repositories/') && path.endsWith('/refs')) return json({ branches: ['main'], tags: ['v1.4.0'] });
  return json({ message: `unexpected ${method} ${call.path}` }, 500);
}

describe.skipIf(!url)('Delivery providers on PostgreSQL with fake GitLab and Argo CD', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;

  async function user(name: string, role: 'ADMIN' | 'DEVELOPER' | 'VIEWER') {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init: RequestInit = {}) => {
        const target = new URL(String(input));
        const call: Call = { method: init.method ?? 'GET', host: target.host, path: target.pathname, query: target.searchParams, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
        if (target.host === 'gitlab.example.com') {
          gl.calls.push(call);
          return gitlab(call);
        }
        if (target.host === 'argocd.example.com') {
          argo.calls.push(call);
          return argocd(call);
        }
        return json({ message: `unexpected host ${target.host}` }, 500);
      }),
    );
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    process.env.AUTH_SECRET = originalSecret;
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('connects GitLab, records environment deploys, starts and approves a pipeline and rolls back', async () => {
    const actions = await import('@/features/delivery/actions');
    const providerActions = await import('@/features/delivery/provider-actions');
    const pipelines = await import('@/services/delivery/pipelines');
    const { decryptSecret } = await import('@/services/auth/crypto');
    const project = await prisma.project.create({ data: { slug: `providers-gl-${suffix}`, name: `providers gl ${suffix}` } });
    projects.push(project.id);
    const payments = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'payments-prod', config: {} } });
    const admin = await user('providers-gl-admin', 'ADMIN');
    const operator = await user('providers-gl-operator', 'DEVELOPER');

    fake.user = operator;
    await expect(providerActions.connectGitLabAction(project.id, { name: 'GitLab', token: GL_TOKEN, baseUrl: 'https://gitlab.example.com' })).rejects.toThrow('forbidden');

    fake.user = admin;
    expect(await providerActions.connectGitLabAction(project.id, { name: 'GitLab', token: 'short', baseUrl: '' })).toEqual({ error: 'delivery.error.token' });
    expect(await providerActions.connectGitLabAction(project.id, { name: 'GitLab', token: GL_TOKEN, baseUrl: 'ftp://gitlab.example.com' })).toEqual({ error: 'delivery.provider.gitlab.error.baseUrl' });
    expect(await providerActions.connectGitLabAction(project.id, { name: 'GitLab', token: GL_TOKEN, baseUrl: 'https://gitlab.example.com/' })).toEqual({ ok: true, login: 'deploy-bot' });
    expect(await providerActions.connectGitLabAction(project.id, { name: 'GitLab', token: GL_TOKEN, baseUrl: 'https://gitlab.example.com' })).toEqual({ error: 'delivery.error.nameTaken' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'gitlab' } });
    expect(credential.secret).not.toContain(GL_TOKEN);
    expect(decryptSecret(credential.secret)).toBe(GL_TOKEN);
    expect(credential.meta).toMatchObject({ login: 'deploy-bot', scopes: 'api', expiresAt: '2027-03-01T00:00:00.000Z', baseUrl: 'https://gitlab.example.com' });
    expect(gl.calls.every((call) => call.headers['PRIVATE-TOKEN'] === GL_TOKEN)).toBe(true);

    expect(await actions.addRepositoryAction(project.id, credential.id, 'platform/missing')).toEqual({ error: 'delivery.error.repoNotFound' });
    gl.pipelines = [pipeline(502, { status: 'failed', created_at: ago(120_000), started_at: ago(120_000), finished_at: ago(60_000), updated_at: ago(60_000) }), pipeline(501, {}), pipeline(503, { ref: 'feature/x', source: 'merge_request_event' })];
    const added = await actions.addRepositoryAction(project.id, credential.id, 'https://gitlab.example.com/platform/payments-api');
    if (!('ok' in added)) throw new Error(JSON.stringify(added));
    expect(await prisma.codeRepository.findUniqueOrThrow({ where: { id: added.id } })).toMatchObject({ provider: 'gitlab', owner: 'platform', name: 'payments-api', externalId: '42', defaultBranch: 'main', url: 'https://gitlab.example.com/platform/payments-api' });
    expect(await actions.addRepositoryAction(project.id, credential.id, 'platform/payments-api')).toEqual({ error: 'delivery.error.repoTaken' });
    expect(await prisma.pipelineRun.count({ where: { repositoryId: added.id } })).toBe(3);

    const linked = await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: payments.id, workflow: '', ref: '', environment: 'production', paths: ['services/**'] });
    if (!('ok' in linked)) throw new Error(JSON.stringify(linked));
    expect(await prisma.repoLink.findUniqueOrThrow({ where: { id: linked.id } })).toMatchObject({ workflow: '.gitlab-ci.yml', environment: 'production', paths: [] });

    gl.deployments = [deployment(71, 7001, 501, SHA_A, ago(86_400_000))];
    gl.jobs.set(501, [job(7001, 'deploy', 'deploy', 'success', 501), job(7000, 'build', 'build', 'success', 501), job(7003, 'test', 'test', 'success', 501)]);
    expect(await pipelines.syncRepository(added.id)).toMatchObject({ error: null });
    const first = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '501' } });
    const markers = await prisma.deployMarker.findMany({ where: { projectId: project.id } });
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ resourceId: payments.id, source: 'gitlab', revision: SHA_A.slice(0, 12), author: 'wizard', pipelineRunId: first.id, externalRef: 'gitlab:deployment:71:7001' });
    await pipelines.syncRepository(added.id);
    expect(await prisma.deployMarker.count({ where: { projectId: project.id } })).toBe(1);

    fake.user = operator;
    const detail = await actions.runDetailAction(project.id, first.id);
    if ('error' in detail) throw new Error(detail.error);
    expect(detail.run).toMatchObject({ provider: 'gitlab', number: 1, commitUrl: `https://gitlab.example.com/platform/payments-api/-/commit/${SHA_A}` });
    expect(detail.jobs.map((item) => [item.name, item.group, item.needs, item.state])).toEqual([
      ['build', 'build', [], 'success'],
      ['test', 'test', ['build'], 'success'],
      ['deploy', 'deploy', ['test'], 'success'],
    ]);
    const log = await actions.jobLogAction(project.id, first.id, 7001);
    if ('error' in log) throw new Error(log.error);
    expect(log).toMatchObject({ provider: 'gitlab', name: 'deploy', state: 'success', available: 'ready', url: 'https://gitlab.example.com/platform/payments-api/-/jobs/7001' });
    expect(log.log?.sections.map((section) => [section.name, section.lines.map((line) => line.text)])).toEqual([['Executing "step_script" stage of the job script', ['$ make deploy', 'deployed payments-api']]]);

    expect(await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'main', inputs: { environment: 'qa' } })).toEqual({ error: 'delivery.dispatch.error.choice', detail: 'environment' });
    gl.calls.length = 0;
    const started = await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'main', inputs: { environment: 'production', IMAGE_TAG: 'v2' } });
    if (!('ok' in started)) throw new Error(JSON.stringify(started));
    expect(gl.calls.find((call) => call.method === 'POST' && call.path === '/api/v4/projects/42/pipeline')?.body).toEqual({ ref: 'main', variables: [{ key: 'IMAGE_TAG', value: 'v2' }], inputs: { environment: 'production' } });
    const startedRow = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '504' } });
    expect(started).toEqual({ ok: true, ref: 'main', runId: startedRow.id, url: 'https://gitlab.example.com/platform/payments-api/-/pipelines/504' });
    expect(startedRow).toMatchObject({ triggeredById: operator.id, status: 'queued', event: 'api' });

    gl.pipelines = gl.pipelines.map((item) => (item.id === 504 ? { ...item, status: 'manual', started_at: ago(30_000) } : item));
    gl.jobs.set(504, [job(7100, 'build', 'build', 'success', 504), job(7101, 'deploy', 'deploy', 'manual', 504)]);
    gl.blocked = [{ id: 72, status: 'blocked', deployable: { id: 7101 } }];
    await pipelines.syncRepository(added.id);
    const waiting = await prisma.pipelineRun.findUniqueOrThrow({ where: { id: startedRow.id } });
    expect(waiting).toMatchObject({ status: 'waiting', waitingOn: ['deploy'] });
    expect((await pipelines.waitingRuns(project.id)).map((run) => [run.id, run.provider])).toEqual([[waiting.id, 'gitlab']]);
    gl.calls.length = 0;
    expect(await actions.reviewAction(project.id, { runId: waiting.id, decision: 'approved', comment: 'go' })).toEqual({ ok: true, environments: ['deploy'] });
    expect(gl.calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/v4/projects/42/deployments/72/approval', '/api/v4/projects/42/jobs/7101/play']);
    expect(gl.calls.find((call) => call.path.endsWith('/approval'))?.body).toEqual({ status: 'approved', comment: `go\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` });

    gl.pipelines = gl.pipelines.map((item) => (item.id === 504 ? { ...item, status: 'success', finished_at: ago(10_000), updated_at: ago(10_000) } : item));
    gl.jobs.set(504, [job(7100, 'build', 'build', 'success', 504), job(7101, 'deploy', 'deploy', 'success', 504)]);
    gl.deployments = [deployment(73, 7101, 504, SHA_B, ago(10_000)), ...gl.deployments];
    await pipelines.syncRepository(added.id);
    expect((await prisma.deployMarker.findMany({ where: { projectId: project.id }, orderBy: { at: 'asc' } })).map((marker) => [marker.externalRef, marker.revision])).toEqual([
      ['gitlab:deployment:71:7001', SHA_A.slice(0, 12)],
      ['gitlab:deployment:73:7101', SHA_B.slice(0, 12)],
    ]);

    const plan = await actions.rollbackPlanAction(project.id, linked.id);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.choice).toMatchObject({ state: 'ready', current: { runId: startedRow.id }, target: { runId: first.id, externalRef: 'gitlab:deployment:71:7001' } });
    gl.calls.length = 0;
    expect(await actions.rollbackAction(project.id, linked.id, { currentRunId: first.id, targetRunId: startedRow.id })).toEqual({ error: 'delivery.rollback.error.changed' });
    expect(gl.calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(await actions.rollbackAction(project.id, linked.id, { currentRunId: startedRow.id, targetRunId: first.id })).toEqual({ ok: true, runId: first.id });
    expect(gl.calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/v4/projects/42/jobs/7001/retry']);
    expect(await prisma.pipelineRun.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ status: 'queued', attempt: 2, deployedAt: null, triggeredById: operator.id });
    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(audits.map((entry) => entry.kind).sort()).toEqual(['delivery.approved', 'delivery.connection.added', 'delivery.dispatched', 'delivery.link.added', 'delivery.repository.added', 'delivery.rolled_back']);

    gl.calls.length = 0;
    const rerun = await actions.rerunAction(project.id, startedRow.id, false);
    expect(gl.calls.filter((call) => call.method === 'POST').map((call) => [call.path, call.body])).toEqual([['/api/v4/projects/42/pipeline', { ref: 'main' }]]);
    const rerunRow = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '505' } });
    expect(rerun).toEqual({ ok: true, runId: rerunRow.id });
    expect(rerunRow.id).not.toBe(startedRow.id);
    expect(rerunRow).toMatchObject({ triggeredById: operator.id });
  });

  it('connects Argo CD, records syncs as deploys, starts a sync and rolls the application back', async () => {
    const actions = await import('@/features/delivery/actions');
    const providerActions = await import('@/features/delivery/provider-actions');
    const pipelines = await import('@/services/delivery/pipelines');
    const project = await prisma.project.create({ data: { slug: `providers-argo-${suffix}`, name: `providers argo ${suffix}` } });
    projects.push(project.id);
    const orders = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'orders-prod', config: {} } });
    const admin = await user('providers-argo-admin', 'ADMIN');
    const operator = await user('providers-argo-operator', 'DEVELOPER');
    argo.app = argoApp();

    fake.user = admin;
    expect(await providerActions.connectArgoAction(project.id, { name: 'Argo CD', serverUrl: 'http://argocd.example.com', token: ARGO_TOKEN })).toEqual({ error: 'delivery.provider.argocd.error.serverUrl' });
    expect(await providerActions.connectArgoAction(project.id, { name: 'Argo CD', serverUrl: 'https://argocd.example.com/', token: ARGO_TOKEN })).toEqual({ ok: true, login: 'delivery' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'argocd' } });
    expect(credential.secret).not.toContain(ARGO_TOKEN);
    expect(credential.meta).toMatchObject({ serverUrl: 'https://argocd.example.com', username: 'delivery', expiresAt: '2027-03-01T00:00:00.000Z', insecure: false, ca: null });
    expect(argo.calls.every((call) => call.headers.authorization === `Bearer ${ARGO_TOKEN}`)).toBe(true);

    expect(await actions.addRepositoryAction(project.id, credential.id, 'argocd/missing-app')).toEqual({ error: 'delivery.error.repoNotFound' });
    const added = await actions.addRepositoryAction(project.id, credential.id, 'argocd/orders-api');
    if (!('ok' in added)) throw new Error(JSON.stringify(added));
    expect(await prisma.codeRepository.findUniqueOrThrow({ where: { id: added.id } })).toMatchObject({ provider: 'argocd', owner: 'argocd', name: 'orders-api', defaultBranch: 'main', url: 'https://argocd.example.com/applications/argocd/orders-api' });
    const runs = await prisma.pipelineRun.findMany({ where: { repositoryId: added.id }, orderBy: { number: 'asc' } });
    expect(runs.map((run) => [run.number, run.event, run.sha, run.status, run.conclusion])).toEqual([
      [1, 'automated', SHA_A, 'completed', 'success'],
      [2, 'manual', SHA_B, 'completed', 'success'],
    ]);

    const linked = await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: orders.id, workflow: '', ref: 'main', environment: 'production' });
    if (!('ok' in linked)) throw new Error(JSON.stringify(linked));
    expect(await prisma.repoLink.findUniqueOrThrow({ where: { id: linked.id } })).toMatchObject({ workflow: 'sync', ref: null, environment: null, paths: [] });
    expect(await pipelines.syncRepository(added.id)).toMatchObject({ error: null });
    const markers = await prisma.deployMarker.findMany({ where: { projectId: project.id }, orderBy: { at: 'asc' } });
    expect(markers.map((marker) => [marker.source, marker.revision, marker.pipelineRunId])).toEqual([
      ['argocd', SHA_A.slice(0, 12), runs[0].id],
      ['argocd', SHA_B.slice(0, 12), runs[1].id],
    ]);
    expect(await pipelines.syncRepository(added.id)).toMatchObject({ changed: 0, error: null });

    fake.user = operator;
    const current = await actions.runDetailAction(project.id, runs[1].id);
    if ('error' in current) throw new Error(current.error);
    expect(current.run).toMatchObject({ provider: 'argocd', commitUrl: null });
    expect(current.jobs.map((item) => [item.name, item.key, item.group, item.needs, item.steps.map((step) => step.name)])).toEqual([
      ['PreSync', 'PreSync:0', 'PreSync', [], ['Job/migrate']],
      ['Sync', 'Sync:0', 'Sync', ['PreSync:0'], ['Deployment/api']],
    ]);
    const older = await actions.runDetailAction(project.id, runs[0].id);
    if ('error' in older) throw new Error(older.error);
    expect(older.jobs.map((item) => [item.name, item.state])).toEqual([['Sync', 'success']]);
    const log = await actions.jobLogAction(project.id, runs[1].id, 2);
    if ('error' in log) throw new Error(log.error);
    expect(log).toMatchObject({ provider: 'argocd', name: 'Sync', state: 'success', available: 'ready' });
    expect(log.log?.sections.map((section) => section.name)).toEqual(['operation', 'Sync']);
    const history = await actions.jobLogAction(project.id, runs[0].id, 1);
    if ('error' in history) throw new Error(history.error);
    expect(history.log?.sections[0].lines.map((line) => line.text)).toContain(`revision ${SHA_A}`);

    argo.calls.length = 0;
    const started = await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'v1.4.0', inputs: { prune: 'true' } });
    if (!('ok' in started)) throw new Error(JSON.stringify(started));
    expect(argo.calls.find((call) => call.method === 'POST' && call.path.endsWith('/sync'))?.body).toEqual({ name: 'orders-api', appNamespace: 'argocd', revision: 'v1.4.0', prune: true, dryRun: false });
    const startedRow = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, number: 3 } });
    expect(started).toEqual({ ok: true, ref: 'v1.4.0', runId: startedRow.id, url: 'https://argocd.example.com/applications/argocd/orders-api' });
    expect(startedRow).toMatchObject({ status: 'in_progress', event: 'manual', actor: 'delivery', triggeredById: operator.id, sha: 'v1.4.0' });
    expect(await actions.reviewAction(project.id, { runId: startedRow.id, decision: 'approved' })).toEqual({ error: 'delivery.error.cannotApprove' });

    const plan = await actions.rollbackPlanAction(project.id, linked.id);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.choice).toMatchObject({ state: 'ready', current: { runId: runs[1].id, number: 2 }, target: { runId: runs[0].id, number: 1 } });
    argo.calls.length = 0;
    expect(await actions.rollbackAction(project.id, linked.id)).toEqual({ ok: true, runId: runs[0].id });
    expect(argo.calls.filter((call) => call.method === 'POST').map((call) => [call.path, call.body])).toEqual([['/api/v1/applications/orders-api/rollback', { name: 'orders-api', id: 1, prune: false, dryRun: false, appNamespace: 'argocd' }]]);
    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true } });
    expect(audits.map((entry) => entry.kind).sort()).toEqual(['delivery.connection.added', 'delivery.dispatched', 'delivery.link.added', 'delivery.repository.added', 'delivery.rolled_back']);
  });
});
