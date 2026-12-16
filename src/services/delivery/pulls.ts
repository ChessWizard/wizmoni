import type { Prisma } from '@prisma/client';
import type { GhPull, GhReviewComment } from '@/core/delivery/pulls';
import type { ChecksSummary, CheckItem, InlineComment, MergeBlocker, PullMergeInput, PullReviewInput, PullState, ReviewSummary } from '@/core/delivery/pulls';
import { affectedLinks, checkItems, checksSummary, commentable, mergeBlockers, pathMatches, pullState, reviewSummary } from '@/core/delivery/pulls';
import type { ImpactResult } from '@/core/delivery/impact';
import type { ReviewSubmitInput, ReviewThread, SingleCommentInput, ThreadComment, ThreadReplyInput, ThreadResolveInput, ThreadState } from '@/core/delivery/review';
import { placeComments, threadStatesOf, threadsOf } from '@/core/delivery/review';
import type { PipelineState } from '@/core/delivery/model';
import { linkBranch, pipelineState, signature } from '@/core/delivery/model';
import type { CheckStatus, WatchResult } from '@/core/delivery/regression';
import { stamp } from '@/core/delivery/github';
import { prisma } from '@/services/db/client';
import { gitHubDetail, gitHubFailure } from './github';
import { DeliveryError, clientOf, metaOf } from './repos';
import type { CodeReviewView } from './review';
import { codeReviewViews } from './review';

function fail(error: unknown): never {
  if (error instanceof DeliveryError) throw error;
  throw new DeliveryError(gitHubFailure(error), gitHubDetail(error));
}

const time = (value: string | null | undefined) => stamp(value)?.getTime() ?? null;

async function repositoryOf(projectId: string, repositoryId: string) {
  const repository = await prisma.codeRepository.findFirst({ where: { id: repositoryId, projectId }, include: { credential: true, links: { include: { resource: { select: { id: true, name: true, kind: true } } }, orderBy: { createdAt: 'asc' } } } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  return repository;
}

type Repository = Awaited<ReturnType<typeof repositoryOf>>;

function deploysOnMerge(repository: Repository, base: string) {
  return repository.links.filter((link) => linkBranch(link, repository.defaultBranch) === base);
}

export interface PullAnalysisView {
  id: string;
  at: number;
  by: string | null;
  model: string | null;
  status: string;
  risk: string | null;
  headSha: string | null;
  stale: boolean;
  impact: ImpactResult | null;
  error: string | null;
  effort: string | null;
  tries: number;
  shortened: boolean;
}

async function pullAnalyses(projectId: string, repositoryId: string, numbers: number[] | null, headSha: string | null, take: number, succeededOnly = false): Promise<Map<number, PullAnalysisView[]>> {
  const rows = await prisma.analysis.findMany({
    where: { projectId, kind: 'pull', input: { path: ['repositoryId'], equals: repositoryId }, ...(succeededOnly ? { status: 'SUCCEEDED' as const } : {}) },
    orderBy: { createdAt: 'desc' },
    take: numbers ? 200 : 60,
    select: { id: true, createdAt: true, createdById: true, model: true, status: true, actions: true, input: true, error: true },
  });
  const users = [...new Set(rows.map((row) => row.createdById).filter((id): id is string => Boolean(id)))];
  const names = new Map((users.length ? await prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, name: true } }) : []).map((user) => [user.id, user.name]));
  const out = new Map<number, PullAnalysisView[]>();
  for (const row of rows) {
    const input = (row.input ?? {}) as { number?: unknown; headSha?: unknown; effort?: unknown; share?: unknown; attempts?: unknown };
    const number = typeof input.number === 'number' ? input.number : null;
    if (number === null || (numbers && !numbers.includes(number))) continue;
    const list = out.get(number) ?? [];
    if (list.length >= take) continue;
    const impact = row.status === 'SUCCEEDED' && row.actions && typeof row.actions === 'object' ? (row.actions as unknown as ImpactResult) : null;
    const sha = typeof input.headSha === 'string' ? input.headSha : null;
    list.push({
      id: row.id,
      at: row.createdAt.getTime(),
      by: row.createdById ? names.get(row.createdById) ?? null : null,
      model: row.model,
      status: row.status,
      risk: impact?.risk ?? null,
      headSha: sha,
      stale: Boolean(headSha && sha && sha !== headSha),
      impact,
      error: row.error,
      effort: typeof input.effort === 'string' ? input.effort : null,
      tries: (Array.isArray(input.attempts) ? input.attempts.length : 0) + 1,
      shortened: typeof input.share === 'number' && input.share < 1,
    });
    out.set(number, list);
  }
  return out;
}

