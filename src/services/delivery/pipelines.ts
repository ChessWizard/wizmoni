import type { PipelineRun, Prisma } from '@prisma/client';
import type { RunRecord } from '@/core/delivery/github';
import { runRecord, stamp } from '@/core/delivery/github';
import type { DispatchInput, PipelineState, PipelineStats, ReviewInput } from '@/core/delivery/model';
import { deployLinks, deployTargets, durationMs, isActive, pipelineState, pipelineStats, signature, syncEveryMs } from '@/core/delivery/model';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import { recordDeploy } from '@/services/deploys/record';
import { notify } from '@/services/notifications/notify';
import { gitHubFailure } from './github';
import { DeliveryError, clientOf } from './repos';

const FRESH_MS = 30 * 60_000;
const MAX_PER_TICK = 12;

type RepositoryWithLinks = Prisma.CodeRepositoryGetPayload<{ include: { credential: true; links: true; project: { select: { slug: true } } } }>;

function changed(row: PipelineRun, next: RunRecord): boolean {
  return (
    row.status !== next.status ||
    row.conclusion !== next.conclusion ||
    row.attempt !== next.attempt ||
    row.title !== next.title ||
    (row.finishedAt?.getTime() ?? null) !== (next.finishedAt?.getTime() ?? null) ||
    (row.startedAt?.getTime() ?? null) !== (next.startedAt?.getTime() ?? null) ||
    row.pullNumbers.join(',') !== next.pullNumbers.join(',')
  );
}

function fresh(record: RunRecord, now: Date): boolean {
  const at = record.finishedAt ?? record.startedAt;
  return Boolean(at && now.getTime() - at.getTime() <= FRESH_MS);
}

function fullName(repository: { owner: string; name: string }): string {
  return `${repository.owner}/${repository.name}`;
}

function runLink(slug: string, runId: string): string {
  return `/p/${slug}/delivery?run=${runId}`;
}

async function resourceNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.resource.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function writeDeploys(repository: RepositoryWithLinks, row: PipelineRun, record: RunRecord, announce: boolean, now: Date): Promise<number> {
  const targets = deployTargets(record, repository.links, repository.defaultBranch);
  if (!targets.length) return 0;
  const claimed = await prisma.pipelineRun.updateMany({ where: { id: row.id, deployedAt: null }, data: { deployedAt: now } });
  if (!claimed.count) return 0;
  for (const resourceId of targets) {
    await recordDeploy({
      projectId: repository.projectId,
      resourceId,
      source: 'github',
      at: record.finishedAt ?? now,
      revision: record.sha ? record.sha.slice(0, 12) : null,
      description: [record.workflow, record.title].filter(Boolean).join(' · ').slice(0, 300),
      link: record.url,
      author: record.actor,
      pipelineRunId: row.id,
    });
  }
  if (announce) {
    const names = await resourceNames(targets);
    await notify({
      projectId: repository.projectId,
      kind: 'delivery.deployed',
      severity: 'INFO',
      titleKey: 'notif.delivery.deployed.title',
      bodyKey: 'notif.delivery.deployed.body',
      params: { repository: fullName(repository), workflow: record.workflow, branch: record.branch ?? '', sha: (record.sha ?? '').slice(0, 7), resources: targets.map((id) => names.get(id) ?? id).join(', '), actor: record.actor ?? '' },
      link: runLink(repository.project.slug, row.id),
    }).catch(() => undefined);
  }
  return targets.length;
}

