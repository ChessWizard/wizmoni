import { isPeriodicAnalysis } from '@/core/claude/periodic';
import type { AnalysisKind, Effort, OutputLanguage } from '@/core/claude/prompts';
import { ANALYSIS_KINDS, EFFORTS, isOutputLanguage } from '@/core/claude/prompts';
import { textProblem } from '@/core/claude/text';
import { securitySubjectSchema } from '@/core/security/subjects';
import { prisma } from '@/services/db/client';
import { copyAnalysisFiles } from '@/services/files/store';
import type { FollowUp } from './analysis';
import { startAnalysis } from './analysis';
import { startPeriodic } from './periodic';
import { playbookFor, reusePlaybook } from './playbooks';

export interface CallPick {
  model?: string | null;
  effort?: Effort | null;
  language?: OutputLanguage | null;
}

export type Started = { id: string; reused: boolean } | { error: string };

interface StoredInput {
  effort?: unknown;
  language?: unknown;
  label?: unknown;
  report?: unknown;
  periodic?: unknown;
  subject?: unknown;
  followUp?: FollowUp;
}

function isAnalysisKind(kind: string): kind is AnalysisKind {
  return (ANALYSIS_KINDS as readonly string[]).includes(kind);
}

export async function askAboutFinding(input: { findingId: string; userId: string; pick?: CallPick | null; fresh?: boolean }): Promise<Started> {
  const finding = await prisma.finding.findUnique({ where: { id: input.findingId } });
  if (!finding) return { error: 'claudeAsk.error.missing' };
  const running = await prisma.analysis.findFirst({ where: { findingId: finding.id, status: 'RUNNING', kind: 'finding' }, orderBy: { createdAt: 'desc' }, select: { id: true, input: true } });
  if (running && !(running.input as StoredInput | null)?.followUp) return { id: running.id, reused: false };
  const language: OutputLanguage = isOutputLanguage(input.pick?.language) ? input.pick.language : 'en';
  if (!input.fresh) {
    const playbook = await playbookFor(finding, language);
    if (playbook) {
      const reused = await reusePlaybook(playbook, finding, 'manual', input.userId);
      if (reused) return { id: reused.analysisId, reused: true };
    }
  }
  const id = await startAnalysis({
    projectId: finding.projectId,
    findingId: finding.id,
    resourceId: finding.resourceId,
    userId: input.userId,
    trigger: 'manual',
    kind: 'finding',
    model: input.pick?.model ?? null,
    effort: input.pick?.effort ?? null,
    language,
  });
  return { id, reused: false };
}

export async function followUpAnalysis(input: { analysisId: string; question: string; userId: string; pick?: CallPick | null; files?: readonly string[] }): Promise<Started> {
  const question = input.question.trim();
  if (!question && !input.files?.length) return { error: 'claudeAsk.error.empty' };
  const long = textProblem(question);
  if (long) return { error: long };
  const parent = await prisma.analysis.findUnique({ where: { id: input.analysisId } });
  if (!parent) return { error: 'claudeAsk.error.missing' };
  if (!isAnalysisKind(parent.kind) || isPeriodicAnalysis((parent.input as StoredInput | null)?.periodic)) return { error: 'claudeAsk.error.kind' };
  if (parent.status !== 'SUCCEEDED') return { error: 'claudeAsk.error.notDone' };
  const stored = (parent.input ?? {}) as StoredInput;
  const rootId = stored.followUp?.rootId ?? parent.id;
  const busy = await prisma.analysis.count({ where: { projectId: parent.projectId, status: 'RUNNING', input: { path: ['followUp', 'rootId'], equals: rootId } } });
  if (busy) return { error: 'claudeAsk.error.running' };
  const language = isOutputLanguage(input.pick?.language) ? input.pick.language : isOutputLanguage(stored.language) ? stored.language : null;
  const id = await startAnalysis({
    projectId: parent.projectId,
    findingId: parent.findingId,
    resourceId: parent.resourceId,
    userId: input.userId,
    trigger: 'manual',
    kind: parent.kind,
    model: input.pick?.model ?? null,
    effort: input.pick?.effort ?? null,
    language,
    report: stored.report,
    label: typeof stored.label === 'string' ? stored.label : null,
    subject: securitySubjectSchema.safeParse(stored.subject).data ?? null,
    followUp: { parentId: parent.id, rootId, question },
    files: input.files,
  });
  return { id, reused: false };
}

export async function retryAnalysis(input: { analysisId: string; userId: string }): Promise<Started> {
  const row = await prisma.analysis.findUnique({ where: { id: input.analysisId } });
  if (!row) return { error: 'claudeAsk.error.missing' };
  const stored = (row.input ?? {}) as StoredInput;
  if (isPeriodicAnalysis(stored.periodic)) {
    const started = await startPeriodic({ analysis: stored.periodic, projectId: row.projectId, trigger: 'manual', userId: input.userId });
    if ('id' in started) return { id: started.id, reused: false };
    if ('skipped' in started) return { error: 'claudeAnalyses.error.empty' };
    return started;
  }
  if (!isAnalysisKind(row.kind) || row.reused) return { error: 'analysisDetail.retry.elsewhere' };
  const id = await startAnalysis({
    projectId: row.projectId,
    findingId: row.findingId,
    resourceId: row.resourceId,
    userId: input.userId,
    trigger: 'manual',
    kind: row.kind,
    model: row.model,
    effort: (EFFORTS as readonly unknown[]).includes(stored.effort) ? (stored.effort as Effort) : null,
    language: isOutputLanguage(stored.language) ? stored.language : null,
    report: stored.report,
    label: typeof stored.label === 'string' ? stored.label : null,
    subject: securitySubjectSchema.safeParse(stored.subject).data ?? null,
    followUp: stored.followUp ?? null,
    files: await copyAnalysisFiles(row.id),
  });
  return { id, reused: false };
}