export interface PullListItem {
  repository: { id: string; fullName: string };
  number: number;
  title: string;
  author: string | null;
  state: PullState;
  head: string;
  headSha: string;
  base: string;
  url: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  closedAt: number | null;
  mergedAt: number | null;
  labels: string[];
  reviewers: string[];
  deploysTo: { id: string; name: string }[];
  analysis: { id: string; risk: string | null; stale: boolean; at: number } | null;
}

export const PULL_FILTERS = ['open', 'merged', 'closed', 'all'] as const;
export type PullFilter = (typeof PULL_FILTERS)[number];
export const PULL_PAGE_SIZE = 30;

type ListedRepository = Prisma.CodeRepositoryGetPayload<{ include: { credential: true; links: { include: { resource: { select: { id: true; name: true; kind: true } } } } } }>;

async function itemsOf(projectId: string, repository: ListedRepository, pulls: GhPull[]): Promise<PullListItem[]> {
  const analyses = pulls.length ? await pullAnalyses(projectId, repository.id, pulls.map((pull) => pull.number), null, 1, true) : new Map<number, PullAnalysisView[]>();
  return pulls.map((pull) => {
    const latest = analyses.get(pull.number)?.[0] ?? null;
    return {
      repository: { id: repository.id, fullName: `${repository.owner}/${repository.name}` },
      number: pull.number,
      title: pull.title,
      author: pull.user?.login ?? null,
      state: pullState(pull),
      head: pull.head.ref,
      headSha: pull.head.sha,
      base: pull.base.ref,
      url: pull.html_url ?? null,
      createdAt: time(pull.created_at),
      updatedAt: time(pull.updated_at),
      closedAt: time(pull.closed_at),
      mergedAt: time(pull.merged_at),
      labels: (pull.labels ?? []).map((label) => label.name).slice(0, 6),
      reviewers: (pull.requested_reviewers ?? []).map((reviewer) => reviewer.login),
      deploysTo: deploysOnMerge(repository, pull.base.ref).map((link) => ({ id: link.resource.id, name: link.resource.name })),
      analysis: latest ? { id: latest.id, risk: latest.risk, stale: latest.headSha !== null && latest.headSha !== pull.head.sha, at: latest.at } : null,
    };
  });
}

export async function listPulls(projectId: string, options: { repositoryId?: string | null; filter: PullFilter; page: number }): Promise<{ items: PullListItem[]; errors: { repository: string; error: string }[]; more: boolean }> {
  const page = Math.max(1, Math.min(50, Math.floor(options.page) || 1));
  if (options.filter === 'open' && page === 1) {
    const open = await openPulls(projectId, options.repositoryId ?? null);
    return { ...open, more: false };
  }
  const repositories = await prisma.codeRepository.findMany({
    where: { projectId, provider: 'github', ...(options.repositoryId ? { id: options.repositoryId } : {}) },
    include: { credential: true, links: { include: { resource: { select: { id: true, name: true, kind: true } } } } },
    orderBy: [{ owner: 'asc' }, { name: 'asc' }],
  });
  const state = options.filter === 'open' ? 'open' : options.filter === 'all' ? 'all' : 'closed';
  const results = await Promise.all(
    repositories.map(async (repository) => {
      try {
        const pulls = await clientOf(repository.credential).pullsPage(repository.owner, repository.name, state, page, PULL_PAGE_SIZE);
        return { repository, pulls, full: pulls.length >= PULL_PAGE_SIZE, error: null as string | null };
      } catch (error) {
        return { repository, pulls: [] as GhPull[], full: false, error: error instanceof DeliveryError ? error.key : gitHubFailure(error) };
      }
    }),
  );
  const items: PullListItem[] = [];
  for (const { repository, pulls } of results) {
    const kept = pulls.filter((pull) => (options.filter === 'merged' ? Boolean(pull.merged_at) : options.filter === 'closed' ? !pull.merged_at : true));
    items.push(...(await itemsOf(projectId, repository, kept)));
  }
  items.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return { items, more: results.some((result) => result.full), errors: results.filter((result) => result.error).map((result) => ({ repository: `${result.repository.owner}/${result.repository.name}`, error: result.error as string })) };
}