export async function syncRepository(repositoryId: string, now = new Date()): Promise<{ changed: number; error: string | null }> {
  const repository = await prisma.codeRepository.findUnique({ where: { id: repositoryId }, include: { credential: true, links: true, project: { select: { slug: true } } } });
  if (!repository) return { changed: 0, error: 'delivery.error.repository' };
  const firstSync = !repository.syncedAt;
  let listing;
  let client;
  try {
    client = clientOf(repository.credential);
    listing = await client.runs(repository.owner, repository.name, repository.etag);
  } catch (error) {
    const message = error instanceof DeliveryError ? error.key : gitHubFailure(error);
    await prisma.codeRepository.update({ where: { id: repositoryId }, data: { syncedAt: now, syncError: message.slice(0, 300) } });
    return { changed: 0, error: message };
  }
  if (!listing.changed) {
    await prisma.codeRepository.update({ where: { id: repositoryId }, data: { syncedAt: now, syncError: null } });
    return { changed: 0, error: null };
  }
  const records = listing.runs.map(runRecord);
  const existing = await prisma.pipelineRun.findMany({ where: { repositoryId, externalId: { in: records.map((record) => record.externalId) } } });
  const known = new Map(existing.map((row) => [row.externalId, row]));
  let count = 0;
  for (const record of records) {
    const previous = known.get(record.externalId) ?? null;
    const state = pipelineState(record.status, record.conclusion);
    const before: PipelineState | null = previous ? pipelineState(previous.status, previous.conclusion) : null;
    let row = previous;
    if (!row) {
      row = await prisma.pipelineRun.create({ data: { ...record, projectId: repository.projectId, repositoryId } });
      count += 1;
    } else if (changed(row, record)) {
      row = await prisma.pipelineRun.update({ where: { id: row.id }, data: { ...record, ...(record.attempt !== row.attempt ? { deployedAt: null } : {}) } });
      count += 1;
    }
    const announce = !firstSync && fresh(record, now);
    if (state === 'waiting' && (before !== 'waiting' || previous?.attempt !== record.attempt)) {
      const pending = await client.pending(repository.owner, repository.name, record.externalId).catch(() => []);
      const environments = pending.map((item) => item.environment.name ?? String(item.environment.id)).slice(0, 20);
      row = await prisma.pipelineRun.update({ where: { id: row.id }, data: { waitingOn: environments } });
      if (announce || (!firstSync && !previous)) {
        await notify({
          projectId: repository.projectId,
          kind: 'delivery.approval',
          severity: 'WARN',
          titleKey: 'notif.delivery.approval.title',
          bodyKey: 'notif.delivery.approval.body',
          params: { repository: fullName(repository), workflow: record.workflow, branch: record.branch ?? '', environments: environments.join(', ') || '—', actor: record.actor ?? '' },
          link: runLink(repository.project.slug, row.id),
        }).catch(() => undefined);
      }
    } else if (state !== 'waiting' && row.waitingOn.length) {
      row = await prisma.pipelineRun.update({ where: { id: row.id }, data: { waitingOn: [] } });
    }
    if (state === 'success' && !row.deployedAt) await writeDeploys(repository, row, record, announce, now);
    if (state === 'failure' && before !== 'failure' && announce) {
      const links = deployLinks(record, repository.links, repository.defaultBranch);
      if (links.length) {
        const names = await resourceNames(links.map((link) => link.resourceId));
        await notify({
          projectId: repository.projectId,
          kind: 'delivery.failed',
          severity: 'WARN',
          titleKey: 'notif.delivery.failed.title',
          bodyKey: 'notif.delivery.failed.body',
          params: { repository: fullName(repository), workflow: record.workflow, branch: record.branch ?? '', sha: (record.sha ?? '').slice(0, 7), resources: links.map((link) => names.get(link.resourceId) ?? link.resourceId).join(', '), actor: record.actor ?? '' },
          link: runLink(repository.project.slug, row.id),
        }).catch(() => undefined);
      }
    }
  }
  await prisma.codeRepository.update({ where: { id: repositoryId }, data: { syncedAt: now, syncError: null, etag: listing.etag } });
  return { changed: count, error: null };
}

let ticking = false;

export async function deliveryTick(now = new Date()): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const repositories = await prisma.codeRepository.findMany({
      select: { id: true, syncedAt: true, syncError: true, runs: { where: { status: { not: 'completed' } }, select: { id: true }, take: 1 } },
      orderBy: { syncedAt: { sort: 'asc', nulls: 'first' } },
    });
    let done = 0;
    for (const repository of repositories) {
      if (done >= MAX_PER_TICK) break;
      const every = syncEveryMs(repository.runs.length > 0, Boolean(repository.syncError));
      if (repository.syncedAt && now.getTime() - repository.syncedAt.getTime() < every) continue;
      done += 1;
      await syncRepository(repository.id, now).catch((error) => console.error(`[wizmoni] delivery sync of ${repository.id} failed: ${describeError(error)}`));
    }
  } finally {
    ticking = false;
  }
}

