import type { AgentJobChunk, AgentJobResult } from '@/core/agent/protocol';
import { appendChunk, finishJob } from '@/services/agent/jobs';
import { agentForToken, bearer, touchAgent } from '@/services/agent/registry';
import { prisma } from '@/services/db/client';

export const dynamic = 'force-dynamic';

/**
 * Output and the result of a job, from the machine it was handed to. The machine is read
 * from the token, never from the request, so one machine cannot write another's job.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const agent = await agentForToken(bearer(request.headers.get('authorization')));
  if (!agent) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const { id } = await params;
  const job = await prisma.agentJob.findUnique({ where: { id }, select: { agentId: true, state: true } });
  if (!job || job.agentId !== agent.id) return Response.json({ error: 'not-found' }, { status: 404 });
  const payload = (await request.json().catch(() => null)) as { chunks?: AgentJobChunk[]; result?: AgentJobResult } | null;
  if (!payload) return Response.json({ error: 'bad-request' }, { status: 400 });
  if (job.state !== 'CLAIMED') return Response.json({ ok: false, state: job.state });
  for (const chunk of (payload.chunks ?? []).slice(0, 200)) {
    if (typeof chunk?.seq !== 'number' || typeof chunk?.line !== 'string') continue;
    await appendChunk(id, { seq: chunk.seq, stream: chunk.stream === 'stderr' ? 'stderr' : 'stdout', line: chunk.line.slice(0, 2_000_000) });
  }
  if (payload.result) {
    await finishJob(id, {
      code: Number(payload.result.code ?? -1),
      stdout: String(payload.result.stdout ?? ''),
      stderr: String(payload.result.stderr ?? ''),
      timedOut: Boolean(payload.result.timedOut),
      error: payload.result.error ? String(payload.result.error) : undefined,
    });
  }
  await touchAgent(agent.id);
  return Response.json({ ok: true });
}