const listCache = new Map<string, { etag: string | null; pulls: GhPull[] }>();

export async function openPulls(projectId: string, repositoryId: string | null = null): Promise<{ items: PullListItem[]; errors: { repository: string; error: string }[] }> {
  const repositories = await prisma.codeRepository.findMany({
    where: { projectId, ...(repositoryId ? { id: repositoryId } : {}) },
    include: { credential: true, links: { include: { resource: { select: { id: true, name: true, kind: true } } } } },
    orderBy: [{ owner: 'asc' }, { name: 'asc' }],
  });
  const results = await Promise.all(
    repositories.map(async (repository) => {
      try {
        const client = clientOf(repository.credential);
        const cached = listCache.get(repository.id);
        const reply = await client.pulls(repository.owner, repository.name, cached?.etag ?? null);
        const pulls = reply.changed ? reply.pulls : (cached?.pulls ?? []);
        if (reply.changed) listCache.set(repository.id, { etag: reply.etag, pulls });
        return { repository, pulls, error: null as string | null };
      } catch (error) {
        return { repository, pulls: [] as GhPull[], error: error instanceof DeliveryError ? error.key : gitHubFailure(error) };
      }
    }),
  );
  const items: PullListItem[] = [];
  for (const { repository, pulls } of results) items.push(...(await itemsOf(projectId, repository, pulls)));
  items.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return { items, errors: results.filter((result) => result.error).map((result) => ({ repository: `${result.repository.owner}/${result.repository.name}`, error: result.error as string })) };
}

export interface PullThread extends ReviewThread {
  threadId: string | null;
  resolved: boolean;
  canResolve: boolean;
  canUnresolve: boolean;
}

function withStates(threads: readonly ReviewThread[], states: ReadonlyMap<number, ThreadState>): PullThread[] {
  return threads.map((thread) => {
    const state = states.get(thread.id);
    return { ...thread, threadId: state?.threadId ?? null, resolved: state?.resolved ?? false, canResolve: state?.canResolve ?? false, canUnresolve: state?.canUnresolve ?? false };
  });
}

export interface PullDetail {
  repository: { id: string; fullName: string; url: string | null; defaultBranch: string | null; actor: string | null };
  pull: {
    number: number;
    title: string;
    body: string | null;
    author: string | null;
    state: PullState;
    head: string;
    headSha: string;
    base: string;
    url: string | null;
    additions: number;
    deletions: number;
    changedFiles: number;
    commits: number;
    createdAt: number | null;
    updatedAt: number | null;
    mergedAt: number | null;
    mergeCommitSha: string | null;
    mergeable: boolean | null;
    mergeableState: string | null;
    labels: string[];
    reviewers: string[];
  };
  files: { filename: string; status: string; additions: number; deletions: number; patch: string | null; previous: string | null; servers: string[] }[];
  checks: CheckItem[];
  checksSummary: ChecksSummary;
  reviews: { id: number; author: string | null; state: string; body: string; at: number | null; url: string | null }[];
  reviewSummary: ReviewSummary;
  comments: { id: string; author: string | null; body: string; at: number | null; url: string | null; path: string | null; line: number | null }[];
  blockers: MergeBlocker[];
  links: { linkId: string; resourceId: string; name: string; kind: string; branch: string; workflow: string | null; environment: string | null; files: number; wholeRepository: boolean; deploysOnMerge: boolean }[];
  analyses: PullAnalysisView[];
  threads: PullThread[];
  codeReviews: CodeReviewView[];
  trail: { runs: { id: string; number: number; workflow: string; state: PipelineState; url: string | null; at: number | null }[]; deploys: { id: string; resourceId: string | null; resource: string | null; at: number; check: { status: CheckStatus; results: WatchResult[] } | null }[] } | null;
  partial: string[];
}

