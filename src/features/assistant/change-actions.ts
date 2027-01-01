'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { ActionInput, ActionView } from '@/core/claude/console';
import { actionInputSchema, mergeConfig, stableJson } from '@/core/claude/console';
import { describeError } from '@/core/format/errors';
import { flowTemplate } from '@/core/flows/templates';
import { ruleByKey } from '@/core/rules/catalog';
import { placeTitle } from '@/core/security/block-places';
import type { ActionRefs } from '@/services/assistant/actions';
import { actionSnapshot, actionView, patchComponent } from '@/services/assistant/actions';
import { audit } from '@/services/audit/log';
import { Forbidden, requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { getLocale } from '@/services/panel/locale';
import { getResource } from '@/services/resources/repo';
import { securitySettings } from '@/services/security/scan';
import { statusSettings } from '@/services/status/page';
import { saveFlowAction } from '@/features/flows/actions';
import { acknowledgeIncidentAction, resolveIncidentAction } from '@/features/incidents/actions';
import { findingLifecycleAction, resetRuleAction, saveRuleAction } from '@/features/insights/actions';
import { saveResourceAction } from '@/features/resources/actions';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE } from '@/shared/i18n/config';
import { createTranslator, translateDynamic } from '@/shared/i18n/translate';
import { blockAction, liftBlocksAction } from '@/features/security/block-actions';
import type { ScanActionResult } from '@/features/security/scan-actions';
import { closeAttackAction, startProfileAction, startScanAction } from '@/features/security/scan-actions';
import { postStatusUpdateAction, saveStatusPageAction, setStatusDisplayAction } from '@/features/status/actions';

interface Project {
  id: string;
  name: string;
  slug: string;
}

const failed = (result: unknown): string | null => (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error : null);

const readerLocale = (): Promise<Locale> => getLocale().catch((): Locale => DEFAULT_LOCALE);

async function said(result: ScanActionResult): Promise<string | null> {
  return 'error' in result ? translateDynamic(await readerLocale(), result.error, result.params, result.error) : null;
}

async function run(project: Project, input: ActionInput, refs: ActionRefs): Promise<string | null> {
  if (input.kind === 'rule.update' || input.kind === 'statusPage.update' || input.kind === 'resource.update') {
    const now = await actionSnapshot(project, input, refs);
    if (stableJson(now) !== stableJson(refs.before)) return 'assistant.action.error.stale';
  }
  const incidentId = refs.incidentId ?? '';
  switch (input.kind) {
    case 'incident.acknowledge':
      await acknowledgeIncidentAction(incidentId);
      return null;
    case 'incident.resolve':
      await resolveIncidentAction(incidentId, input.note ?? '');
      return null;
    case 'incident.statusDisplay': {
      const display = refs.display ?? { shown: false, impact: null, publicTitle: '', components: [] };
      return failed(
        await setStatusDisplayAction(project.id, incidentId, {
          shown: input.shown ?? display.shown,
          publicTitle: input.publicTitle ?? display.publicTitle,
          impact: input.impact === undefined ? display.impact : input.impact === 'auto' ? null : input.impact,
          components: display.components,
        }),
      );
    }
    case 'incident.statusUpdate':
      return failed(await postStatusUpdateAction(project.id, incidentId, { text: input.text, status: input.updateStatus ?? null }));
    case 'finding.lifecycle':
      return failed(await findingLifecycleAction(project.id, { ids: refs.findingIds ?? [], action: input.findingAction, mode: input.archiveMode, note: input.note }));
    case 'rule.update': {
      if (input.reset) {
        await resetRuleAction(project.id, input.rule);
        return null;
      }
      const rule = ruleByKey(input.rule);
      if (!rule) return 'assistant.action.error.gone';
      const row = await prisma.ruleOverride.findUnique({ where: { projectId_ruleKey: { projectId: project.id, ruleKey: rule.key } } });
      await saveRuleAction(project.id, rule.key, input.enabled ?? row?.enabled ?? true, { ...rule.defaults, ...((row?.params ?? {}) as Record<string, unknown>), ...(input.params ?? {}) });
      return null;
    }
    case 'statusPage.update': {
      const settings = await statusSettings(project);
      const components = settings.components.map((component) => {
        const patch = (input.components ?? []).find((item) => (refs.componentIds ?? []).includes(component.id) && (item.component === component.id || item.component.toLowerCase() === component.name.toLowerCase()));
        return patch ? patchComponent(component, patch) : component;
      });
      return failed(
        await saveStatusPageAction(project.id, {
          enabled: settings.enabled,
          slug: settings.slug,
          title: settings.title,
          description: settings.description,
          components,
          uptimeDays: settings.uptimeDays,
          historyDays: settings.historyDays,
          noindex: settings.noindex,
          domain: settings.domain,
          theme: settings.theme,
          layout: settings.layout,
          accent: settings.accent,
          autoIncidents: input.autoIncidents ?? settings.autoIncidents,
        }),
      );
    }
    case 'resource.update': {
      const resource = refs.resourceId ? await getResource(refs.resourceId) : null;
      if (!resource || resource.projectId !== project.id) return 'assistant.action.error.gone';
      return failed(
        await saveResourceAction(project.id, resource.id, {
          kind: resource.kind,
          name: resource.name,
          ...(resource.description ? { description: resource.description } : {}),
          config: input.config ? mergeConfig(resource.config, input.config) : resource.config,
          credentialId: resource.credentialId,
          intervalSec: input.intervalSec ?? resource.intervalSec,
          enabled: input.enabled ?? resource.enabled,
        }),
      );
    }
    case 'security.scan':
      return failed(
        refs.profileId
          ? await startProfileAction(project.id, refs.profileId)
          : await startScanAction(project.id, { name: 'security.scan.onceName', scope: { depth: input.depth ?? 'standard', resourceIds: refs.resourceIds ?? [] }, notify: {} }),
      );
    case 'security.block': {
      const { blocking } = await securitySettings(project.id);
      const outcome = await blockAction(project.id, { addresses: refs.addresses ?? [], hours: input.hours ?? blocking.hours, reason: input.reason, attackId: refs.attackId ?? null, placeIds: refs.placeIds ?? null });
      if ('error' in outcome) return said(outcome);
      const t = createTranslator(await readerLocale());
      const problems = outcome.places.flatMap((place) => (place.state.problem ? [`${placeTitle(place, (key) => t(key))}: ${translateDynamic(t.locale, place.state.problem.key, place.state.problem.params, place.state.problem.key)}`] : []));
      return problems.length && problems.length === outcome.places.length ? problems.join('\n') : null;
    }
    case 'security.unblock':
      return said(await liftBlocksAction(project.id, { ids: refs.blockIds ?? [] }));
    case 'security.dismiss':
      return failed(await closeAttackAction(project.id, refs.attackId ?? '', input.note));
    case 'security.flow': {
      const t = createTranslator(await readerLocale());
      return failed(
        await saveFlowAction(project.id, null, { name: input.name ?? t(`flow.template.${input.template}.name`), ...flowTemplate(input.template, t('flow.template.breach.message')), condition: null, dryRun: true, enabled: false }),
      );
    }
  }
}

