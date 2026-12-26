'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { ruleByKey } from '@/core/rules/catalog';
import type { RuleParams } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import type { Page } from '@/services/db/cursor';
import { ARCHIVE_MODES, BULK_MAX, FINDING_BULK_ACTIONS, RESOLVE_NOTE_MAX } from '@/core/insights/lifecycle';
import { acknowledgeFinding, archiveFindings, invalidateOverrides, reopenFinding, reopenFindings, resolveFindings } from '@/services/insights/findings';
import type { FindingItem, FindingStatusFilter } from '@/services/insights/list';
import { FINDING_FILTERS, findingsPage } from '@/services/insights/list';
import { z } from 'zod';
import { MODEL_PATTERN } from '@/core/claude/models';
import { EFFORTS, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { SYSTEM_QUESTIONS, systemReport } from '@/core/system/report';
import { startAnalysis } from '@/services/claude/analysis';
import type { AnalysisFilter, AnalysisItem, PlaybookItem } from '@/services/claude/history';
import { analysesPage, playbooksPage } from '@/services/claude/history';
import { systemModel } from '@/services/system/model';

export async function loadAnalysesAction(projectId: string, filter: AnalysisFilter, cursor: string): Promise<Page<AnalysisItem>> {
  await requireFeature('insights.analyses', projectId);
  return analysesPage(projectId, filter, cursor);
}

export async function loadPlaybooksAction(projectId: string, cursor: string): Promise<Page<PlaybookItem>> {
  await requireFeature('insights.analyses', projectId);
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
  const user = await requireFeature(['insights.system', 'insights.claude'], projectId);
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
export async function loadFindingsAction(projectId: string, status: FindingStatusFilter, cursor: string | null): Promise<Page<FindingItem>> {
  await requireAccess('insights', 'view', projectId);
  return findingsPage(projectId, FINDING_FILTERS.includes(status) ? status : 'active', cursor);
}

const lifecycleSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(BULK_MAX),
  action: z.enum(FINDING_BULK_ACTIONS),
  mode: z.enum(ARCHIVE_MODES).optional(),
  note: z.string().max(RESOLVE_NOTE_MAX).optional(),
});

export async function findingLifecycleAction(projectId: string, input: z.input<typeof lifecycleSchema>): Promise<{ done: number } | { error: string }> {
  const user = await requireFeature('insights.act', projectId);
  const parsed = lifecycleSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const rows = await prisma.finding.findMany({ where: { projectId, id: { in: parsed.data.ids } }, select: { id: true, ruleKey: true, subject: true, status: true } });
  const ids = rows.map((row) => row.id);
  if (!ids.length) return { done: 0 };
  let done = 0;
  if (parsed.data.action === 'resolve') done = await resolveFindings(ids, user.id, parsed.data.note?.trim() || null);
  else if (parsed.data.action === 'archive') done = await archiveFindings(ids, user.id, parsed.data.mode ?? 'escalates');
  else if (parsed.data.action === 'reopen') done = await reopenFindings(ids);
  else {
    for (const row of rows) {
      if (row.status !== 'OPEN') continue;
      await acknowledgeFinding(row.id, user.id);
      done += 1;
    }
  }
  if (done) {
    await audit(`finding.${parsed.data.action}`, { count: done, findings: rows.slice(0, 20).map((row) => `${row.ruleKey} · ${row.subject}`), ...(parsed.data.mode && parsed.data.action === 'archive' ? { mode: parsed.data.mode } : {}) }, { projectId, userId: user.id });
  }
  revalidatePath('/p', 'layout');
  return { done };
}

export async function acknowledgeAction(findingId: string): Promise<void> {
  const user = await requireFeature('insights.act', { finding: findingId });
  await acknowledgeFinding(findingId, user.id);
  revalidatePath('/p', 'layout');
}

export async function reopenAction(findingId: string): Promise<void> {
  await requireFeature('insights.act', { finding: findingId });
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
  const user = await requireFeature('insights.rules.manage', projectId);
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
  const user = await requireFeature('insights.rules.manage', projectId);
  await prisma.ruleOverride.deleteMany({ where: { projectId, ruleKey } });
  invalidateOverrides(projectId);
  await audit('rule.reset', { ruleKey }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}
