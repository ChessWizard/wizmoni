import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { CodeReview } from '@/core/delivery/review';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'delivery-review-secret-0123456789abcdef';
const TOKEN = 'github_pat_11REVIEW0000000000_abcdefghijklmnopqrstuvwxyz012';
const HEAD = 'b'.repeat(40);
const NEXT_HEAD = 'e'.repeat(40);
const BASE = 'c'.repeat(40);
const MERGE_BASE = 'd'.repeat(40);
const REPO = '/repos/example-org/orders-api';
const CREATE = [
  '@@ -8,4 +8,6 @@ export function createOrder(input) {',
  '   const items = input.items;',
  '   const total = sum(items);',
  '-  return save(total);',
  '+  const rounded = Math.round(total);',
  '+  const tax = rounded * 0.2;',
  '+  return save(rounded + tax);',
  ' }',
  '@@ -40,3 +42,3 @@ export function cancelOrder(id) {',
  '   const order = find(id);',
  "-  order.state = 'void';",
  "+  order.state = 'cancelled';",
  '   return order;',
].join('\n');
const REMOVED = ['@@ -1,3 +0,0 @@', '-export function legacyTotal(items) {', '-  return 0;', '-}'].join('\n');
const SOURCES: Record<string, string> = {
  [`src/orders/create.ts@${HEAD}`]: 'export function createOrder(input) {\n  const rounded = Math.round(total);\n}\n',
  [`src/orders/create.ts@${BASE}`]: 'export function createOrder(input) {\n  audit(input);\n  return save(total);\n}\n',
  [`src/payments/charge.ts@${BASE}`]: 'import { legacyTotal } from "../orders/legacy";\n\nexport function charge(items) {\n  return pay(legacyTotal(items));\n}\n',
};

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

type Call = { method: string; path: string; search: string; body: unknown };
type ThreadState = { root: number; resolved: boolean; canResolve: boolean; canUnresolve: boolean };

