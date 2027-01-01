import type { Prisma } from '@prisma/client';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import { fitSubjectContext } from '@/core/claude/subject';
import type { RunDiagnosisResult } from '@/core/delivery/diagnosis';
import { RUN_DIAGNOSIS_JSON_SCHEMA, RUN_DIAGNOSIS_JSON_SHAPE, changesBlock, diagnosisInstruction, diagnosisOf, diagnosisReport, logsBlock, runBlock, runDiagnosisSchema, workflowBlock } from '@/core/delivery/diagnosis';
import { describeError } from '@/core/format/errors';
import { createChat } from '@/services/claude/chat';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import { DeliveryError } from './errors';
import type { FailureLogs } from './logs';
import { failureLogs } from './logs';
import { providerOf } from './providers/index';

type RunRow = Prisma.PipelineRunGetPayload<{ include: { repository: { include: { credential: true } } } }>;

export interface RunEvidence {
  facts: string;
  logs: FailureLogs;
  workflow: { path: string; text: string } | null;
  changes: { since: string; at: number | null; files: { filename: string; status: string }[]; total: number } | null;
}

async function runRow(projectId: string, runId: string): Promise<RunRow> {
  const row = await prisma.pipelineRun.findFirst({ where: { id: runId, projectId }, include: { repository: { include: { credential: true } } } });
  if (!row) throw new DeliveryError('delivery.error.run');
  return row;
}

function patchablePath(row: RunRow): string | null {
  return row.repository.provider === 'github' ? row.workflowPath : null;
}

export async function runEvidence(row: RunRow): Promise<RunEvidence> {
  const provider = providerOf(row.repository);
  const { owner, name } = row.repository;
  const facts = runBlock({
    repository: `${owner}/${name}`,
    workflow: row.workflow,
    workflowPath: row.workflowPath,
    number: row.number,
    attempt: row.attempt,
    event: row.event,
    branch: row.branch,
    sha: row.sha,
    actor: row.actor,
    conclusion: row.conclusion,
    title: row.title,
    startedAt: row.startedAt?.getTime() ?? null,
    finishedAt: row.finishedAt?.getTime() ?? null,
  });
  const [logs, workflow, changes] = await Promise.all([
    failureLogs(row.id),
    row.workflowPath && provider.configFile
      ? provider
          .configFile(row.repository, row.workflowPath, row.sha)
          .catch(() => null)
      : Promise.resolve(null),
    (async () => {
      if (!row.sha || !row.workflowPath) return null;
      const green = await prisma.pipelineRun.findFirst({
        where: { repositoryId: row.repositoryId, workflowPath: row.workflowPath, conclusion: 'success', sha: { not: null }, startedAt: { lt: row.startedAt ?? new Date() } },
        orderBy: { startedAt: 'desc' },
        select: { sha: true, startedAt: true },
      });
      if (!green?.sha || green.sha === row.sha) return null;
      if (!provider.compare) return null;
      try {
        const files = await provider.compare(row.repository, green.sha, row.sha);
        if (!files) return null;
        return { since: green.sha, at: green.startedAt?.getTime() ?? null, files, total: files.length };
      } catch {
        return null;
      }
    })(),
  ]);
  return { facts, logs, workflow, changes };
}

export function evidenceContext(evidence: RunEvidence): string {
  return [evidence.facts, logsBlock(evidence.logs.jobs, evidence.logs.unavailable), workflowBlock(evidence.workflow), changesBlock(evidence.changes)].join('\n\n');
}

export type DiagnosisOutcome = { diagnosis: RunDiagnosisResult; analysisId: string; model: string } | { error: string };

