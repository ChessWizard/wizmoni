'use server';

import { revalidatePath } from 'next/cache';
import { ruleByKey } from '@/core/rules/catalog';
import type { RuleParams } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import type { Page } from '@/services/db/cursor';
import { acknowledgeFinding, invalidateOverrides, reopenFinding } from '@/services/insights/findings';
import type { FindingItem } from '@/services/insights/list';
import { findingsPage } from '@/services/insights/list';
import { z } from 'zod';
import { MODEL_PATTERN } from '@/core/claude/models';
import { EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { SYSTEM_QUESTIONS, systemReport } from '@/core/system/report';
import { startAnalysis } from '@/services/claude/analysis';
import type { AnalysisFilter, AnalysisItem, PlaybookItem } from '@/services/claude/history';
import { analysesPage, playbooksPage } from '@/services/claude/history';
import { systemModel } from '@/services/system/model';

export async function loadAnalysesAction(projectId: string, filter: AnalysisFilter, cursor: string): Promise<Page<AnalysisItem>> {
  await requirePermission('view', projectId);
  return analysesPage(projectId, filter, cursor);
}

export async function loadPlaybooksAction(projectId: string, cursor: string): Promise<Page<PlaybookItem>> {
  await requirePermission('view', projectId);
  return playbooksPage(projectId, cursor);
}

const systemAsk = z.object({
  type: z.enum(SYSTEM_QUESTIONS),
  entryId: z.string().max(64).nullable().optional(),
  nodeId: z.string().max(64).nullable().optional(),
  factor: z.number().min(0.01).max(1000).optional(),
  targetUtilization: z.number().min(0.1).max(1).optional(),
  label: z.string().trim().max(200).optional(),
  model: z.string().trim().regex(MODEL_PATTERN).nullable().optional(),
  effort: z.enum(EFFORTS).nullable().optional(),
  language: z.enum(OUTPUT_LANGUAGES).nullable().optional(),
});

/**
 * Ask Claude to interpret a system analysis or a load scenario. The analysis is computed
 * again here from what the collectors last saw, so Claude reads the server's figures, not
 * whatever the browser sent.
 */
export async function analyseSystemAction(projectId: string, input: z.input<typeof systemAsk>): Promise<{ id: string }> {
  const user = await requirePermission('operate', projectId);
  const ask = systemAsk.parse(input);
  const model = await systemModel(projectId);
  const report = systemReport(model, ask);
  const id = await startAnalysis({
    projectId,
    userId: user.id,
    kind: ask.type === 'scenario' ? 'capacity' : 'system',
    report,
    label: ask.label ?? null,
    model: ask.model,
    effort: ask.effort,
    language: ask.language,
  });
  revalidatePath('/p', 'layout');
  return { id };
}

/** The next page of findings after the cursor the last page ended on. */
export async function loadFindingsAction(projectId: string, status: 'active' | 'resolved', cursor: string): Promise<Page<FindingItem>> {
  await requirePermission('view', projectId);
  return findingsPage(projectId, status === 'resolved' ? 'resolved' : 'active', cursor);
}

export async function acknowledgeAction(findingId: string): Promise<void> {
  const user = await requirePermission('operate', { finding: findingId });
  await acknowledgeFinding(findingId, user.id);
  revalidatePath('/p', 'layout');
}

export async function reopenAction(findingId: string): Promise<void> {
  await requirePermission('operate', { finding: findingId });
  await reopenFinding(findingId);
  revalidatePath('/p', 'layout');
}

/** Keep only the parameters the rule declares, with the type it declares them with. */
function cleanParams(ruleKey: string, params: Record<string, unknown>): RuleParams {
  const rule = ruleByKey(ruleKey);
  if (!rule) return {};
  const out: RuleParams = {};
  for (const [key, fallback] of Object.entries(rule.defaults)) {
    const value = params[key];
    if (typeof fallback === 'number' && typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    if (typeof fallback === 'string' && typeof value === 'string') out[key] = value.trim();
    if (typeof fallback === 'boolean' && typeof value === 'boolean') out[key] = value;
  }
  return out;
}

export async function saveRuleAction(projectId: string, ruleKey: string, enabled: boolean, params: Record<string, unknown>): Promise<void> {
  const user = await requirePermission('configure', projectId);
  if (!ruleByKey(ruleKey)) throw new Error('unknown rule');
  const clean = cleanParams(ruleKey, params);
  await prisma.ruleOverride.upsert({
    where: { projectId_ruleKey: { projectId, ruleKey } },
    create: { projectId, ruleKey, enabled, params: clean },
    update: { enabled, params: clean },
  });
  invalidateOverrides(projectId);
  await audit('rule.updated', { ruleKey, enabled, params: clean }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function resetRuleAction(projectId: string, ruleKey: string): Promise<void> {
  const user = await requirePermission('configure', projectId);
  await prisma.ruleOverride.deleteMany({ where: { projectId, ruleKey } });
  invalidateOverrides(projectId);
  await audit('rule.reset', { ruleKey }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}
