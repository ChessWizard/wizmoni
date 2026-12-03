import { AGENT_POLL_MS, AGENT_PROTOCOL_VERSION, type AgentHello } from '@/core/agent/protocol';
import { agentForToken, bearer, recordHello } from '@/services/agent/registry';

export const dynamic = 'force-dynamic';

/** The heartbeat and the inventory in one call, so what wizmoni knows of a machine is never older than whether it is there. */
export async function POST(request: Request): Promise<Response> {
  const agent = await agentForToken(bearer(request.headers.get('authorization')));
  if (!agent) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const hello = (await request.json().catch(() => null)) as AgentHello | null;
  if (!hello) return Response.json({ error: 'bad-request' }, { status: 400 });
  if (Number(hello.protocol) !== AGENT_PROTOCOL_VERSION) return Response.json({ error: 'protocol', expected: AGENT_PROTOCOL_VERSION }, { status: 409 });
  const saved = await recordHello(agent.id, hello);
  return Response.json({ ok: true, agentId: saved.id, agentName: saved.name, protocol: AGENT_PROTOCOL_VERSION, pollMs: AGENT_POLL_MS });
}