export async function diagnoseRun(request: { projectId: string; userId: string; runId: string; language: OutputLanguage | null; pick?: { model?: string | null; effort?: string | null } | null }): Promise<DiagnosisOutcome> {
  let row: RunRow;
  try {
    row = await runRow(request.projectId, request.runId);
  } catch (error) {
    return { error: error instanceof DeliveryError ? error.key : describeError(error) };
  }
  const run = await claudeFor(request.projectId, 'runDiagnosis', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'delivery.pull.error.noAgent' : 'delivery.pull.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  let evidence: RunEvidence;
  try {
    evidence = await runEvidence(row);
  } catch (error) {
    return { error: providerOf(row.repository).failure(error).key };
  }
  const fullName = `${row.repository.owner}/${row.repository.name}`;
  const analysis = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine: run.engine,
      model: run.model,
      trigger: 'manual',
      kind: 'run',
      input: { effort: run.effort, language, label: `${fullName} ${row.workflow} #${row.number}`.slice(0, 200), repositoryId: row.repositoryId, runId: row.id, number: row.number, sha: row.sha, workflowPath: row.workflowPath },
      createdById: request.userId,
    },
  });
  try {
    const outcome = await structuredCall({
      target: target.target,
      schema: runDiagnosisSchema,
      jsonSchema: RUN_DIAGNOSIS_JSON_SCHEMA,
      jsonShape: RUN_DIAGNOSIS_JSON_SHAPE,
      context: evidenceContext(evidence),
      instruction: diagnosisInstruction(language),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no diagnosis.');
    const diagnosis = diagnosisOf(outcome.result, patchablePath(row));
    const model = outcome.model ?? run.model;
    await prisma.analysis.update({
      where: { id: analysis.id },
      data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: diagnosis.summary.slice(0, 1000) || null, text: diagnosisReport(diagnosis), actions: diagnosis as unknown as Prisma.InputJsonValue },
    });
    return { diagnosis, analysisId: analysis.id, model };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error) };
  }
}

export interface RunDiagnosisView {
  id: string;
  at: number;
  model: string | null;
  effort: string | null;
  status: string;
  diagnosis: RunDiagnosisResult | null;
  error: string | null;
}

export async function runDiagnoses(projectId: string, runId: string, take = 5): Promise<RunDiagnosisView[]> {
  const rows = await prisma.analysis.findMany({
    where: { projectId, kind: 'run', input: { path: ['runId'], equals: runId } },
    orderBy: { createdAt: 'desc' },
    take,
  });
  return rows.map((row) => {
    const parsed = row.status === 'SUCCEEDED' ? runDiagnosisSchema.safeParse(row.actions) : null;
    const input = row.input && typeof row.input === 'object' ? (row.input as Record<string, unknown>) : {};
    return {
      id: row.id,
      at: row.createdAt.getTime(),
      model: row.model,
      effort: typeof input.effort === 'string' ? input.effort : null,
      status: row.status,
      diagnosis: parsed?.success ? parsed.data : null,
      error: row.error,
    };
  });
}

export async function diagnosisPatch(projectId: string, analysisId: string): Promise<{ repositoryId: string; runId: string; path: string; content: string; explanation: string; summary: string } | null> {
  const row = await prisma.analysis.findFirst({ where: { id: analysisId, projectId, kind: 'run', status: 'SUCCEEDED' } });
  if (!row) return null;
  const parsed = runDiagnosisSchema.safeParse(row.actions);
  const input = row.input && typeof row.input === 'object' ? (row.input as Record<string, unknown>) : {};
  if (!parsed.success || !parsed.data.workflowPatch || typeof input.repositoryId !== 'string' || typeof input.runId !== 'string') return null;
  return { repositoryId: input.repositoryId, runId: input.runId, path: parsed.data.workflowPatch.path, content: parsed.data.workflowPatch.content, explanation: parsed.data.workflowPatch.explanation, summary: parsed.data.summary };
}

export async function startRunChat(request: { projectId: string; userId: string; runId: string; slug: string }): Promise<{ id: string } | { error: string }> {
  let row: RunRow;
  try {
    row = await runRow(request.projectId, request.runId);
  } catch (error) {
    return { error: error instanceof DeliveryError ? error.key : describeError(error) };
  }
  let context: string;
  try {
    context = evidenceContext(await runEvidence(row));
  } catch {
    context = runBlock({
      repository: `${row.repository.owner}/${row.repository.name}`,
      workflow: row.workflow,
      workflowPath: row.workflowPath,
      number: row.number,
      attempt: row.attempt,
      event: row.event,
      branch: row.branch,
      sha: row.sha,
      actor: row.actor,
      conclusion: row.conclusion,
      title: row.title,
      startedAt: row.startedAt?.getTime() ?? null,
      finishedAt: row.finishedAt?.getTime() ?? null,
    });
  }
  const latest = (await runDiagnoses(request.projectId, row.id, 1))[0];
  if (latest?.diagnosis) context = `${context}\n\n<earlier_diagnosis>\n${diagnosisReport(latest.diagnosis)}\n</earlier_diagnosis>`;
  const label = `${row.workflow} #${row.number}`;
  try {
    const chat = await createChat({
      projectId: request.projectId,
      subject: { kind: 'run', ref: row.id, label, href: `/p/${request.slug}/delivery?run=${row.id}`, context: fitSubjectContext(context) },
      title: `${label} · ${row.conclusion ?? row.status}`,
      userId: request.userId,
    });
    return { id: chat.id };
  } catch (error) {
    return { error: describeError(error) };
  }
}
