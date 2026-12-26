'use server';

import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import type { z } from 'zod';
import { dashboardInputSchema, readWidgets } from '@/core/dashboards/model';
import type { PlanMode, PlannedBoard } from '@/core/dashboards/plan';
import { PLAN_MODES, PLAN_PROMPT_MAX } from '@/core/dashboards/plan';
import { createTranslator } from '@/shared/i18n/translate';
import { audit } from '@/services/audit/log';
import type { SignedInUser } from '@/services/auth/session';
import { requireFeature } from '@/services/auth/guard';
import { DashboardError, createDashboard, dashboardOf, dashboardOwner, deleteDashboard, duplicateDashboard, starterFor, updateDashboard } from '@/services/dashboards/manage';
import type { PlanResult } from '@/services/dashboards/planner';
import { planDashboard } from '@/services/dashboards/planner';
import { explorerFeature } from '@/core/explorer/catalog';
import type { QueryOffer } from '@/services/explorer/run';
import { explorerOffer } from '@/services/explorer/run';
import { querySchema } from '@/services/explorer/schema';
import { clientIp, shareInputSchema } from '@/core/dashboards/share';
import { forgetShareDomains } from '@/services/dashboards/domains';
import type { ShareView } from '@/services/dashboards/share';
import { ShareError, checkShareDomain, removeShare, rotateShare, saveShare, shareOf } from '@/services/dashboards/share';
import type { DomainCheck } from '@/services/status/domains';
import type { QuerySchema } from '@/core/sql/complete';
import { getResource } from '@/services/resources/repo';
import { getLocale } from '@/services/panel/locale';
import { type Deferred, settleOrDefer } from '@/services/claude/deferred';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';

type Result = { ok: true; id: string } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

async function mayChange(user: SignedInUser & { access: Access }, id: string): Promise<string | null> {
  const owner = await dashboardOwner(id);
  if (owner === undefined) return 'dashboards.error.missing';
  if (owner !== user.id && !allows(user.access, 'dashboards.edit.others')) return 'dashboards.error.notYours';
  return null;
}

export async function createDashboardAction(projectId: string, input: unknown, starter: boolean): Promise<Result> {
  const user = await requireFeature('dashboards.edit', projectId);
  const parsed = dashboardInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const value = starter && !parsed.data.widgets.length ? { ...parsed.data, widgets: await starterFor(projectId) } : parsed.data;
  try {
    const saved = await createDashboard(projectId, user.id, value);
    await audit('dashboard.created', { id: saved.id, name: saved.name, widgets: value.widgets.length }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id: saved.id };
  } catch (error) {
    if (error instanceof DashboardError) return { error: error.message };
    throw error;
  }
}

export async function saveDashboardAction(projectId: string, id: string, input: unknown): Promise<Result> {
  const user = await requireFeature('dashboards.edit', projectId, { dashboard: id });
  const denied = await mayChange(user, id);
  if (denied) return { error: denied };
  const parsed = dashboardInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    const saved = await updateDashboard(projectId, id, parsed.data);
    await audit('dashboard.updated', { id, name: saved.name, widgets: parsed.data.widgets.length }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id };
  } catch (error) {
    if (error instanceof DashboardError) return { error: error.message };
    throw error;
  }
}

export async function duplicateDashboardAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('dashboards.edit', projectId, { dashboard: id });
  const t = createTranslator(await getLocale());
  try {
    const saved = await duplicateDashboard(projectId, id, user.id, (name, n) => (n === 1 ? t('dashboards.copyName', { name }) : t('dashboards.copyNameN', { name, n })));
    await audit('dashboard.created', { id: saved.id, name: saved.name, copiedFrom: id }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id: saved.id };
  } catch (error) {
    if (error instanceof DashboardError) return { error: error.message };
    throw error;
  }
}

export async function deleteDashboardAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('dashboards.edit', projectId, { dashboard: id });
  const denied = await mayChange(user, id);
  if (denied) return { error: denied };
  const removed = await deleteDashboard(projectId, id);
  if (!removed) return { error: 'dashboards.error.missing' };
  await audit('dashboard.deleted', { id, name: removed.name }, { projectId, userId: user.id });
  refresh();
  return { ok: true, id };
}

