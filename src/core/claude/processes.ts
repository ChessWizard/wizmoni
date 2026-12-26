import { z } from 'zod';
import { MODEL_PATTERN } from './models';
import type { PeriodicAnalysis } from './periodic';
import type { Effort, Engine } from './prompts';
import { EFFORTS, OUTPUT_LANGUAGES } from './prompts';
import type { AssistantSettings } from './scopes';

export const CLAUDE_PROCESSES = ['chat', 'analysis', 'auto', 'review', 'security', 'postmortem', 'dashboards', 'helpCenter', 'pullImpact', 'runDiagnosis', 'workflows', 'conflicts', 'deployFlows', 'systemReview', 'forecastReview', 'whatifReview'] as const;
export type ClaudeProcess = (typeof CLAUDE_PROCESSES)[number];

export const PROCESS_GROUPS: readonly { key: 'assistant' | 'operations' | 'planning' | 'delivery'; processes: readonly ClaudeProcess[] }[] = [
  { key: 'assistant', processes: ['chat', 'analysis'] },
  { key: 'operations', processes: ['auto', 'review', 'security', 'postmortem', 'dashboards', 'helpCenter'] },
  { key: 'planning', processes: ['systemReview', 'forecastReview', 'whatifReview'] },
  { key: 'delivery', processes: ['pullImpact', 'runDiagnosis', 'workflows', 'conflicts', 'deployFlows'] },
];

export const PERIODIC_PROCESS: Record<PeriodicAnalysis, ClaudeProcess> = { system: 'systemReview', forecast: 'forecastReview', whatif: 'whatifReview' };

export function isClaudeProcess(value: unknown): value is ClaudeProcess {
  return typeof value === 'string' && (CLAUDE_PROCESSES as readonly string[]).includes(value);
}

export const processChoiceSchema = z.object({
  model: z.string().trim().regex(MODEL_PATTERN).nullable().catch(null).default(null),
  effort: z.enum(EFFORTS).nullable().catch(null).default(null),
});
export type ProcessChoice = z.infer<typeof processChoiceSchema>;

export const projectClaudeSchema = z.object({
  processes: z
    .record(z.string(), processChoiceSchema)
    .catch({})
    .default({})
    .transform((value) => Object.fromEntries(Object.entries(value).filter(([key]) => isClaudeProcess(key))) as Partial<Record<ClaudeProcess, ProcessChoice>>),
});
export type ProjectClaude = z.infer<typeof projectClaudeSchema>;

export const projectClaudeInputSchema = z.object({
  processes: z.partialRecord(
    z.enum(CLAUDE_PROCESSES),
    z.object({
      model: z
        .string()
        .trim()
        .max(100)
        .transform((value) => value || null)
        .nullable()
        .default(null)
        .refine((value) => value === null || MODEL_PATTERN.test(value), 'claudeProcess.error.model'),
      effort: z.enum(EFFORTS).nullable().default(null),
    }),
  ),
});
export type ProjectClaudeInput = z.infer<typeof projectClaudeInputSchema>;

export function baseScope(settings: AssistantSettings, process: ClaudeProcess): { model: string; effort: Effort } {
  if (process === 'chat') return settings.chat;
  if (process === 'auto') return settings.auto;
  if (process === 'review') return settings.review;
  if (process === 'systemReview') return settings.periodic.system;
  if (process === 'forecastReview') return settings.periodic.forecast;
  if (process === 'whatifReview') return settings.periodic.whatif;
  return settings.analysis;
}

export function processEngine(settings: AssistantSettings, process: ClaudeProcess): Engine {
  if (process === 'auto' || process === 'review' || process === 'systemReview' || process === 'forecastReview' || process === 'whatifReview') return 'api';
  if (process === 'chat') return settings.chat.engine;
  return settings.analysis.engine;
}

export type ChoiceSource = 'call' | 'project' | 'global';

export interface ResolvedChoice {
  model: string;
  effort: Effort;
  modelFrom: ChoiceSource;
  effortFrom: ChoiceSource;
}

export function resolveChoice(settings: AssistantSettings, project: ProjectClaude | null, process: ClaudeProcess, picked?: { model?: string | null; effort?: string | null } | null): ResolvedChoice {
  const base = baseScope(settings, process);
  const saved = project?.processes[process] ?? null;
  const pickedModel = picked?.model && MODEL_PATTERN.test(picked.model.trim()) ? picked.model.trim() : null;
  const pickedEffort = picked?.effort && (EFFORTS as readonly string[]).includes(picked.effort) ? (picked.effort as Effort) : null;
  return {
    model: pickedModel ?? saved?.model ?? base.model,
    effort: pickedEffort ?? saved?.effort ?? base.effort,
    modelFrom: pickedModel ? 'call' : saved?.model ? 'project' : 'global',
    effortFrom: pickedEffort ? 'call' : saved?.effort ? 'project' : 'global',
  };
}

export const claudePickSchema = z.object({
  model: z.string().trim().regex(MODEL_PATTERN).nullable().optional().catch(null),
  effort: z.enum(EFFORTS).nullable().optional().catch(null),
  language: z.enum(OUTPUT_LANGUAGES).nullable().optional().catch(null),
});
export type ClaudePick = z.infer<typeof claudePickSchema>;

export function processOfTrigger(trigger: 'manual' | 'auto' | 'review'): ClaudeProcess {
  if (trigger === 'auto') return 'auto';
  if (trigger === 'review') return 'review';
  return 'analysis';
}
