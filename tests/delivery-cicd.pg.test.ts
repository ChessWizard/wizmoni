import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'delivery-cicd-secret-0123456789abcdef';
const TOKEN = 'github_pat_11CICD000000000000_abcdefghijklmnopqrstuvwxyz0123';
const sha = (char: string) => char.repeat(40);
const HEAD = sha('1');
const BASE = sha('2');
const ANCESTOR = sha('3');
const HEAD_TREE = sha('4');
const BASE_TREE = sha('5');
const NEW_TREE = sha('6');
const NEW_COMMIT = sha('7');
const README = sha('a');
const LIB_B = sha('b');
const RUN_SH = sha('c');
const STRANGER = sha('d');

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  apiKey: 'sk-ant-test' as string | null,
  reply: null as null | (() => unknown),
  calls: [] as { context: string; instruction: string; model: string; effort: string | null }[],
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
  structuredCall: vi.fn(async (input: { context: string; instruction: string; model: string; effort?: string | null }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction, model: input.model, effort: input.effort ?? null });
    if (!fake.reply) throw new Error('no reply prepared');
    return { result: fake.reply(), text: '', model: 'claude-test' };
  }),
}));

type Call = { method: string; path: string; search: URLSearchParams; body: unknown };

const FILES: Record<string, string> = {
  [`src/app.ts@${ANCESTOR}`]: 'import a\ncall(1)\nend\n',
  [`src/app.ts@${HEAD}`]: 'import a\ncall(2)\nend\n',
  [`src/app.ts@${BASE}`]: 'import a\ncall(3)\nend\n',
  [`src/config.ts@${ANCESTOR}`]: 'x=1\ny=1\nz=1\n',
  [`src/config.ts@${HEAD}`]: 'x=2\ny=1\nz=1\n',
  [`src/config.ts@${BASE}`]: 'x=1\ny=1\nz=3\n',
};

const blob = (path: string, mode = '100644', id = sha('f')) => ({ path, mode, type: 'blob', sha: id });

