import type { GhJob } from '@/core/delivery/github';
import { stamp } from '@/core/delivery/github';
import type { LogStep, ParsedLog } from '@/core/delivery/logs';
import { failureExcerpt, parseJobLog } from '@/core/delivery/logs';
import type { PipelineState } from '@/core/delivery/model';
import { isActive, pipelineState } from '@/core/delivery/model';
import { prisma } from '@/services/db/client';
import { gitHubFailure } from './github';
import { DeliveryError, clientOf } from './repos';

export interface JobLogView {
  jobId: number;
  name: string;
  state: PipelineState;
  url: string | null;
  available: 'ready' | 'pending' | 'gone';
  log: ParsedLog | null;
  truncated: boolean;
  fetchedAt: number;
}

const CACHE_LIMIT = 30;
const cache = new Map<string, JobLogView>();

function remember(key: string, view: JobLogView): void {
  cache.delete(key);
  cache.set(key, view);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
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

async function runRow(runId: string) {
  const row = await prisma.pipelineRun.findUnique({ where: { id: runId }, include: { repository: { include: { credential: true } } } });
  if (!row) throw new DeliveryError('delivery.error.run');
  return row;
}

export async function jobLogView(runId: string, jobId: number, now = Date.now()): Promise<JobLogView> {
  const row = await runRow(runId);
  const key = `${row.repositoryId}:${jobId}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const client = clientOf(row.repository.credential);
  try {
    const job = await client.job(row.repository.owner, row.repository.name, jobId);
    if (job.run_id !== undefined && String(job.run_id) !== row.externalId) throw new DeliveryError('delivery.error.run');
    const state = pipelineState(job.status, job.conclusion ?? null);
    const started = job.status !== 'queued' && job.status !== 'waiting' && job.status !== 'pending';
    const reply = started ? await client.jobLog(row.repository.owner, row.repository.name, jobId) : ({ state: 'pending' } as const);
    const view: JobLogView = {
      jobId,
      name: job.name,
      state,
      url: job.html_url ?? null,
      available: reply.state,
      log: reply.state === 'ready' ? parseJobLog(reply.text, stepsOf(job)) : null,
      truncated: reply.state === 'ready' ? reply.truncated : false,
      fetchedAt: now,
    };
    if (!isActive(state) && reply.state === 'ready') remember(key, view);
    return view;
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(gitHubFailure(error));
  }
}

export interface FailureLogs {
  jobs: { id: number; name: string; state: PipelineState; excerpt: string; steps: LogStep[] }[];
  unavailable: string[];
}

export async function failureLogs(runId: string, maxJobs = 3): Promise<FailureLogs> {
  const row = await runRow(runId);
  const client = clientOf(row.repository.credential);
  let jobs: GhJob[];
  try {
    jobs = await client.jobs(row.repository.owner, row.repository.name, row.externalId);
  } catch (error) {
    throw new DeliveryError(gitHubFailure(error));
  }
  const failed = jobs.filter((job) => ['failure', 'cancelled'].includes(pipelineState(job.status, job.conclusion ?? null)));
  const chosen = (failed.length ? failed : jobs.filter((job) => job.status === 'completed')).slice(0, maxJobs);
  const out: FailureLogs = { jobs: [], unavailable: [] };
  for (const job of chosen) {
    try {
      const reply = await client.jobLog(row.repository.owner, row.repository.name, job.id);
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
}
