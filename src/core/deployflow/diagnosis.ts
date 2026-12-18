import { z } from 'zod';
import type { OutputLanguage } from '../claude/prompts';
import { languageInstruction } from '../claude/prompts';
import type { FlowDefinition } from './model';
import type { StepStates } from './run';

export const FLOW_FAILURE_CAUSES = ['pipeline', 'test', 'regression', 'finding', 'rejected', 'timeout', 'start', 'configuration', 'unknown'] as const;
export const RETRY_ADVICE = ['now', 'afterFix', 'no'] as const;

export const flowDiagnosisSchema = z.object({
  summary: z.string(),
  failedStep: z.string().nullable().default(null),
  cause: z.enum(FLOW_FAILURE_CAUSES),
  explanation: z.string(),
  actions: z.array(z.object({ title: z.string(), detail: z.string() })).default([]),
  retry: z.enum(RETRY_ADVICE),
  rollback: z.string().nullable().default(null),
});
export type FlowDiagnosis = z.infer<typeof flowDiagnosisSchema>;

export const FLOW_DIAGNOSIS_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(flowDiagnosisSchema));

export const FLOW_DIAGNOSIS_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "failedStep": string|null, "cause": "pipeline"|"test"|"regression"|"finding"|"rejected"|"timeout"|"start"|"configuration"|"unknown", "explanation": string, "actions": [{"title": string, "detail": string}], "retry": "now"|"afterFix"|"no", "rollback": string|null}`;

export function flowDiagnosisInstruction(language: OutputLanguage): string {
  return [
    'A release flow failed. <flow_run> lists every step with its state, timing and error; the blocks after it hold the evidence for the steps that failed: the deploy pipeline\'s logs and changes, a test run\'s result, a regression check or a finding.',
    'Explain why the release failed: failedStep is the id of the step that stopped it (the first failure that was not optional), cause what kind of failure it was, explanation what went wrong in that step and why, grounded in the evidence, quoting the log line or result that shows it. When the evidence is not enough, say what is missing instead of guessing.',
    'actions: what to do next, in order, each with a short title and a concrete detail (what to change, where, or what to check). retry: "now" when running the flow again should work as is (a flaky step, a timeout on a slow pipeline), "afterFix" when something has to change first, "no" when the release should not go out.',
    'rollback: when steps that already shipped leave the system in a mixed state (a service deployed while one it depends on was not), say what to roll back or keep in one or two sentences; otherwise null.',
    'summary: one or two sentences a person can act on.',
    languageInstruction(language),
  ].join('\n');
}

export function flowRunBlock(run: { name: string; trigger: string; startedAt: number; endedAt: number | null; error: string | null }, definition: FlowDefinition, states: StepStates, selection: readonly string[]): string {
  const lines = [`<flow_run name="${run.name}" trigger="${run.trigger}" started="${new Date(run.startedAt).toISOString()}"${run.endedAt ? ` ended="${new Date(run.endedAt).toISOString()}"` : ''}${run.error ? ` error="${run.error}"` : ''}${selection.length ? ` partial="${selection.join(',')}"` : ''}>`];
  for (const step of definition.steps) {
    const state = states[step.id];
    const took = state.startedAt !== null && state.endedAt !== null ? ` took ${Math.round((state.endedAt - state.startedAt) / 1000)}s` : '';
    const target = step.kind === 'deploy' ? ` link ${step.linkId}${step.ref ? ` ref ${step.ref}` : ''}` : step.kind === 'gate' ? ` ${step.check} on ${step.resourceId}` : step.kind === 'test' ? ` scenario ${step.scenarioId}` : '';
    lines.push(`- ${step.id} (${step.kind}${target}) "${step.name}" needs [${step.needs.join(', ')}] onFailure ${step.onFailure}: ${state.status}${took}${state.error ? ` error ${state.error}` : ''}${state.detail ? ` detail ${state.detail}` : ''}${state.rolledBack ? ' rolled back' : ''}`);
  }
  lines.push('</flow_run>');
  return lines.join('\n');
}

export function diagnosisOfFlow(raw: FlowDiagnosis, known: ReadonlySet<string>): FlowDiagnosis {
  return {
    summary: raw.summary.trim().slice(0, 1000),
    failedStep: raw.failedStep && known.has(raw.failedStep) ? raw.failedStep : null,
    cause: raw.cause,
    explanation: raw.explanation.trim().slice(0, 4000),
    actions: raw.actions
      .map((action) => ({ title: action.title.trim().slice(0, 200), detail: action.detail.trim().slice(0, 1500) }))
      .filter((action) => action.title)
      .slice(0, 8),
    retry: raw.retry,
    rollback: raw.rollback?.trim().slice(0, 1000) || null,
  };
}

export function flowDiagnosisReport(diagnosis: FlowDiagnosis): string {
  return [diagnosis.summary, diagnosis.explanation, ...diagnosis.actions.map((action) => `- ${action.title}: ${action.detail}`), diagnosis.rollback ? `Rollback: ${diagnosis.rollback}` : '', `Retry: ${diagnosis.retry}`].filter(Boolean).join('\n');
}
