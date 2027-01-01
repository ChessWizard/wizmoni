import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'delivery-test-secret-0123456789abcdef';
const TOKEN = 'github_pat_11TEST000000000000_abcdefghijklmnopqrstuvwxyz0123';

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

type Call = { method: string; path: string; headers: Record<string, string>; body: unknown };

const gh = {
  runs: [] as Record<string, unknown>[],
  etag: 'v1',
  pending: [] as Record<string, unknown>[],
  calls: [] as Call[],
};

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

function github(call: Call): Response {
  const { method, path } = call;
  if (path === '/user') return json({ login: 'deploy-bot' }, 200, { 'github-authentication-token-expiration': '2027-03-01 00:00:00 UTC' });
  if (path === '/repos/acme/api') return json({ id: 55, name: 'api', full_name: 'acme/api', owner: { login: 'acme' }, private: true, default_branch: 'main', html_url: 'https://github.com/acme/api', description: 'Payments API' });
  if (path.startsWith('/repos/acme/missing')) return json({ message: 'Not Found' }, 404);
  if (path === '/repos/acme/api/actions/runs') return call.headers['If-None-Match'] === `"${gh.etag}"` ? new Response(null, { status: 304 }) : json({ total_count: gh.runs.length, workflow_runs: gh.runs }, 200, { etag: `"${gh.etag}"` });
  if (path.endsWith('/pending_deployments')) return method === 'GET' ? json(gh.pending) : json([]);
  if (path.endsWith('/jobs')) return json({ total_count: 1, jobs: [{ id: 1, name: 'deploy', status: 'completed', conclusion: 'success', started_at: '2026-12-10T10:01:00Z', completed_at: '2026-12-10T10:05:00Z', steps: [{ name: 'helm upgrade', number: 1, status: 'completed', conclusion: 'success' }] }] });
  if (path.startsWith('/repos/acme/api/contents/')) return json({ type: 'file', name: 'deploy.yml', path: '.github/workflows/deploy.yml', encoding: 'base64', sha: 'abc', size: 10, content: Buffer.from('on:\n  workflow_dispatch:\n    inputs:\n      image_tag:\n        type: string\n      dry_run:\n        type: boolean\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n').toString('base64') });
  if (path.endsWith('/environments')) return json({ total_count: 0, environments: [] });
  if (path.endsWith('/dispatches')) return json({ workflow_run_id: 900, run_url: 'https://api.github.com/repos/acme/api/actions/runs/900', html_url: 'https://github.com/acme/api/actions/runs/900' });
  if (path === '/repos/acme/api/actions/runs/900') return json(workflowRun(900, { status: 'queued', conclusion: null, event: 'workflow_dispatch', created_at: new Date().toISOString() }));
  if (path.endsWith('/rerun') || path.endsWith('/rerun-failed-jobs')) return new Response(null, { status: 201 });
  if (path.endsWith('/cancel')) return new Response(null, { status: 202 });
  return json({ message: `unexpected ${method} ${path}` }, 500);
}

function workflowRun(id: number, patch: Record<string, unknown>) {
  return { id, run_number: id, run_attempt: 1, name: 'Deploy', display_title: `Change ${id}`, path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'main', head_sha: `${id}`.padEnd(40, 'a'), html_url: `https://github.com/acme/api/actions/runs/${id}`, actor: { login: 'wizard' }, ...patch };
}