export interface RunView {
  id: string;
  repository: { id: string; fullName: string; url: string | null };
  number: number;
  attempt: number;
  workflow: string;
  workflowPath: string | null;
  title: string | null;
  event: string;
  branch: string | null;
  sha: string | null;
  actor: string | null;
  state: PipelineState;
  url: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  waitingOn: string[];
  pullNumbers: number[];
  deployed: boolean;
  targets: { id: string; name: string }[];
}

type RunRow = Prisma.PipelineRunGetPayload<{ include: { repository: { include: { links: { include: { resource: { select: { name: true } } } } } }; deploys: { select: { resourceId: true; resource: { select: { name: true } } } } } }>;

const RUN_INCLUDE = {
  repository: { include: { links: { include: { resource: { select: { name: true } } } } } },
  deploys: { select: { resourceId: true, resource: { select: { name: true } } } },
} as const;

function viewOf(row: RunRow, now = Date.now()): RunView {
  const deployed = row.deploys.filter((deploy) => deploy.resourceId).map((deploy) => ({ id: deploy.resourceId as string, name: deploy.resource?.name ?? '' }));
  const targets = deployed.length ? deployed : deployLinks(row, row.repository.links, row.repository.defaultBranch).map((link) => ({ id: link.resourceId, name: link.resource.name }));
  return {
    id: row.id,
    repository: { id: row.repository.id, fullName: fullName(row.repository), url: row.repository.url },
    number: row.number,
    attempt: row.attempt,
    workflow: row.workflow,
    workflowPath: row.workflowPath,
    title: row.title,
    event: row.event,
    branch: row.branch,
    sha: row.sha,
    actor: row.actor,
    state: pipelineState(row.status, row.conclusion),
    url: row.url,
    startedAt: row.startedAt?.getTime() ?? null,
    finishedAt: row.finishedAt?.getTime() ?? null,
    durationMs: durationMs(row, now),
    waitingOn: row.waitingOn,
    pullNumbers: row.pullNumbers,
    deployed: Boolean(row.deployedAt),
    targets,
  };
}

export const RUN_FILTERS = ['all', 'active', 'deploys', 'failed'] as const;
export type RunFilter = (typeof RUN_FILTERS)[number];

export async function runsPage(projectId: string, options: { filter: RunFilter; repositoryId?: string | null; resourceId?: string | null; cursor?: string | null; take?: number }): Promise<{ items: RunView[]; next: string | null }> {
  const take = options.take ?? 40;
  const where: Prisma.PipelineRunWhereInput = { projectId, ...(options.repositoryId ? { repositoryId: options.repositoryId } : {}) };
  if (options.filter === 'active') where.status = { not: 'completed' };
  if (options.filter === 'failed') where.conclusion = { in: ['failure', 'timed_out', 'startup_failure'] };
  if (options.filter === 'deploys') where.deployedAt = { not: null };
  if (options.resourceId) where.OR = [{ deploys: { some: { resourceId: options.resourceId } } }, { repository: { links: { some: { resourceId: options.resourceId } } } }];
  const rows = await prisma.pipelineRun.findMany({
    where,
    include: RUN_INCLUDE,
    orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    take: take + 1,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
  });
  const now = Date.now();
  return { items: rows.slice(0, take).map((row) => viewOf(row, now)), next: rows.length > take ? rows[take - 1].id : null };
}

export interface RunDetail {
  run: RunView;
  jobs: { id: number; name: string; state: PipelineState; startedAt: number | null; finishedAt: number | null; durationMs: number | null; url: string | null; runner: string | null; steps: { number: number; name: string; state: PipelineState; startedAt: number | null; durationMs: number | null }[] }[];
  pending: { id: number; name: string; canApprove: boolean; reviewers: string[]; waitTimerMin: number | null }[];
  unavailable: string | null;
}

function span(start: string | null | undefined, end: string | null | undefined): number | null {
  const from = stamp(start);
  const to = stamp(end);
  return from && to ? Math.max(0, to.getTime() - from.getTime()) : null;
}

