import { z } from 'zod';
import type { GitHubErrorKey } from '@/core/delivery/github';
import { tailText } from '@/core/delivery/logs';
import { contentPath, ghBranchSchema, ghCompareDetailSchema, ghCompareSchema, ghContentSchema, ghDispatchSchema, ghEnvironmentSchema, ghEnvironmentsSchema, ghGitCommitSchema, ghJobSchema, ghJobsSchema, ghPendingSchema, ghPublicKeySchema, ghRepoSchema, ghRunSchema, ghRunsSchema, ghSecretListSchema, ghTagSchema, ghTreeSchema, ghUserSchema, ghVariableListSchema, ghWorkflowsSchema, githubErrorKey } from '@/core/delivery/github';
import { BRANCH_PAGES, BRANCH_PAGE_SIZE, HOST_TRAITS, workflowFile } from '@/core/delivery/model';
import type { InlineComment, MergeMethod, ReviewEvent } from '@/core/delivery/pulls';
import { ghCheckRunsSchema, ghIssueCommentSchema, ghPullFileSchema, ghPullSchema, ghReviewCommentSchema, ghReviewSchema, ghStatusSchema } from '@/core/delivery/pulls';
import type { GhThreadNode, LineComment, ReviewSide } from '@/core/delivery/review';
import { RESOLVE_THREAD_MUTATION, REVIEW_THREADS_QUERY, UNRESOLVE_THREAD_MUTATION, ghCodeSearchSchema, ghThreadPageSchema } from '@/core/delivery/review';
import { describeError } from '@/core/format/errors';

export class GitHubError extends Error {
  constructor(
    readonly key: GitHubErrorKey,
    readonly status: number,
    detail: string,
  ) {
    super(detail || key);
    this.name = 'GitHubError';
  }
}

const TIMEOUT_MS = 15_000;

interface Reply {
  status: number;
  json: unknown;
  headers: Headers;
}

type Query = Record<string, string | number | undefined>;

