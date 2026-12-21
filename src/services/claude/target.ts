import { analysisEngine } from '@/core/claude/scopes';
import { readyAgentFor } from '@/services/agent/registry';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { StructuredTarget } from './engines';

export async function analysisTarget(userId: string, errors: { noAgent: string; noKey: string }): Promise<{ target: StructuredTarget; engine: string } | { error: string }> {
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  if (engine === 'claude-code') return { target: { engine: 'claude-code' }, engine };
  if (engine === 'agent') {
    const agent = await readyAgentFor(userId);
    if (!agent) return { error: errors.noAgent };
    return { target: { engine: 'agent', agentId: agent.id, machine: agent.name }, engine };
  }
  const { key } = await anthropicKey();
  if (!key) return { error: errors.noKey };
  return { target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks }, engine };
}