const decisionSchema = z.enum(['apply', 'reject']);

export async function decideAssistantActionAction(actionId: string, decision: 'apply' | 'reject'): Promise<{ action: ActionView } | { error: string }> {
  const choice = decisionSchema.safeParse(decision);
  if (!choice.success) return { error: 'form.error.invalid' };
  const row = await prisma.assistantAction.findUnique({ where: { id: actionId } });
  if (!row) return { error: 'assistant.action.error.gone' };
  const user = await requireFeature('assistant.act', row.projectId);
  const view = actionView(row);
  if (view.status !== 'PENDING') return { error: view.status === 'EXPIRED' ? 'assistant.action.error.expired' : 'assistant.action.error.decided' };
  const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { id: true, name: true, slug: true } });
  if (!project) return { error: 'assistant.action.error.gone' };
  const claimed = await prisma.assistantAction.updateMany({
    where: { id: row.id, status: 'PENDING' },
    data: { status: choice.data === 'reject' ? 'REJECTED' : 'APPLYING', decidedById: user.id, decidedAt: new Date() },
  });
  if (!claimed.count) return { error: 'assistant.action.error.decided' };
  const detail = { actionId: row.id, kind: row.kind, target: view.preview.target, changes: view.preview.changes.slice(0, 20) };
  if (choice.data === 'reject') {
    await audit('assistant.action.rejected', detail, { projectId: project.id, userId: user.id });
    revalidatePath('/p', 'layout');
    return { action: actionView(await prisma.assistantAction.findUniqueOrThrow({ where: { id: row.id } })) };
  }
  let error: string | null;
  const parsed = actionInputSchema.safeParse(row.payload);
  try {
    error = parsed.success ? await run(project, parsed.data, (row.refs ?? {}) as ActionRefs) : 'assistant.action.error.gone';
  } catch (failure) {
    error = failure instanceof Forbidden ? 'assistant.action.error.forbidden' : describeError(failure);
  }
  const done = await prisma.assistantAction.update({ where: { id: row.id }, data: { status: error ? 'FAILED' : 'APPLIED', error } });
  await audit(error ? 'assistant.action.failed' : 'assistant.action.applied', { ...detail, ...(error ? { error } : {}) }, { projectId: project.id, userId: user.id });
  revalidatePath('/p', 'layout');
  return { action: actionView(done) };
}
