import { AGENT_POLL_MS } from '@/core/agent/protocol';
import { claimNext } from '@/services/agent/jobs';
import { agentForToken, bearer, touchAgent } from '@/services/agent/registry';

export const dynamic = 'force-dynamic';

const TICK_MS = 500;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * The machine asks for work and the request waits instead of returning empty: the
 * connection is already open and outbound, so nothing is forwarded to the machine. The
 * wait stays inside every proxy's idle timeout, and the poll doubles as a heartbeat.
 */
export async function GET(request: Request): Promise<Response> {
  const agent = await agentForToken(bearer(request.headers.get('authorization')));
  if (!agent) return Response.json({ error: 'unauthorized' }, { status: 401 });
  await touchAgent(agent.id);
  const asked = Number(new URL(request.url).searchParams.get('wait'));
  const waitMs = Math.min(Number.isFinite(asked) && asked >= 0 ? asked : AGENT_POLL_MS, AGENT_POLL_MS);
  const deadline = Date.now() + waitMs;
  do {
    if (request.signal.aborted) return Response.json({ job: null });
    const job = await claimNext(agent.id);
    if (job) return Response.json({ job });
    await pause(TICK_MS, request.signal);
  } while (Date.now() < deadline);
  return Response.json({ job: null });
}
