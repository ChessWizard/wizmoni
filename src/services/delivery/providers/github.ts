import type { Credential, PipelineRun } from '@prisma/client';
import { pickStarted, START_LOOKBACK_MS, dispatchSpec, workflowPathOf } from '@/core/delivery/dispatch';
import type { DispatchSpec } from '@/core/delivery/dispatch';
import type { GhJob } from '@/core/delivery/github';
import { runRecord, stamp } from '@/core/delivery/github';
import type { WorkflowJobSpec } from '@/core/delivery/graph';
import { matchJobs, workflowJobs } from '@/core/delivery/graph';
import type { LogStep } from '@/core/delivery/logs';
import { failureExcerpt, parseJobLog } from '@/core/delivery/logs';
import type { PipelineState } from '@/core/delivery/model';
import { HOST_TRAITS, isActive, orderBranches, pipelineState, signature } from '@/core/delivery/model';
import { decryptSecret } from '@/services/auth/crypto';
import { DeliveryError } from '../errors';
import type { GitHubClient } from '../github';
import { gitHub, gitHubDetail, gitHubFailure } from '../github';
import type { DeliveryProvider, FailureLogs, ProviderRepository, RepositoryOptions, StartSpec, Wait } from './types';

const KIND = HOST_TRAITS.github.credentialKind;
const FIND_ATTEMPTS = 5;
const FIND_EVERY_MS = 2_000;

export interface GitHubMeta {
  label?: string;
  login?: string | null;
  apiUrl?: string | null;
  scopes?: string | null;
  tokenKind?: string;
  expiresAt?: string | null;
}

export function metaOf(credential: Pick<Credential, 'meta'>): GitHubMeta {
  return (credential.meta ?? {}) as GitHubMeta;
}

export function clientOf(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>): GitHubClient {
  if (credential.kind !== KIND) throw new DeliveryError('delivery.error.connection');
  const token = decryptSecret(credential.secret);
  if (!token) throw new DeliveryError('delivery.error.secret');
  return gitHub(token, metaOf(credential).apiUrl ?? null);
}

function span(start: string | null | undefined, end: string | null | undefined): number | null {
  const from = stamp(start);
  const to = stamp(end);
  return from && to ? Math.max(0, to.getTime() - from.getTime()) : null;
}

export function stepsOf(job: GhJob): LogStep[] {
  return (job.steps ?? []).map((step) => ({
    number: step.number,
    name: step.name,
    state: pipelineState(step.status, step.conclusion ?? null),
    startedAt: stamp(step.started_at)?.getTime() ?? null,
    finishedAt: stamp(step.completed_at)?.getTime() ?? null,
  }));
}

const SPEC_CACHE = new Map<string, WorkflowJobSpec[] | null>();

async function workflowSpecs(client: GitHubClient, repositoryId: string, owner: string, name: string, path: string | null, sha: string | null): Promise<WorkflowJobSpec[] | null> {
  if (!path || !sha || !path.startsWith('.github/workflows/')) return null;
  const key = `${repositoryId}:${sha}:${path}`;
  if (SPEC_CACHE.has(key)) return SPEC_CACHE.get(key) ?? null;
  const file = await client.file(owner, name, path, sha).catch(() => undefined);
  if (file === undefined) return null;
  const specs = file ? workflowJobs(file.text) : null;
  if (SPEC_CACHE.size >= 200) SPEC_CACHE.delete(SPEC_CACHE.keys().next().value as string);
  SPEC_CACHE.set(key, specs);
  return specs;
}

async function resolvePath(client: GitHubClient, repository: ProviderRepository, workflow: string): Promise<string> {
  const direct = workflowPathOf(workflow);
  if (direct) return direct;
  const listed = await client.workflows(repository.owner, repository.name);
  const found = listed.find((item) => item.name === workflow || item.path === workflow);
  const path = found ? workflowPathOf(found.path) : null;
  if (!path) throw new DeliveryError('delivery.dispatch.error.workflow');
  return path;
}

async function readSpec(client: GitHubClient, repository: ProviderRepository, path: string, ref: string): Promise<DispatchSpec> {
  const file = await client.file(repository.owner, repository.name, path, ref);
  if (!file) throw new DeliveryError('delivery.dispatch.error.missing', `${path} @ ${ref}`);
  return dispatchSpec(file.text);
}

async function environmentNames(client: GitHubClient, repository: ProviderRepository, spec: DispatchSpec): Promise<string[] | null> {
  if (spec.state !== 'ok' || !spec.fields.some((field) => field.type === 'environment')) return null;
  return client
    .environments(repository.owner, repository.name)
    .then((list) => list.map((item) => item.name))
    .catch(() => null);
}

