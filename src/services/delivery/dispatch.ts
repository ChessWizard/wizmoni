import type { Prisma } from '@prisma/client';
import type { DispatchSpec, FormInput, RollbackChoice, StartInput } from '@/core/delivery/dispatch';
import { checkInputs, initialValues, rollbackChoice } from '@/core/delivery/dispatch';
import type { CodeHost } from '@/core/delivery/model';
import { HOST_TRAITS, codeHostOf } from '@/core/delivery/model';
import { prisma } from '@/services/db/client';
import { DeliveryError } from './errors';
import { providerOf } from './providers/index';
import type { DeliveryProvider, ProviderRepository, Restarted, StartSpec, Wait } from './providers/types';
import { inputsOf } from './repos';

type Repository = Prisma.CodeRepositoryGetPayload<{ include: { credential: true } }>;

const READ_ATTEMPTS = 3;
const READ_EVERY_MS = 1_000;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fullName(repository: { owner: string; name: string }): string {
  return `${repository.owner}/${repository.name}`;
}

async function repositoryOf(projectId: string, repositoryId: string): Promise<Repository> {
  const repository = await prisma.codeRepository.findFirst({ where: { id: repositoryId, projectId }, include: { credential: true } });
  if (!repository) throw new DeliveryError('delivery.error.repository');
  return repository;
}

async function linkOf(projectId: string, linkId: string | null | undefined, repositoryId: string) {
  if (!linkId) return null;
  const link = await prisma.repoLink.findFirst({ where: { id: linkId, projectId, repositoryId } });
  if (!link) throw new DeliveryError('delivery.error.link');
  return link;
}

export interface DispatchFormView {
  repository: { id: string; fullName: string; provider: CodeHost };
  workflow: { path: string; file: string };
  ref: string;
  spec: DispatchSpec;
  values: Record<string, string>;
  ignored: string[];
  environments: string[] | null;
}

function preferredRef(repository: Repository, wanted: string | null): string | null {
  return wanted ?? repository.defaultBranch ?? null;
}

export async function dispatchForm(projectId: string, input: FormInput): Promise<DispatchFormView> {
  const repository = await repositoryOf(projectId, input.repositoryId);
  const link = await linkOf(projectId, input.linkId, repository.id);
  const provider = providerOf(repository);
  try {
    const start = await provider.startSpec(repository, link?.workflow ?? input.workflow, preferredRef(repository, input.ref ?? link?.ref ?? null));
    const saved = link ? inputsOf(link.inputs) : {};
    const spec = start.spec;
    const initial = spec.state === 'ok' ? initialValues(spec.fields, saved) : { values: saved, ignored: [] };
    return { repository: { id: repository.id, fullName: fullName(repository), provider: provider.kind }, workflow: { path: start.path, file: start.file }, ref: start.ref, spec, values: initial.values, ignored: initial.ignored, environments: start.environments };
  } catch (error) {
    throw provider.failure(error, true);
  }
}

export async function recordStarted(provider: DeliveryProvider, repository: ProviderRepository, externalId: string, userId: string | null, wait: Wait = pause): Promise<{ id: string; url: string | null } | null> {
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (attempt) await wait(READ_EVERY_MS);
    const record = await provider.fetchRun(repository, externalId).catch(() => null);
    if (!record) continue;
    const row = await prisma.pipelineRun.upsert({
      where: { repositoryId_externalId: { repositoryId: repository.id, externalId } },
      create: { ...record, projectId: repository.projectId, repositoryId: repository.id, triggeredById: userId },
      update: { triggeredById: userId },
      select: { id: true, url: true },
    });
    return row;
  }
  return null;
}

async function soon(repositoryId: string): Promise<void> {
  await prisma.codeRepository.update({ where: { id: repositoryId }, data: { syncedAt: new Date(0), etag: null } });
}

export interface StartResult {
  repository: string;
  repositoryId: string;
  workflow: string;
  ref: string;
  inputs: string[];
  runId: string | null;
  url: string | null;
  resourceId: string | null;
}

