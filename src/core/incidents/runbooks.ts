import { z } from 'zod';
import type { Severity } from '../rules/types';
import { SEVERITIES, severityRank } from '../rules/types';
import { globMatch } from './silence';

export const runbookActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('flow'), flowId: z.string().min(1, { message: 'runbook.error.flow' }) }),
  z.object({ type: z.literal('link'), url: z.url({ message: 'runbook.error.url' }) }),
  z.object({ type: z.literal('command'), command: z.string().trim().min(1, { message: 'runbook.error.command' }).max(4000) }),
  z.object({ type: z.literal('analysis') }),
]);
export type RunbookAction = z.infer<typeof runbookActionSchema>;

export const runbookStepSchema = z.object({
  id: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1, { message: 'runbook.error.stepTitle' }).max(200),
  body: z.string().max(8000).default(''),
  action: runbookActionSchema.default({ type: 'none' }),
});
export type RunbookStep = z.infer<typeof runbookStepSchema>;

export const runbookMatchSchema = z.object({
  ruleKeys: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  resourceIds: z.array(z.string().min(1)).max(200).default([]),
  kinds: z.array(z.string().min(1)).max(20).default([]),
  minSeverity: z.enum(SEVERITIES).optional(),
});
export type RunbookMatch = z.infer<typeof runbookMatchSchema>;

export const runbookSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  match: runbookMatchSchema,
  steps: z.array(runbookStepSchema).min(1).max(40),
});
export type RunbookInput = z.input<typeof runbookSchema>;

export interface RunbookSubject {
  ruleKey: string;
  resourceId: string | null;
  kind: string | null;
  severity: Severity;
}

export function readMatch(value: unknown): RunbookMatch {
  const parsed = runbookMatchSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : runbookMatchSchema.parse({});
}

export function readSteps(value: unknown): RunbookStep[] {
  const parsed = z.array(runbookStepSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function runbookMatches(match: RunbookMatch, subject: RunbookSubject): boolean {
  if (match.minSeverity && severityRank(subject.severity) < severityRank(match.minSeverity)) return false;
  if (match.ruleKeys.length && !match.ruleKeys.some((pattern) => globMatch(pattern, subject.ruleKey))) return false;
  if (match.resourceIds.length && (!subject.resourceId || !match.resourceIds.includes(subject.resourceId))) return false;
  if (match.kinds.length && (!subject.kind || !match.kinds.includes(subject.kind))) return false;
  return true;
}

export function runbookSpecificity(match: RunbookMatch): number {
  const exactRules = match.ruleKeys.filter((key) => !key.includes('*')).length;
  return (exactRules ? 8 : match.ruleKeys.length ? 4 : 0) + (match.resourceIds.length ? 2 : 0) + (match.kinds.length ? 1 : 0);
}

export function matchingRunbooks<T extends { match: RunbookMatch }>(runbooks: T[], subjects: RunbookSubject[]): T[] {
  return runbooks
    .filter((runbook) => subjects.some((subject) => runbookMatches(runbook.match, subject)))
    .sort((a, b) => runbookSpecificity(b.match) - runbookSpecificity(a.match));
}

export function stepProgress(events: { kind: string; detail: unknown; at: number; userId: string | null }[]): Map<string, { done: boolean; at: number; userId: string | null }> {
  const state = new Map<string, { done: boolean; at: number; userId: string | null }>();
  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    if (event.kind !== 'runbook.step') continue;
    const detail = event.detail as { runbookId?: string; stepId?: string; done?: boolean };
    if (!detail.runbookId || !detail.stepId) continue;
    state.set(`${detail.runbookId}:${detail.stepId}`, { done: Boolean(detail.done), at: event.at, userId: event.userId });
  }
  return state;
}
