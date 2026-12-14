'use server';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import { can } from '@/core/auth/roles';
import { dashboardInputSchema, readWidgets } from '@/core/dashboards/model';
import type { PlanMode, PlannedBoard } from '@/core/dashboards/plan';
import { PLAN_MODES, PLAN_PROMPT_MAX } from '@/core/dashboards/plan';
import { createTranslator } from '@/shared/i18n/translate';
import { audit } from '@/services/audit/log';
import type { SignedInUser } from '@/services/auth/session';
import { requirePermission } from '@/services/auth/guard';
import { DashboardError, createDashboard, dashboardOwner, deleteDashboard, duplicateDashboard, starterFor, updateDashboard } from '@/services/dashboards/manage';
import { planDashboard } from '@/services/dashboards/planner';
import { getLocale } from '@/services/panel/locale';

type Result = { ok: true; id: string } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

async function mayChange(user: SignedInUser, id: string): Promise<string | null> {
  const owner = await dashboardOwner(id);
  if (owner === undefined) return 'dashboards.error.missing';
  if (owner !== user.id && !can(user.role, 'configure')) return 'dashboards.error.notYours';
  return null;
}

export async function createDashboardAction(projectId: string, input: unknown, starter: boolean): Promise<Result> {
  const user = await requirePermission('operate', projectId);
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
  const user = await requirePermission('operate', projectId, { dashboard: id });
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
  const user = await requirePermission('operate', projectId, { dashboard: id });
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
  const user = await requirePermission('operate', projectId, { dashboard: id });
  const denied = await mayChange(user, id);
  if (denied) return { error: denied };
  const removed = await deleteDashboard(projectId, id);
  if (!removed) return { error: 'dashboards.error.missing' };
  await audit('dashboard.deleted', { id, name: removed.name }, { projectId, userId: user.id });
  refresh();
  return { ok: true, id };
}

export async function planDashboardAction(projectId: string, input: { prompt: string; mode: PlanMode; widgets?: unknown }): Promise<{ plan: PlannedBoard; model: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return { error: 'dashboards.plan.error.prompt' };
  if (prompt.length > PLAN_PROMPT_MAX) return { error: 'dashboards.plan.error.long' };
  const mode: PlanMode = (PLAN_MODES as readonly string[]).includes(input.mode) ? input.mode : 'new';
  const result = await planDashboard({ projectId, userId: user.id, prompt, mode, current: mode === 'append' ? readWidgets(input.widgets) : [], language: await getLocale() });
  if ('error' in result) return { error: result.error };
  return { plan: result.board, model: result.model };
}
