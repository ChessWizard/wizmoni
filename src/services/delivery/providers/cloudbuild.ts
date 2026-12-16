import type { Credential, PipelineRun } from '@prisma/client';
import { failureExcerpt } from '@/core/delivery/logs';
import { isActive, signature } from '@/core/delivery/model';
import type { ProviderJob } from '@/core/delivery/providers/common';
import type { CbBuild, CbLogEntry, CbOperation, CbTrigger } from '@/core/delivery/providers/cloudbuild';
import { cloudBuildFields, cloudBuildJobs, cloudBuildLog, cloudBuildPending, cloudBuildRunRecord, cloudBuildSource, cloudBuildState, triggerRef, triggerRefKind } from '@/core/delivery/providers/cloudbuild';
import { prisma } from '@/services/db/client';
import { gcpFetch } from '@/services/gcp/auth';
import { DeliveryError } from '../errors';
import { remoteFailure, statusOf } from './http';
import type { DeliveryProvider, FailureLogs, ProviderRepository, StartSpec } from './types';

export const CLOUDBUILD_KIND = 'cloudbuild';
export const CLOUDBUILD_API = 'https://cloudbuild.googleapis.com/v1';
const LOGGING_API = 'https://logging.googleapis.com/v2/entries:list';
const TRIGGER_TTL_MS = 5 * 60_000;

export interface CloudBuildConnectionMeta {
  label?: string;
  gcpCredentialId?: string | null;
  gcpName?: string | null;
  project?: string | null;
}

export function cloudBuildMetaOf(credential: Pick<Credential, 'meta'>): CloudBuildConnectionMeta {
  return (credential.meta ?? {}) as CloudBuildConnectionMeta;
}

function gcpOf(credential: Pick<Credential, 'kind' | 'meta'>): string {
  if (credential.kind !== CLOUDBUILD_KIND) throw new DeliveryError('delivery.error.connection');
  const id = cloudBuildMetaOf(credential).gcpCredentialId;
  if (!id) throw new DeliveryError('delivery.provider.cloudbuild.error.credential');
  return id;
}

export function scopeUrl(project: string, location: string): string {
  return `${CLOUDBUILD_API}/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}`;
}

function call<T>(gcpCredentialId: string, project: string, url: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  return gcpFetch<T>(gcpCredentialId, url, { ...init, quotaProject: project });
}

export async function probeCloudBuild(gcpCredentialId: string, project: string, location: string): Promise<void> {
  try {
    await call(gcpCredentialId, project, `${scopeUrl(project, location)}/builds?pageSize=1`);
  } catch (error) {
    throw remoteFailure('cloudbuild', error);
  }
}

function scope(repository: ProviderRepository): { gcp: string; project: string; base: string } {
  return { gcp: gcpOf(repository.credential), project: repository.owner, base: scopeUrl(repository.owner, repository.name) };
}

const TRIGGERS = new Map<string, { at: number; triggers: CbTrigger[] }>();

async function triggersOf(repository: ProviderRepository, fresh = false): Promise<CbTrigger[]> {
  const cached = TRIGGERS.get(repository.id);
  if (!fresh && cached && Date.now() - cached.at < TRIGGER_TTL_MS) return cached.triggers;
  const { gcp, project, base } = scope(repository);
  const reply = await call<{ triggers?: CbTrigger[] }>(gcp, project, `${base}/triggers?pageSize=100`);
  const triggers = reply.triggers ?? [];
  TRIGGERS.set(repository.id, { at: Date.now(), triggers });
  return triggers;
}

async function triggerOf(repository: ProviderRepository, workflow: string): Promise<CbTrigger> {
  const wanted = workflow.trim();
  const listed = await triggersOf(repository, true);
  const found = listed.find((trigger) => trigger.id === wanted) ?? listed.find((trigger) => trigger.name === wanted);
  if (!found) throw new DeliveryError('delivery.dispatch.error.workflow');
  return found;
}

async function buildOf(repository: ProviderRepository, id: string): Promise<CbBuild> {
  const { gcp, project, base } = scope(repository);
  return call<CbBuild>(gcp, project, `${base}/builds/${encodeURIComponent(id)}`);
}

async function nextNumber(repositoryId: string): Promise<number> {
  const top = await prisma.pipelineRun.aggregate({ where: { repositoryId }, _max: { number: true } });
  return (top._max.number ?? 0) + 1;
}