const gh = {
  calls: [] as Call[],
  pull: {} as Record<string, unknown>,
  closed: [] as Record<string, unknown>[],
  mergeBase: ANCESTOR,
  refStatus: 200,
  workflowFile: null as null | { sha: string; text: string },
  put: { status: 201, message: '' },
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const fileReply = (path: string, text: string, id: string) => json({ type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: id, size: text.length, path, name: path.split('/').pop() });

function github(call: Call): Response {
  const { method, path, search } = call;
  const repo = '/repos/acme/shop';
  if (path === '/user') return json({ login: 'merge-bot' });
  if (path === repo) return json({ id: 77, name: 'shop', full_name: 'acme/shop', owner: { login: 'acme' }, private: true, default_branch: 'main', html_url: 'https://github.com/acme/shop', description: 'Shop' });
  if (path === `${repo}/actions/runs`) return json({ total_count: 0, workflow_runs: [] });
  if (path === `${repo}/pulls` && method === 'GET') {
    const state = search.get('state');
    return json(state === 'open' ? [gh.pull] : state === 'all' ? [gh.pull, ...gh.closed] : gh.closed);
  }
  if (path === `${repo}/pulls` && method === 'POST') return json({ ...gh.pull, number: 12, title: (call.body as { title: string }).title, html_url: 'https://github.com/acme/shop/pull/12' }, 201);
  if (path === `${repo}/pulls/9`) return json(gh.pull);
  if (path === `${repo}/git/ref/heads/main`) return json({ ref: 'refs/heads/main', object: { sha: BASE } });
  if (path === `${repo}/compare/${BASE}...${HEAD}`)
    return json({
      status: 'diverged',
      ahead_by: 2,
      behind_by: 5,
      merge_base_commit: { sha: gh.mergeBase },
      files: [
        { filename: 'src/app.ts', status: 'modified', additions: 1, deletions: 1 },
        { filename: 'src/config.ts', status: 'modified', additions: 1, deletions: 1 },
        { filename: 'docs/notes.md', status: 'added', additions: 3, deletions: 0 },
      ],
    });
  if (path === `${repo}/compare/${ANCESTOR}...${BASE}`)
    return json({
      status: 'ahead',
      ahead_by: 5,
      behind_by: 0,
      merge_base_commit: { sha: ANCESTOR },
      files: [
        { filename: 'README.md', status: 'modified', additions: 1, deletions: 0 },
        { filename: 'src/app.ts', status: 'modified', additions: 1, deletions: 1 },
        { filename: 'old.txt', status: 'removed', additions: 0, deletions: 4 },
        { filename: 'lib/b.ts', previous_filename: 'lib/a.ts', status: 'renamed', additions: 0, deletions: 0 },
        { filename: 'scripts/run.sh', status: 'added', additions: 2, deletions: 0 },
        { filename: 'src/config.ts', status: 'modified', additions: 1, deletions: 1 },
      ],
    });
  const contents = /^\/repos\/acme\/shop\/contents\/(.+)$/.exec(path);
  if (contents && method === 'GET') {
    const file = decodeURIComponent(contents[1]);
    if (file.startsWith('.github/')) return gh.workflowFile ? fileReply(file, gh.workflowFile.text, gh.workflowFile.sha) : json({ message: 'Not Found' }, 404);
    const text = FILES[`${file}@${search.get('ref')}`];
    return text === undefined ? json({ message: 'Not Found' }, 404) : fileReply(file, text, sha('e'));
  }
  if (contents && method === 'PUT') {
    if (gh.put.status !== 201) return json({ message: gh.put.message }, gh.put.status);
    return json({ content: { sha: sha('8'), path: decodeURIComponent(contents[1]) }, commit: { sha: sha('9'), html_url: 'https://github.com/acme/shop/commit/9' } }, 201);
  }
  if (path === `${repo}/git/refs` && method === 'POST') return json({ ref: (call.body as { ref: string }).ref, object: { sha: (call.body as { sha: string }).sha } }, 201);
  if (path === `${repo}/git/commits/${HEAD}`) return json({ sha: HEAD, tree: { sha: HEAD_TREE }, parents: [] });
  if (path === `${repo}/git/commits/${BASE}`) return json({ sha: BASE, tree: { sha: BASE_TREE }, parents: [] });
  if (path === `${repo}/git/trees/${HEAD_TREE}`)
    return json({ sha: HEAD_TREE, truncated: false, tree: [{ path: 'src', mode: '040000', type: 'tree', sha: sha('0') }, blob('src/app.ts'), blob('src/config.ts'), blob('old.txt'), blob('lib/a.ts'), blob('README.md'), blob('docs/notes.md')] });
  if (path === `${repo}/git/trees/${BASE_TREE}`)
    return json({ sha: BASE_TREE, truncated: false, tree: [blob('src/app.ts'), blob('src/config.ts'), blob('README.md', '100644', README), blob('lib/b.ts', '100644', LIB_B), blob('scripts/run.sh', '100755', RUN_SH)] });
  if (path === `${repo}/git/trees` && method === 'POST') return json({ sha: NEW_TREE }, 201);
  if (path === `${repo}/git/commits` && method === 'POST') return json({ sha: NEW_COMMIT, tree: { sha: NEW_TREE }, parents: [{ sha: HEAD }, { sha: BASE }], html_url: 'https://github.com/acme/shop/commit/new' }, 201);
  if (path === `${repo}/git/refs/heads/feature/login` && method === 'PATCH') return gh.refStatus === 200 ? json({ ref: 'refs/heads/feature/login', object: { sha: NEW_COMMIT } }) : json({ message: 'Update is not a fast forward' }, gh.refStatus);
  return json({ message: `unexpected ${method} ${path}` }, 500);
}

const writes = () => gh.calls.filter((call) => call.method !== 'GET');

describe.skipIf(!url)('Pull history, workflow authoring and conflict resolution on PostgreSQL', () => {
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
        const call: Call = { method: init.method ?? 'GET', path: target.pathname, search: target.searchParams, body: init.body ? JSON.parse(String(init.body)) : undefined };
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

  it('lists old pull requests, saves workflows through a pull request and resolves conflicts with a merge commit', async () => {
    const actions = await import('@/features/delivery/actions');
    const { listPulls } = await import('@/services/delivery/pulls');
    const { conflictView } = await import('@/services/delivery/conflicts');
    const { workflowTemplate } = await import('@/core/delivery/workflows');
    const project = await prisma.project.create({ data: { slug: `cicd-${suffix}`, name: `cicd ${suffix}` } });
    projects.push(project.id);
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'service', name: 'api-prod', config: {} } });
    const admin = await user('cicd-admin', 'ADMIN');
    const operator = await user('cicd-operator', 'DEVELOPER');
    const viewer = await user('cicd-viewer', 'VIEWER');

    gh.pull = { number: 9, title: 'Login page', body: 'Adds the login page.', state: 'open', draft: false, merged: false, mergeable: false, mergeable_state: 'dirty', user: { login: 'ana' }, head: { ref: 'feature/login', sha: HEAD, repo: { full_name: 'acme/shop' } }, base: { ref: 'main', sha: sha('9') }, html_url: 'https://github.com/acme/shop/pull/9', additions: 3, deletions: 1, changed_files: 3, commits: 2, created_at: '2026-12-10T08:00:00Z', updated_at: '2026-12-13T10:00:00Z' };
    gh.closed = [
      { ...gh.pull, number: 5, title: 'Shipped', state: 'closed', mergeable_state: 'unknown', merged_at: '2026-12-01T10:00:00Z', closed_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' },
      { ...gh.pull, number: 6, title: 'Abandoned', state: 'closed', mergeable_state: 'unknown', merged_at: null, closed_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-02T10:00:00Z' },
    ];

    fake.user = admin;
    expect(await actions.connectGitHubAction(project.id, { name: 'GitHub', token: TOKEN })).toEqual({ ok: true, login: 'merge-bot' });
    const credential = await prisma.credential.findFirstOrThrow({ where: { projectId: project.id, kind: 'github' } });
    const added = await actions.addRepositoryAction(project.id, credential.id, 'acme/shop');
    if (!('ok' in added)) throw new Error(added.error);
    const repositoryId = added.id;

    fake.user = viewer;
    gh.calls.length = 0;
    const merged = await listPulls(project.id, { repositoryId, filter: 'merged', page: 1 });
    expect(merged.items.map((item) => [item.number, item.state, item.mergedAt !== null])).toEqual([[5, 'merged', true]]);
    expect(merged.more).toBe(false);
    expect(Object.fromEntries(gh.calls.find((call) => call.path === '/repos/acme/shop/pulls')?.search ?? [])).toMatchObject({ state: 'closed', page: '1', per_page: '30' });
    expect((await listPulls(project.id, { repositoryId, filter: 'closed', page: 1 })).items.map((item) => [item.number, item.state])).toEqual([[6, 'closed']]);
    expect((await listPulls(project.id, { repositoryId, filter: 'all', page: 1 })).items.map((item) => item.number).sort()).toEqual([5, 6, 9]);

    const view = await conflictView(project.id, repositoryId, 9);
    expect(view.blocker).toBeNull();
    expect([view.mergeBase, view.base, view.head]).toEqual([ANCESTOR, { ref: 'main', sha: BASE }, { ref: 'feature/login', sha: HEAD }]);
    expect(view.files.map((file) => [file.path, file.state, file.conflicts])).toEqual([
      ['src/app.ts', 'conflict', 1],
      ['src/config.ts', 'clean', 0],
    ]);
    expect(view.baseOnly).toBe(4);
    expect(view.message).toBe("Merge branch 'main' into feature/login");
    const request = { repositoryId, number: 9, headSha: HEAD, baseSha: BASE, message: view.message };
    await expect(actions.suggestConflictsAction(project.id, repositoryId, 9)).rejects.toThrow('forbidden');
    await expect(actions.resolveConflictsAction(project.id, { ...request, files: [] })).rejects.toThrow('forbidden');

    fake.user = operator;
    fake.reply = () => ({
      summary: 'Both branches changed the call.',
      files: [
        {
          path: 'src/app.ts',
          conflicts: [
            { index: 0, choice: 'custom', text: 'call(2, 3)\n', explanation: 'Keeps both arguments.', confidence: 'high' },
            { index: 4, choice: 'ours', text: '', explanation: 'No such conflict.', confidence: 'low' },
          ],
        },
      ],
    });
    const suggested = await actions.suggestConflictsAction(project.id, repositoryId, 9, { model: 'claude-opus-5-5', effort: 'high' });
    if ('pending' in suggested || 'error' in suggested) throw new Error('pending' in suggested ? 'pending' : suggested.error);
    expect(suggested.suggestion.files).toEqual([{ path: 'src/app.ts', conflicts: [{ index: 0, choice: 'custom', text: 'call(2, 3)\n', explanation: 'Keeps both arguments.', confidence: 'high' }] }]);
    expect([suggested.headSha, suggested.baseSha, suggested.model, suggested.omitted]).toEqual([HEAD, BASE, 'claude-test', []]);
    const asked = fake.calls.at(-1);
    expect(asked).toMatchObject({ model: 'claude-opus-5-5', effort: 'high' });
    expect(asked?.context).toContain('<base>\ncall(1)\n</base>\n<ours>\ncall(2)\n</ours>\n<theirs>\ncall(3)\n</theirs>');
    expect(asked?.context).not.toContain('src/config.ts');
    expect(asked?.instruction).toContain('Turkish');
    const stored = await prisma.analysis.findFirstOrThrow({ where: { projectId: project.id, kind: 'conflict' } });
    expect(stored).toMatchObject({ status: 'SUCCEEDED', model: 'claude-test', summary: 'Both branches changed the call.', createdById: operator.id });
    expect(stored.text).toContain('### src/app.ts');

    gh.calls.length = 0;
    expect(await actions.resolveConflictsAction(project.id, { ...request, headSha: STRANGER, files: [{ path: 'src/app.ts', content: 'x\n' }] })).toEqual({ error: 'delivery.conflict.error.moved' });
    expect(await actions.resolveConflictsAction(project.id, { ...request, files: [] })).toEqual({ error: 'delivery.conflict.error.unresolved', detail: 'src/app.ts' });
    expect(await actions.resolveConflictsAction(project.id, { ...request, files: [{ path: 'src/app.ts', content: 'import a\n<<<<<<< feature/login\ncall(2)\n=======\ncall(3)\n>>>>>>> main\nend\n' }] })).toEqual({ error: 'delivery.conflict.error.markers', detail: 'src/app.ts' });
    expect(writes()).toEqual([]);

    const resolved = await actions.resolveConflictsAction(project.id, { ...request, files: [{ path: 'src/app.ts', content: 'import a\ncall(2, 3)\nend\n' }] });
    expect(resolved).toEqual({ ok: true, sha: NEW_COMMIT, url: 'https://github.com/acme/shop/commit/new' });
    expect(writes().map((call) => `${call.method} ${call.path}`)).toEqual(['POST /repos/acme/shop/git/trees', 'POST /repos/acme/shop/git/commits', 'PATCH /repos/acme/shop/git/refs/heads/feature/login']);
    const [tree, commit, ref] = writes();
    expect(tree.body).toEqual({
      base_tree: HEAD_TREE,
      tree: [
        { path: 'src/app.ts', mode: '100644', type: 'blob', content: 'import a\ncall(2, 3)\nend\n' },
        { path: 'src/config.ts', mode: '100644', type: 'blob', content: 'x=2\ny=1\nz=3\n' },
        { path: 'README.md', mode: '100644', type: 'blob', sha: README },
        { path: 'old.txt', mode: '100644', type: 'blob', sha: null },
        { path: 'lib/a.ts', mode: '100644', type: 'blob', sha: null },
        { path: 'lib/b.ts', mode: '100644', type: 'blob', sha: LIB_B },
        { path: 'scripts/run.sh', mode: '100755', type: 'blob', sha: RUN_SH },
      ],
    });
    expect(commit.body).toEqual({ message: "Merge branch 'main' into feature/login", tree: NEW_TREE, parents: [HEAD, BASE] });
    expect(ref.body).toEqual({ sha: NEW_COMMIT, force: false });
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'delivery.pull.conflictsResolved' } })).toBe(1);

    gh.refStatus = 422;
    expect(await actions.resolveConflictsAction(project.id, { ...request, files: [{ path: 'src/app.ts', content: 'import a\ncall(2, 3)\nend\n' }] })).toMatchObject({ error: 'delivery.conflict.error.moved' });
    gh.refStatus = 200;

    gh.mergeBase = BASE;
    expect((await conflictView(project.id, repositoryId, 9)).blocker).toBe('upToDate');
    gh.mergeBase = ANCESTOR;
    gh.pull = { ...gh.pull, head: { ref: 'feature/login', sha: HEAD, repo: { full_name: 'someone/shop' } } };
    expect((await conflictView(project.id, repositoryId, 9)).blocker).toBe('fork');
    expect(await actions.resolveConflictsAction(project.id, { ...request, files: [] })).toEqual({ error: 'delivery.conflict.blocker.fork' });

    const template = workflowTemplate('cloudRunService', { name: 'Deploy API', branch: 'main', host: { type: 'cloud_run_service', project: 'acme-prod', region: 'europe-west1', name: 'api' } });
    const save = { repositoryId, path: template.path, content: template.content, branch: 'main', mode: 'pull', message: 'Add the API deploy workflow', title: '', body: 'From wizmoni', linkResourceId: api.id };
    await expect(actions.saveWorkflowAction(project.id, save)).rejects.toThrow('forbidden');

    fake.user = admin;
    gh.calls.length = 0;
    expect(await actions.saveWorkflowAction(project.id, { ...save, content: 'name: broken\n' })).toEqual({ error: 'delivery.workflow.error.lint' });
    expect(gh.calls).toEqual([]);
    const saved = await actions.saveWorkflowAction(project.id, save);
    expect(saved).toMatchObject({ ok: true, mode: 'pull', number: 12, url: 'https://github.com/acme/shop/pull/12', linked: true });
    expect(writes().map((call) => `${call.method} ${call.path}`)).toEqual(['POST /repos/acme/shop/git/refs', 'PUT /repos/acme/shop/contents/.github/workflows/deploy-api.yml', 'POST /repos/acme/shop/pulls']);
    const [branchCall, putCall, pullCall] = writes();
    const branch = (branchCall.body as { ref: string }).ref.replace('refs/heads/', '');
    expect(branch).toMatch(/^wizmoni\/deploy-api-[0-9a-z]+$/);
    expect(branchCall.body).toMatchObject({ sha: BASE });
    expect(putCall.body).toEqual({ message: 'Add the API deploy workflow', content: Buffer.from(template.content).toString('base64'), branch });
    expect(pullCall.body).toEqual({ title: 'Add the API deploy workflow', head: branch, base: 'main', body: 'From wizmoni', draft: false });
    expect(await prisma.repoLink.findFirstOrThrow({ where: { repositoryId, resourceId: api.id } })).toMatchObject({ workflow: 'deploy-api.yml' });

    gh.workflowFile = { sha: sha('8'), text: 'name: old\n' };
    expect(await actions.saveWorkflowAction(project.id, { ...save, mode: 'direct', baseSha: null })).toEqual({ error: 'delivery.workflow.error.changed' });
    gh.workflowFile = null;
    gh.put = { status: 403, message: 'refusing to allow a Personal Access Token to create or update workflow `.github/workflows/deploy-api.yml` without `workflow` scope' };
    expect(await actions.saveWorkflowAction(project.id, { ...save, mode: 'direct', baseSha: null })).toMatchObject({ error: 'delivery.workflow.error.scope' });
    gh.put = { status: 201, message: '' };
  });
});