export async function runDetail(runId: string): Promise<RunDetail | null> {
  const row = await prisma.pipelineRun.findUnique({ where: { id: runId }, include: { ...RUN_INCLUDE, repository: { include: { ...RUN_INCLUDE.repository.include, credential: true } } } });
  if (!row) return null;
  const run = viewOf(row);
  try {
    const client = clientOf(row.repository.credential);
    const live = isActive(run.state) ? await client.run(row.repository.owner, row.repository.name, row.externalId).catch(() => null) : null;
    if (live?.status) run.state = pipelineState(live.status, live.conclusion ?? null);
    const [jobs, pending] = await Promise.all([client.jobs(row.repository.owner, row.repository.name, row.externalId), run.state === 'waiting' ? client.pending(row.repository.owner, row.repository.name, row.externalId) : Promise.resolve([])]);
    return {
      run,
      jobs: jobs.map((job) => ({
        id: job.id,
        name: job.name,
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
      unavailable: null,
    };
  } catch (error) {
    return { run, jobs: [], pending: [], unavailable: error instanceof DeliveryError ? error.key : gitHubFailure(error) };
  }
}

async function runWithRepository(runId: string) {
  const row = await prisma.pipelineRun.findUnique({ where: { id: runId }, include: { repository: { include: { credential: true } } } });
  if (!row) throw new DeliveryError('delivery.error.run');
  return row;
}

async function soon(repositoryId: string): Promise<void> {
  await prisma.codeRepository.update({ where: { id: repositoryId }, data: { syncedAt: new Date(0), etag: null } });
}

function failure(error: unknown): never {
  if (error instanceof DeliveryError) throw error;
  throw new DeliveryError(gitHubFailure(error));
}

export async function dispatchDeploy(input: DispatchInput): Promise<{ repository: string; workflow: string; ref: string; resourceId: string; repositoryId: string }> {
  const link = await prisma.repoLink.findUnique({ where: { id: input.linkId }, include: { repository: { include: { credential: true } } } });
  if (!link) throw new DeliveryError('delivery.error.link');
  if (!link.workflow) throw new DeliveryError('delivery.error.noWorkflow');
  if (!input.ref && !link.ref && link.tagPattern) throw new DeliveryError('delivery.error.tagRequired');
  const ref = input.ref ?? link.ref ?? link.repository.defaultBranch ?? 'main';
  const inputs = { ...(link.inputs && typeof link.inputs === 'object' ? (link.inputs as Record<string, string>) : {}), ...input.inputs };
  try {
    await clientOf(link.repository.credential).dispatch(link.repository.owner, link.repository.name, link.workflow, ref, inputs);
  } catch (error) {
    failure(error);
  }
  await soon(link.repositoryId);
  return { repository: fullName(link.repository), workflow: link.workflow, ref, resourceId: link.resourceId, repositoryId: link.repositoryId };
}

export async function reviewDeployment(input: ReviewInput, by: string): Promise<{ repository: string; environments: string[] }> {
  const row = await runWithRepository(input.runId);
  const client = clientOf(row.repository.credential);
  let pending;
  try {
    pending = await client.pending(row.repository.owner, row.repository.name, row.externalId);
  } catch (error) {
    failure(error);
  }
  const chosen = pending.filter((item) => item.current_user_can_approve && (!input.environments.length || input.environments.includes(item.environment.id)));
  if (!chosen.length) throw new DeliveryError('delivery.error.cannotApprove');
  try {
    await client.reviewPending(row.repository.owner, row.repository.name, row.externalId, chosen.map((item) => item.environment.id), input.decision, signature(input.comment, by));
  } catch (error) {
    failure(error);
  }
  await soon(row.repositoryId);
  return { repository: fullName(row.repository), environments: chosen.map((item) => item.environment.name ?? String(item.environment.id)) };
}

export async function rerunPipeline(runId: string, failedOnly: boolean, userId: string): Promise<{ repository: string; workflow: string }> {
  const row = await runWithRepository(runId);
  try {
    await clientOf(row.repository.credential).rerun(row.repository.owner, row.repository.name, row.externalId, failedOnly);
  } catch (error) {
    failure(error);
  }
  await prisma.pipelineRun.update({ where: { id: runId }, data: { triggeredById: userId } });
  await soon(row.repositoryId);
  return { repository: fullName(row.repository), workflow: row.workflow };
}

export async function cancelPipeline(runId: string): Promise<{ repository: string; workflow: string }> {
  const row = await runWithRepository(runId);
  try {
    await clientOf(row.repository.credential).cancel(row.repository.owner, row.repository.name, row.externalId);
  } catch (error) {
    failure(error);
  }
  await soon(row.repositoryId);
  return { repository: fullName(row.repository), workflow: row.workflow };
}

export async function deliveryStats(projectId: string, days = 7, now = new Date()): Promise<PipelineStats> {
  const rows = await prisma.pipelineRun.findMany({
    where: { projectId, OR: [{ startedAt: { gte: new Date(now.getTime() - days * 86_400_000) } }, { status: { not: 'completed' } }] },
    select: { status: true, conclusion: true, startedAt: true, finishedAt: true, deployedAt: true, workflow: true, workflowPath: true, branch: true, event: true, repository: { select: { defaultBranch: true, links: { select: { workflow: true, ref: true, tagPattern: true, resourceId: true, createdAt: true } } } } },
    take: 2000,
  });
  return pipelineStats(rows.map((row) => ({ ...row, deployTarget: deployLinks(row, row.repository.links, row.repository.defaultBranch).length > 0 })));
}

export function activeIn(runs: readonly { state: PipelineState }[]): boolean {
  return runs.some((run) => isActive(run.state));
}

export interface TargetView {
  linkId: string;
  resource: { id: string; name: string; kind: string };
  repository: { id: string; fullName: string; url: string | null; defaultBranch: string | null };
  workflow: string | null;
  ref: string | null;
  tagPattern: string | null;
  environment: string | null;
  paths: string[];
  inputs: Record<string, string>;
  lastDeploy: { at: number; revision: string | null; author: string | null; link: string | null; runId: string | null } | null;
  lastRun: { id: string; state: PipelineState; number: number; branch: string | null; sha: string | null; at: number | null; url: string | null } | null;
}

export async function deliveryTargets(projectId: string): Promise<TargetView[]> {
  const links = await prisma.repoLink.findMany({
    where: { projectId },
    include: { resource: { select: { id: true, name: true, kind: true } }, repository: { select: { id: true, owner: true, name: true, url: true, defaultBranch: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (!links.length) return [];
  const repositoryIds = [...new Set(links.map((link) => link.repositoryId))];
  const [runs, deploys] = await Promise.all([
    prisma.pipelineRun.findMany({
      where: { repositoryId: { in: repositoryIds } },
      orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: 60 * repositoryIds.length,
      select: { id: true, repositoryId: true, number: true, workflow: true, workflowPath: true, event: true, branch: true, sha: true, status: true, conclusion: true, startedAt: true, url: true },
    }),
    prisma.deployMarker.findMany({
      where: { projectId, source: 'github', resourceId: { in: links.map((link) => link.resourceId) } },
      orderBy: { at: 'desc' },
      take: 200,
      select: { resourceId: true, at: true, revision: true, author: true, link: true, pipelineRunId: true, pipelineRun: { select: { repositoryId: true } } },
    }),
  ]);
  return links.map((link) => {
    const run = runs.find((item) => item.repositoryId === link.repositoryId && deployLinks(item, [link], link.repository.defaultBranch).length > 0) ?? null;
    const deploy = deploys.find((item) => item.resourceId === link.resourceId && (!item.pipelineRun || item.pipelineRun.repositoryId === link.repositoryId)) ?? null;
    return {
      linkId: link.id,
      resource: link.resource,
      repository: { id: link.repository.id, fullName: fullName(link.repository), url: link.repository.url, defaultBranch: link.repository.defaultBranch },
      workflow: link.workflow,
      ref: link.ref,
      tagPattern: link.tagPattern,
      environment: link.environment,
      paths: link.paths,
      inputs: link.inputs && typeof link.inputs === 'object' ? (link.inputs as Record<string, string>) : {},
      lastDeploy: deploy ? { at: deploy.at.getTime(), revision: deploy.revision, author: deploy.author, link: deploy.link, runId: deploy.pipelineRunId } : null,
      lastRun: run ? { id: run.id, state: pipelineState(run.status, run.conclusion), number: run.number, branch: run.branch, sha: run.sha, at: run.startedAt?.getTime() ?? null, url: run.url } : null,
    };
  });
}

export async function waitingRuns(projectId: string): Promise<RunView[]> {
  const rows = await prisma.pipelineRun.findMany({
    where: { projectId, status: { not: 'completed' }, OR: [{ status: { in: ['waiting', 'action_required'] } }, { waitingOn: { isEmpty: false } }] },
    include: RUN_INCLUDE,
    orderBy: { startedAt: 'desc' },
    take: 20,
  });
  return rows.map((row) => viewOf(row)).filter((run) => run.state === 'waiting');
}
