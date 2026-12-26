import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { PullImpact } from '@/core/delivery/impact';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'delivery-pulls-secret-0123456789abcdef';
const TOKEN = 'github_pat_11PULLS00000000000_abcdefghijklmnopqrstuvwxyz0123';
const HEAD = 'b'.repeat(40);
const NEXT_HEAD = 'd'.repeat(40);
const MERGE = 'c'.repeat(40);
const PATCH = ['@@ -1,3 +1,4 @@', ' package main', '+import "time"', ' func main() {', ' }'].join('\n');

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  apiKey: 'sk-ant-test' as string | null,
  reply: null as null | (() => unknown),
  calls: [] as { context: string; instruction: string }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'tr'),
  getTheme: vi.fn(async () => 'dark'),
}));

vi.mock('@/services/claude/context', () => ({
  buildContext: vi.fn(async () => 'LIVE CONTEXT'),
}));

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: fake.apiKey, source: fake.apiKey ? 'settings' : 'none' })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction });
    if (!fake.reply) throw new Error('no reply prepared');
    return { result: fake.reply(), text: '', model: 'claude-test' };
  }),
}));

type Call = { method: string; path: string; search: string; headers: Record<string, string>; body: unknown };

const gh = {
  calls: [] as Call[],
  runs: [] as Record<string, unknown>[],
  pull: {} as Record<string, unknown>,
  merge: { status: 405, body: { message: 'Pull Request is not mergeable' } as Record<string, unknown> },
};

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

function github(call: Call): Response {
  const { method, path } = call;
  if (path === '/user') return json({ login: 'review-bot' });
  if (path === '/repos/acme/shop') return json({ id: 77, name: 'shop', full_name: 'acme/shop', owner: { login: 'acme' }, private: true, default_branch: 'main', html_url: 'https://github.com/acme/shop', description: 'Shop' });
  if (path === '/repos/acme/shop/actions/runs') return json({ total_count: gh.runs.length, workflow_runs: gh.runs });
  if (path === '/repos/acme/shop/pulls') return json([gh.pull, { ...gh.pull, number: 8, title: 'Docs only', draft: true, head: { ref: 'docs', sha: 'e'.repeat(40) } }]);
  if (path === '/repos/acme/shop/pulls/7') return json(gh.pull);
  if (path === '/repos/acme/shop/pulls/7/files')
    return json([
      { filename: 'cmd/api/main.go', status: 'modified', additions: 1, deletions: 0, changes: 1, patch: PATCH },
      { filename: 'docs/readme.md', status: 'modified', additions: 2, deletions: 1, changes: 3, patch: '@@ -1 +1,2 @@\n-old\n+new\n+more' },
    ]);
  if (path === '/repos/acme/shop/pulls/7/reviews' && method === 'GET') return json([{ id: 1, user: { login: 'bo' }, state: 'APPROVED', body: '', submitted_at: '2026-12-10T10:00:00Z' }]);
  if (path === '/repos/acme/shop/pulls/7/reviews') return json({ id: 2, state: 'CHANGES_REQUESTED' });
  if (path === '/repos/acme/shop/issues/7/comments' && method === 'GET') return json([{ id: 3, user: { login: 'cy' }, body: 'When does this ship?', created_at: '2026-12-10T09:00:00Z' }]);
  if (path === '/repos/acme/shop/issues/7/comments') return json({ id: 4 }, 201);
  if (path === '/repos/acme/shop/pulls/7/comments') return json([{ id: 5, user: { login: 'bo' }, body: 'nit', path: 'cmd/api/main.go', line: 2, created_at: '2026-12-10T09:30:00Z' }]);
  if (path.endsWith('/check-runs')) return json({ total_count: 2, check_runs: [{ id: 6, name: 'test', status: 'completed', conclusion: 'success' }, { id: 7, name: 'e2e', status: 'in_progress', conclusion: null }] });
  if (path.endsWith('/status')) return json({ state: 'success', statuses: [] });
  if (path === '/repos/acme/shop/pulls/7/merge') return json(gh.merge.body, gh.merge.status);
  return json({ message: `unexpected ${method} ${path}` }, 500);
}

