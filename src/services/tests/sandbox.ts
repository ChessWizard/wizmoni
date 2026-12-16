import type { Agent } from '@prisma/client';
import { isAgentOnline } from '@/core/agent/protocol';
import { agentSupportsSandbox } from '@/core/agent/sandbox';
import type { AgentFacts, Note } from '@/core/tests/sandbox';
import { draftSandbox, sandboxReadiness } from '@/core/tests/sandbox';
import type { SandboxSpec } from '@/core/agent/sandbox';
import { listAgents, sandboxOf } from '@/services/agent/registry';
import { sandboxFacts } from './facts';

function factsOf(agent: Agent, now: number): AgentFacts {
  return { online: !agent.revokedAt && isAgentOnline(agent.lastSeenAt, now), version: agent.version, sandbox: sandboxOf(agent) };
}

function usable(agent: Agent, now: number): boolean {
  const facts = factsOf(agent, now);
  return facts.online && agentSupportsSandbox(facts.version) && facts.sandbox.enabled && facts.sandbox.docker.available;
}

export async function sandboxAgentFor(userId: string, now = Date.now()): Promise<{ id: string; name: string } | null> {
  const agents = await listAgents(userId);
  const agent = agents.find((item) => usable(item, now));
  return agent ? { id: agent.id, name: agent.name } : null;
}

export async function agentFactsFor(userId: string, now = Date.now()): Promise<(AgentFacts & { name: string }) | null> {
  const agents = await listAgents(userId);
  const best = agents.find((item) => usable(item, now)) ?? agents.find((item) => factsOf(item, now).online) ?? agents[0];
  return best ? { ...factsOf(best, now), name: best.name } : null;
}

export async function readinessFor(userId: string, spec: unknown): Promise<{ agent: string | null; reasons: Note[] }> {
  const agent = await agentFactsFor(userId);
  return { agent: agent?.name ?? null, reasons: sandboxReadiness(agent, spec) };
}

export async function draftSpec(projectId: string, resourceId: string): Promise<{ spec: SandboxSpec; notes: Note[] } | null> {
  const facts = await sandboxFacts(projectId, resourceId);
  if (!facts) return null;
  const draft = draftSandbox(facts.primary, facts.dependencies);
  return { spec: draft.spec, notes: [...facts.notes, ...draft.notes] };
}