export async function startWorkflow(projectId: string, input: StartInput & { linkId?: string | null }, userId: string | null, options: { wait?: Wait; now?: () => number } = {}): Promise<StartResult> {
  const wait = options.wait ?? pause;
  const now = options.now ?? Date.now;
  const repository = await repositoryOf(projectId, input.repositoryId);
  const link = await linkOf(projectId, input.linkId, repository.id);
  if (link && !link.workflow) throw new DeliveryError('delivery.error.noWorkflow');
  if (link && !input.ref && !link.ref && link.tagPattern) throw new DeliveryError('delivery.error.tagRequired');
  const provider = providerOf(repository);
  let start: StartSpec;
  let inputs: Record<string, string>;
  try {
    start = await provider.startSpec(repository, link?.workflow ?? input.workflow, preferredRef(repository, input.ref ?? link?.ref ?? null));
    const spec = start.spec;
    if (spec.state === 'none') throw new DeliveryError('delivery.dispatch.error.noDispatch', start.path);
    const saved = link ? inputsOf(link.inputs) : {};
    if (spec.state === 'ok') {
      const known = new Set(spec.fields.map((field) => field.name));
      const merged = { ...Object.fromEntries(Object.entries(saved).filter(([key]) => known.has(key))), ...input.inputs };
      const checked = checkInputs(spec.fields, merged, start.environments);
      if (checked.problems.length) throw new DeliveryError(checked.problems[0].key, checked.problems[0].input);
      inputs = checked.inputs;
    } else {
      inputs = { ...saved, ...input.inputs };
    }
  } catch (error) {
    throw provider.failure(error, true);
  }
  let started;
  try {
    started = await provider.start(repository, start, start.ref, inputs, { wait, now });
  } catch (error) {
    throw provider.failure(error, true);
  }
  const row = started.externalId ? await recordStarted(provider, repository, started.externalId, userId, wait) : null;
  await soon(repository.id);
  return {
    repository: fullName(repository),
    repositoryId: repository.id,
    workflow: start.path,
    ref: start.ref,
    inputs: Object.keys(inputs),
    runId: row?.id ?? null,
    url: row?.url ?? started.url ?? null,
    resourceId: link?.resourceId ?? null,
  };
}

export interface RollbackPlan {
  linkId: string;
  resource: { id: string; name: string };
  repository: string;
  workflow: string | null;
  choice: RollbackChoice;
}

export async function rollbackPlan(projectId: string, linkId: string, now = Date.now()): Promise<RollbackPlan> {
  const link = await prisma.repoLink.findFirst({ where: { id: linkId, projectId }, include: { resource: { select: { id: true, name: true } }, repository: { select: { owner: true, name: true, provider: true } } } });
  if (!link) throw new DeliveryError('delivery.error.link');
  const host = codeHostOf(link.repository.provider);
  const markers = await prisma.deployMarker.findMany({
    where: { projectId, resourceId: link.resourceId, source: host, pipelineRun: { repositoryId: link.repositoryId } },
    orderBy: { at: 'desc' },
    take: 40,
    select: { at: true, revision: true, author: true, externalRef: true, pipelineRun: { select: { id: true, number: true, startedAt: true, branch: true, sha: true } } },
  });
  const history = markers
    .filter((marker) => marker.pipelineRun)
    .map((marker) => {
      const run = marker.pipelineRun as NonNullable<typeof marker.pipelineRun>;
      const item = { runId: run.id, number: run.number, revision: run.sha ?? marker.revision, at: marker.at.getTime(), runStartedAt: run.startedAt?.getTime() ?? null, branch: run.branch, author: marker.author };
      return host === 'github' ? item : { ...item, revision: marker.revision ?? run.sha, externalRef: marker.externalRef };
    });
  return { linkId: link.id, resource: link.resource, repository: fullName(link.repository), workflow: link.workflow, choice: rollbackChoice(history, now, HOST_TRAITS[host].rerunWindowMs) };
}

export async function markRerun(runId: string, userId: string | null, reopen = false): Promise<void> {
  await prisma.pipelineRun.update({ where: { id: runId }, data: { status: 'queued', conclusion: null, finishedAt: null, triggeredById: userId, ...(reopen ? { attempt: { increment: 1 }, deployedAt: null } : {}) } });
}

export interface RollbackExpectation {
  currentRunId: string;
  targetRunId: string;
}

export async function rollbackDeploy(projectId: string, linkId: string, userId: string | null, expected: RollbackExpectation | null = null, now = Date.now()): Promise<{ runId: string; revision: string | null; resource: { id: string; name: string }; repository: string }> {
  const plan = await rollbackPlan(projectId, linkId, now);
  if (plan.choice.state === 'none') throw new DeliveryError('delivery.rollback.error.none');
  if (plan.choice.state === 'expired') throw new DeliveryError('delivery.rollback.error.expired');
  if (expected && (plan.choice.current.runId !== expected.currentRunId || plan.choice.target.runId !== expected.targetRunId)) throw new DeliveryError('delivery.rollback.error.changed');
  const target = plan.choice.target;
  const row = await prisma.pipelineRun.findFirst({ where: { id: target.runId, projectId }, include: { repository: { include: { credential: true } } } });
  if (!row) throw new DeliveryError('delivery.error.run');
  if (row.status !== 'completed') throw new DeliveryError('delivery.rollback.error.busy');
  const provider = providerOf(row.repository);
  let restarted: Restarted;
  try {
    restarted = await provider.rollback(row.repository, { row, externalRef: target.externalRef ?? null });
  } catch (error) {
    throw provider.failure(error, true);
  }
  let runId = row.id;
  if (restarted.reopened) await markRerun(row.id, userId, provider.kind !== 'github');
  else if (restarted.externalId) runId = (await recordStarted(provider, row.repository, restarted.externalId, userId))?.id ?? row.id;
  await soon(row.repositoryId);
  return { runId, revision: target.revision, resource: plan.resource, repository: plan.repository };
}