export async function planDashboardAction(projectId: string, input: { prompt: string; mode: PlanMode; widgets?: unknown; files?: unknown }): Promise<Deferred<{ plan: PlannedBoard; model: string } | { error: string; dropped?: PlannedBoard['dropped']; gaps?: string[] }>> {
  const user = await requireFeature('dashboards.edit.claude', projectId);
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'dashboards.plan.error.prompt' };
  if (prompt.length > PLAN_PROMPT_MAX) return { error: 'dashboards.plan.error.long' };
  const mode: PlanMode = (PLAN_MODES as readonly string[]).includes(input.mode) ? input.mode : 'new';
  const current = mode === 'append' ? readWidgets(input.widgets) : [];
  const files = fileIdsSchema.parse(input.files ?? []);
  const language = await getLocale();
  return settleOrDefer(user.id, async () => {
    const result = await withRequestFiles<PlanResult>(files, { ownerId: user.id, place: 'dashboard', projectId }, (attached) => planDashboard({ projectId, userId: user.id, access: user.access, prompt, mode, current, language, files: attached }));
    if ('error' in result) return { error: result.error, ...('dropped' in result && result.dropped ? { dropped: result.dropped, gaps: result.gaps ?? [] } : {}) };
    return { plan: result.board, model: result.model };
  });
}

export async function queryOffersAction(projectId: string, resourceId: string): Promise<{ queries: QueryOffer[]; members: { id: string; name: string; host: string }[] } | { error: string }> {
  const user = await requireFeature('dashboards.edit.query', projectId);
  const resource = await getResource(resourceId);
  if (!resource || resource.projectId !== projectId) return { error: 'explorer.error.missing' };
  const offer = await explorerOffer(resourceId);
  if (!offer) return { error: 'explorer.error.missing' };
  return { queries: offer.queries.filter((query) => allows(user.access, explorerFeature(query))), members: offer.members };
}

export async function querySchemaAction(projectId: string, resourceId: string, input: { database: string | null; member: string | null; fresh: boolean }): Promise<QuerySchema | { error: string }> {
  await requireFeature('dashboards.edit.query', projectId);
  const resource = await getResource(resourceId);
  if (!resource || resource.projectId !== projectId) return { error: 'explorer.error.missing' };
  return querySchema(resourceId, { database: input.database, member: input.member, fresh: input.fresh === true });
}

export async function dashboardShareAction(projectId: string, dashboardId: string): Promise<{ share: ShareView | null; yourIp: string | null } | { error: string }> {
  await requireFeature('dashboards.share', projectId);
  if (!(await dashboardOf(projectId, dashboardId))) return { error: 'dashboards.error.missing' };
  return { share: await shareOf(dashboardId), yourIp: clientIp(await headers()) };
}

export async function saveDashboardShareAction(projectId: string, dashboardId: string, input: unknown): Promise<{ share: ShareView } | { error: string }> {
  const user = await requireFeature('dashboards.share', projectId);
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  const parsed = shareInputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'dashboards.share.error.invalid' };
  try {
    const share = await saveShare(dashboardId, parsed.data, user.id);
    forgetShareDomains();
    await audit('dashboard.shared', { id: dashboardId, name: dashboard.name, access: share.access, domain: share.domain, networks: share.networks.length, export: share.allowExport, password: share.passwordSet }, { projectId, userId: user.id });
    return { share };
  } catch (error) {
    if (error instanceof ShareError) return { error: error.message };
    throw error;
  }
}

export async function rotateDashboardShareAction(projectId: string, dashboardId: string): Promise<{ share: ShareView } | { error: string }> {
  const user = await requireFeature('dashboards.share', projectId);
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  const share = await rotateShare(dashboardId);
  if (!share) return { error: 'dashboards.share.error.none' };
  forgetShareDomains();
  await audit('dashboard.shareRotated', { id: dashboardId, name: dashboard.name }, { projectId, userId: user.id });
  return { share };
}

export async function removeDashboardShareAction(projectId: string, dashboardId: string): Promise<{ ok: true } | { error: string }> {
  const user = await requireFeature('dashboards.share', projectId);
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  await removeShare(dashboardId);
  forgetShareDomains();
  await audit('dashboard.unshared', { id: dashboardId, name: dashboard.name }, { projectId, userId: user.id });
  return { ok: true };
}

export async function checkDashboardShareDomainAction(projectId: string, dashboardId: string): Promise<{ check: DomainCheck | null } | { error: string }> {
  await requireFeature('dashboards.share', projectId);
  if (!(await dashboardOf(projectId, dashboardId))) return { error: 'dashboards.error.missing' };
  return { check: await checkShareDomain(dashboardId) };
}
