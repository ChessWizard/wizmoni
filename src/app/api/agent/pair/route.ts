import { AGENT_PROTOCOL_VERSION, type AgentPairRequest } from '@/core/agent/protocol';
import { audit } from '@/services/audit/log';
import { redeemPairing } from '@/services/agent/registry';

export const dynamic = 'force-dynamic';

/**
 * A machine introduces itself with the code its owner read off the screen. The only agent
 * endpoint without a bearer token, because the token is what it comes here for.
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Partial<AgentPairRequest> | null;
  if (!body || typeof body.code !== 'string') return Response.json({ error: 'bad-request' }, { status: 400 });
  if (Number(body.protocol) !== AGENT_PROTOCOL_VERSION) return Response.json({ error: 'protocol', expected: AGENT_PROTOCOL_VERSION }, { status: 409 });
  const paired = await redeemPairing({
    code: body.code,
    hostname: String(body.hostname ?? '').slice(0, 120),
    platform: String(body.platform ?? '').slice(0, 60),
    agentVersion: String(body.agentVersion ?? '').slice(0, 40),
    protocol: AGENT_PROTOCOL_VERSION,
  });
  if (!paired) return Response.json({ error: 'code' }, { status: 403 });
  await audit('agent.paired', { machine: paired.agent.name, hostname: paired.agent.hostname ?? '' }, { userId: paired.agent.userId });
  return Response.json({ token: paired.token, agentId: paired.agent.id, agentName: paired.agent.name, userName: paired.userName });
}