export async function pullDetail(projectId: string, repositoryId: string, number: number): Promise<PullDetail> {
  const repository = await repositoryOf(projectId, repositoryId);
  const client = clientOf(repository.credential);
  let pull: GhPull;
  try {
    pull = await client.pull(repository.owner, repository.name, number);
  } catch (error) {
    fail(error);
  }
  const partial: string[] = [];
  const soft = async <T>(label: string, work: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work;
    } catch {
      partial.push(label);
      return fallback;
    }
  };
  const [files, reviews, comments, inline, runs, status] = await Promise.all([
    soft('files', client.pullFiles(repository.owner, repository.name, number), []),
    soft('reviews', client.reviews(repository.owner, repository.name, number), []),
    soft('comments', client.issueComments(repository.owner, repository.name, number), []),
    soft('comments', client.reviewCommentsAll(repository.owner, repository.name, number), []),
    soft('checks', client.checkRuns(repository.owner, repository.name, pull.head.sha), []),
    soft('checks', client.status(repository.owner, repository.name, pull.head.sha), { state: 'pending', statuses: [] }),
  ]);
  const checks = checkItems(runs, status.statuses);
  const summary = checksSummary(checks);
  const reviewState = reviewSummary(reviews);
  const names = files.map((file) => file.filename);
  const explicit = repository.links.filter((link) => link.paths.length > 0);
  const onMerge = new Set(deploysOnMerge(repository, pull.base.ref).map((link) => link.id));
  const matched = new Map(affectedLinks(repository.links, names).map(({ link, files: hits }) => [link.id, hits.length]));
  const links = repository.links.map((link) => ({
    linkId: link.id,
    resourceId: link.resource.id,
    name: link.resource.name,
    kind: link.resource.kind,
    branch: linkBranch(link, repository.defaultBranch) ?? (link.tagPattern ? `tag ${link.tagPattern}` : ''),
    workflow: link.workflow,
    environment: link.environment,
    files: matched.get(link.id) ?? 0,
    wholeRepository: link.paths.length === 0,
    deploysOnMerge: onMerge.has(link.id),
  }));
  const state = pullState(pull);
  let trail: PullDetail['trail'] = null;
  if (state === 'merged' && pull.merge_commit_sha) {
    const rows = await prisma.pipelineRun.findMany({
      where: { repositoryId, sha: pull.merge_commit_sha },
      orderBy: { startedAt: 'asc' },
      include: { deploys: { include: { resource: { select: { name: true } }, check: { select: { status: true, results: true } } } } },
    });
    trail = {
      runs: rows.map((row) => ({ id: row.id, number: row.number, workflow: row.workflow, state: pipelineState(row.status, row.conclusion), url: row.url, at: row.startedAt?.getTime() ?? null })),
      deploys: rows.flatMap((row) => row.deploys.map((deploy) => ({ id: deploy.id, resourceId: deploy.resourceId, resource: deploy.resource?.name ?? null, at: deploy.at.getTime(), check: deploy.check ? { status: deploy.check.status as CheckStatus, results: deploy.check.results as unknown as WatchResult[] } : null }))),
    };
  }
  const threads = threadsOf(inline);
  const [analysisRows, states, codeReviews] = await Promise.all([
    pullAnalyses(projectId, repositoryId, [number], pull.head.sha, 5),
    threads.length ? client.reviewThreadStates(repository.owner, repository.name, number).then(threadStatesOf, () => new Map<number, ThreadState>()) : Promise.resolve(new Map<number, ThreadState>()),
    codeReviewViews(projectId, repositoryId, number, pull.head.sha, 5),
  ]);
  const analyses = analysisRows.get(number) ?? [];
  return {
    repository: { id: repository.id, fullName: `${repository.owner}/${repository.name}`, url: repository.url, defaultBranch: repository.defaultBranch, actor: metaOf(repository.credential).login ?? null },
    pull: {
      number: pull.number,
      title: pull.title,
      body: pull.body ?? null,
      author: pull.user?.login ?? null,
      state,
      head: pull.head.ref,
      headSha: pull.head.sha,
      base: pull.base.ref,
      url: pull.html_url ?? null,
      additions: pull.additions ?? files.reduce((sum, file) => sum + file.additions, 0),
      deletions: pull.deletions ?? files.reduce((sum, file) => sum + file.deletions, 0),
      changedFiles: pull.changed_files ?? files.length,
      commits: pull.commits ?? 0,
      createdAt: time(pull.created_at),
      updatedAt: time(pull.updated_at),
      mergedAt: time(pull.merged_at),
      mergeCommitSha: pull.merge_commit_sha ?? null,
      mergeable: pull.mergeable ?? null,
      mergeableState: pull.mergeable_state ?? null,
      labels: (pull.labels ?? []).map((label) => label.name),
      reviewers: (pull.requested_reviewers ?? []).map((reviewer) => reviewer.login),
    },
    files: files.map((file) => ({
      filename: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      patch: file.patch ?? null,
      previous: file.previous_filename ?? null,
      servers: explicit.filter((link) => pathMatches(link.paths, file.filename)).map((link) => link.resource.name),
    })),
    checks,
    checksSummary: summary,
    reviews: reviews
      .filter((review) => review.state !== 'PENDING')
      .map((review) => ({ id: review.id, author: review.user?.login ?? null, state: review.state, body: review.body ?? '', at: time(review.submitted_at), url: review.html_url ?? null })),
    reviewSummary: reviewState,
    comments: [
      ...comments.map((comment) => ({ id: `c${comment.id}`, author: comment.user?.login ?? null, body: comment.body ?? '', at: time(comment.created_at), url: comment.html_url ?? null, path: null, line: null })),
      ...inline.map((comment) => ({ id: `i${comment.id}`, author: comment.user?.login ?? null, body: comment.body ?? '', at: time(comment.created_at), url: comment.html_url ?? null, path: comment.path, line: comment.line ?? null })),
    ].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)),
    blockers: mergeBlockers(pull, summary, reviewState),
    links,
    analyses,
    threads: withStates(threads, states),
    codeReviews,
    trail,
    partial: [...new Set(partial)],
  };
}

