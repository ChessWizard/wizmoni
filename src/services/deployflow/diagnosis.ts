import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import type { FlowDiagnosis } from '@/core/deployflow/diagnosis';
import { FLOW_DIAGNOSIS_JSON_SCHEMA, FLOW_DIAGNOSIS_JSON_SHAPE, diagnosisOfFlow, flowDiagnosisInstruction, flowDiagnosisReport, flowDiagnosisSchema, flowRunBlock } from '@/core/deployflow/diagnosis';
import { statesOf } from '@/core/deployflow/run';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { evidenceContext, runEvidence } from '@/services/delivery/diagnosis';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import { definitionOf } from './flows';

const EVIDENCE_LIMIT = 200_000;
const KIND = 'deployflow-diagnosis';

async function stepEvidence(projectId: string, runStartedAt: Date, step: { id: string; kind: string; resourceId?: string }, state: { pipelineRunId: string | null; testRunId: string | null; detail: string | null }): Promise<string | null> {
  if (step.kind === 'deploy' && state.pipelineRunId) {
    const row = await prisma.pipelineRun.findFirst({ where: { id: state.pipelineRunId, projectId }, include: { repository: { include: { credential: true } } } });
    if (!row) return null;
    const evidence = await runEvidence(row).catch(() => null);
    return evidence ? `<step_evidence step="${step.id}">\n${evidenceContext(evidence)}\n</step_evidence>` : null;
  }
  if (step.kind === 'test' && state.testRunId) {
    const test = await prisma.testRun.findFirst({ where: { id: state.testRunId, projectId }, select: { name: true, verdict: true, endReason: true, summary: true, steps: true } });
    if (!test) return null;
    return `<step_evidence step="${step.id}">\nTest ${test.name}: verdict ${test.verdict ?? 'none'}${test.endReason ? `, ended because ${test.endReason}` : ''}\nSummary: ${JSON.stringify(test.summary).slice(0, 6000)}\nSteps: ${JSON.stringify(test.steps).slice(0, 8000)}\n</step_evidence>`;
  }
  if (step.kind === 'gate' && step.resourceId) {
    const [check, findings] = await Promise.all([
      prisma.deployCheck.findFirst({ where: { resourceId: step.resourceId, projectId, checkedAt: { gte: runStartedAt } }, orderBy: { checkedAt: 'desc' }, select: { status: true, results: true, windowMin: true, loadChangePct: true } }),
      prisma.finding.findMany({ where: { resourceId: step.resourceId, projectId, firstSeenAt: { gte: runStartedAt } }, orderBy: { firstSeenAt: 'asc' }, take: 10, select: { ruleKey: true, severity: true, subject: true, params: true } }),
    ]);
    const lines = [`<step_evidence step="${step.id}">`];
    if (check) lines.push(`Regression check: ${check.status} over ${check.windowMin} min${check.loadChangePct !== null ? `, load changed ${Math.round(check.loadChangePct)}%` : ''}\n${JSON.stringify(check.results).slice(0, 6000)}`);
    for (const finding of findings) lines.push(`Finding ${finding.ruleKey} (${finding.severity}) ${finding.subject}: ${JSON.stringify(finding.params).slice(0, 600)}`);
    if (lines.length === 1) lines.push(state.detail ? `Detail: ${state.detail}` : 'No regression check or finding was recorded.');
    lines.push('</step_evidence>');
    return lines.join('\n');
  }
  return null;
}

export type FlowDiagnosisOutcome = { diagnosis: FlowDiagnosis; analysisId: string; model: string } | { error: string; analysisId?: string };

export async function diagnoseFlowRun(request: { projectId: string; userId: string; runId: string; language: OutputLanguage | null; pick?: { model?: string | null; effort?: string | null } | null }): Promise<FlowDiagnosisOutcome> {
  const row = await prisma.deployFlowRun.findFirst({ where: { id: request.runId, projectId: request.projectId } });
  if (!row) return { error: 'deployflow.error.missing' };
  if (row.status !== 'failure') return { error: 'deployflow.diagnosis.error.notFailed' };
  const definition = definitionOf(row.definition);
  if (!definition) return { error: 'deployflow.error.invalid' };
  const run = await claudeFor(request.projectId, 'deployFlows', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'deployflow.plan.error.noAgent' : 'deployflow.plan.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  const analysis = await prisma.analysis.create({
    data: { projectId: request.projectId, engine: run.engine, model: run.model, trigger: 'manual', kind: KIND, input: { effort: run.effort, language, label: row.name.slice(0, 200), runId: row.id }, createdById: request.userId },
  });
  try {
    const states = statesOf(row.steps, definition);
    const failed = definition.steps.filter((step) => states[step.id].status === 'failure');
    const evidence: string[] = [];
    let left = EVIDENCE_LIMIT;
    for (const step of failed) {
      const block = await stepEvidence(request.projectId, row.startedAt, { id: step.id, kind: step.kind, resourceId: step.kind === 'gate' ? step.resourceId : undefined }, states[step.id]);
      if (!block) continue;
      const piece = block.length > left ? `${block.slice(0, Math.max(0, left))}\n[cut]` : block;
      left -= piece.length;
      evidence.push(piece);
      if (left <= 0) break;
    }
    const context = [flowRunBlock({ name: row.name, trigger: row.trigger, startedAt: row.startedAt.getTime(), endedAt: row.endedAt?.getTime() ?? null, error: row.error }, definition, states, row.selection), ...evidence].join('\n\n');
    const outcome = await structuredCall({
      target: target.target,
      schema: flowDiagnosisSchema,
      jsonSchema: FLOW_DIAGNOSIS_JSON_SCHEMA,
      jsonShape: FLOW_DIAGNOSIS_JSON_SHAPE,
      context,
      instruction: flowDiagnosisInstruction(language),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no diagnosis.');
    const diagnosis = diagnosisOfFlow(outcome.result, new Set(definition.steps.map((step) => step.id)));
    const model = outcome.model ?? run.model;
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: diagnosis.summary || null, text: flowDiagnosisReport(diagnosis), actions: diagnosis as object } });
    return { diagnosis, analysisId: analysis.id, model };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error), analysisId: analysis.id };
  }
}

export interface FlowDiagnosisView {
  id: string;
  status: string;
  model: string | null;
  at: number;
  diagnosis: FlowDiagnosis | null;
  error: string | null;
}

export async function flowDiagnoses(projectId: string, runId: string): Promise<FlowDiagnosisView[]> {
  const rows = await prisma.analysis.findMany({ where: { projectId, kind: KIND, input: { path: ['runId'], equals: runId } }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, status: true, model: true, createdAt: true, actions: true, error: true } });
  return rows.map((row) => {
    const parsed = flowDiagnosisSchema.safeParse(row.actions);
    return { id: row.id, status: row.status, model: row.model, at: row.createdAt.getTime(), diagnosis: parsed.success ? parsed.data : null, error: row.error };
  });
}