const gh = {
  calls: [] as Call[],
  head: HEAD,
  threads: {} as Record<string, ThreadState>,
  nextId: 200,
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

function pull() {
  return { number: 12, title: 'Add tax to orders', body: 'Adds tax.', state: 'open', draft: false, merged: false, mergeable: true, mergeable_state: 'clean', user: { login: 'ana' }, head: { ref: 'feature/tax', sha: gh.head }, base: { ref: 'main' }, html_url: 'https://github.com/example-org/orders-api/pull/12', additions: 5, deletions: 5, changed_files: 3, commits: 2, created_at: '2026-12-14T08:00:00Z', updated_at: '2026-12-14T10:00:00Z', labels: [] };
}

function created(body: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  gh.nextId += 1;
  return { id: gh.nextId, user: { login: 'review-bot' }, body: body.body, path: body.path ?? 'src/orders/create.ts', line: body.line ?? 11, side: body.side ?? 'RIGHT', start_line: body.start_line ?? null, start_side: body.start_side ?? null, created_at: '2026-12-15T10:00:00Z', html_url: `https://github.com/example-org/orders-api/pull/12#discussion_r${gh.nextId}`, ...extra };
}

function graphql(body: { query: string; variables: Record<string, unknown> }): Response {
  if (body.query.includes('reviewThreads(')) {
    const nodes = Object.entries(gh.threads).map(([id, state]) => ({ id, isResolved: state.resolved, viewerCanResolve: state.canResolve, viewerCanUnresolve: state.canUnresolve, comments: { nodes: [{ databaseId: state.root }] } }));
    return json({ data: { repository: { pullRequest: { reviewThreads: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } } } });
  }
  const id = String(body.variables.threadId);
  const state = gh.threads[id];
  if (!state) return json({ data: null, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node' }] });
  const field = body.query.includes('unresolveReviewThread') ? 'unresolveReviewThread' : 'resolveReviewThread';
  state.resolved = field === 'resolveReviewThread';
  return json({ data: { [field]: { thread: { id, isResolved: state.resolved } } } });
}

function github(call: Call): Response {
  const { method, path } = call;
  const query = new URLSearchParams(call.search);
  if (path === '/user') return json({ login: 'review-bot' });
  if (path === '/graphql' && method === 'POST') return graphql(call.body as { query: string; variables: Record<string, unknown> });
  if (path === REPO) return json({ id: 91, name: 'orders-api', full_name: 'example-org/orders-api', owner: { login: 'example-org' }, private: true, default_branch: 'main', html_url: 'https://github.com/example-org/orders-api', description: 'Orders' });
  if (path === `${REPO}/actions/runs`) return json({ total_count: 0, workflow_runs: [] });
  if (path === `${REPO}/pulls/12`) return json(pull());
  if (path === `${REPO}/pulls/12/files`)
    return json([
      { filename: 'src/orders/create.ts', status: 'modified', additions: 4, deletions: 2, changes: 6, patch: CREATE },
      { filename: 'src/orders/legacy.ts', status: 'removed', additions: 0, deletions: 3, changes: 3, patch: REMOVED },
      { filename: 'package-lock.json', status: 'modified', additions: 1, deletions: 0, changes: 1, patch: '@@ -1 +1,2 @@\n {\n+  "lockfileVersion": 3' },
    ]);
  if (path === `${REPO}/pulls/12/reviews` && method === 'GET') return json([]);
  if (path === `${REPO}/pulls/12/reviews`) return json({ id: 301, state: 'COMMENTED', html_url: 'https://github.com/example-org/orders-api/pull/12#pullrequestreview-301' });
  if (path === `${REPO}/issues/12/comments` && method === 'GET') return json([]);
  if (path === `${REPO}/pulls/12/comments` && method === 'GET')
    return json([
      { id: 101, user: { login: 'dana' }, body: 'Why 0.2?', path: 'src/orders/create.ts', line: 11, side: 'RIGHT', original_line: 11, created_at: '2026-12-14T09:00:00Z', html_url: 'https://github.com/example-org/orders-api/pull/12#discussion_r101' },
      { id: 102, user: { login: 'eli' }, body: 'The rate comes from config later.', path: 'src/orders/create.ts', line: 11, side: 'RIGHT', in_reply_to_id: 101, created_at: '2026-12-14T09:05:00Z' },
      { id: 103, user: { login: 'dana' }, body: 'Old note', path: 'src/orders/create.ts', line: null, original_line: 3, side: 'RIGHT', created_at: '2026-12-13T09:00:00Z' },
      { id: 104, user: { login: 'fay' }, body: 'Removed on purpose?', path: 'src/orders/legacy.ts', line: 2, side: 'LEFT', created_at: '2026-12-14T09:10:00Z' },
    ]);
  if (path === `${REPO}/pulls/12/comments` && method === 'POST') return json(created(call.body as Record<string, unknown>), 201);
  const reply = /^\/repos\/example-org\/orders-api\/pulls\/12\/comments\/(\d+)\/replies$/.exec(path);
  if (reply && method === 'POST') return json(created(call.body as Record<string, unknown>, { in_reply_to_id: Number(reply[1]) }), 201);
  if (path.endsWith('/check-runs')) return json({ total_count: 0, check_runs: [] });
  if (path.endsWith('/status')) return json({ state: 'success', statuses: [] });
  if (path === `${REPO}/git/ref/heads/main`) return json({ ref: 'refs/heads/main', object: { sha: BASE, type: 'commit' } });
  if (path === `${REPO}/compare/${BASE}...${HEAD}`) return json({ status: 'diverged', ahead_by: 2, behind_by: 3, merge_base_commit: { sha: MERGE_BASE }, files: [] });
  if (path === `${REPO}/compare/${MERGE_BASE}...${BASE}`)
    return json({ status: 'ahead', ahead_by: 3, behind_by: 0, merge_base_commit: { sha: MERGE_BASE }, files: [{ filename: 'src/orders/create.ts', status: 'modified' }, { filename: 'src/payments/refund.ts', status: 'added' }] });
  if (path === '/search/code') return json({ items: query.get('q')?.startsWith('legacyTotal ') ? [{ path: 'src/orders/legacy.ts' }, { path: 'src/payments/charge.ts' }] : [] });
  const content = /^\/repos\/example-org\/orders-api\/contents\/(.+)$/.exec(path);
  if (content) {
    const text = SOURCES[`${content[1]}@${query.get('ref')}`];
    if (text === undefined) return json({ message: 'Not Found' }, 404);
    return json({ type: 'file', name: content[1].split('/').at(-1), path: content[1], sha: 'f'.repeat(40), size: text.length, encoding: 'base64', content: Buffer.from(text).toString('base64') });
  }
  return json({ message: `unexpected ${method} ${path}` }, 500);
}

function codeReview(): CodeReview {
  return {
    summary: 'Siparişlere vergi ekler.',
    areas: [{ name: 'Orders', files: ['src/orders/create.ts'], change: 'Toplamı yuvarlar ve vergi ekler.', purpose: 'Vergi tahsil etmek.' }],
    problems: [
      { title: 'charge.ts still imports legacyTotal', kind: 'build', path: 'src/orders/legacy.ts', line: 1, side: 'RIGHT', evidence: 'src/payments/charge.ts:1 imports it.', fix: 'Keep the export until charge.ts moves.' },
      { title: 'save() is not awaited', kind: 'runtime', path: 'src/orders/create.ts', line: 30, side: 'RIGHT', evidence: 'Line 30 is outside the diff.', fix: 'Await it.' },
    ],
    checks: [
      { title: 'Tax rate is fixed', path: 'src/orders/create.ts', line: 11, detail: 'Rates differ by country.' },
      { title: 'No test covers cancelling', path: '', line: 0, detail: '' },
    ],
  };
}

describe.skipIf(!url)('Inline pull request review and the Claude code review on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;

  async function user(name: string, role: 'ADMIN' | 'DEVELOPER' | 'VIEWER') {
    const made = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(made.id);
    return { id: made.id, email: made.email, name: made.name, role, locale: null };
  }

  const posts = (path: string) => gh.calls.filter((call) => call.method === 'POST' && call.path === path);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init: RequestInit = {}) => {
        const target = new URL(String(input));
        const call: Call = { method: init.method ?? 'GET', path: target.pathname, search: target.search, body: init.body ? JSON.parse(String(init.body)) : undefined };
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

  it('comments on lines and ranges, replies, resolves threads and sends a pending review', async () => {
    const actions = await import('@/features/delivery/actions');
    const review = await import('@/features/delivery/review-actions');
    const project = await prisma.project.create({ data: { slug: `review-${suffix}`, name: `review ${suffix}` } });
    const other = await prisma.project.create({ data: { slug: `review-other-${suffix}`, name: `review other ${suffix}` } });
    projects.push(project.id, other.id);
    const admin = await user('review-admin', 'ADMIN');
    const operator = await user('review-operator', 'DEVELOPER');
    const viewer = await user('review-viewer', 'VIEWER');
    gh.threads = {
      PRRT_a: { root: 101, resolved: true, canResolve: false, canUnresolve: true },
      PRRT_b: { root: 103, resolved: false, canResolve: true, canUnresolve: false },
      PRRT_c: { root: 104, resolved: false, canResolve: false, canUnresolve: false },
    };

    fake.user = admin;
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ ok: true, login: 'review-bot' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    const added = await actions.addRepositoryAction(project.id, credential.id, 'example-org/orders-api');
    if (!('ok' in added)) throw new Error(added.error);
    const repositoryId = added.id;
    const target = { repositoryId, number: 12 };

    fake.user = viewer;
    const detail = await actions.pullDetailAction(project.id, repositoryId, 12);
    if ('error' in detail) throw new Error(detail.error);
    expect(detail.threads.map((thread) => [thread.id, thread.path, thread.side, thread.line, thread.outdated, thread.threadId, thread.resolved, thread.canResolve, thread.canUnresolve, thread.comments.map((item) => item.id)])).toEqual([
      [103, 'src/orders/create.ts', 'RIGHT', null, true, 'PRRT_b', false, true, false, [103]],
      [101, 'src/orders/create.ts', 'RIGHT', 11, false, 'PRRT_a', true, false, true, [101, 102]],
      [104, 'src/orders/legacy.ts', 'LEFT', 2, false, 'PRRT_c', false, false, false, [104]],
    ]);
    expect(detail.codeReviews).toEqual([]);
    const comment = { path: 'src/orders/create.ts', line: 12, side: 'RIGHT', body: 'Is the tax rounded?' };
    await expect(review.commentLineAction(project.id, { ...target, sha: HEAD, comment })).rejects.toThrow('forbidden');
    await expect(review.replyThreadAction(project.id, { ...target, commentId: 101, body: 'ok' })).rejects.toThrow('forbidden');
    await expect(review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_b', resolved: true })).rejects.toThrow('forbidden');
    await expect(review.submitReviewAction(project.id, { ...target, event: 'APPROVE', sha: HEAD })).rejects.toThrow('forbidden');
    await expect(review.reviewCodeAction(project.id, repositoryId, 12)).rejects.toThrow('forbidden');

    fake.user = operator;
    await expect(review.commentLineAction(other.id, { ...target, sha: HEAD, comment })).rejects.toThrow('forbidden');
    expect(await review.commentLineAction(project.id, { ...target, sha: 'nope', comment })).toEqual({ error: 'delivery.pull.error.sha' });
    expect(await review.commentLineAction(project.id, { ...target, sha: HEAD, comment: { ...comment, body: '   ' } })).toEqual({ error: 'delivery.pull.error.body' });
    expect(await review.commentLineAction(project.id, { ...target, sha: HEAD, comment: { ...comment, line: 99 } })).toEqual({ error: 'delivery.pull.error.offDiff' });
    expect(posts(`${REPO}/pulls/12/comments`)).toHaveLength(0);

    const single = await review.commentLineAction(project.id, { ...target, sha: HEAD, comment });
    if (!('ok' in single)) throw new Error(single.error);
    expect(single.thread).toMatchObject({ path: 'src/orders/create.ts', line: 12, side: 'RIGHT', startLine: null, threadId: null, resolved: false });
    expect(single.thread.comments[0]).toMatchObject({ author: 'review-bot', body: `Is the tax rounded?\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` });
    expect(posts(`${REPO}/pulls/12/comments`).at(-1)?.body).toEqual({ commit_id: HEAD, path: 'src/orders/create.ts', line: 12, side: 'RIGHT', body: `Is the tax rounded?\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` });

    const range = await review.commentLineAction(project.id, { ...target, sha: HEAD, comment: { ...comment, line: 10, startLine: 13, startSide: 'RIGHT', body: 'This block needs a test.' } });
    expect(range).toMatchObject({ ok: true, thread: { line: 13, startLine: 10, startSide: 'RIGHT' } });
    expect(posts(`${REPO}/pulls/12/comments`).at(-1)?.body).toMatchObject({ line: 13, side: 'RIGHT', start_line: 10, start_side: 'RIGHT' });

    const removed = await review.commentLineAction(project.id, { ...target, sha: HEAD, comment: { path: 'src/orders/legacy.ts', line: 2, side: 'LEFT', body: 'Who still calls this?' } });
    expect(removed).toMatchObject({ ok: true, thread: { path: 'src/orders/legacy.ts', line: 2, side: 'LEFT' } });

    expect(await review.replyThreadAction(project.id, { ...target, commentId: 101, body: '  ' })).toEqual({ error: 'delivery.pull.error.body' });
    const replied = await review.replyThreadAction(project.id, { ...target, commentId: 101, body: 'Fixed in the next commit.' });
    expect(replied).toMatchObject({ ok: true, comment: { author: 'review-bot', body: `Fixed in the next commit.\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` } });
    expect(posts(`${REPO}/pulls/12/comments/101/replies`).at(-1)?.body).toEqual({ body: `Fixed in the next commit.\n\n<sub>Sent from wizmoni by ${operator.name}</sub>` });

    expect(await review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_b', resolved: true })).toEqual({ ok: true, resolved: true });
    expect(gh.threads.PRRT_b.resolved).toBe(true);
    const mutations = () => posts('/graphql').filter((call) => (call.body as { query: string }).query.startsWith('mutation'));
    const before = mutations().length;
    expect(await review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_a', resolved: true })).toEqual({ ok: true, resolved: true });
    expect(mutations()).toHaveLength(before);
    expect(await review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_a', resolved: false })).toEqual({ ok: true, resolved: false });
    expect((mutations().at(-1)?.body as { query: string; variables: unknown }).variables).toEqual({ threadId: 'PRRT_a' });
    expect((mutations().at(-1)?.body as { query: string }).query).toContain('unresolveReviewThread');
    expect(await review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_c', resolved: true })).toEqual({ error: 'delivery.error.forbidden' });
    expect(await review.resolveThreadAction(project.id, { ...target, threadId: 'PRRT_elsewhere', resolved: true })).toEqual({ error: 'delivery.error.notFound' });
    expect(gh.calls.filter((call) => call.path === '/graphql').every((call) => (call.body as { query: string }).query.length > 0)).toBe(true);

    expect(await review.submitReviewAction(project.id, { ...target, event: 'REQUEST_CHANGES', body: '', sha: HEAD })).toEqual({ error: 'delivery.pull.error.body' });
    expect(await review.submitReviewAction(project.id, { ...target, event: 'COMMENT', sha: HEAD, comments: [{ path: 'src/orders/create.ts', line: 99, body: 'gone' }] })).toEqual({ error: 'delivery.pull.error.offDiff' });
    const sent = await review.submitReviewAction(project.id, {
      ...target,
      event: 'COMMENT',
      body: 'Two notes before this ships.',
      sha: HEAD,
      drafted: true,
      comments: [
        { path: 'src/orders/create.ts', line: 11, side: 'RIGHT', body: 'Where does 0.2 come from?' },
        { path: 'src/orders/create.ts', line: 13, side: 'RIGHT', startLine: 10, startSide: 'RIGHT', body: 'Split this block.' },
        { path: 'src/orders/create.ts', line: 43, side: 'RIGHT', startLine: 9, startSide: 'RIGHT', body: 'Across hunks.' },
        { path: 'src/orders/create.ts', line: 500, side: 'RIGHT', body: 'Not in the diff.' },
      ],
    });
    expect(sent).toEqual({ ok: true, comments: 3, dropped: 1, url: 'https://github.com/example-org/orders-api/pull/12#pullrequestreview-301' });
    expect(posts(`${REPO}/pulls/12/reviews`).at(-1)?.body).toEqual({
      commit_id: HEAD,
      event: 'COMMENT',
      body: `Two notes before this ships.\n\n<sub>Sent from wizmoni by ${operator.name} · drafted with Claude</sub>`,
      comments: [
        { path: 'src/orders/create.ts', line: 11, side: 'RIGHT', body: 'Where does 0.2 come from?' },
        { path: 'src/orders/create.ts', line: 13, side: 'RIGHT', start_line: 10, start_side: 'RIGHT', body: 'Split this block.' },
        { path: 'src/orders/create.ts', line: 43, side: 'RIGHT', body: 'Across hunks.' },
      ],
    });
    expect(await review.submitReviewAction(project.id, { ...target, event: 'APPROVE', sha: HEAD })).toMatchObject({ ok: true, comments: 0, dropped: 0 });
    expect(posts(`${REPO}/pulls/12/reviews`).at(-1)?.body).toEqual({ commit_id: HEAD, event: 'APPROVE', body: `<sub>Sent from wizmoni by ${operator.name}</sub>` });

    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'delivery.pull.' } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { kind: true } });
    expect(audits.map((row) => row.kind).sort()).toEqual([
      'delivery.pull.lineCommented',
      'delivery.pull.lineCommented',
      'delivery.pull.lineCommented',
      'delivery.pull.replied',
      'delivery.pull.reviewed',
      'delivery.pull.reviewed',
      'delivery.pull.threadReopened',
      'delivery.pull.threadResolved',
      'delivery.pull.threadResolved',
    ]);
  });

  it('runs a grounded Claude code review and stores it for the pull request page', async () => {
    const actions = await import('@/features/delivery/actions');
    const review = await import('@/features/delivery/review-actions');
    const project = await prisma.project.create({ data: { slug: `review-claude-${suffix}`, name: `review claude ${suffix}` } });
    projects.push(project.id);
    const admin = await user('review-claude-admin', 'ADMIN');
    const operator = await user('review-claude-operator', 'DEVELOPER');
    gh.head = HEAD;
    gh.threads = {};

    fake.user = admin;
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toMatchObject({ ok: true });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    const added = await actions.addRepositoryAction(project.id, credential.id, 'example-org/orders-api');
    if (!('ok' in added)) throw new Error(added.error);
    const repositoryId = added.id;

    fake.user = operator;
    fake.apiKey = null;
    expect(await review.reviewCodeAction(project.id, repositoryId, 12)).toEqual({ error: 'delivery.pull.error.noKey' });
    fake.apiKey = 'sk-ant-test';
    expect(await review.reviewCodeAction(project.id, repositoryId, 0)).toEqual({ error: 'delivery.pull.error.number' });
    expect(await review.reviewCodeAction(project.id, 'missing-repository', 12)).toEqual({ error: 'delivery.error.repository' });

    fake.calls = [];
    fake.reply = codeReview;
    const done = await review.reviewCodeAction(project.id, repositoryId, 12);
    if (!('ok' in done)) throw new Error('error' in done ? done.error : 'pending');
    expect(fake.calls).toHaveLength(1);
    const { context, instruction } = fake.calls[0];
    expect(instruction).toContain('Write every text in Turkish');
    expect(instruction).toContain('problems: only what will break or produce an error');
    expect(context).toContain('<branches>');
    expect(context).toContain('the target branch has 3 commits the source branch does not have');
    expect(context).toContain('files the target branch changed since then: src/orders/create.ts, src/payments/refund.ts');
    expect(context).toContain('--- src/orders/create.ts\n@@ -8,4 +8,6 @@ export function createOrder(input) {\n    8     8    const items = input.items;');
    expect(context).toContain('--- src/orders/legacy.ts\n@@ -1,3 +0,0 @@\n    1       -export function legacyTotal(items) {');
    expect(context).toContain('Omitted, not shown: package-lock.json (generated)');
    expect(context).toMatch(/<head_files>[\s\S]*--- src\/orders\/create\.ts\n1: export function createOrder\(input\) \{\n2:   const rounded = Math\.round\(total\);[\s\S]*<\/head_files>/);
    expect(context).toMatch(/<base_moved>[\s\S]*--- src\/orders\/create\.ts\n1: export function createOrder\(input\) \{\n2:   audit\(input\);[\s\S]*<\/base_moved>/);
    expect(context).toMatch(/<references>\n`legacyTotal` is defined in a removed line[\s\S]*--- src\/payments\/charge\.ts\n1: import \{ legacyTotal \} from "\.\.\/orders\/legacy";[\s\S]*4:   return pay\(legacyTotal\(items\)\);[\s\S]*<\/references>/);
    expect(context).not.toContain('--- src/orders/legacy.ts\n1: export');
    expect(gh.calls.some((call) => call.path === `${REPO}/contents/src/orders/legacy.ts`)).toBe(false);

    const row = await prisma.analysis.findUniqueOrThrow({ where: { id: done.analysisId } });
    expect(row).toMatchObject({ kind: 'pullReview', status: 'SUCCEEDED', model: 'claude-test', trigger: 'manual', summary: 'Siparişlere vergi ekler.' });
    expect(row.input).toMatchObject({ repositoryId, number: 12, headSha: HEAD, baseSha: BASE, mergeBase: MERGE_BASE, language: 'tr', label: 'example-org/orders-api#12 Add tax to orders', seen: { diffs: 2, omitted: 1, headFiles: 1, baseFiles: 1, references: 1 } });
    expect(row.text).toContain('### Sorunlar\n- **charge.ts still imports legacyTotal** [derleme] (`src/orders/legacy.ts:1`)');

    const detail = await actions.pullDetailAction(project.id, repositoryId, 12);
    if ('error' in detail) throw new Error(detail.error);
    expect(detail.codeReviews).toHaveLength(1);
    const view = detail.codeReviews[0];
    expect(view).toMatchObject({ id: done.analysisId, status: 'SUCCEEDED', stale: false, language: 'tr', by: operator.name, tries: 1, shortened: false, seen: { references: 1 } });
    expect(view.review?.problems.map((problem) => [problem.path, problem.line, problem.side, problem.onDiff])).toEqual([
      ['src/orders/legacy.ts', 1, 'LEFT', true],
      ['src/orders/create.ts', 30, 'RIGHT', false],
    ]);
    expect(view.review?.checks.map((check) => [check.path, check.line, check.onDiff])).toEqual([
      ['src/orders/create.ts', 11, true],
      [null, null, false],
    ]);

    gh.head = NEXT_HEAD;
    const moved = await actions.pullDetailAction(project.id, repositoryId, 12);
    if ('error' in moved) throw new Error(moved.error);
    expect(moved.codeReviews[0].stale).toBe(true);
    gh.head = HEAD;

    fake.reply = () => ({ summary: 'broken' });
    const failed = await review.reviewCodeAction(project.id, repositoryId, 12);
    expect('error' in failed).toBe(true);
    const latest = await prisma.analysis.findFirstOrThrow({ where: { projectId: project.id, kind: 'pullReview' }, orderBy: { createdAt: 'desc' } });
    expect(latest.status).toBe('FAILED');

    const audits = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: 'delivery.pull.codeReviewed' }, select: { detail: true } });
    expect(audits).toHaveLength(1);
    expect(audits[0].detail).toMatchObject({ repositoryId, number: 12, analysisId: done.analysisId, model: 'claude-test', problems: 2, checks: 2 });
  });
});