function triggerName(triggers: readonly CbTrigger[], id: string | null | undefined): string | null {
  if (!id) return null;
  const trigger = triggers.find((item) => item.id === id);
  return trigger?.name ?? null;
}

async function stepEntries(repository: ProviderRepository, buildId: string, index: number): Promise<CbLogEntry[]> {
  const { gcp, project } = scope(repository);
  const filter = [
    'resource.type="build"',
    `resource.labels.build_id="${buildId.replace(/[^A-Za-z0-9-]/g, '')}"`,
    `(labels.build_step=~"^Step #${index}( |$)" OR textPayload=~"^Step #${index}( |:|$)")`,
  ].join(' AND ');
  const page = await call<{ entries?: CbLogEntry[] }>(gcp, project, LOGGING_API, {
    method: 'POST',
    body: { resourceNames: [`projects/${project}`], filter, orderBy: 'timestamp desc', pageSize: 1000 },
    timeoutMs: 30_000,
  });
  return [...(page.entries ?? [])].reverse();
}

function operationBuild(operation: CbOperation | null): CbBuild | null {
  return operation?.metadata?.build ?? null;
}

async function retryBuild(repository: ProviderRepository, buildId: string): Promise<string | null> {
  const { gcp, project, base } = scope(repository);
  const operation = await call<CbOperation>(gcp, project, `${base}/builds/${encodeURIComponent(buildId)}:retry`, {
    method: 'POST',
    body: { name: `projects/${project}/locations/${repository.name}/builds/${buildId}`, projectId: project, id: buildId },
  });
  return operationBuild(operation)?.id ?? null;
}

function stepJob(build: CbBuild, jobId: number): ProviderJob | null {
  return cloudBuildJobs(build).find((job) => job.id === jobId) ?? null;
}

