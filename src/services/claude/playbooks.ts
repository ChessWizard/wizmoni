import type { Finding, Playbook } from '@prisma/client';
import type { AnalysisResult, OutputLanguage } from '@/core/claude/prompts';
import { analysisSchema } from '@/core/claude/prompts';
import type { PlaybookStatus } from '@/core/claude/playbook';
import { pickPlaybook, renderResult, signatureOf, templateParams } from '@/core/claude/playbook';
import { prisma } from '@/services/db/client';
import { setAnnouncer } from '@/services/insights/findings';
import type { NotificationActions } from '@/services/notifications/notify';
import { notify } from '@/services/notifications/notify';
import { assistantSettings } from '@/services/settings/settings';

/**
 * Stored answers. A finding analysis that succeeds becomes the playbook for its rule on its
 * resource; the next time that rule fires there, the playbook answers with the new
 * moment's values and Claude is not called. A person can approve a playbook, ask Claude
 * again (which replaces it) or retire it (the next occurrence goes to Claude again).
 */
export function findingParams(finding: Pick<Finding, 'params' | 'subject'>): Record<string, string | number> {
  return templateParams({ ...((finding.params ?? {}) as Record<string, unknown>), subject: finding.subject });
}

export function templateOf(playbook: Playbook): AnalysisResult | null {
  const parsed = analysisSchema.safeParse({ summary: playbook.summary, risk: playbook.risk, causes: playbook.causes, actions: playbook.actions, watch: playbook.watch });
  return parsed.success ? parsed.data : null;
}

/** The playbook in use that answers for this finding in a language; with `anyLanguage`, another language's when that one has none. */
export async function playbookFor(finding: Pick<Finding, 'projectId' | 'resourceId' | 'ruleKey'>, language: OutputLanguage, anyLanguage = false): Promise<Playbook | null> {
  const rows = await prisma.playbook.findMany({
    where: { projectId: finding.projectId, signature: signatureOf(finding.resourceId, finding.ruleKey), status: { in: ['active', 'approved'] } },
  });
  return pickPlaybook(rows, language, anyLanguage);
}

export async function storePlaybook(input: { finding: Pick<Finding, 'projectId' | 'resourceId' | 'ruleKey'>; template: AnalysisResult; model: string | null; analysisId: string; language: OutputLanguage }): Promise<Playbook> {
  const signature = signatureOf(input.finding.resourceId, input.finding.ruleKey);
  const language = input.language;
  const data = {
    summary: input.template.summary,
    risk: input.template.risk,
    causes: input.template.causes,
    actions: input.template.actions as object[],
    watch: input.template.watch,
    model: input.model,
    sourceAnalysisId: input.analysisId,
    status: 'active',
  };
  return prisma.playbook.upsert({
    where: { projectId_signature_language: { projectId: input.finding.projectId, signature, language } },
    create: { projectId: input.finding.projectId, signature, language, ruleKey: input.finding.ruleKey, resourceId: input.finding.resourceId, ...data },
    update: data,
  });
}

export function planOf(result: AnalysisResult, source: NotificationActions['source'], model: string | null, reused = false): NotificationActions {
  return {
    source,
    summary: result.summary,
    risk: result.risk,
    steps: result.actions.map((action) => ({ title: action.title, detail: action.detail, urgency: action.urgency })),
    watch: result.watch,
    model,
    reused,
  };
}

/** Answer a finding from its playbook: an analysis row marked as reused, with this moment's values. */
export async function reusePlaybook(playbook: Playbook, finding: Finding, trigger: 'auto' | 'manual', userId?: string | null): Promise<{ analysisId: string; result: AnalysisResult } | null> {
  const template = templateOf(playbook);
  if (!template) return null;
  const params = findingParams(finding);
  const result = renderResult(template, params);
  const [row] = await prisma.$transaction([
    prisma.analysis.create({
      data: {
        projectId: finding.projectId,
        findingId: finding.id,
        resourceId: finding.resourceId,
        engine: 'playbook',
        model: playbook.model,
        trigger,
        kind: 'finding',
        input: { params, language: playbook.language },
        playbookId: playbook.id,
        reused: true,
        status: 'SUCCEEDED',
        summary: result.summary,
        actions: result as unknown as object,
        createdById: userId ?? null,
        finishedAt: new Date(),
      },
    }),
    prisma.playbook.update({ where: { id: playbook.id }, data: { uses: { increment: 1 }, lastUsedAt: new Date() } }),
  ]);
  return { analysisId: row.id, result };
}

export async function setPlaybookStatus(id: string, status: PlaybookStatus): Promise<void> {
  await prisma.playbook.update({ where: { id }, data: { status } });
}

/** The announcement wizmoni sends when a finding opens or gets worse: with the stored plan when there is one, in the language set for plans written while nobody is there. */
setAnnouncer(async (finding, kind, params, link, extra) => {
  const language = (await assistantSettings().catch(() => null))?.auto.language ?? 'en';
  const playbook = await playbookFor(finding, language, true).catch(() => null);
  const reused = playbook ? await reusePlaybook(playbook, finding, 'auto').catch(() => null) : null;
  await notify({
    projectId: finding.projectId,
    kind,
    severity: finding.severity,
    titleKey: extra?.titleKey ?? `rule.${finding.ruleKey}.title`,
    bodyKey: `rule.${finding.ruleKey}.message`,
    params: { ...params, ...extra?.params },
    link,
    findingId: finding.id,
    incidentId: extra?.incidentId,
    channelIds: extra?.channelIds,
    direct: extra?.channelIds !== undefined,
    analysisId: reused?.analysisId,
    actions: reused ? planOf(reused.result, 'playbook', playbook?.model ?? null, true) : null,
  });
});
