import type { ParsedLog } from '@/core/delivery/logs';
import type { CodeHost, PipelineState } from '@/core/delivery/model';
import { isActive } from '@/core/delivery/model';
import { prisma } from '@/services/db/client';
import { DeliveryError } from './errors';
import { providerOf } from './providers/index';
import type { FailureLogs } from './providers/types';

export { stepsOf } from './providers/github';

export interface JobLogView {
  jobId: number;
  provider: CodeHost;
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

async function runRow(runId: string) {
  const row = await prisma.pipelineRun.findUnique({ where: { id: runId }, include: { repository: { include: { credential: true } } } });
  if (!row) throw new DeliveryError('delivery.error.run');
  return row;
}

export async function jobLogView(runId: string, jobId: number, now = Date.now()): Promise<JobLogView> {
  const row = await runRow(runId);
  const key = `${row.repositoryId}:${row.externalId}:${jobId}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const provider = providerOf(row.repository);
  try {
    const reply = await provider.jobLog(row.repository, row, jobId);
    const view: JobLogView = { jobId, provider: provider.kind, ...reply, fetchedAt: now };
    if (!isActive(reply.state) && reply.available === 'ready' && provider.kind !== 'argocd') remember(key, view);
    return view;
  } catch (error) {
    throw provider.failure(error);
  }
}

export type { FailureLogs } from './providers/types';

export async function failureLogs(runId: string, maxJobs = 3): Promise<FailureLogs> {
  const row = await runRow(runId);
  const provider = providerOf(row.repository);
  try {
    return await provider.failureLogs(row.repository, row, maxJobs);
  } catch (error) {
    throw provider.failure(error);
  }
}