export function gitHub(token: string, apiUrl?: string | null) {
  const base = (apiUrl || HOST_TRAITS.github.defaultApi).replace(/\/+$/, '');

  const authHeaders = (): Record<string, string> => ({
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'wizmoni',
  });

  async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, options: { body?: unknown; etag?: string | null; query?: Query } = {}): Promise<Reply> {
    const url = new URL(base + path);
    for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
    const headers: Record<string, string> = authHeaders();
    if (options.etag) headers['If-None-Match'] = options.etag;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(url, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    } catch (error) {
      throw new GitHubError('delivery.error.unreachable', 0, describeError(error));
    }
    if (response.status === 304) return { status: 304, json: null, headers: response.headers };
    const raw = await response.text();
    let json: unknown = null;
    if (raw) {
      try {
        json = JSON.parse(raw);
      } catch {
        json = null;
      }
    }
    if (!response.ok) {
      const message = json && typeof json === 'object' && typeof (json as { message?: unknown }).message === 'string' ? (json as { message: string }).message : raw.slice(0, 200);
      throw new GitHubError(githubErrorKey(response.status, response.headers.get('x-ratelimit-remaining')), response.status, message);
    }
    return { status: response.status, json, headers: response.headers };
  }

  function parse<S extends z.ZodType>(schema: S, json: unknown): z.infer<S> {
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new GitHubError('delivery.error.upstream', 200, 'GitHub answered in an unexpected shape.');
    return parsed.data;
  }

  const repo = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  const valuesPath = (owner: string, name: string, environment: string | null) => (environment === null ? `${repo(owner, name)}/actions` : `${repo(owner, name)}/environments/${encodeURIComponent(environment)}`);

  async function graphql(query: string, variables: Record<string, unknown>): Promise<unknown> {
    const url = /\/api\/v3$/.test(base) ? base.replace(/\/api\/v3$/, '/api/graphql') : `${base}/graphql`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'wizmoni' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (error) {
      throw new GitHubError('delivery.error.unreachable', 0, describeError(error));
    }
    const raw = await response.text();
    let json: unknown = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const message = json && typeof json === 'object' && typeof (json as { message?: unknown }).message === 'string' ? (json as { message: string }).message : raw.slice(0, 200);
      throw new GitHubError(githubErrorKey(response.status, response.headers.get('x-ratelimit-remaining')), response.status, message);
    }
    const errors = json && typeof json === 'object' && Array.isArray((json as { errors?: unknown }).errors) ? ((json as { errors: { type?: unknown; message?: unknown }[] }).errors ?? []) : [];
    if (errors.length) {
      const type = typeof errors[0]?.type === 'string' ? errors[0].type : '';
      const key: GitHubErrorKey = type === 'FORBIDDEN' ? 'delivery.error.forbidden' : type === 'NOT_FOUND' ? 'delivery.error.notFound' : 'delivery.error.invalid';
      throw new GitHubError(key, response.status, typeof errors[0]?.message === 'string' ? errors[0].message.slice(0, 200) : '');
    }
    return json;
  }

  return {
    async viewer() {
      const reply = await call('GET', '/user');
      return { user: parse(ghUserSchema, reply.json), scopes: reply.headers.get('x-oauth-scopes'), expires: reply.headers.get('github-authentication-token-expiration') };
    },
    async repositories(page = 1) {
      const reply = await call('GET', '/user/repos', { query: { per_page: 100, page, sort: 'pushed', affiliation: 'owner,collaborator,organization_member' } });
      return parse(z.array(ghRepoSchema), reply.json);
    },
    async repository(owner: string, name: string) {
      return parse(ghRepoSchema, (await call('GET', repo(owner, name))).json);
    },
    async workflows(owner: string, name: string) {
      return parse(ghWorkflowsSchema, (await call('GET', `${repo(owner, name)}/actions/workflows`, { query: { per_page: 100 } })).json).workflows;
    },
    async branches(owner: string, name: string) {
      const out: z.infer<typeof ghBranchSchema> = [];
      for (let page = 1; page <= BRANCH_PAGES; page += 1) {
        const batch = parse(ghBranchSchema, (await call('GET', `${repo(owner, name)}/branches`, { query: { per_page: BRANCH_PAGE_SIZE, page } })).json);
        out.push(...batch);
        if (batch.length < BRANCH_PAGE_SIZE) break;
      }
      return out;
    },
    async tags(owner: string, name: string) {
      const out: z.infer<typeof ghTagSchema> = [];
      for (let page = 1; page <= BRANCH_PAGES; page += 1) {
        const batch = parse(ghTagSchema, (await call('GET', `${repo(owner, name)}/tags`, { query: { per_page: BRANCH_PAGE_SIZE, page } })).json);
        out.push(...batch);
        if (batch.length < BRANCH_PAGE_SIZE) break;
      }
      return out;
    },
    async runs(owner: string, name: string, etag?: string | null) {
      const reply = await call('GET', `${repo(owner, name)}/actions/runs`, { etag, query: { per_page: 30 } });
      if (reply.status === 304) return { changed: false as const, runs: [], etag: etag ?? null };
      return { changed: true as const, runs: parse(ghRunsSchema, reply.json).workflow_runs, etag: reply.headers.get('etag') };
    },
    async run(owner: string, name: string, id: string) {
      return parse(ghRunSchema, (await call('GET', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}`)).json);
    },
    async jobs(owner: string, name: string, id: string) {
      return parse(ghJobsSchema, (await call('GET', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}/jobs`, { query: { per_page: 100 } })).json).jobs;
    },
    async job(owner: string, name: string, jobId: number) {
      return parse(ghJobSchema, (await call('GET', `${repo(owner, name)}/actions/jobs/${encodeURIComponent(String(jobId))}`)).json);
    },
    async jobLog(owner: string, name: string, jobId: number): Promise<{ state: 'ready'; text: string; truncated: boolean } | { state: 'pending' } | { state: 'gone' }> {
      const url = `${base}${repo(owner, name)}/actions/jobs/${encodeURIComponent(String(jobId))}/logs`;
      let response: Response;
      try {
        response = await fetch(url, { method: 'GET', headers: authHeaders(), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
      } catch (error) {
        throw new GitHubError('delivery.error.unreachable', 0, describeError(error));
      }
      if (response.status === 404) return { state: 'pending' };
      if (response.status === 410) return { state: 'gone' };
      let body: Response = response;
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new GitHubError('delivery.error.upstream', response.status, 'GitHub sent no log address.');
        try {
          body = await fetch(location, { method: 'GET', headers: { 'User-Agent': 'wizmoni' }, signal: AbortSignal.timeout(60_000), cache: 'no-store' });
        } catch (error) {
          throw new GitHubError('delivery.error.unreachable', 0, describeError(error));
        }
        if (body.status === 404) return { state: 'pending' };
        if (!body.ok) throw new GitHubError('delivery.error.upstream', body.status, `The log download answered ${body.status}.`);
      } else if (!response.ok) {
        const raw = await response.text();
        throw new GitHubError(githubErrorKey(response.status, response.headers.get('x-ratelimit-remaining')), response.status, raw.slice(0, 200));
      }
      const tail = tailText(await body.text());
      return { state: 'ready', text: tail.text, truncated: tail.truncated };
    },
    async pending(owner: string, name: string, id: string) {
      return parse(ghPendingSchema, (await call('GET', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}/pending_deployments`)).json);
    },
    async reviewPending(owner: string, name: string, id: string, environmentIds: number[], state: 'approved' | 'rejected', comment: string) {
      await call('POST', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}/pending_deployments`, { body: { environment_ids: environmentIds, state, comment } });
    },
    async dispatch(owner: string, name: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<{ runId: string; url: string | null } | null> {
      const reply = await call('POST', `${repo(owner, name)}/actions/workflows/${encodeURIComponent(workflowFile(workflow))}/dispatches`, { body: { ref, inputs } });
      const details = ghDispatchSchema.safeParse(reply.json);
      return details.success ? { runId: String(details.data.workflow_run_id), url: details.data.html_url ?? null } : null;
    },
    async workflowRuns(owner: string, name: string, workflow: string, options: { event?: string; branch?: string; created?: string }) {
      const reply = await call('GET', `${repo(owner, name)}/actions/workflows/${encodeURIComponent(workflowFile(workflow))}/runs`, { query: { per_page: 10, event: options.event, branch: options.branch, created: options.created } });
      return parse(ghRunsSchema, reply.json).workflow_runs;
    },
    async environments(owner: string, name: string) {
      return parse(ghEnvironmentsSchema, (await call('GET', `${repo(owner, name)}/environments`, { query: { per_page: 100 } })).json).environments;
    },
    async environment(owner: string, name: string, environment: string) {
      return parse(ghEnvironmentSchema, (await call('GET', `${repo(owner, name)}/environments/${encodeURIComponent(environment)}`)).json);
    },
    async saveEnvironment(owner: string, name: string, environment: string, body: Record<string, unknown> | null) {
      await call('PUT', `${repo(owner, name)}/environments/${encodeURIComponent(environment)}`, body ? { body } : {});
    },
    async secrets(owner: string, name: string, environment: string | null) {
      const out: z.infer<typeof ghSecretListSchema>['secrets'] = [];
      for (let page = 1; page <= 10; page += 1) {
        const batch = parse(ghSecretListSchema, (await call('GET', `${valuesPath(owner, name, environment)}/secrets`, { query: { per_page: 100, page } })).json).secrets;
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    async secretKey(owner: string, name: string, environment: string | null) {
      return parse(ghPublicKeySchema, (await call('GET', `${valuesPath(owner, name, environment)}/secrets/public-key`)).json);
    },
    async putSecret(owner: string, name: string, environment: string | null, secret: string, sealed: string, keyId: string) {
      await call('PUT', `${valuesPath(owner, name, environment)}/secrets/${encodeURIComponent(secret)}`, { body: { encrypted_value: sealed, key_id: keyId } });
    },
    async deleteSecret(owner: string, name: string, environment: string | null, secret: string) {
      await call('DELETE', `${valuesPath(owner, name, environment)}/secrets/${encodeURIComponent(secret)}`);
    },
    async variables(owner: string, name: string, environment: string | null) {
      const out: z.infer<typeof ghVariableListSchema>['variables'] = [];
      for (let page = 1; page <= 40; page += 1) {
        const batch = parse(ghVariableListSchema, (await call('GET', `${valuesPath(owner, name, environment)}/variables`, { query: { per_page: 30, page } })).json).variables;
        out.push(...batch);
        if (batch.length < 30) break;
      }
      return out;
    },
    async putVariable(owner: string, name: string, environment: string | null, variable: string, value: string, exists: boolean) {
      const path = `${valuesPath(owner, name, environment)}/variables`;
      if (exists) await call('PATCH', `${path}/${encodeURIComponent(variable)}`, { body: { value } });
      else await call('POST', path, { body: { name: variable, value } });
    },
    async deleteVariable(owner: string, name: string, environment: string | null, variable: string) {
      await call('DELETE', `${valuesPath(owner, name, environment)}/variables/${encodeURIComponent(variable)}`);
    },
    async rerun(owner: string, name: string, id: string, failedOnly: boolean) {
      await call('POST', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}/${failedOnly ? 'rerun-failed-jobs' : 'rerun'}`);
    },
    async cancel(owner: string, name: string, id: string) {
      await call('POST', `${repo(owner, name)}/actions/runs/${encodeURIComponent(id)}/cancel`);
    },
    async pulls(owner: string, name: string, etag?: string | null) {
      const reply = await call('GET', `${repo(owner, name)}/pulls`, { etag, query: { state: 'open', sort: 'updated', direction: 'desc', per_page: 50 } });
      if (reply.status === 304) return { changed: false as const, pulls: [], etag: etag ?? null };
      return { changed: true as const, pulls: parse(z.array(ghPullSchema), reply.json), etag: reply.headers.get('etag') };
    },
    async pullsPage(owner: string, name: string, state: 'open' | 'closed' | 'all', page: number, perPage = 30) {
      return parse(z.array(ghPullSchema), (await call('GET', `${repo(owner, name)}/pulls`, { query: { state, sort: 'updated', direction: 'desc', per_page: perPage, page } })).json);
    },
    async pull(owner: string, name: string, number: number) {
      return parse(ghPullSchema, (await call('GET', `${repo(owner, name)}/pulls/${number}`)).json);
    },
    async pullFiles(owner: string, name: string, number: number) {
      const out: z.infer<typeof ghPullFileSchema>[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const batch = parse(z.array(ghPullFileSchema), (await call('GET', `${repo(owner, name)}/pulls/${number}/files`, { query: { per_page: 100, page } })).json);
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    async reviews(owner: string, name: string, number: number) {
      return parse(z.array(ghReviewSchema), (await call('GET', `${repo(owner, name)}/pulls/${number}/reviews`, { query: { per_page: 100 } })).json);
    },
    async issueComments(owner: string, name: string, number: number) {
      return parse(z.array(ghIssueCommentSchema), (await call('GET', `${repo(owner, name)}/issues/${number}/comments`, { query: { per_page: 100 } })).json);
    },
    async reviewComments(owner: string, name: string, number: number) {
      return parse(z.array(ghReviewCommentSchema), (await call('GET', `${repo(owner, name)}/pulls/${number}/comments`, { query: { per_page: 100 } })).json);
    },
    async checkRuns(owner: string, name: string, sha: string) {
      return parse(ghCheckRunsSchema, (await call('GET', `${repo(owner, name)}/commits/${encodeURIComponent(sha)}/check-runs`, { query: { per_page: 100 } })).json).check_runs;
    },
    async status(owner: string, name: string, sha: string) {
      return parse(ghStatusSchema, (await call('GET', `${repo(owner, name)}/commits/${encodeURIComponent(sha)}/status`)).json);
    },
    async comment(owner: string, name: string, number: number, body: string) {
      await call('POST', `${repo(owner, name)}/issues/${number}/comments`, { body: { body } });
    },
    async reviewCommentsAll(owner: string, name: string, number: number) {
      const out: z.infer<typeof ghReviewCommentSchema>[] = [];
      for (let page = 1; page <= 5; page += 1) {
        const batch = parse(z.array(ghReviewCommentSchema), (await call('GET', `${repo(owner, name)}/pulls/${number}/comments`, { query: { per_page: 100, page } })).json);
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    async createReviewComment(owner: string, name: string, number: number, input: { sha: string; path: string; line: number; side: ReviewSide; startLine: number | null; startSide: ReviewSide | null; body: string }) {
      const range = input.startLine && input.startLine !== input.line ? { start_line: input.startLine, start_side: input.startSide ?? input.side } : {};
      const reply = await call('POST', `${repo(owner, name)}/pulls/${number}/comments`, { body: { commit_id: input.sha, path: input.path, line: input.line, side: input.side, ...range, body: input.body } });
      return parse(ghReviewCommentSchema, reply.json);
    },
    async replyToReviewComment(owner: string, name: string, number: number, commentId: number, body: string) {
      const reply = await call('POST', `${repo(owner, name)}/pulls/${number}/comments/${encodeURIComponent(String(commentId))}/replies`, { body: { body } });
      return parse(ghReviewCommentSchema, reply.json);
    },
    async submitReview(owner: string, name: string, number: number, input: { sha: string; event: ReviewEvent; body: string; comments: LineComment[] }): Promise<{ id: number | null; url: string | null }> {
      const comments = input.comments.map((comment) => ({
        path: comment.path,
        line: comment.line,
        side: comment.side,
        ...(comment.startLine && comment.startLine !== comment.line ? { start_line: comment.startLine, start_side: comment.startSide ?? comment.side } : {}),
        body: comment.body,
      }));
      const reply = await call('POST', `${repo(owner, name)}/pulls/${number}/reviews`, { body: { commit_id: input.sha, event: input.event, body: input.body, ...(comments.length ? { comments } : {}) } });
      const review = z.object({ id: z.number(), html_url: z.string().nullable().optional() }).safeParse(reply.json);
      return review.success ? { id: review.data.id, url: review.data.html_url ?? null } : { id: null, url: null };
    },
    async reviewThreadStates(owner: string, name: string, number: number): Promise<GhThreadNode[]> {
      const nodes: GhThreadNode[] = [];
      let after: string | null = null;
      for (let page = 0; page < 5; page += 1) {
        const reply: unknown = await graphql(REVIEW_THREADS_QUERY, { owner, name, number, after });
        const threads = parse(ghThreadPageSchema, reply).data?.repository?.pullRequest?.reviewThreads;
        if (!threads) break;
        for (const node of threads.nodes) if (node) nodes.push(node);
        if (!threads.pageInfo.hasNextPage || !threads.pageInfo.endCursor) break;
        after = threads.pageInfo.endCursor;
      }
      return nodes;
    },
    async setThreadResolved(threadId: string, resolved: boolean): Promise<boolean> {
      const json = await graphql(resolved ? RESOLVE_THREAD_MUTATION : UNRESOLVE_THREAD_MUTATION, { threadId });
      const field = resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
      const parsed = z.object({ data: z.record(z.string(), z.object({ thread: z.object({ isResolved: z.boolean() }) }).nullable()) }).safeParse(json);
      const state = parsed.success ? parsed.data.data[field]?.thread.isResolved : undefined;
      return typeof state === 'boolean' ? state : resolved;
    },
    async searchCode(owner: string, name: string, text: string, perPage = 5): Promise<string[]> {
      const reply = await call('GET', '/search/code', { query: { q: `${text} repo:${owner}/${name}`, per_page: perPage } });
      return parse(ghCodeSearchSchema, reply.json).items.map((item) => item.path);
    },
    async review(owner: string, name: string, number: number, input: { sha: string; event: ReviewEvent; body: string; comments: InlineComment[] }) {
      await call('POST', `${repo(owner, name)}/pulls/${number}/reviews`, {
        body: { commit_id: input.sha, event: input.event, body: input.body, ...(input.comments.length ? { comments: input.comments.map((comment) => ({ path: comment.path, line: comment.line, side: 'RIGHT', body: comment.body })) } : {}) },
      });
    },
    async file(owner: string, name: string, path: string, ref?: string | null): Promise<{ sha: string; text: string; size: number } | null> {
      let reply: Reply;
      try {
        reply = await call('GET', `${repo(owner, name)}/contents/${contentPath(path)}`, { query: { ref: ref ?? undefined } });
      } catch (error) {
        if (error instanceof GitHubError && error.status === 404) return null;
        throw error;
      }
      const item = parse(ghContentSchema, reply.json);
      if (item.type !== 'file') throw new GitHubError('delivery.error.invalid', 200, `${path} is not a file.`);
      if (item.encoding !== 'base64' || typeof item.content !== 'string') throw new GitHubError('delivery.error.invalid', 200, `${path} is too large to read through the API.`);
      const bytes = Buffer.from(item.content, 'base64');
      if (bytes.includes(0)) throw new GitHubError('delivery.error.invalid', 200, `${path} is a binary file.`);
      return { sha: item.sha, text: bytes.toString('utf8'), size: item.size ?? bytes.length };
    },
    async securityAlerts(owner: string, name: string, kind: 'dependabot' | 'code-scanning' | 'secret-scanning'): Promise<unknown[]> {
      const reply = await call('GET', `${repo(owner, name)}/${kind}/alerts`, { query: { state: 'open', per_page: 100, ...(kind === 'secret-scanning' ? { hide_secret: 'true' } : {}) } });
      return Array.isArray(reply.json) ? reply.json : [];
    },
    async branchGuarded(owner: string, name: string, branch: string): Promise<boolean | null> {
      const { json } = await call('GET', `${repo(owner, name)}/branches/${encodeURIComponent(branch)}`);
      const guarded = (json as { protected?: unknown } | null)?.protected;
      return typeof guarded === 'boolean' ? guarded : null;
    },
    async directory(owner: string, name: string, path: string, ref?: string | null) {
      let reply: Reply;
      try {
        reply = await call('GET', `${repo(owner, name)}/contents/${contentPath(path)}`, { query: { ref: ref ?? undefined } });
      } catch (error) {
        if (error instanceof GitHubError && error.status === 404) return [];
        throw error;
      }
      return Array.isArray(reply.json) ? parse(z.array(ghContentSchema), reply.json) : [];
    },
    async putFile(owner: string, name: string, path: string, input: { message: string; text: string; sha?: string | null; branch: string }) {
      const reply = await call('PUT', `${repo(owner, name)}/contents/${contentPath(path)}`, {
        body: { message: input.message, content: Buffer.from(input.text, 'utf8').toString('base64'), branch: input.branch, ...(input.sha ? { sha: input.sha } : {}) },
      });
      return parse(z.object({ commit: z.object({ sha: z.string(), html_url: z.string().nullable().optional() }), content: z.object({ sha: z.string(), path: z.string() }).nullable().optional() }), reply.json);
    },
    async branchHead(owner: string, name: string, branch: string): Promise<string> {
      const reply = await call('GET', `${repo(owner, name)}/git/ref/heads/${contentPath(branch)}`);
      return parse(z.object({ object: z.object({ sha: z.string() }) }), reply.json).object.sha;
    },
    async createBranch(owner: string, name: string, branch: string, sha: string) {
      const reply = await call('POST', `${repo(owner, name)}/git/refs`, { body: { ref: `refs/heads/${branch}`, sha } });
      return parse(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) }), reply.json);
    },
    async moveBranch(owner: string, name: string, branch: string, sha: string) {
      const reply = await call('PATCH', `${repo(owner, name)}/git/refs/heads/${contentPath(branch)}`, { body: { sha, force: false } });
      return parse(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) }), reply.json);
    },
    async openPull(owner: string, name: string, input: { title: string; head: string; base: string; body: string; draft?: boolean }) {
      const reply = await call('POST', `${repo(owner, name)}/pulls`, { body: { title: input.title, head: input.head, base: input.base, body: input.body, draft: Boolean(input.draft) } });
      return parse(ghPullSchema, reply.json);
    },
    async compare(owner: string, name: string, base: string, head: string) {
      const reply = await call('GET', `${repo(owner, name)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, { query: { per_page: 1 } });
      return parse(ghCompareSchema, reply.json);
    },
    async compareDetail(owner: string, name: string, base: string, head: string) {
      const reply = await call('GET', `${repo(owner, name)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, { query: { per_page: 100 } });
      return parse(ghCompareDetailSchema, reply.json);
    },
    async gitCommit(owner: string, name: string, sha: string) {
      return parse(ghGitCommitSchema, (await call('GET', `${repo(owner, name)}/git/commits/${encodeURIComponent(sha)}`)).json);
    },
    async tree(owner: string, name: string, sha: string, recursive = false) {
      return parse(ghTreeSchema, (await call('GET', `${repo(owner, name)}/git/trees/${encodeURIComponent(sha)}`, { query: { recursive: recursive ? 1 : undefined } })).json);
    },
    async createTree(owner: string, name: string, baseTree: string, entries: { path: string; mode: string; type: 'blob' | 'commit'; sha?: string | null; content?: string }[]) {
      const reply = await call('POST', `${repo(owner, name)}/git/trees`, { body: { base_tree: baseTree, tree: entries } });
      return parse(z.object({ sha: z.string() }), reply.json);
    },
    async createCommit(owner: string, name: string, input: { message: string; tree: string; parents: string[] }) {
      const reply = await call('POST', `${repo(owner, name)}/git/commits`, { body: input });
      return parse(ghGitCommitSchema, reply.json);
    },
    async merge(owner: string, name: string, number: number, method: MergeMethod, sha: string) {
      const reply = await call('PUT', `${repo(owner, name)}/pulls/${number}/merge`, { body: { merge_method: method, sha } });
      return parse(z.object({ sha: z.string().nullable().optional(), merged: z.boolean(), message: z.string().nullable().optional() }), reply.json);
    },
    call,
    parse,
    graphql,
  };
}

export type GitHubClient = ReturnType<typeof gitHub>;

export function gitHubFailure(error: unknown): string {
  return error instanceof GitHubError ? error.key : describeError(error);
}

export function gitHubDetail(error: unknown): string | null {
  if (!(error instanceof GitHubError) || !error.message || error.message === error.key) return null;
  return error.key === 'delivery.error.invalid' || error.key === 'delivery.error.notMergeable' || error.key === 'delivery.error.conflict' || error.key === 'delivery.error.forbidden' ? error.message.slice(0, 300) : null;
}
