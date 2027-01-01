'use server';

import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import { textProblem } from '@/core/claude/text';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import type { z } from 'zod';
import { arrange, settle } from '@/core/dashboards/layout';
import { dashboardInputSchema, isDashboardRange, readWidgets, widgetAllowed, writesQueries } from '@/core/dashboards/model';
import type { CurrentBoard, PlannedBoard } from '@/core/dashboards/plan-changes';
import { createTranslator } from '@/shared/i18n/translate';
import { audit } from '@/services/audit/log';
import type { SignedInUser } from '@/services/auth/session';
import { requireFeature } from '@/services/auth/guard';
import { DashboardError, createDashboard, dashboardOf, dashboardOwner, deleteDashboard, duplicateDashboard, freeName, starterFor, updateDashboard } from '@/services/dashboards/manage';
import type { PlanFailure, PlanResult } from '@/services/dashboards/planner';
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
import { isResourceKind } from '@/core/resources/kinds';
import { latestKeys } from '@/services/metrics/store';
import { getResource, listResources } from '@/services/resources/repo';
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

/** Creates a board; with `anyName` a name that is taken gets a number instead of being refused. */
export async function createDashboardAction(projectId: string, input: unknown, starter: boolean, anyName = false): Promise<Result> {
  const user = await requireFeature('dashboards.edit', projectId);
  const parsed = dashboardInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (writesQueries(parsed.data.widgets, []) && !allows(user.access, 'dashboards.edit.query')) return { error: 'dashboards.error.query' };
  const value = starter && !parsed.data.widgets.length ? { ...parsed.data, widgets: await starterFor(projectId) } : parsed.data;
  try {
    const name = anyName ? await freeName(projectId, value.name, (n) => `${value.name.slice(0, 76)} ${n + 1}`) : value.name;
    const saved = await createDashboard(projectId, user.id, { ...value, name });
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
  if (!allows(user.access, 'dashboards.edit.query') && writesQueries(parsed.data.widgets, (await dashboardOf(projectId, id))?.widgets ?? [])) return { error: 'dashboards.error.query' };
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

function readBoard(value: unknown): CurrentBoard | null {
  if (!value || typeof value !== 'object') return null;
  const { name, description, range, widgets } = value as Record<string, unknown>;
  return {
    name: typeof name === 'string' ? name.slice(0, 80) : '',
    description: typeof description === 'string' ? description.slice(0, 300) || null : null,
    range: isDashboardRange(range) ? range : '6h',
    widgets: settle(arrange(readWidgets(widgets))),
  };
}

/** What Claude would add, change and remove for a request: on the board as it stands in the editor, or for a new one when there is none. */
export async function planDashboardAction(projectId: string, input: { prompt: string; board?: unknown; files?: unknown }): Promise<Deferred<{ plan: PlannedBoard; model: string } | Omit<PlanFailure, 'analysisId'>>> {
  const user = await requireFeature('dashboards.edit.claude', projectId);
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'dashboards.plan.error.prompt' };
  const long = textProblem(prompt);
  if (long) return { error: long };
  const board = readBoard(input.board);
  const files = fileIdsSchema.parse(input.files ?? []);
  const language = await getLocale();
  return settleOrDefer(user.id, async () => {
    const result: PlanResult = await withRequestFiles<PlanResult>(files, { ownerId: user.id, place: 'dashboard', projectId }, (attached) => planDashboard({ projectId, userId: user.id, access: user.access, prompt, board, language, files: attached }));
    if ('error' in result) return { error: result.error, dropped: result.dropped, gaps: result.gaps, summary: result.summary };
    return { plan: result.board, model: result.model };
  });
}

const KIND_SAMPLE = 20;

/** The metrics one resource records, or those the resources of a kind record, the most common first. */
export async function metricKeysAction(projectId: string, source: { resource: string } | { kind: string }): Promise<{ keys: string[] } | { error: string }> {
  const user = await requireFeature('dashboards.edit', projectId);
  if (!widgetAllowed(user.access, 'metric')) return { error: 'dashboards.widget.noAccess' };
  if ('resource' in source) {
    const resource = await getResource(source.resource);
    if (!resource || resource.projectId !== projectId) return { error: 'dashboards.error.source' };
    return { keys: (await latestKeys(resource.id)).sort() };
  }
  if (!isResourceKind(source.kind)) return { error: 'dashboards.error.source' };
  const members = (await listResources(projectId)).filter((resource) => resource.kind === source.kind).slice(0, KIND_SAMPLE);
  const count = new Map<string, number>();
  for (const keys of await Promise.all(members.map((resource) => latestKeys(resource.id)))) for (const key of keys) count.set(key, (count.get(key) ?? 0) + 1);
  return { keys: [...count].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([key]) => key) };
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