function threadOf(comment: GhReviewComment): PullThread {
  return withStates(threadsOf([comment]), new Map())[0];
}

export async function commentOnLine(projectId: string, input: SingleCommentInput, by: string): Promise<{ repository: string; thread: PullThread }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  const client = clientOf(repository.credential);
  try {
    const files = await client.pullFiles(repository.owner, repository.name, input.number);
    const placed = placeComments([input.comment], files).kept[0];
    if (!placed) throw new DeliveryError('delivery.pull.error.offDiff');
    const created = await client.createReviewComment(repository.owner, repository.name, input.number, {
      sha: input.sha,
      path: placed.path,
      line: placed.line,
      side: placed.side,
      startLine: placed.startLine,
      startSide: placed.startSide,
      body: signature(placed.body, by),
    });
    return { repository: `${repository.owner}/${repository.name}`, thread: threadOf(created) };
  } catch (error) {
    fail(error);
  }
}

export async function replyOnThread(projectId: string, input: ThreadReplyInput, by: string): Promise<{ repository: string; comment: ThreadComment }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  try {
    const created = await clientOf(repository.credential).replyToReviewComment(repository.owner, repository.name, input.number, input.commentId, signature(input.body, by));
    return { repository: `${repository.owner}/${repository.name}`, comment: threadOf(created).comments[0] };
  } catch (error) {
    fail(error);
  }
}

