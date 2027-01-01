import type { Credential, PipelineRun } from '@prisma/client';
import type { RunRecord } from '@/core/delivery/github';
import { stamp } from '@/core/delivery/github';
import type { LogStep } from '@/core/delivery/logs';
import { failureExcerpt, tailText } from '@/core/delivery/logs';
import type { PipelineState } from '@/core/delivery/model';
import { BRANCH_PAGES, BRANCH_PAGE_SIZE, isActive, orderBranches, pipelineState, signature } from '@/core/delivery/model';
import type { CiSpec, GitLabFieldKind, GitLabMeta, GlDeployment, GlJob, GlPipeline, GlProject, GlToken, GlUser } from '@/core/delivery/providers/gitlab';
import { ciConfigPath, gitlabBase, gitlabCiSpec, gitlabJobs, gitlabPending, gitlabRunRecord, gitlabStartBody, gitlabStartSpec, gitlabState, gitlabTrace } from '@/core/delivery/providers/gitlab';
import { decryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { DeliveryError } from '../errors';
import { RemoteError, pool, remoteFailure, remoteJson, remoteText } from './http';
import type { RemoteTransport } from './http';
import type { DeliveryProvider, DeployFact, FailureLogs, ProviderRepository, StartSpec } from './types';

export const GITLAB_KIND = 'gitlab';

export interface GitLabConnectionMeta {
  label?: string;
  baseUrl?: string | null;
  login?: string | null;
  scopes?: string | null;
  expiresAt?: string | null;
}

export function gitlabMetaOf(credential: Pick<Credential, 'meta'>): GitLabConnectionMeta {
  return (credential.meta ?? {}) as GitLabConnectionMeta;
}

export function gitlabTransport(token: string, baseUrl: string | null | undefined): RemoteTransport {
  return { base: `${gitlabBase(baseUrl)}/api/v4`, headers: { 'PRIVATE-TOKEN': token, 'User-Agent': 'wizmoni' } };
}

export function transportOf(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>): RemoteTransport {
  if (credential.kind !== GITLAB_KIND) throw new DeliveryError('delivery.error.connection');
  const token = decryptSecret(credential.secret);
  if (!token) throw new DeliveryError('delivery.error.secret');
  return gitlabTransport(token, gitlabMetaOf(credential).baseUrl);
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

export async function verifyGitLab(token: string, baseUrl: string): Promise<GitLabConnectionMeta> {
  const transport = gitlabTransport(token, baseUrl);
  try {
    const user = await remoteJson<GlUser>(transport, '/user');
    const self = await remoteJson<GlToken>(transport, '/personal_access_tokens/self').catch(() => null);
    const login = user?.username ?? null;
    return {
      label: `${login ?? 'token'} · ${hostOf(baseUrl)}`,
      baseUrl,
      login,
      scopes: self?.scopes?.length ? self.scopes.join(', ') : null,
      expiresAt: self?.expires_at ? (stamp(`${self.expires_at}T00:00:00Z`)?.toISOString() ?? null) : null,
    };
  } catch (error) {
    throw remoteFailure('gitlab', error);
  }
}

export function gitlabHost(meta: GitLabConnectionMeta): string {
  return hostOf(gitlabBase(meta.baseUrl));
}

export async function gitlabProjects(credential: Credential, query: string): Promise<GlProject[]> {
  const transport = transportOf(credential);
  try {
    return (await remoteJson<GlProject[]>(transport, '/projects', { query: { membership: true, per_page: 100, order_by: 'last_activity_at', search: query.trim() || null } })) ?? [];
  } catch (error) {
    throw remoteFailure('gitlab', error);
  }
}

export async function gitlabProject(credential: Credential, path: string): Promise<GlProject> {
  const transport = transportOf(credential);
  try {
    return await remoteJson<GlProject>(transport, `/projects/${encodeURIComponent(path)}`);
  } catch (error) {
    if (error instanceof RemoteError && error.status === 404) throw new DeliveryError('delivery.error.repoNotFound');
    throw remoteFailure('gitlab', error);
  }
}

export function projectPath(repository: Pick<ProviderRepository, 'externalId' | 'owner' | 'name'>): string {
  return `/projects/${encodeURIComponent(repository.externalId ?? `${repository.owner}/${repository.name}`)}`;
}

function repoMeta(repository: ProviderRepository): GitLabMeta {
  return (repository.meta ?? {}) as GitLabMeta;
}

const CI_CACHE = new Map<string, CiSpec | null>();

async function gitlabNames(transport: RemoteTransport, repository: ProviderRepository, kind: 'branches' | 'tags'): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; page <= BRANCH_PAGES; page += 1) {
    const batch = (await remoteJson<{ name: string }[]>(transport, `${projectPath(repository)}/repository/${kind}`, { query: { per_page: BRANCH_PAGE_SIZE, page, ...(kind === 'tags' ? { order_by: 'updated' } : {}) } })) ?? [];
    out.push(...batch.map((branch) => branch.name));
    if (batch.length < BRANCH_PAGE_SIZE) break;
  }
  return out;
}