function impact(apiId: string): PullImpact {
  return {
    summary: 'Adds a timeout import to the API entry point.',
    risk: 'medium',
    riskReason: 'The API process restarts with new code on merge.',
    servers: [
      { resourceId: apiId, effect: 'New binary on the API servers', risk: 'medium' },
      { resourceId: 'not-a-server', effect: 'invented', risk: 'high' },
    ],
    endpoints: [{ name: 'GET /health', service: 'api', kind: 'behavior', change: 'Unchanged contract', risk: 'low', files: ['cmd/api/main.go'] }],
    performance: [],
    breaking: [],
    operations: ['No new environment variable'],
    checks: [],
    watch: [{ resourceId: apiId, signal: 'p95 latency', expectation: 'stays near today' }],
    review: {
      verdict: 'comment',
      body: 'Safe to merge after CI.',
      comments: [
        { path: 'cmd/api/main.go', line: 2, body: 'Is the time import used?' },
        { path: 'cmd/api/main.go', line: 40, body: 'outside the diff' },
      ],
    },
  };
}

describe.skipIf(!url)('Pull requests, impact analysis and the regression watch on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const resources: string[] = [];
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
        const call: Call = { method: init.method ?? 'GET', path: target.pathname, search: target.search, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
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
    const { deleteResourceMetrics } = await import('@/services/metrics/store');
    const { deleteProjectSpans } = await import('@/services/traces/store');
    await deleteResourceMetrics(resources);
    for (const id of projects) await deleteProjectSpans(id);
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('reviews, analyzes and merges a pull request, then watches the deploy it shipped', async () => {
    const actions = await import('@/features/delivery/actions');
    const pipelines = await import('@/services/delivery/pipelines');
    const regression = await import('@/services/delivery/regression');
    const { writeFrame } = await import('@/services/metrics/store');
    const project = await prisma.project.create({ data: { slug: `pulls-${suffix}`, name: `pulls ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `pulls-other-${suffix}`, name: `pulls other ${suffix}` } });
    projects.push(project.id, other.id);
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'api-prod', config: {} } });
    const worker = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'worker-prod', config: {} } });
    resources.push(api.id, worker.id);
    const admin = await user('pulls-admin', 'ADMIN');
    const operator = await user('pulls-operator', 'DEVELOPER');
    const viewer = await user('pulls-viewer', 'VIEWER');

    gh.pull = { number: 7, title: 'Add a timeout', body: 'Adds a timeout.', state: 'open', draft: false, merged: false, mergeable: true, mergeable_state: 'clean', user: { login: 'ana' }, head: { ref: 'fix/timeout', sha: HEAD }, base: { ref: 'main' }, html_url: 'https://github.com/acme/shop/pull/7', additions: 3, deletions: 1, changed_files: 2, commits: 1, created_at: '2026-12-10T08:00:00Z', updated_at: '2026-12-10T10:00:00Z', requested_reviewers: [{ login: 'dee' }], labels: [{ name: 'backend' }] };

    fake.user = admin;
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ ok: true, login: 'review-bot' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    const added = await actions.addRepositoryAction(project.id, credential.id, 'acme/shop');
    if (!('ok' in added)) throw new Error(added.error);
    const repositoryId = added.id;
    expect(await actions.saveLinkAction(project.id, { repositoryId, resourceId: api.id, workflow: 'deploy.yml', paths: ['cmd/api/**'] })).toMatchObject({ ok: true });
    expect(await actions.saveLinkAction(project.id, { repositoryId, resourceId: worker.id, workflow: 'deploy.yml', ref: 'release', paths: ['cmd/worker/**'] })).toMatchObject({ ok: true });

    fake.user = viewer;
    const listed = await actions.loadPullsAction(project.id, null);
    if ('error' in listed) throw new Error(listed.error);
    expect(listed.errors).toEqual([]);
    expect(listed.items.map((item) => [item.number, item.state, item.deploysTo.map((target) => target.name)])).toEqual([
      [7, 'open', ['api-prod']],
      [8, 'draft', ['api-prod']],
    ]);
    const detail = await actions.pullDetailAction(project.id, repositoryId, 7);
    if ('error' in detail) throw new Error(detail.error);
    expect(detail.repository.actor).toBe('review-bot');
    expect(detail.links.map((link) => [link.name, link.files, link.deploysOnMerge])).toEqual([
      ['api-prod', 1, true],
      ['worker-prod', 0, false],
    ]);
    expect(detail.files.map((file) => [file.filename, file.servers])).toEqual([
      ['cmd/api/main.go', ['api-prod']],
      ['docs/readme.md', []],
    ]);
    expect(detail.checksSummary).toMatchObject({ total: 2, passed: 1, pending: 1 });
    expect(detail.blockers).toEqual(['checksPending']);
    expect(detail.reviewSummary.approved).toEqual(['bo']);
    expect(detail.comments.map((comment) => comment.id)).toEqual(['c3', 'i5']);
    expect(detail.trail).toBeNull();
    await expect(actions.pullDetailAction(other.id, repositoryId, 7)).rejects.toThrow('forbidden');
    expect(await actions.pullDetailAction(project.id, repositoryId, 0)).toEqual({ error: 'delivery.pull.error.number' });
    await expect(actions.commentPullAction(project.id, { repositoryId, number: 7, body: 'hi' })).rejects.toThrow('forbidden');
    await expect(actions.analyzePullAction(project.id, repositoryId, 7)).rejects.toThrow('forbidden');

    fake.user = operator;
    expect(await actions.commentPullAction(project.id, { repositoryId, number: 7, body: '   ' })).toEqual({ error: 'delivery.pull.error.body' });
    expect(await actions.commentPullAction(project.id, { repositoryId, number: 7, body: 'Ship it after the load test.' })).toEqual({ ok: true });
    const comment = gh.calls.filter((call) => call.method === 'POST' && call.path === '/repos/acme/shop/issues/7/comments').at(-1);
    expect((comment?.body as { body: string }).body).toBe(`Ship it after the load test.\n\n<sub>Sent from wizmoni by ${operator.name}</sub>`);

    expect(await actions.reviewPullAction(project.id, { repositoryId, number: 7, event: 'COMMENT', body: '', sha: HEAD })).toEqual({ error: 'delivery.pull.error.body' });
    const reviewed = await actions.reviewPullAction(project.id, {
      repositoryId,
      number: 7,
      event: 'REQUEST_CHANGES',
      body: 'Please add a test for the timeout.',
      comments: [
        { path: 'cmd/api/main.go', line: 2, body: 'Which timeout value?' },
        { path: 'cmd/api/main.go', line: 50, body: 'not in the diff' },
      ],
      sha: HEAD,
      drafted: true,
    });
    expect(reviewed).toEqual({ ok: true, comments: 1, dropped: 1 });
    const review = gh.calls.filter((call) => call.method === 'POST' && call.path === '/repos/acme/shop/pulls/7/reviews').at(-1);
    expect(review?.body).toEqual({
      commit_id: HEAD,
      event: 'REQUEST_CHANGES',
      body: `Please add a test for the timeout.\n\n<sub>Sent from wizmoni by ${operator.name} · drafted with Claude</sub>`,
      comments: [{ path: 'cmd/api/main.go', line: 2, side: 'RIGHT', body: 'Which timeout value?' }],
    });

    fake.apiKey = null;
    expect(await actions.analyzePullAction(project.id, repositoryId, 7)).toEqual({ error: 'delivery.pull.error.noKey' });
    fake.apiKey = 'sk-ant-test';
    fake.reply = () => impact(api.id);
    const { insertSpans } = await import('@/services/traces/store');
    const startUs = (Date.now() - 5 * 60_000) * 1000;
    await insertSpans(
      project.id,
      Array.from({ length: 10 }, (_, index) => ({
        traceId: `${index}`.padStart(32, 'f'),
        spanId: `${index}`.padStart(16, 'e'),
        parentId: null,
        service: 'api-prod',
        name: 'GET /health',
        kind: 2,
        startUs: startUs + index * 1000,
        durationUs: (index + 1) * 1000,
        status: index === 0 ? 2 : 0,
        statusMessage: '',
        attributes: {},
        resource: {},
        events: [],
        scope: 'test',
      })),
    );
    const analyzed = await actions.analyzePullAction(project.id, repositoryId, 7);
    if (!('ok' in analyzed)) throw new Error('error' in analyzed ? analyzed.error : 'pending');
    const call = fake.calls.at(-1)!;
    expect(call.instruction).toContain('Turkish');
    expect(call.context).toContain('LIVE CONTEXT');
    expect(call.context).toContain('merges: fix/timeout → main');
    expect(call.context).toContain('- modified cmd/api/main.go +1 −0 → api-prod');
    expect(call.context).toContain(`api-prod (resourceId: ${api.id}, kind: service) deploys from branch main with deploy.yml`);
    expect(call.context).toContain('this pull request deploys it when merged');
    expect(call.context).toContain('worker-prod');
    expect(call.context).toContain('+import "time"');
    expect(call.context).toContain('- api-prod (api-prod): GET /health — 0.3/min, p95 10 ms, errors 10.00%');
    const row = await prisma.analysis.findUniqueOrThrow({ where: { id: analyzed.analysisId } });
    expect(row).toMatchObject({ kind: 'pull', status: 'SUCCEEDED', model: 'claude-test', createdById: operator.id });
    expect(row.input).toMatchObject({ repositoryId, number: 7, headSha: HEAD, repository: 'acme/shop', language: 'tr' });
    const stored = row.actions as unknown as PullImpact & { droppedComments: number };
    expect(stored.servers.map((item) => item.resourceId)).toEqual([api.id]);
    expect(stored.review.comments.map((item) => item.line)).toEqual([2]);
    expect(stored.droppedComments).toBe(1);
    expect(row.text).toContain('**api-prod** (medium)');

    fake.reply = null;
    const failed = await actions.analyzePullAction(project.id, repositoryId, 7);
    expect(failed).toEqual({ error: 'no reply prepared' });
    expect(await prisma.analysis.count({ where: { projectId: project.id, kind: 'pull', status: 'FAILED' } })).toBe(1);

    gh.pull = { ...gh.pull, head: { ref: 'fix/timeout', sha: NEXT_HEAD } };
    const later = await actions.pullDetailAction(project.id, repositoryId, 7);
    if ('error' in later) throw new Error(later.error);
    expect(later.analyses.map((item) => [item.status, item.stale])).toEqual([
      ['FAILED', true],
      ['SUCCEEDED', true],
    ]);
    const relisted = await actions.loadPullsAction(project.id, repositoryId);
    if ('error' in relisted) throw new Error(relisted.error);
    expect(relisted.items.find((item) => item.number === 7)?.analysis).toMatchObject({ id: analyzed.analysisId, risk: 'medium', stale: true });

    fake.user = viewer;
    await expect(actions.mergePullAction(project.id, { repositoryId, number: 7, method: 'squash', sha: NEXT_HEAD })).rejects.toThrow('forbidden');
    fake.user = operator;
    expect(await actions.mergePullAction(project.id, { repositoryId, number: 7, method: 'squash', sha: 'nope' })).toEqual({ error: 'delivery.pull.error.sha' });
    expect(await actions.mergePullAction(project.id, { repositoryId, number: 7, method: 'squash', sha: NEXT_HEAD })).toEqual({ error: 'delivery.error.notMergeable', detail: 'Pull Request is not mergeable' });
    gh.merge = { status: 200, body: { sha: MERGE, merged: true, message: 'Pull Request successfully merged' } };
    expect(await actions.mergePullAction(project.id, { repositoryId, number: 7, method: 'squash', sha: NEXT_HEAD })).toEqual({ ok: true, sha: MERGE });
    expect(gh.calls.filter((item) => item.method === 'PUT').at(-1)?.body).toEqual({ merge_method: 'squash', sha: NEXT_HEAD });
    const repository = await prisma.codeRepository.findUniqueOrThrow({ where: { id: repositoryId } });
    expect(repository.syncedAt?.getTime()).toBe(0);
    const kinds = (await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'delivery.pull.' } }, select: { kind: true } })).map((item) => item.kind).sort();
    expect(kinds).toEqual(['delivery.pull.commented', 'delivery.pull.merged', 'delivery.pull.reviewed']);

    const now = Date.now();
    const deployedAt = now - 40 * 60_000;
    gh.pull = { ...gh.pull, state: 'closed', merged: true, merged_at: new Date(deployedAt - 5 * 60_000).toISOString(), merge_commit_sha: MERGE };
    gh.runs = [
      {
        id: 901,
        run_number: 41,
        run_attempt: 1,
        name: 'Deploy',
        display_title: 'Add a timeout (#7)',
        path: '.github/workflows/deploy.yml',
        event: 'push',
        head_branch: 'main',
        head_sha: MERGE,
        html_url: 'https://github.com/acme/shop/actions/runs/901',
        status: 'completed',
        conclusion: 'success',
        created_at: new Date(deployedAt - 4 * 60_000).toISOString(),
        run_started_at: new Date(deployedAt - 4 * 60_000).toISOString(),
        updated_at: new Date(deployedAt).toISOString(),
        actor: { login: 'ana' },
      },
    ];
    await pipelines.syncRepository(repositoryId, new Date(now));
    const markers = await prisma.deployMarker.findMany({ where: { projectId: project.id } });
    expect(markers.map((marker) => [marker.resourceId, marker.at.getTime()])).toEqual([[api.id, deployedAt]]);

    for (let at = deployedAt - 30 * 60_000; at < deployedAt; at += 60_000) await writeFrame(api.id, at, { 'api.latency_p95': 200, 'api.request_rate': 50 });
    for (let at = deployedAt + 2 * 60_000; at < deployedAt + 32 * 60_000; at += 60_000) await writeFrame(api.id, at, { 'api.latency_p95': 420, 'api.request_rate': 48 });
    const early = await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: worker.id, at: new Date(now - 50 * 60_000), source: 'manual' } });
    const late = await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: worker.id, at: new Date(now - 48 * 60_000), source: 'manual', revision: 'v2' } });
    await prisma.deployMarker.create({ data: { projectId: project.id, resourceId: worker.id, at: new Date(now - 5 * 60_000), source: 'manual' } });

    expect(await regression.regressionTick(now)).toBeGreaterThanOrEqual(3);
    let checks = await prisma.deployCheck.findMany({ where: { projectId: project.id } });
    const statusOf = (deployId: string) => checks.find((check) => check.deployId === deployId)?.status;
    expect(statusOf(markers[0].id)).toBe('suspect');
    expect(statusOf(early.id)).toBe('superseded');
    expect(statusOf(late.id)).toBe('nodata');
    expect(checks).toHaveLength(3);
    expect(await prisma.notification.count({ where: { projectId: project.id, kind: 'delivery.regression' } })).toBe(0);

    for (let at = deployedAt + 40 * 60_000; at < deployedAt + 70 * 60_000; at += 60_000) await writeFrame(api.id, at, { 'api.latency_p95': 420, 'api.request_rate': 48 });
    const confirmedAt = now + 30 * 60_000;
    expect(await regression.regressionTick(confirmedAt)).toBe(1);
    checks = await prisma.deployCheck.findMany({ where: { projectId: project.id } });
    expect(statusOf(markers[0].id)).toBe('regressed');
    const results = checks.find((check) => check.deployId === markers[0].id)?.results as { key: string; regressed: boolean; before: number; after: number; confirm?: number | null }[];
    expect(results.find((result) => result.key === 'api.latency_p95')).toMatchObject({ before: 200, after: 420, confirm: 420, regressed: true });
    expect(results.find((result) => result.key === 'api.request_rate')).toMatchObject({ regressed: false });
    const notice = await prisma.notification.findFirstOrThrow({ where: { projectId: project.id, kind: 'delivery.regression' } });
    expect(notice).toMatchObject({ severity: 'WARN', titleKey: 'notif.delivery.regression.title', link: `/p/${project.slug}/delivery?deploy=${markers[0].id}` });
    expect(notice.params).toMatchObject({ resource: 'api-prod', minutes: 30 });
    expect(String((notice.params as { changes: string }).changes)).toContain('api.latency_p95 +110%');
    expect(await prisma.notification.count({ where: { projectId: project.id, kind: 'delivery.regression' } })).toBe(1);

    expect(await regression.regressionTick(confirmedAt)).toBe(0);
    const watch = await regression.regressionWatch(project.id, 7, confirmedAt);
    expect(watch.counts).toEqual({ ok: 0, regressed: 1, nodata: 1, superseded: 1, suspect: 0, recovered: 0, inconclusive: 0 });
    expect(watch.pending.map((item) => item.resource)).toEqual(['worker-prod']);

    fake.user = viewer;
    const merged = await actions.pullDetailAction(project.id, repositoryId, 7);
    if ('error' in merged) throw new Error(merged.error);
    expect(merged.pull.state).toBe('merged');
    expect(merged.blockers).toEqual(['closed']);
    expect(merged.trail?.runs.map((run) => [run.number, run.state])).toEqual([[41, 'success']]);
    expect(merged.trail?.deploys.map((deploy) => [deploy.resource, deploy.check?.status])).toEqual([['api-prod', 'regressed']]);
  });
});
