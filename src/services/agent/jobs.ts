import type { AgentJobChunk, AgentJobRequest, AgentJobResult, ClaudeJob } from '@/core/agent/protocol';
import { agentTakesFiles, agentTakesLong, needsLongAgent, refuseClaudeJob } from '@/core/agent/protocol';
import type { SandboxJobRequest } from '@/core/agent/sandbox';
import { refuseSandboxJob } from '@/core/agent/sandbox';
import { prisma } from '@/services/db/client';

/**
 * The queue between wizmoni and a paired machine. It is a table rather than a socket: the
 * process that queues a job, the one the machine long-polls and the one streaming to the
 * browser may all differ, and a row is the one thing every process sees. Waiting is a
 * short poll, which cannot lose a wake-up.
 */
const FOLLOW_MS = 120;
const CLAIM_WITHIN_MS = 45_000;
const PROMPT_KEPT = 4_000;

export class AgentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentJobError';
  }
}

export async function enqueueClaude(agentId: string, job: ClaudeJob, options: { label: string; timeoutMs: number }): Promise<string> {
  const refusal = refuseClaudeJob({ ...job, id: 'pending', kind: 'claude', timeoutMs: options.timeoutMs, label: options.label });
  if (refusal) throw new AgentJobError(`The request was refused before it left: ${refusal}.`);
  const long = needsLongAgent(job);
  if (long || job.files?.length) {
    const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { version: true } });
    if (job.files?.length && !agentTakesFiles(agent?.version)) throw new AgentJobError('files.error.agentOld');
    if (long && !agentTakesLong(agent?.version)) throw new AgentJobError('claude.error.agentOld');
  }
  const row = await prisma.agentJob.create({
    data: { agentId, kind: 'claude', label: options.label.slice(0, 200), request: job as unknown as object, timeoutMs: options.timeoutMs },
  });
  return row.id;
}

export async function enqueueSandbox(agentId: string, job: Omit<SandboxJobRequest, 'id'>): Promise<string> {
  const refusal = refuseSandboxJob({ ...job, id: 'pending' });
  if (refusal) throw new AgentJobError(`The sandbox run was refused before it left: ${refusal}.`);
  const { kind, label, timeoutMs, ...request } = job;
  const row = await prisma.agentJob.create({
    data: { agentId, kind, label: label.slice(0, 200), request: request as unknown as object, timeoutMs },
  });
  return row.id;
}

/** Hand the oldest queued job to the machine that asked; the state in the filter makes two claims impossible. */
export async function claimNext(agentId: string): Promise<AgentJobRequest | SandboxJobRequest | null> {
  const queued = await prisma.agentJob.findFirst({ where: { agentId, state: 'QUEUED' }, orderBy: { createdAt: 'asc' } });
  if (!queued) return null;
  const claimed = await prisma.agentJob.updateMany({ where: { id: queued.id, state: 'QUEUED' }, data: { state: 'CLAIMED', claimedAt: new Date() } });
  if (claimed.count === 0) return null;
  if (queued.kind === 'sandbox') {
    const sandbox = queued.request as unknown as Omit<SandboxJobRequest, 'id' | 'kind' | 'label' | 'timeoutMs'>;
    return { ...sandbox, id: queued.id, kind: 'sandbox', timeoutMs: queued.timeoutMs, label: queued.label };
  }
  const request = queued.request as unknown as ClaudeJob;
  return { ...request, id: queued.id, kind: 'claude', timeoutMs: queued.timeoutMs, label: queued.label };
}

export async function appendChunk(jobId: string, chunk: AgentJobChunk): Promise<void> {
  await prisma.agentJobChunk.upsert({
    where: { jobId_seq: { jobId, seq: chunk.seq } },
    update: {},
    create: { jobId, seq: chunk.seq, stream: chunk.stream, line: chunk.line },
  });
}

/** Record the result and forget the context that was sent: it was only needed while the job ran. */
export async function finishJob(jobId: string, result: AgentJobResult): Promise<void> {
  const job = await prisma.agentJob.findUnique({ where: { id: jobId }, select: { request: true } });
  const request = { ...((job?.request ?? {}) as Record<string, unknown>) };
  delete request.files;
  await prisma.agentJob.updateMany({
    where: { id: jobId, state: 'CLAIMED' },
    data: {
      state: result.error ? 'FAILED' : 'DONE',
      exitCode: result.code,
      stdout: result.stdout.slice(0, 2_000_000),
      stderr: result.stderr.slice(0, 200_000),
      timedOut: result.timedOut,
      error: result.error?.slice(0, 500) ?? null,
      endedAt: new Date(),
      request: { ...request, input: '', ...(typeof request.prompt === 'string' ? { prompt: request.prompt.slice(0, PROMPT_KEPT) } : {}) } as object,
    },
  });
}