async function ciSpecAt(transport: RemoteTransport, repository: ProviderRepository, path: string, sha: string | null): Promise<CiSpec | null> {
  if (!sha) return null;
  const key = `${repository.id}:${sha}:${path}`;
  if (CI_CACHE.has(key)) return CI_CACHE.get(key) ?? null;
  const file = await rawFile(transport, repository, path, sha).catch(() => undefined);
  if (file === undefined) return null;
  const spec = file === null ? null : gitlabCiSpec(file);
  if (CI_CACHE.size >= 200) CI_CACHE.delete(CI_CACHE.keys().next().value as string);
  CI_CACHE.set(key, spec);
  return spec;
}

async function rawFile(transport: RemoteTransport, repository: ProviderRepository, path: string, ref: string): Promise<string | null> {
  try {
    const reply = await remoteText(transport, `${projectPath(repository)}/repository/files/${encodeURIComponent(path)}/raw`, { query: { ref } });
    return reply.text;
  } catch (error) {
    if (error instanceof RemoteError && error.status === 404) return null;
    throw error;
  }
}

export async function gitlabFile(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>, repository: ProviderRepository, path: string): Promise<string | null> {
  return rawFile(transportOf(credential), repository, path, repository.defaultBranch ?? 'HEAD');
}

export async function gitlabBranchGuarded(credential: Pick<Credential, 'kind' | 'secret' | 'meta'>, repository: ProviderRepository, branch: string): Promise<boolean | null> {
  const reply = await remoteJson<{ protected?: boolean }>(transportOf(credential), `${projectPath(repository)}/repository/branches/${encodeURIComponent(branch)}`);
  return typeof reply?.protected === 'boolean' ? reply.protected : null;
}

