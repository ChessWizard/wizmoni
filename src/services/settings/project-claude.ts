import type { ClaudeProcess, ProjectClaude, ProjectClaudeInput, ResolvedChoice } from '@/core/claude/processes';
import { processEngine, projectClaudeSchema, resolveChoice } from '@/core/claude/processes';
import type { Engine } from '@/core/claude/prompts';
import type { AssistantSettings } from '@/core/claude/scopes';
import { readyAgentFor } from '@/services/agent/registry';
import type { StructuredTarget } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { anthropicKey, assistantSettings } from './settings';

export async function projectClaude(projectId: string): Promise<ProjectClaude> {
  const row = await prisma.project.findUnique({ where: { id: projectId }, select: { claudeSettings: true } });
  return projectClaudeSchema.parse(row?.claudeSettings ?? {});
}

export async function saveProjectClaude(projectId: string, input: ProjectClaudeInput): Promise<ProjectClaude> {
  const processes = Object.fromEntries(Object.entries(input.processes).filter(([, choice]) => choice && (choice.model || choice.effort)));
  const value = projectClaudeSchema.parse({ processes });
  await prisma.project.update({ where: { id: projectId }, data: { claudeSettings: value as object } });
  return value;
}

export interface ClaudeRun extends ResolvedChoice {
  settings: AssistantSettings;
  engine: Engine;
}

export async function claudeFor(projectId: string, process: ClaudeProcess, picked?: { model?: string | null; effort?: string | null } | null): Promise<ClaudeRun> {
  const [settings, project] = await Promise.all([assistantSettings(), projectClaude(projectId)]);
  return { ...resolveChoice(settings, project, process, picked), settings, engine: processEngine(settings, process) };
}

export type TargetOutcome = { target: StructuredTarget; machine: string | null } | { error: 'noAgent' | 'noKey' };

export async function claudeTarget(run: Pick<ClaudeRun, 'engine' | 'settings'>, userId: string | null): Promise<TargetOutcome> {
  if (run.engine === 'claude-code') return { target: { engine: 'claude-code' }, machine: null };
  if (run.engine === 'agent') {
    const agent = userId ? await readyAgentFor(userId) : null;
    if (!agent) return { error: 'noAgent' };
    return { target: { engine: 'agent', agentId: agent.id, machine: agent.name }, machine: agent.name };
  }
  const { key } = await anthropicKey();
  if (!key) return { error: 'noKey' };
  return { target: { engine: 'api', apiKey: key, fallbacks: run.settings.fallbacks }, machine: null };
}