export const cloudBuildProvider: DeliveryProvider = {
  kind: 'cloudbuild',

  async listRuns(repository) {
    const { gcp, project, base } = scope(repository);
    const [list, triggers] = await Promise.all([call<{ builds?: CbBuild[] }>(gcp, project, `${base}/builds?pageSize=30`), triggersOf(repository).catch(() => [] as CbTrigger[])]);
    const builds = list.builds ?? [];
    const rows = await prisma.pipelineRun.findMany({ where: { repositoryId: repository.id, externalId: { in: builds.map((build) => build.id) } }, select: { externalId: true, number: true } });
    const numbers = new Map(rows.map((row) => [row.externalId, row.number]));
    let next = await nextNumber(repository.id);
    for (const build of [...builds].sort((a, b) => Date.parse(a.createTime ?? '') - Date.parse(b.createTime ?? ''))) {
      if (!numbers.has(build.id)) {
        numbers.set(build.id, next);
        next += 1;
      }
    }
    return { changed: true, etag: null, runs: builds.map((build) => cloudBuildRunRecord(build, triggerName(triggers, build.buildTriggerId), numbers.get(build.id) ?? 0)) };
  },

  async waitingOn(repository, record) {
    const build = await buildOf(repository, record.externalId).catch(() => null);
    return build?.approval?.state === 'PENDING' ? ['approval'] : [];
  },

  async detail(repository, row, state) {
    const build = await buildOf(repository, row.externalId);
    const current = cloudBuildState(build.status, build.approval?.state ?? null);
    return { state: isActive(state) || current !== state ? current : null, jobs: cloudBuildJobs(build), pending: current === 'waiting' ? cloudBuildPending(build, row.workflow) : [] };
  },

  async jobLog(repository, row, jobId) {
    const build = await buildOf(repository, row.externalId);
    const job = stepJob(build, jobId);
    if (!job) throw new DeliveryError('delivery.error.run');
    if (!job.startedAt && (job.state === 'queued' || job.state === 'waiting')) return { name: job.name, state: job.state, url: build.logUrl ?? null, available: 'pending', log: null, truncated: false };
    const entries = await stepEntries(repository, build.id, jobId - 1);
    if (!entries.length) return { name: job.name, state: job.state, url: build.logUrl ?? null, available: isActive(job.state) ? 'pending' : 'gone', log: null, truncated: false };
    return { name: job.name, state: job.state, url: build.logUrl ?? null, available: 'ready', log: cloudBuildLog(entries, jobId - 1, job.name, job.state), truncated: entries.length >= 1000 };
  },

  async failureLogs(repository, row, maxJobs) {
    const build = await buildOf(repository, row.externalId);
    const jobs = cloudBuildJobs(build);
    const failed = jobs.filter((job) => ['failure', 'cancelled'].includes(job.state));
    const chosen = (failed.length ? failed : jobs.filter((job) => job.state === 'success')).slice(0, maxJobs);
    const out: FailureLogs = { jobs: [], unavailable: [] };
    for (const job of chosen) {
      try {
        const entries = await stepEntries(repository, build.id, job.id - 1);
        if (!entries.length) {
          out.unavailable.push(job.name);
          continue;
        }
        const steps = [{ number: 1, name: job.name, state: job.state, startedAt: job.startedAt, finishedAt: job.finishedAt }];
        out.jobs.push({ id: job.id, name: job.name, state: job.state, excerpt: failureExcerpt(cloudBuildLog(entries, job.id - 1, job.name, job.state)), steps });
      } catch {
        out.unavailable.push(job.name);
      }
    }
    return out;
  },

  async options(repository) {
    const triggers = await triggersOf(repository, true);
    return {
      workflows: triggers.map((trigger) => ({ name: trigger.name ?? trigger.id, path: trigger.id, active: !trigger.disabled })),
      branches: [],
      tags: [],
      defaultBranch: null,
      freeRef: true,
    };
  },

  async startSpec(repository, workflow, wanted): Promise<StartSpec> {
    const trigger = await triggerOf(repository, workflow);
    const ref = wanted ?? triggerRef(trigger) ?? '';
    return {
      path: trigger.id,
      file: trigger.name ?? trigger.id,
      ref,
      spec: { state: 'ok', fields: cloudBuildFields(trigger) },
      environments: null,
      context: { refKind: triggerRefKind(trigger) },
    };
  },

  async start(repository, spec, ref, inputs) {
    if (!ref.trim()) throw new DeliveryError('delivery.provider.cloudbuild.error.ref');
    const { gcp, project, base } = scope(repository);
    const kind = spec.context?.refKind === 'tag' ? 'tag' : 'branch';
    const operation = await call<CbOperation>(gcp, project, `${base}/triggers/${encodeURIComponent(spec.path)}:run`, {
      method: 'POST',
      body: { projectId: project, triggerId: spec.path, source: cloudBuildSource(kind, ref, inputs) },
    });
    const build = operationBuild(operation);
    return { externalId: build?.id ?? null, url: build?.logUrl ?? null };
  },

  async fetchRun(repository, externalId) {
    const [build, triggers, row] = await Promise.all([
      buildOf(repository, externalId),
      triggersOf(repository).catch(() => [] as CbTrigger[]),
      prisma.pipelineRun.findFirst({ where: { repositoryId: repository.id, externalId }, select: { number: true } }),
    ]);
    return cloudBuildRunRecord(build, triggerName(triggers, build.buildTriggerId), row?.number ?? (await nextNumber(repository.id)));
  },

  async review(repository, row: PipelineRun, _ids, decision, comment, by) {
    const { gcp, project, base } = scope(repository);
    const build = await buildOf(repository, row.externalId);
    if (build.approval?.state !== 'PENDING') throw new DeliveryError('delivery.error.cannotApprove');
    await call(gcp, project, `${base}/builds/${encodeURIComponent(row.externalId)}:approve`, {
      method: 'POST',
      body: { approvalResult: { decision: decision === 'approved' ? 'APPROVED' : 'REJECTED', comment: signature(comment, by) } },
    });
    return [row.workflow];
  },

  async rerun(repository, row) {
    return { reopened: false, externalId: await retryBuild(repository, row.externalId) };
  },

  async cancel(repository, row) {
    const { gcp, project, base } = scope(repository);
    await call(gcp, project, `${base}/builds/${encodeURIComponent(row.externalId)}:cancel`, {
      method: 'POST',
      body: { name: `projects/${project}/locations/${repository.name}/builds/${row.externalId}`, projectId: project, id: row.externalId },
    });
  },

  async rollback(repository, target) {
    return { reopened: false, externalId: await retryBuild(repository, target.row.externalId) };
  },

  failure(error) {
    if (error instanceof DeliveryError) return error;
    if (statusOf(error) === 404) return new DeliveryError('delivery.provider.cloudbuild.error.notFound');
    return remoteFailure('cloudbuild', error);
  },
};
