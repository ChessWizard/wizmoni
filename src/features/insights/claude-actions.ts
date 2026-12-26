'use server';

import { allows } from '@/core/auth/claims';
import { z } from 'zod';
import { MODEL_PATTERN } from '@/core/claude/models';
import { isPeriodicAnalysis } from '@/core/claude/periodic';
import { EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { audit } from '@/services/audit/log';
import type { Feature } from '@/core/auth/features';
import { requireAnyFeature, requireFeature } from '@/services/auth/guard';
import type { Started } from '@/services/claude/ask';
import { QUESTION_LIMIT, askAboutFinding, followUpAnalysis, retryAnalysis } from '@/services/claude/ask';
import type { AnalysisDetail } from '@/services/claude/detail';
import { analysisDetail } from '@/services/claude/detail';
import type { AssessmentState } from '@/services/claude/periodic';
import { assessmentState, startPeriodic } from '@/services/claude/periodic';
import { prisma } from '@/services/db/client';
import { fileIdsSchema, withClaimedFiles } from '@/services/files/request';

const idSchema = z.string().trim().min(1).max(64);

const pickSchema = z
  .object({
    model: z.string().trim().regex(MODEL_PATTERN).nullable().optional().catch(null),
    effort: z.enum(EFFORTS).nullable().optional().catch(null),
    language: z.enum(OUTPUT_LANGUAGES).nullable().optional().catch(null),
  })
  .catch({});

export type DetailPayload = AnalysisDetail & { canOperate: boolean };

async function forAnalysis(id: string, feature: Feature) {
  const row = await prisma.analysis.findUnique({ where: { id }, select: { kind: true } });
  return row?.kind === 'security' ? requireAnyFeature([feature, 'security.claude'], { analysis: id }) : requireFeature(feature, { analysis: id });
}

export async function analysisDetailAction(id: string): Promise<DetailPayload | null> {
  const analysisId = idSchema.parse(id);
  const user = await forAnalysis(analysisId, 'insights.analyses');
  const detail = await analysisDetail(analysisId);
  return detail ? { ...detail, canOperate: allows(user.access, 'insights.claude') || (detail.kind === 'security' && allows(user.access, 'security.claude')) } : null;
}

export async function askFindingAction(findingId: string, pick: unknown, fresh = false): Promise<Started> {
  const id = idSchema.parse(findingId);
  const user = await requireFeature('insights.claude', { finding: id });
  const finding = await prisma.finding.findUnique({ where: { id }, select: { projectId: true, ruleKey: true } });
  if (!finding) return { error: 'claudeAsk.error.missing' };
  const started = await askAboutFinding({ findingId: id, userId: user.id, pick: pickSchema.parse(pick ?? {}), fresh: fresh === true });
  if ('id' in started) await audit('analysis.asked', { finding: id, rule: finding.ruleKey, analysis: started.id, reused: started.reused }, { projectId: finding.projectId, userId: user.id });
  return started;
}

export async function followUpAction(analysisId: string, question: string, pick: unknown, files: unknown = []): Promise<Started> {
  const id = idSchema.parse(analysisId);
  const user = await forAnalysis(id, 'insights.claude');
  const text = typeof question === 'string' ? question.trim() : '';
  const attached = fileIdsSchema.parse(files);
  if (!text && !attached.length) return { error: 'claudeAsk.error.empty' };
  if (text.length > QUESTION_LIMIT) return { error: 'claudeAsk.error.long' };
  const row = await prisma.analysis.findUnique({ where: { id }, select: { projectId: true } });
  if (!row) return { error: 'claudeAsk.error.missing' };
  const started = await withClaimedFiles(attached, { ownerId: user.id, place: 'analysis', projectId: row.projectId }, () => followUpAnalysis({ analysisId: id, question: text, userId: user.id, pick: pickSchema.parse(pick ?? {}), files: attached }));
  if ('id' in started) await audit('analysis.followUp', { parent: id, analysis: started.id, ...(attached.length ? { files: attached.length } : {}) }, { projectId: row.projectId, userId: user.id });
  return started;
}

export async function retryAnalysisAction(analysisId: string): Promise<Started> {
  const id = idSchema.parse(analysisId);
  const user = await forAnalysis(id, 'insights.claude');
  const started = await retryAnalysis({ analysisId: id, userId: user.id });
  if ('id' in started) {
    const row = await prisma.analysis.findUnique({ where: { id }, select: { projectId: true } });
    await audit('analysis.retried', { previous: id, analysis: started.id }, { projectId: row?.projectId ?? null, userId: user.id });
  }
  return started;
}

export interface FindingThread {
  rootId: string | null;
  running: boolean;
  followUps: number;
}

export async function findingThreadAction(findingId: string): Promise<FindingThread> {
  const id = idSchema.parse(findingId);
  await requireFeature('insights.analyses', { finding: id });
  const rows = await prisma.analysis.findMany({ where: { findingId: id, kind: 'finding' }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, input: true, status: true } });
  const root = rows.find((row) => !(row.input as { followUp?: unknown } | null)?.followUp) ?? null;
  if (!root) return { rootId: null, running: false, followUps: 0 };
  const followUps = rows.filter((row) => (row.input as { followUp?: { rootId?: unknown } } | null)?.followUp?.rootId === root.id);
  return { rootId: root.id, running: root.status === 'RUNNING' || followUps.some((row) => row.status === 'RUNNING'), followUps: followUps.length };
}

export type AssessmentPayload = AssessmentState & { canRun: boolean };

export async function assessmentAction(projectId: string, analysis: string): Promise<AssessmentPayload | null> {
  const id = idSchema.parse(projectId);
  const user = await requireFeature('insights.system', id);
  if (!isPeriodicAnalysis(analysis)) return null;
  const state = await assessmentState(id, analysis);
  return { ...state, canRun: allows(user.access, 'insights.claude') };
}

export async function runAssessmentAction(projectId: string, analysis: string): Promise<{ id: string } | { error: string }> {
  const id = idSchema.parse(projectId);
  const user = await requireFeature(['insights.system', 'insights.claude'], id);
  if (!isPeriodicAnalysis(analysis)) return { error: 'form.error.invalid' };
  const started = await startPeriodic({ analysis, projectId: id, trigger: 'manual', userId: user.id });
  if ('skipped' in started) return { error: 'claudeAnalyses.error.empty' };
  if ('id' in started) await audit('analysis.periodic', { analysis, id: started.id }, { projectId: id, userId: user.id });
  return started;
}