describe.skipIf(!url)('Delivery on PostgreSQL with a fake GitHub', () => {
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
        const call: Call = { method: init.method ?? 'GET', path: target.pathname, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
        gh.calls.push(call);
        return github(call);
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

  it('connects GitHub, links a repository to servers, records deploys and runs the pipeline actions', async () => {
    const actions = await import('@/features/delivery/actions');
    const pipelines = await import('@/services/delivery/pipelines');
    const { decryptSecret } = await import('@/services/auth/crypto');
    const project = await prisma.project.create({ data: { slug: `delivery-${suffix}`, name: `delivery ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `delivery-other-${suffix}`, name: `delivery other ${suffix}` } });
    projects.push(project.id, other.id);
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'api-prod', config: {} } });
    const foreign = await prisma.resource.create({ data: { projectId: other.id, kind: 'service', name: 'foreign', config: {} } });
    const admin = await user('delivery-admin', 'ADMIN');
    const operator = await user('delivery-operator', 'DEVELOPER');
    const viewer = await user('delivery-viewer', 'VIEWER');

    fake.user = operator;
    await expect(actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).rejects.toThrow('forbidden');

    fake.user = admin;
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: 'short' })).toEqual({ error: 'delivery.error.token' });
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ ok: true, login: 'deploy-bot' });
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ error: 'delivery.error.nameTaken' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    expect(credential.secret).not.toContain(TOKEN);
    expect(decryptSecret(credential.secret)).toBe(TOKEN);
    expect(credential.meta).toMatchObject({ login: 'deploy-bot', tokenKind: 'fine-grained', expiresAt: '2027-03-01T00:00:00.000Z', apiUrl: null });

    expect(await actions.addRepositoryAction(project.id, credential.id, 'acme/missing')).toEqual({ error: 'delivery.error.repoNotFound' });
    const now = Date.now();
    gh.runs = [
      workflowRun(101, { status: 'completed', conclusion: 'success', created_at: new Date(now - 86_400_000 - 300_000).toISOString(), run_started_at: new Date(now - 86_400_000 - 300_000).toISOString(), updated_at: new Date(now - 86_400_000).toISOString() }),
      workflowRun(102, { status: 'in_progress', conclusion: null, created_at: new Date(now - 60_000).toISOString(), run_started_at: new Date(now - 60_000).toISOString(), updated_at: new Date(now - 30_000).toISOString() }),
      workflowRun(103, { status: 'completed', conclusion: 'success', event: 'pull_request', head_branch: 'feature/x', created_at: new Date(now - 7_200_000).toISOString(), updated_at: new Date(now - 7_000_000).toISOString() }),
    ];
    const added = await actions.addRepositoryAction(project.id, credential.id, 'https://github.com/acme/api');
    if (!('ok' in added)) throw new Error(JSON.stringify(added));
    expect(await actions.addRepositoryAction(project.id, credential.id, 'acme/api')).toEqual({ error: 'delivery.error.repoTaken' });
    expect(await prisma.pipelineRun.count({ where: { repositoryId: added.id } })).toBe(3);
    expect(await prisma.deployMarker.count({ where: { projectId: project.id } })).toBe(0);

    expect(await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: foreign.id, workflow: 'deploy.yml' })).toEqual({ error: 'delivery.error.resource' });
    const linked = await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: api.id, workflow: '.github/workflows/deploy.yml', ref: '', environment: 'production', paths: ['services/api/**'], inputs: { image_tag: 'latest' } });
    if (!('ok' in linked)) throw new Error(JSON.stringify(linked));
    expect(await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: api.id, workflow: 'deploy.yml' })).toEqual({ error: 'delivery.error.linkTaken' });
    const reset = await prisma.codeRepository.findUniqueOrThrow({ where: { id: added.id } });
    expect(reset.etag).toBeNull();

    expect(await pipelines.syncRepository(added.id)).toMatchObject({ error: null });
    const first = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '101' } });
    expect(first.deployedAt).not.toBeNull();
    const markers = await prisma.deployMarker.findMany({ where: { projectId: project.id } });
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ resourceId: api.id, source: 'github', revision: '101aaaaaaaaa', author: 'wizard', pipelineRunId: first.id, link: 'https://github.com/acme/api/actions/runs/101' });
    await prisma.codeRepository.update({ where: { id: added.id }, data: { etag: null } });
    await pipelines.syncRepository(added.id);
    expect(await prisma.deployMarker.count({ where: { projectId: project.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(0);

    gh.etag = 'v2';
    gh.pending = [{ environment: { id: 11, name: 'production' }, current_user_can_approve: true, reviewers: [{ type: 'User', reviewer: { login: 'grace' } }] }];
    gh.runs = [
      workflowRun(104, { status: 'waiting', conclusion: null, created_at: new Date(now - 20_000).toISOString(), run_started_at: new Date(now - 20_000).toISOString(), updated_at: new Date(now - 10_000).toISOString() }),
      workflowRun(102, { status: 'completed', conclusion: 'failure', created_at: new Date(now - 60_000).toISOString(), run_started_at: new Date(now - 60_000).toISOString(), updated_at: new Date(now - 5_000).toISOString() }),
      ...gh.runs.filter((item) => item.id !== 102),
    ];
    await pipelines.syncRepository(added.id);
    const notifications = await prisma.notification.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } });
    expect(notifications.map((item) => [item.kind, item.severity]).sort()).toEqual([
      ['delivery.approval', 'WARN'],
      ['delivery.failed', 'WARN'],
    ]);
    expect(notifications.find((item) => item.kind === 'delivery.failed')?.params).toMatchObject({ repository: 'acme/api', resources: 'api-prod', branch: 'main' });
    const waiting = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '104' } });
    const failed = await prisma.pipelineRun.findFirstOrThrow({ where: { repositoryId: added.id, externalId: '102' } });
    expect(waiting.waitingOn).toEqual(['production']);
    expect(notifications[0].link).toContain(`/p/${project.slug}/delivery?run=`);

    expect((await pipelines.waitingRuns(project.id)).map((run) => run.id)).toEqual([waiting.id]);
    expect((await pipelines.runsPage(project.id, { filter: 'failed' })).items.map((run) => run.id)).toEqual([failed.id]);
    expect((await pipelines.runsPage(project.id, { filter: 'deploys' })).items.map((run) => run.id)).toEqual([first.id]);
    expect((await pipelines.runsPage(project.id, { filter: 'active' })).items.map((run) => run.id)).toEqual([waiting.id]);
    expect((await pipelines.runsPage(project.id, { filter: 'all', resourceId: api.id })).items).toHaveLength(4);
    const page = await pipelines.runsPage(project.id, { filter: 'all', take: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.next).not.toBeNull();
    const rest = await pipelines.runsPage(project.id, { filter: 'all', take: 2, cursor: page.next });
    expect([...page.items, ...rest.items].map((run) => run.id)).toHaveLength(4);
    expect(new Set([...page.items, ...rest.items].map((run) => run.id)).size).toBe(4);
    expect(await pipelines.deliveryStats(project.id)).toMatchObject({ runs: 4, deploys: 1, failedDeploys: 1, waiting: 1, active: 1 });
    const targets = await pipelines.deliveryTargets(project.id);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ resource: { name: 'api-prod' }, workflow: '.github/workflows/deploy.yml', environment: 'production', lastDeploy: { runId: first.id, author: 'wizard' }, lastRun: { id: waiting.id, state: 'waiting' } });

    fake.user = viewer;
    await expect(actions.reviewAction(project.id, { runId: waiting.id, decision: 'approved' })).rejects.toThrow('forbidden');
    const detail = await actions.runDetailAction(project.id, first.id);
    if ('error' in detail) throw new Error(detail.error);
    expect(detail.run.targets).toEqual([{ id: api.id, name: 'api-prod' }]);
    expect(detail.jobs[0]).toMatchObject({ name: 'deploy', state: 'success', durationMs: 240_000 });

    fake.user = operator;
    gh.calls = [];
    expect(await actions.reviewAction(project.id, { runId: waiting.id, decision: 'approved', comment: 'ship it' })).toEqual({ ok: true, environments: ['production'] });
    const review = gh.calls.find((call) => call.method === 'POST' && call.path.endsWith('/pending_deployments'));
    expect(review?.body).toEqual({ environment_ids: [11], state: 'approved', comment: `ship it\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` });
    gh.pending = [{ environment: { id: 11, name: 'production' }, current_user_can_approve: false }];
    expect(await actions.reviewAction(project.id, { runId: waiting.id, decision: 'rejected' })).toEqual({ error: 'delivery.error.cannotApprove' });

    expect(await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'main', inputs: { image_tag: 'v2', dry_run: 'false' } })).toMatchObject({ ok: true, ref: 'main' });
    const dispatch = gh.calls.find((call) => call.path.endsWith('/dispatches'));
    expect(dispatch?.path).toBe('/repos/acme/api/actions/workflows/deploy.yml/dispatches');
    expect(dispatch?.body).toEqual({ ref: 'main', inputs: { image_tag: 'v2', dry_run: 'false' } });
    expect((await prisma.codeRepository.findUniqueOrThrow({ where: { id: added.id } })).syncedAt?.getTime()).toBe(0);
    await expect(actions.dispatchAction(other.id, { linkId: linked.id })).rejects.toThrow('forbidden');
    expect(await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'bad..ref' })).toEqual({ error: 'delivery.error.ref' });

    expect(await actions.rerunAction(project.id, failed.id, true)).toEqual({ ok: true, runId: failed.id });
    expect(await actions.cancelAction(project.id, waiting.id)).toEqual({ ok: true });
    expect(gh.calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual([
      `/repos/acme/api/actions/runs/104/pending_deployments`,
      '/repos/acme/api/actions/workflows/deploy.yml/dispatches',
      '/repos/acme/api/actions/runs/102/rerun-failed-jobs',
      '/repos/acme/api/actions/runs/104/cancel',
    ]);
    expect((await prisma.pipelineRun.findUniqueOrThrow({ where: { id: failed.id } })).triggeredById).toBe(operator.id);
    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id }, select: { kind: true, userId: true } });
    expect(audits.map((entry) => entry.kind).sort()).toEqual(['delivery.approved', 'delivery.cancelled', 'delivery.connection.added', 'delivery.dispatched', 'delivery.link.added', 'delivery.repository.added', 'delivery.rerun']);

    fake.user = admin;
    expect(await actions.removeConnectionAction(project.id, credential.id)).toEqual({ ok: true });
    expect(await prisma.codeRepository.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.repoLink.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.pipelineRun.count({ where: { projectId: project.id } })).toBe(0);
    const kept = await prisma.deployMarker.findMany({ where: { projectId: project.id } });
    expect(kept).toHaveLength(1);
    expect(kept[0].pipelineRunId).toBeNull();
    expect(gh.calls.every((call) => call.headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('records runs started by a matching tag as deploys and dispatches a tag', async () => {
    const actions = await import('@/features/delivery/actions');
    const pipelines = await import('@/services/delivery/pipelines');
    const project = await prisma.project.create({ data: { slug: `delivery-tags-${suffix}`, name: `delivery tags ${suffix}` } });
    projects.push(project.id);
    const edge = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'edge-prod', config: {} } });
    fake.user = await user('delivery-tags-admin', 'ADMIN');
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ ok: true, login: 'deploy-bot' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    const now = Date.now();
    const finished = { status: 'completed', conclusion: 'success', created_at: new Date(now - 600_000).toISOString(), run_started_at: new Date(now - 600_000).toISOString(), updated_at: new Date(now - 300_000).toISOString() };
    gh.runs = [workflowRun(201, { ...finished, head_branch: 'v1.4.0' }), workflowRun(202, { ...finished, head_branch: 'main' }), workflowRun(203, { ...finished, head_branch: 'nightly' })];
    const added = await actions.addRepositoryAction(project.id, credential.id, 'acme/api');
    if (!('ok' in added)) throw new Error(JSON.stringify(added));

    expect(await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: edge.id, workflow: 'deploy.yml', tagPattern: 'v *' })).toEqual({ error: 'delivery.error.tagPattern' });
    const linked = await actions.saveLinkAction(project.id, { repositoryId: added.id, resourceId: edge.id, workflow: 'deploy.yml', ref: '', tagPattern: 'v*', environment: 'production' });
    if (!('ok' in linked)) throw new Error(JSON.stringify(linked));
    expect(await prisma.repoLink.findUniqueOrThrow({ where: { id: linked.id } })).toMatchObject({ ref: null, tagPattern: 'v*' });

    await pipelines.syncRepository(added.id);
    const markers = await prisma.deployMarker.findMany({ where: { projectId: project.id }, include: { pipelineRun: { select: { externalId: true } } } });
    expect(markers.map((marker) => marker.pipelineRun?.externalId)).toEqual(['201']);

    const targets = await pipelines.deliveryTargets(project.id);
    expect(targets[0]).toMatchObject({ tagPattern: 'v*', ref: null, lastRun: { number: 201, branch: 'v1.4.0' } });

    expect(await actions.dispatchAction(project.id, { linkId: linked.id, ref: '', inputs: {} })).toEqual({ error: 'delivery.error.tagRequired' });
    gh.calls.length = 0;
    expect(await actions.dispatchAction(project.id, { linkId: linked.id, ref: 'v1.4.0', inputs: {} })).toMatchObject({ ok: true, ref: 'v1.4.0' });
    expect(gh.calls.find((call) => call.path.endsWith('/dispatches'))?.body).toEqual({ ref: 'v1.4.0', inputs: {} });
  });
});