export async function cancelJob(jobId: string, reason: string): Promise<boolean> {
  const result = await prisma.agentJob.updateMany({ where: { id: jobId, state: { in: ['QUEUED', 'CLAIMED'] } }, data: { state: 'EXPIRED', endedAt: new Date(), error: reason.slice(0, 500) } });
  return result.count > 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type FollowItem = { chunk: AgentJobChunk } | { result: AgentJobResult };

/**
 * Replay a job's output as it arrives, then its result. A job nobody claims within
 * three quarters of a minute is called off: the machine looked online but is not taking work.
 */
export async function* followJob(jobId: string, timeoutMs: number, signal?: AbortSignal, from = -1): AsyncGenerator<FollowItem> {
  const started = Date.now();
  const deadline = started + timeoutMs + 15_000;
  let after = from;
  while (Date.now() < deadline) {
    if (signal?.aborted) return;
    const chunks = await prisma.agentJobChunk.findMany({ where: { jobId, seq: { gt: after } }, orderBy: { seq: 'asc' }, take: 500 });
    for (const row of chunks) {
      after = row.seq;
      yield { chunk: { seq: row.seq, stream: row.stream === 'stderr' ? 'stderr' : 'stdout', line: row.line } };
    }
    const job = await prisma.agentJob.findUnique({ where: { id: jobId }, select: { state: true, exitCode: true, stdout: true, stderr: true, timedOut: true, error: true, createdAt: true } });
    if (!job) throw new AgentJobError('The job is gone.');
    if (job.state === 'QUEUED' && Date.now() - job.createdAt.getTime() > CLAIM_WITHIN_MS) {
      await prisma.agentJob.updateMany({ where: { id: jobId, state: 'QUEUED' }, data: { state: 'EXPIRED', endedAt: new Date(), error: 'not claimed' } });
      throw new AgentJobError('Your machine did not pick up the request. Is the agent still running? `node ~/.wizmoni-agent/wizmoni-agent.mjs status` says what it sees.');
    }
    if (job.state === 'EXPIRED') throw new AgentJobError('The request was called off before your machine finished it.');
    if (job.state === 'DONE' || job.state === 'FAILED') {
      const rest = await prisma.agentJobChunk.findMany({ where: { jobId, seq: { gt: after } }, orderBy: { seq: 'asc' } });
      for (const row of rest) yield { chunk: { seq: row.seq, stream: row.stream === 'stderr' ? 'stderr' : 'stdout', line: row.line } };
      yield {
        result: { code: job.exitCode ?? -1, stdout: job.stdout ?? '', stderr: job.stderr ?? '', timedOut: job.timedOut, error: job.error ?? undefined },
      };
      return;
    }
    if (chunks.length === 0) await sleep(FOLLOW_MS);
  }
  await prisma.agentJob.updateMany({ where: { id: jobId, state: { in: ['QUEUED', 'CLAIMED'] } }, data: { state: 'EXPIRED', endedAt: new Date(), error: 'timed out' } });
  throw new AgentJobError('Your machine did not answer in time.');
}

export async function waitForJob(jobId: string, timeoutMs: number): Promise<AgentJobResult> {
  for await (const item of followJob(jobId, timeoutMs)) {
    if ('result' in item) return item.result;
  }
  throw new AgentJobError('Your machine did not answer in time.');
}

/** Housekeeping: jobs left hanging, finished jobs older than a day, codes nobody used. */
export async function sweepAgentJobs(now = Date.now()): Promise<void> {
  await prisma.agentJob.updateMany({
    where: { state: { in: ['QUEUED', 'CLAIMED'] }, createdAt: { lt: new Date(now - 2 * 3_600_000) } },
    data: { state: 'EXPIRED', endedAt: new Date(now), error: 'abandoned' },
  });
  await prisma.agentJob.deleteMany({ where: { createdAt: { lt: new Date(now - 24 * 3_600_000) } } });
  await prisma.agentPairing.deleteMany({ where: { expiresAt: { lt: new Date(now - 24 * 3_600_000) } } });
}