export async function resolveThread(projectId: string, input: ThreadResolveInput): Promise<{ repository: string; resolved: boolean }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  const client = clientOf(repository.credential);
  try {
    const states = threadStatesOf(await client.reviewThreadStates(repository.owner, repository.name, input.number));
    const state = [...states.values()].find((item) => item.threadId === input.threadId);
    if (!state) throw new DeliveryError('delivery.error.notFound');
    if (input.resolved ? !state.canResolve && !state.resolved : !state.canUnresolve && state.resolved) throw new DeliveryError('delivery.error.forbidden');
    const resolved = state.resolved === input.resolved ? state.resolved : await client.setThreadResolved(input.threadId, input.resolved);
    return { repository: `${repository.owner}/${repository.name}`, resolved };
  } catch (error) {
    fail(error);
  }
}

export async function submitPullReview(projectId: string, input: ReviewSubmitInput, by: string): Promise<{ repository: string; comments: number; dropped: number; url: string | null }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  const client = clientOf(repository.credential);
  try {
    let kept: ReviewSubmitInput['comments'] = [];
    let dropped = 0;
    if (input.comments.length) {
      const files = await client.pullFiles(repository.owner, repository.name, input.number);
      ({ kept, dropped } = placeComments(input.comments, files));
      if (!kept.length && !input.body && input.event === 'COMMENT') throw new DeliveryError('delivery.pull.error.offDiff');
    }
    const sent = await client.submitReview(repository.owner, repository.name, input.number, { sha: input.sha, event: input.event, body: signature(input.body, input.drafted ? `${by} · drafted with Claude` : by), comments: kept });
    return { repository: `${repository.owner}/${repository.name}`, comments: kept.length, dropped, url: sent.url };
  } catch (error) {
    fail(error);
  }
}

export async function commentOnPull(projectId: string, input: { repositoryId: string; number: number; body: string }, by: string): Promise<{ repository: string }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  try {
    await clientOf(repository.credential).comment(repository.owner, repository.name, input.number, signature(input.body, by));
  } catch (error) {
    fail(error);
  }
  return { repository: `${repository.owner}/${repository.name}` };
}

export async function reviewPull(projectId: string, input: PullReviewInput, by: string): Promise<{ repository: string; dropped: number; comments: number }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  const client = clientOf(repository.credential);
  let kept: InlineComment[] = [];
  let dropped = 0;
  try {
    if (input.comments.length) {
      const files = await client.pullFiles(repository.owner, repository.name, input.number);
      ({ kept, dropped } = commentable(input.comments, files));
    }
    await client.review(repository.owner, repository.name, input.number, { sha: input.sha, event: input.event, body: signature(input.body, input.drafted ? `${by} · drafted with Claude` : by), comments: kept });
  } catch (error) {
    fail(error);
  }
  return { repository: `${repository.owner}/${repository.name}`, dropped, comments: kept.length };
}

export async function mergePull(projectId: string, input: PullMergeInput): Promise<{ repository: string; sha: string | null }> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  let result: { merged: boolean; sha?: string | null; message?: string | null };
  try {
    result = await clientOf(repository.credential).merge(repository.owner, repository.name, input.number, input.method, input.sha);
  } catch (error) {
    fail(error);
  }
  if (!result.merged) throw new DeliveryError('delivery.error.notMergeable', result.message ?? null);
  listCache.delete(repository.id);
  await prisma.codeRepository.update({ where: { id: repository.id }, data: { syncedAt: new Date(0), etag: null } });
  return { repository: `${repository.owner}/${repository.name}`, sha: result.sha ?? null };
}