async function pipelineJobs(transport: RemoteTransport, repository: ProviderRepository, pipelineId: string): Promise<GlJob[]> {
  return (await remoteJson<GlJob[]>(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(pipelineId)}/jobs`, { query: { per_page: 100 } })) ?? [];
}

function storedRecord(row: PipelineRun): RunRecord {
  return {
    externalId: row.externalId,
    number: row.number,
    attempt: row.attempt,
    workflow: row.workflow,
    workflowPath: row.workflowPath,
    title: row.title,
    event: row.event,
    branch: row.branch,
    sha: row.sha,
    actor: row.actor,
    status: row.status,
    conclusion: row.conclusion,
    url: row.url,
    pullNumbers: row.pullNumbers,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function nextAttempt(row: PipelineRun | undefined, state: PipelineState): number {
  if (!row) return 1;
  const before = pipelineState(row.status, row.conclusion);
  return !isActive(before) && isActive(state) ? row.attempt + 1 : row.attempt;
}

function jobSteps(job: GlJob): LogStep[] {
  return [{ number: 1, name: job.name, state: gitlabState(job.status), startedAt: stamp(job.started_at)?.getTime() ?? null, finishedAt: stamp(job.finished_at)?.getTime() ?? null }];
}

function jobStarted(status: string): boolean {
  return !['created', 'pending', 'preparing', 'waiting_for_resource', 'waiting_for_callback', 'manual', 'scheduled', 'skipped'].includes(status);
}

export const gitLabProvider: DeliveryProvider = {
  kind: 'gitlab',

  async listRuns(repository) {
    const transport = transportOf(repository.credential);
    const path = ciConfigPath(repoMeta(repository));
    const items = (await remoteJson<GlPipeline[]>(transport, `${projectPath(repository)}/pipelines`, { query: { per_page: 30, order_by: 'updated_at', sort: 'desc' } })) ?? [];
    const rows = await prisma.pipelineRun.findMany({ where: { repositoryId: repository.id, externalId: { in: items.map((item) => String(item.id)) } } });
    const known = new Map(rows.map((row) => [row.externalId, row]));
    const runs = await pool(items, 4, async (item) => {
      const row = known.get(String(item.id));
      const state = gitlabState(item.status);
      const stale = !row || pipelineState(row.status, row.conclusion) !== state || (!row.startedAt && state !== 'queued');
      if (!stale) return storedRecord(row);
      const full = await remoteJson<GlPipeline>(transport, `${projectPath(repository)}/pipelines/${item.id}`).catch(() => item);
      return gitlabRunRecord({ ...item, ...full }, path, nextAttempt(row, gitlabState(full.status ?? item.status)));
    });
    return { changed: true, etag: null, runs };
  },

  async waitingOn(repository, record) {
    const transport = transportOf(repository.credential);
    const jobs = await remoteJson<GlJob[]>(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(record.externalId)}/jobs`, { query: { 'scope[]': 'manual', per_page: 100 } }).catch(() => []);
    return (jobs ?? []).map((job) => job.name).slice(0, 20);
  },

  async deployments(repository, environments, since): Promise<DeployFact[]> {
    const transport = transportOf(repository.credential);
    const facts: DeployFact[] = [];
    for (const environment of environments) {
      const list =
        (await remoteJson<GlDeployment[]>(transport, `${projectPath(repository)}/deployments`, {
          query: { environment, status: 'success', order_by: 'finished_at', sort: 'desc', finished_after: since.toISOString(), per_page: 20 },
        })) ?? [];
      for (const deployment of list) {
        const job = deployment.deployable ?? null;
        const at = stamp(job?.finished_at) ?? stamp(deployment.updated_at) ?? stamp(deployment.created_at);
        if (!at || !job) continue;
        facts.push({
          externalRef: `gitlab:deployment:${deployment.id}:${job.id}`,
          runExternalId: job.pipeline?.id ? String(job.pipeline.id) : null,
          environment,
          at,
          sha: deployment.sha ?? job.pipeline?.sha ?? null,
          ref: deployment.ref ?? job.pipeline?.ref ?? null,
          author: deployment.user?.username ?? null,
          url: job.pipeline?.web_url ?? null,
          description: [environment, job.name].filter(Boolean).join(' · '),
        });
      }
    }
    return facts;
  },

  async detail(repository, row, state) {
    const transport = transportOf(repository.credential);
    const live = isActive(state) ? await remoteJson<GlPipeline>(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(row.externalId)}`).catch(() => null) : null;
    const current = live?.status ? gitlabState(live.status) : state;
    const [jobs, spec] = await Promise.all([pipelineJobs(transport, repository, row.externalId), ciSpecAt(transport, repository, row.workflowPath ?? ciConfigPath(repoMeta(repository)), row.sha)]);
    return { state: live?.status ? current : null, jobs: gitlabJobs(jobs, spec), pending: current === 'waiting' ? gitlabPending(jobs) : [] };
  },

  async jobLog(repository, row, jobId) {
    const transport = transportOf(repository.credential);
    const job = await remoteJson<GlJob>(transport, `${projectPath(repository)}/jobs/${jobId}`);
    if (job.pipeline?.id !== undefined && String(job.pipeline.id) !== row.externalId) throw new DeliveryError('delivery.error.run');
    const state = gitlabState(job.status);
    if (!jobStarted(job.status)) return { name: job.name, state, url: job.web_url ?? null, available: 'pending', log: null, truncated: false };
    let text: string;
    try {
      text = (await remoteText(transport, `${projectPath(repository)}/jobs/${jobId}/trace`, { timeoutMs: 60_000 })).text;
    } catch (error) {
      if (error instanceof RemoteError && error.status === 404) return { name: job.name, state, url: job.web_url ?? null, available: 'gone', log: null, truncated: false };
      throw error;
    }
    const tail = tailText(text);
    return { name: job.name, state, url: job.web_url ?? null, available: 'ready', log: gitlabTrace(tail.text), truncated: tail.truncated };
  },

  async failureLogs(repository, row, maxJobs) {
    const transport = transportOf(repository.credential);
    const jobs = await pipelineJobs(transport, repository, row.externalId);
    const failed = jobs.filter((job) => ['failure', 'cancelled'].includes(gitlabState(job.status)));
    const chosen = (failed.length ? failed : jobs.filter((job) => job.status === 'success')).slice(0, maxJobs);
    const out: FailureLogs = { jobs: [], unavailable: [] };
    for (const job of chosen) {
      try {
        const text = (await remoteText(transport, `${projectPath(repository)}/jobs/${job.id}/trace`, { timeoutMs: 60_000 })).text;
        const parsed = gitlabTrace(tailText(text).text);
        out.jobs.push({ id: job.id, name: job.name, state: gitlabState(job.status), excerpt: failureExcerpt(parsed), steps: jobSteps(job) });
      } catch {
        out.unavailable.push(job.name);
      }
    }
    return out;
  },

  async options(repository) {
    const transport = transportOf(repository.credential);
    const [project, branches, tags] = await Promise.all([
      remoteJson<GlProject>(transport, projectPath(repository)).catch(() => null),
      gitlabNames(transport, repository, 'branches'),
      gitlabNames(transport, repository, 'tags'),
    ]);
    const meta = { ...repoMeta(repository), ...(project ? { ciConfigPath: project.ci_config_path || null } : {}) };
    if (project) await prisma.codeRepository.update({ where: { id: repository.id }, data: { meta: { ...meta }, defaultBranch: project.default_branch ?? repository.defaultBranch } }).catch(() => undefined);
    const path = ciConfigPath(meta);
    return {
      workflows: [{ name: path, path, active: true }],
      branches: orderBranches(branches, project?.default_branch ?? repository.defaultBranch),
      tags,
      defaultBranch: project?.default_branch ?? repository.defaultBranch,
    };
  },

  async startSpec(repository, _workflow, wanted): Promise<StartSpec> {
    const transport = transportOf(repository.credential);
    const ref = wanted ?? 'main';
    const path = ciConfigPath(repoMeta(repository));
    const text = await rawFile(transport, repository, path, ref);
    if (text === null) throw new DeliveryError('delivery.dispatch.error.missing', `${path} @ ${ref}`);
    const parsed = gitlabStartSpec(text);
    return {
      path,
      file: path.split('/').pop() ?? path,
      ref,
      spec: parsed ? { state: 'ok', fields: parsed.fields } : { state: 'invalid' },
      environments: null,
      kinds: parsed?.kinds ?? {},
    };
  },

  async start(repository, spec, ref, inputs) {
    const transport = transportOf(repository.credential);
    const pipeline = await remoteJson<GlPipeline>(transport, `${projectPath(repository)}/pipeline`, { method: 'POST', body: gitlabStartBody(ref, inputs, (spec.kinds ?? {}) as Record<string, GitLabFieldKind>) });
    return { externalId: pipeline?.id ? String(pipeline.id) : null, url: pipeline?.web_url ?? null };
  },

  async fetchRun(repository, externalId) {
    const transport = transportOf(repository.credential);
    const pipeline = await remoteJson<GlPipeline>(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(externalId)}`);
    return pipeline ? gitlabRunRecord(pipeline, ciConfigPath(repoMeta(repository))) : null;
  },

  async review(repository, row, ids, decision, comment, by) {
    const transport = transportOf(repository.credential);
    const jobs = await pipelineJobs(transport, repository, row.externalId);
    const chosen = jobs.filter((job) => job.status === 'manual' && (!ids.length || ids.includes(job.id)));
    if (!chosen.length) throw new DeliveryError('delivery.error.cannotApprove');
    const blocked = (await remoteJson<GlDeployment[]>(transport, `${projectPath(repository)}/deployments`, { query: { status: 'blocked', order_by: 'updated_at', sort: 'desc', per_page: 100 } }).catch(() => [])) ?? [];
    const gates = new Map(blocked.filter((item) => item.deployable?.id).map((item) => [item.deployable!.id, item.id]));
    if (decision === 'rejected' && chosen.some((job) => !gates.has(job.id))) throw new DeliveryError('delivery.provider.gitlab.error.reject');
    for (const job of chosen) {
      const gate = gates.get(job.id);
      if (gate !== undefined) {
        await remoteJson(transport, `${projectPath(repository)}/deployments/${gate}/approval`, { method: 'POST', body: { status: decision, comment: signature(comment, by) } });
        if (decision === 'rejected') continue;
      }
      await remoteJson(transport, `${projectPath(repository)}/jobs/${job.id}/play`, { method: 'POST' }).catch((error: unknown) => {
        if (gate !== undefined && error instanceof RemoteError && (error.status === 400 || error.status === 403)) return null;
        throw error;
      });
    }
    return chosen.map((job) => job.name);
  },

  async rerun(repository, row, failedOnly) {
    const transport = transportOf(repository.credential);
    if (failedOnly) {
      await remoteJson(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(row.externalId)}/retry`, { method: 'POST' });
      return { reopened: true };
    }
    if (!row.branch) throw new DeliveryError('delivery.provider.gitlab.error.ref');
    const pipeline = await remoteJson<GlPipeline>(transport, `${projectPath(repository)}/pipeline`, { method: 'POST', body: { ref: row.branch } });
    return { reopened: false, externalId: pipeline?.id ? String(pipeline.id) : null };
  },

  async cancel(repository, row) {
    const transport = transportOf(repository.credential);
    await remoteJson(transport, `${projectPath(repository)}/pipelines/${encodeURIComponent(row.externalId)}/cancel`, { method: 'POST' });
  },

  async rollback(repository, target) {
    const transport = transportOf(repository.credential);
    const jobId = /^gitlab:deployment:\d+:(\d+)$/.exec(target.externalRef ?? '')?.[1];
    if (!jobId) throw new DeliveryError('delivery.provider.gitlab.error.rollback');
    await remoteJson(transport, `${projectPath(repository)}/jobs/${jobId}/retry`, { method: 'POST' });
    return { reopened: true };
  },

  async configFile(repository, path, ref) {
    const transport = transportOf(repository.credential);
    const text = await rawFile(transport, repository, path, ref ?? repository.defaultBranch ?? 'main');
    return text === null ? null : { path, text };
  },

  async compare(repository, from, to) {
    const transport = transportOf(repository.credential);
    const reply = await remoteJson<{ diffs?: { new_path: string; new_file?: boolean; deleted_file?: boolean; renamed_file?: boolean }[] }>(transport, `${projectPath(repository)}/repository/compare`, { query: { from, to } });
    return (reply?.diffs ?? []).map((diff) => ({ filename: diff.new_path, status: diff.new_file ? 'added' : diff.deleted_file ? 'removed' : diff.renamed_file ? 'renamed' : 'modified' }));
  },

  async changes(repository, from, to) {
    const transport = transportOf(repository.credential);
    const reply = await remoteJson<{ commits?: { id: string; title?: string; message?: string; author_name?: string | null }[]; diffs?: { new_path: string; diff?: string; new_file?: boolean; deleted_file?: boolean; renamed_file?: boolean }[] }>(transport, `${projectPath(repository)}/repository/compare`, { query: { from, to } });
    if (!reply) return null;
    const commits = (reply.commits ?? []).map((commit) => ({ sha: commit.id, title: (commit.title ?? commit.message ?? '').split('\n')[0].slice(0, 200), author: commit.author_name ?? null }));
    const files = (reply.diffs ?? []).map((diff) => {
      const lines = (diff.diff ?? '').split('\n');
      return {
        filename: diff.new_path,
        status: diff.new_file ? 'added' : diff.deleted_file ? 'removed' : diff.renamed_file ? 'renamed' : 'modified',
        additions: lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
        deletions: lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
        patch: diff.diff || null,
      };
    });
    return { commits, files, totalCommits: commits.length, truncated: false };
  },

  failure(error) {
    return remoteFailure('gitlab', error);
  },
};
