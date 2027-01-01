import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubError, gitHub, gitHubDetail } from '@/services/delivery/github';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function stub(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string, init: RequestInit = {}) => {
      const call: Call = { url: String(input), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      return reply(call);
    }),
  );
  return calls;
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

const RUN = { id: 7, run_number: 3, event: 'push', status: 'completed', conclusion: 'success', name: 'Deploy', path: '.github/workflows/deploy.yml' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHub client', () => {
  it('sends the token and API version and reads the account', async () => {
    const calls = stub(() => json({ login: 'wizard', name: 'Wizard' }, 200, { 'x-oauth-scopes': 'repo', 'github-authentication-token-expiration': '2027-01-15 09:30:00 UTC' }));
    const viewer = await gitHub('ghp_secret-token-value-123456').viewer();
    expect(viewer).toEqual({ user: { login: 'wizard', name: 'Wizard' }, scopes: 'repo', expires: '2027-01-15 09:30:00 UTC' });
    expect(calls[0].url).toBe('https://api.github.com/user');
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer ghp_secret-token-value-123456', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'wizmoni' });
  });

  it('asks with the last ETag and reports an unchanged list', async () => {
    const calls = stub((call) => (call.headers['If-None-Match'] === '"abc"' ? new Response(null, { status: 304 }) : json({ total_count: 1, workflow_runs: [RUN] }, 200, { etag: '"abc"' })));
    const client = gitHub('ghp_secret-token-value-123456', 'https://git.example.com/api/v3/');
    const first = await client.runs('acme', 'api', null);
    expect(first.changed).toBe(true);
    expect(first.etag).toBe('"abc"');
    expect(first.runs[0].id).toBe(7);
    const second = await client.runs('acme', 'api', first.etag);
    expect(second).toEqual({ changed: false, runs: [], etag: '"abc"' });
    expect(calls[0].url).toBe('https://git.example.com/api/v3/repos/acme/api/actions/runs?per_page=30');
  });

  it('maps failures to messages a person can act on', async () => {
    stub(() => json({ message: 'Bad credentials' }, 401));
    await expect(gitHub('ghp_bad-token-value-1234567').viewer()).rejects.toMatchObject({ key: 'delivery.error.unauthorized', status: 401 });
    stub(() => json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' }));
    await expect(gitHub('ghp_bad-token-value-1234567').viewer()).rejects.toMatchObject({ key: 'delivery.error.rateLimited' });
    stub(() => json({ message: 'Resource not accessible by personal access token' }, 403, { 'x-ratelimit-remaining': '4000' }));
    await expect(gitHub('ghp_bad-token-value-1234567').cancel('acme', 'api', '7')).rejects.toMatchObject({ key: 'delivery.error.forbidden' });
    stub(() => {
      throw new TypeError('fetch failed');
    });
    const failure = await gitHub('ghp_bad-token-value-1234567')
      .viewer()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitHubError);
    expect((failure as GitHubError).key).toBe('delivery.error.unreachable');
    stub(() => json({ unexpected: true }));
    await expect(gitHub('ghp_bad-token-value-1234567').viewer()).rejects.toMatchObject({ key: 'delivery.error.upstream' });
  });

  it('starts, reviews, re-runs and cancels with the documented calls', async () => {
    const calls = stub(() => new Response(null, { status: 204 }));
    const client = gitHub('ghp_secret-token-value-123456');
    await client.dispatch('acme', 'api', '.github/workflows/deploy.yml', 'main', { image_tag: 'v1' });
    await client.reviewPending('acme', 'api', '7', [11, 12], 'approved', 'ok');
    await client.rerun('acme', 'api', '7', false);
    await client.rerun('acme', 'api', '7', true);
    await client.cancel('acme', 'api', '7');
    expect(calls.map((call) => `${call.method} ${call.url.replace('https://api.github.com', '')}`)).toEqual([
      'POST /repos/acme/api/actions/workflows/deploy.yml/dispatches',
      'POST /repos/acme/api/actions/runs/7/pending_deployments',
      'POST /repos/acme/api/actions/runs/7/rerun',
      'POST /repos/acme/api/actions/runs/7/rerun-failed-jobs',
      'POST /repos/acme/api/actions/runs/7/cancel',
    ]);
    expect(calls[0].body).toEqual({ ref: 'main', inputs: { image_tag: 'v1' } });
    expect(calls[1].body).toEqual({ environment_ids: [11, 12], state: 'approved', comment: 'ok' });
    expect(calls[0].headers['Content-Type']).toBe('application/json');
  });

  it('reads jobs, pending deployments and branches', async () => {
    stub((call) => {
      if (call.url.includes('/jobs')) return json({ total_count: 1, jobs: [{ id: 1, name: 'build', status: 'completed', conclusion: 'success', steps: [{ name: 'checkout', number: 1, status: 'completed', conclusion: 'success' }] }] });
      if (call.url.includes('/pending_deployments')) return json([{ environment: { id: 11, name: 'production' }, current_user_can_approve: true, reviewers: [{ type: 'User', reviewer: { login: 'wizard' } }] }]);
      if (call.url.includes('/tags')) return json([{ name: 'v1.2.0', commit: { sha: 'abc' } }, { name: 'v1.10.0' }]);
      return json([{ name: 'main', protected: true }, { name: 'dev' }]);
    });
    const client = gitHub('ghp_secret-token-value-123456');
    expect((await client.jobs('acme', 'api', '7'))[0].steps?.[0].name).toBe('checkout');
    expect((await client.pending('acme', 'api', '7'))[0]).toMatchObject({ environment: { id: 11, name: 'production' }, current_user_can_approve: true });
    expect((await client.branches('acme', 'api')).map((branch) => branch.name)).toEqual(['main', 'dev']);
    expect((await client.tags('acme', 'api')).map((tag) => tag.name)).toEqual(['v1.2.0', 'v1.10.0']);
  });

  it('reads every page of branches, not only the first hundred', async () => {
    const pages: string[] = [];
    stub((call) => {
      const page = new URL(call.url).searchParams.get('page') ?? '1';
      pages.push(page);
      if (page === '1') return json(Array.from({ length: 100 }, (_, index) => ({ name: `CU-${index}` })));
      if (page === '2') return json([{ name: 'develop' }, { name: 'main', protected: true }]);
      return json([]);
    });
    const names = (await gitHub('ghp_secret-token-value-123456').branches('acme', 'api')).map((branch) => branch.name);
    expect(names).toHaveLength(102);
    expect(names).toContain('develop');
    expect(pages).toEqual(['1', '2']);
  });

  it('reads, reviews, comments on and merges pull requests', async () => {
    const PULL = { number: 9, title: 'Timeout', state: 'open', draft: false, head: { ref: 'fix', sha: 'b'.repeat(40) }, base: { ref: 'main' }, user: { login: 'ana' }, mergeable: true, mergeable_state: 'clean' };
    const calls = stub((call) => {
      const path = call.url.replace('https://api.github.com', '');
      if (path.startsWith('/repos/acme/api/pulls?')) return call.headers['If-None-Match'] === '"p1"' ? new Response(null, { status: 304 }) : json([PULL], 200, { etag: '"p1"' });
      if (path === '/repos/acme/api/pulls/9') return json(PULL);
      if (path.startsWith('/repos/acme/api/pulls/9/files')) return json([{ filename: 'api/pay.go', status: 'modified', additions: 1, deletions: 0, changes: 1, patch: '@@ -1 +1,2 @@\n a\n+b' }]);
      if (path.startsWith('/repos/acme/api/pulls/9/reviews') && call.method === 'GET') return json([{ id: 1, user: { login: 'bo' }, state: 'APPROVED', submitted_at: '2026-12-10T10:00:00Z' }]);
      if (path.startsWith('/repos/acme/api/issues/9/comments') && call.method === 'GET') return json([{ id: 2, user: { login: 'cy' }, body: 'hi', created_at: '2026-12-10T10:00:00Z' }]);
      if (path.startsWith('/repos/acme/api/pulls/9/comments')) return json([{ id: 3, user: { login: 'cy' }, body: 'here', path: 'api/pay.go', line: 2 }]);
      if (path.includes('/check-runs')) return json({ total_count: 1, check_runs: [{ id: 4, name: 'test', status: 'completed', conclusion: 'success' }] });
      if (path.endsWith('/status')) return json({ state: 'success', statuses: [] });
      if (path === '/repos/acme/api/pulls/9/merge') return json({ sha: 'c'.repeat(40), merged: true, message: 'Pull Request successfully merged' });
      return json({ id: 10 }, 200);
    });
    const client = gitHub('ghp_secret-token-value-123456');
    const listed = await client.pulls('acme', 'api', null);
    expect(listed).toMatchObject({ changed: true, etag: '"p1"' });
    expect(await client.pulls('acme', 'api', '"p1"')).toEqual({ changed: false, pulls: [], etag: '"p1"' });
    expect((await client.pull('acme', 'api', 9)).head.sha).toBe('b'.repeat(40));
    expect((await client.pullFiles('acme', 'api', 9))[0].filename).toBe('api/pay.go');
    expect((await client.reviews('acme', 'api', 9))[0].state).toBe('APPROVED');
    expect((await client.issueComments('acme', 'api', 9))[0].body).toBe('hi');
    expect((await client.reviewComments('acme', 'api', 9))[0].line).toBe(2);
    expect((await client.checkRuns('acme', 'api', 'b'.repeat(40)))[0].name).toBe('test');
    expect((await client.status('acme', 'api', 'b'.repeat(40))).state).toBe('success');
    await client.comment('acme', 'api', 9, 'Looks good');
    await client.review('acme', 'api', 9, { sha: 'b'.repeat(40), event: 'REQUEST_CHANGES', body: 'Please add a timeout test', comments: [{ path: 'api/pay.go', line: 2, body: 'why?' }] });
    await client.review('acme', 'api', 9, { sha: 'b'.repeat(40), event: 'APPROVE', body: '', comments: [] });
    expect(await client.merge('acme', 'api', 9, 'squash', 'b'.repeat(40))).toMatchObject({ merged: true });
    const writes = calls.filter((call) => call.method !== 'GET').map((call) => [call.method, call.url.replace('https://api.github.com', ''), call.body]);
    expect(writes).toEqual([
      ['POST', '/repos/acme/api/issues/9/comments', { body: 'Looks good' }],
      ['POST', '/repos/acme/api/pulls/9/reviews', { commit_id: 'b'.repeat(40), event: 'REQUEST_CHANGES', body: 'Please add a timeout test', comments: [{ path: 'api/pay.go', line: 2, side: 'RIGHT', body: 'why?' }] }],
      ['POST', '/repos/acme/api/pulls/9/reviews', { commit_id: 'b'.repeat(40), event: 'APPROVE', body: '' }],
      ['PUT', '/repos/acme/api/pulls/9/merge', { merge_method: 'squash', sha: 'b'.repeat(40) }],
    ]);
    expect(calls[0].url).toBe('https://api.github.com/repos/acme/api/pulls?state=open&sort=updated&direction=desc&per_page=50');
  });

  it('explains why GitHub refused a merge', async () => {
    stub(() => json({ message: 'Pull Request is not mergeable' }, 405));
    const failure = await gitHub('ghp_secret-token-value-123456')
      .merge('acme', 'api', 9, 'merge', 'b'.repeat(40))
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ key: 'delivery.error.notMergeable', status: 405 });
    expect(gitHubDetail(failure)).toBe('Pull Request is not mergeable');
    stub(() => json({ message: 'Head branch was modified. Review and try the merge again.' }, 409));
    const conflict = await gitHub('ghp_secret-token-value-123456')
      .merge('acme', 'api', 9, 'merge', 'b'.repeat(40))
      .catch((error: unknown) => error);
    expect(gitHubDetail(conflict)).toBe('Head branch was modified. Review and try the merge again.');
    stub(() => json({ message: 'Bad credentials' }, 401));
    expect(gitHubDetail(await gitHub('ghp_secret-token-value-123456').viewer().catch((error: unknown) => error))).toBeNull();
  });

  it('follows the job log redirect without the token and tells logs that are not ready from deleted ones', async () => {
    const calls = stub((call) => (call.url.includes('/actions/jobs/42/logs') ? new Response(null, { status: 302, headers: { location: 'https://logs.example.net/job-42.txt?sig=abc' } }) : new Response('2026-12-14T10:00:00.000Z hello\n', { status: 200 })));
    const client = gitHub('ghp_secret-token-value-123456');
    expect(await client.jobLog('acme', 'api', 42)).toEqual({ state: 'ready', text: '2026-12-14T10:00:00.000Z hello\n', truncated: false });
    expect(calls.map((call) => call.url)).toEqual(['https://api.github.com/repos/acme/api/actions/jobs/42/logs', 'https://logs.example.net/job-42.txt?sig=abc']);
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer ghp_secret-token-value-123456' });
    expect(calls[1].headers).not.toHaveProperty('Authorization');
    stub(() => new Response(null, { status: 404 }));
    expect(await client.jobLog('acme', 'api', 42)).toEqual({ state: 'pending' });
    stub(() => new Response(null, { status: 410 }));
    expect(await client.jobLog('acme', 'api', 42)).toEqual({ state: 'gone' });
  });

  it('reads text files, reports missing ones and refuses binary ones', async () => {
    stub((call) => {
      if (call.url.includes('logo.png')) return json({ type: 'file', name: 'logo.png', path: 'logo.png', encoding: 'base64', content: Buffer.from([137, 80, 0, 1]).toString('base64'), sha: 's1', size: 4 });
      if (call.url.includes('missing')) return json({ message: 'Not Found' }, 404);
      return json({ type: 'file', name: 'deploy.yml', path: '.github/workflows/deploy.yml', encoding: 'base64', content: Buffer.from('name: x\n').toString('base64'), sha: 's2', size: 8 });
    });
    const client = gitHub('ghp_secret-token-value-123456');
    expect(await client.file('acme', 'api', '.github/workflows/deploy.yml', 'main')).toMatchObject({ sha: 's2', text: 'name: x\n' });
    expect(await client.file('acme', 'api', 'missing.txt')).toBeNull();
    await expect(client.file('acme', 'api', 'logo.png')).rejects.toThrow('binary');
  });
});