async function findStarted(client: GitHubClient, repository: ProviderRepository, path: string, ref: string, sentAt: number, wait: Wait): Promise<string | null> {
  const created = `>=${new Date(sentAt - START_LOOKBACK_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
  for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt += 1) {
    if (attempt) await wait(FIND_EVERY_MS);
    const runs = await client.workflowRuns(repository.owner, repository.name, path, { event: 'workflow_dispatch', branch: ref, created }).catch(() => []);
    const found = pickStarted(
      runs.map((run) => ({ externalId: String(run.id), createdAt: stamp(run.created_at)?.getTime() ?? null, event: run.event, branch: run.head_branch ?? null })),
      sentAt,
      ref,
    );
    if (found) return found.externalId;
  }
  return null;
}

function failure(error: unknown, detailed = false): DeliveryError {
  if (error instanceof DeliveryError) return error;
  return new DeliveryError(gitHubFailure(error), detailed ? gitHubDetail(error) : null);
}

export const gitHubProvider: DeliveryProvider = {
  kind: 'github',

  async listRuns(repository) {
    const listing = await clientOf(repository.credential).runs(repository.owner, repository.name, repository.etag);
    return { changed: listing.changed, etag: listing.etag ?? null, runs: listing.changed ? listing.runs.map(runRecord) : [] };
  },

  async waitingOn(repository, record) {
    const pending = await clientOf(repository.credential)
      .pending(repository.owner, repository.name, record.externalId)
      .catch(() => []);
    return pending.map((item) => item.environment.name ?? String(item.environment.id)).slice(0, 20);
  },

  async detail(repository, row: PipelineRun, state: PipelineState) {
    const client = clientOf(repository.credential);
    const live = isActive(state) ? await client.run(repository.owner, repository.name, row.externalId).catch(() => null) : null;
    const current = live?.status ? pipelineState(live.status, live.conclusion ?? null) : state;
    const [jobs, pending, specs] = await Promise.all([
      client.jobs(repository.owner, repository.name, row.externalId),
      current === 'waiting' ? client.pending(repository.owner, repository.name, row.externalId) : Promise.resolve([]),
      workflowSpecs(client, repository.id, repository.owner, repository.name, row.workflowPath, row.sha),
    ]);
    const keys = specs ? matchJobs(jobs.map((job) => job.name), specs) : new Map<string, string>();
    const needsOf = new Map((specs ?? []).map((spec) => [spec.key, spec.needs]));
    return {
      state: live?.status ? current : null,
      jobs: jobs.map((job) => ({
        id: job.id,
        name: job.name,
        key: keys.get(job.name) ?? null,
        needs: needsOf.get(keys.get(job.name) ?? '') ?? [],
        group: null,
        state: pipelineState(job.status, job.conclusion ?? null),
        startedAt: stamp(job.started_at)?.getTime() ?? null,
        finishedAt: stamp(job.completed_at)?.getTime() ?? null,
        durationMs: span(job.started_at, job.completed_at),
        url: job.html_url ?? null,
        runner: job.runner_name ?? null,
        steps: (job.steps ?? []).map((step) => ({ number: step.number, name: step.name, state: pipelineState(step.status, step.conclusion ?? null), startedAt: stamp(step.started_at)?.getTime() ?? null, durationMs: span(step.started_at, step.completed_at) })),
      })),
      pending: pending.map((item) => ({
        id: item.environment.id,
        name: item.environment.name ?? String(item.environment.id),
        canApprove: item.current_user_can_approve,
        reviewers: (item.reviewers ?? []).map((entry) => entry.reviewer?.login ?? entry.reviewer?.slug ?? entry.reviewer?.name ?? '').filter(Boolean),
        waitTimerMin: item.wait_timer ?? null,
      })),
    };
  },

  async jobLog(repository, row, jobId) {
    const client = clientOf(repository.credential);
    try {
      const job = await client.job(repository.owner, repository.name, jobId);
      if (job.run_id !== undefined && String(job.run_id) !== row.externalId) throw new DeliveryError('delivery.error.run');
      const state = pipelineState(job.status, job.conclusion ?? null);
      const started = job.status !== 'queued' && job.status !== 'waiting' && job.status !== 'pending';
      const reply = started ? await client.jobLog(repository.owner, repository.name, jobId) : ({ state: 'pending' } as const);
      return {
        name: job.name,
        state,
        url: job.html_url ?? null,
        available: reply.state,
        log: reply.state === 'ready' ? parseJobLog(reply.text, stepsOf(job)) : null,
        truncated: reply.state === 'ready' ? reply.truncated : false,
      };
    } catch (error) {
      throw failure(error);
    }
  },

  async failureLogs(repository, row, maxJobs) {
    const client = clientOf(repository.credential);
    let jobs: GhJob[];
    try {
      jobs = await client.jobs(repository.owner, repository.name, row.externalId);
    } catch (error) {
      throw new DeliveryError(gitHubFailure(error));
    }
    const failed = jobs.filter((job) => ['failure', 'cancelled'].includes(pipelineState(job.status, job.conclusion ?? null)));
    const chosen = (failed.length ? failed : jobs.filter((job) => job.status === 'completed')).slice(0, maxJobs);
    const out: FailureLogs = { jobs: [], unavailable: [] };
    for (const job of chosen) {
      try {
        const reply = await client.jobLog(repository.owner, repository.name, job.id);
        const steps = stepsOf(job);
        if (reply.state !== 'ready') {
          out.unavailable.push(job.name);
          continue;
        }
        out.jobs.push({ id: job.id, name: job.name, state: pipelineState(job.status, job.conclusion ?? null), excerpt: failureExcerpt(parseJobLog(reply.text, steps)), steps });
      } catch {
        out.unavailable.push(job.name);
      }
    }
    return out;
  },

  async options(repository): Promise<RepositoryOptions> {
    const client = clientOf(repository.credential);
    const [workflows, branches, tags] = await Promise.all([client.workflows(repository.owner, repository.name), client.branches(repository.owner, repository.name), client.tags(repository.owner, repository.name)]);
    return {
      workflows: workflows.map((workflow) => ({ name: workflow.name, path: workflow.path, active: workflow.state === 'active' })),
      branches: orderBranches(branches.map((branch) => branch.name), repository.defaultBranch),
      tags: tags.map((tag) => tag.name),
      defaultBranch: repository.defaultBranch,
    };
  },

  async startSpec(repository, workflow, wanted): Promise<StartSpec> {
    const client = clientOf(repository.credential);
    const ref = wanted ?? 'main';
    const path = await resolvePath(client, repository, workflow);
    const spec = await readSpec(client, repository, path, ref);
    const environments = await environmentNames(client, repository, spec);
    return { path, file: path.split('/').pop() ?? path, ref, spec, environments };
  },

  async start(repository, spec, ref, inputs, options) {
    const client = clientOf(repository.credential);
    const sentAt = options.now();
    const dispatched = await client.dispatch(repository.owner, repository.name, spec.path, ref, inputs);
    const externalId = dispatched?.runId ?? (await findStarted(client, repository, spec.path, ref, sentAt, options.wait));
    return { externalId, url: dispatched?.url ?? null };
  },

  async fetchRun(repository, externalId) {
    const live = await clientOf(repository.credential).run(repository.owner, repository.name, externalId);
    return live ? runRecord(live) : null;
  },

  async review(repository, row, ids, decision, comment, by) {
    const client = clientOf(repository.credential);
    let pending;
    try {
      pending = await client.pending(repository.owner, repository.name, row.externalId);
    } catch (error) {
      throw failure(error);
    }
    const chosen = pending.filter((item) => item.current_user_can_approve && (!ids.length || ids.includes(item.environment.id)));
    if (!chosen.length) throw new DeliveryError('delivery.error.cannotApprove');
    try {
      await client.reviewPending(repository.owner, repository.name, row.externalId, chosen.map((item) => item.environment.id), decision, signature(comment, by));
    } catch (error) {
      throw failure(error);
    }
    return chosen.map((item) => item.environment.name ?? String(item.environment.id));
  },

  async rerun(repository, row, failedOnly) {
    await clientOf(repository.credential).rerun(repository.owner, repository.name, row.externalId, failedOnly);
    return { reopened: true };
  },

  async cancel(repository, row) {
    await clientOf(repository.credential).cancel(repository.owner, repository.name, row.externalId);
  },

  async rollback(repository, target) {
    await clientOf(repository.credential).rerun(repository.owner, repository.name, target.row.externalId, false);
    return { reopened: true };
  },

  async configFile(repository, path, ref) {
    const file = await clientOf(repository.credential).file(repository.owner, repository.name, path, ref);
    return file ? { path, text: file.text } : null;
  },

  async compare(repository, from, to) {
    const compare = await clientOf(repository.credential).compare(repository.owner, repository.name, from, to);
    return (compare.files ?? []).map((file) => ({ filename: file.filename, status: file.status }));
  },

  async changes(repository, from, to) {
    const detail = await clientOf(repository.credential).compareDetail(repository.owner, repository.name, from, to);
    const commits = detail.commits.map((item) => ({ sha: item.sha, title: item.commit.message.split('\n')[0].slice(0, 200), author: item.author?.login ?? item.commit.author?.name ?? null }));
    const files = (detail.files ?? []).map((file) => ({ filename: file.filename, status: file.status, additions: file.additions ?? 0, deletions: file.deletions ?? 0, patch: file.patch ?? null }));
    const totalCommits = detail.total_commits ?? commits.length;
    return { commits, files, totalCommits, truncated: totalCommits > commits.length || files.length >= 300 };
  },

  failure(error, detailed = false) {
    return failure(error, detailed);
  },
};
