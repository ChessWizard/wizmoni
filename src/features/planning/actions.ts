'use server';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import { chaosInputSchema } from '@/core/planning/chaos';
import { resilienceSchema } from '@/core/planning/dependencies';
import { LoadTestError, MAX_SUMMARY_BYTES, loadImportSchema } from '@/core/planning/loadtest';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { latestKeys } from '@/services/metrics/store';
import { ChaosError, confirmRestored, deleteExperiment, finishNow, saveExperiment, setChaosEnabled, startRun, stopRun } from '@/services/planning/chaos';
import { saveResilience } from '@/services/planning/dependencies';
import { savePlanningSettings } from '@/services/planning/forecast';
import { applyLoadTest, deleteLoadTest, importLoadTest, reanalyseLoadTest } from '@/services/planning/loadtests';

type Result = { ok: true } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function known(error: unknown): string | null {
  if (error instanceof ChaosError || error instanceof LoadTestError) return error.message;
  return null;
}

async function guarded<T>(work: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await work();
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
}

async function projectOf(projectId: string): Promise<{ id: string; slug: string } | null> {
  return prisma.project.findUnique({ where: { id: projectId }, select: { id: true, slug: true } });
}

export async function savePlanningSettingsAction(projectId: string, input: { forecastAlerts: boolean; warnDays: number; critDays: number }): Promise<Result> {
  const user = await requireFeature('planning.settings', projectId);
  if (!(await projectOf(projectId))) return { error: 'form.error.invalid' };
  if (!Number.isFinite(input.warnDays) || !Number.isFinite(input.critDays) || input.critDays > input.warnDays) return { error: 'forecast.error.days' };
  const saved = await savePlanningSettings(projectId, { forecastAlerts: Boolean(input.forecastAlerts), warnDays: input.warnDays, critDays: input.critDays });
  await audit('planning.settings', { forecastAlerts: saved.forecastAlerts, warnDays: saved.warnDays, critDays: saved.critDays }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function importLoadTestAction(projectId: string, input: unknown, text: string): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('tests.loadTests.import', projectId);
  if (!(await projectOf(projectId))) return { error: 'form.error.invalid' };
  const parsed = loadImportSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (Buffer.byteLength(text, 'utf8') > MAX_SUMMARY_BYTES) return { error: 'loadtest.error.size' };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: 'loadtest.error.json' };
  }
  const result = await guarded(() => importLoadTest(projectId, parsed.data, body, 'upload', user.id));
  if ('error' in result) return result;
  await audit('loadtest.imported', { id: result.id, name: result.name, resourceId: result.resourceId }, { projectId, userId: user.id });
  refresh();
  return { ok: true, id: result.id };
}

export async function reanalyseLoadTestAction(projectId: string, id: string): Promise<Result> {
  await requireFeature('tests.loadTests.import', projectId, id ? { loadTest: id } : null);
  const result = await guarded(() => reanalyseLoadTest(projectId, id));
  if (result && 'error' in result) return result;
  refresh();
  return { ok: true };
}

export async function applyLoadTestAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('tests.loadTests.manage', projectId, id ? { loadTest: id } : null);
  const result = await guarded(() => applyLoadTest(projectId, id));
  if ('error' in result) return result;
  await audit('loadtest.applied', { id, resourceId: result.resourceId, resource: result.name, previous: result.previous, perInstanceRate: result.next }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function deleteLoadTestAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('tests.loadTests.manage', projectId, id ? { loadTest: id } : null);
  if (await deleteLoadTest(projectId, id)) await audit('loadtest.deleted', { id }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function setChaosEnabledAction(projectId: string, enabled: boolean, confirm: string): Promise<Result> {
  const user = await requireFeature('tests.chaos.manage', projectId);
  const project = await projectOf(projectId);
  if (!project) return { error: 'form.error.invalid' };
  if (enabled && confirm.trim() !== project.slug) return { error: 'chaos.error.confirmProject' };
  const result = await guarded(() => setChaosEnabled(projectId, enabled, user.id));
  if ('error' in result) return result;
  await audit(enabled ? 'chaos.enabled' : 'chaos.disabled', {}, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function saveExperimentAction(projectId: string, id: string | null, input: unknown): Promise<Result> {
  const user = await requireFeature('tests.chaos.manage', projectId, id ? { experiment: id } : null);
  const parsed = chaosInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const result = await guarded(() => saveExperiment(projectId, id, parsed.data));
  if ('error' in result) return result;
  await audit(id ? 'chaos.experiment.updated' : 'chaos.experiment.created', { id: result.id, name: result.name, targetId: result.targetId, fault: parsed.data.fault.type, durationMin: result.durationMin }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function deleteExperimentAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('tests.chaos.manage', projectId, id ? { experiment: id } : null);
  const result = await guarded(() => deleteExperiment(projectId, id));
  if (typeof result === 'object' && 'error' in result) return result;
  if (result) await audit('chaos.experiment.deleted', { id }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function startRunAction(projectId: string, experimentId: string, confirm: string): Promise<{ ok: true; runId: string } | { error: string }> {
  const user = await requireFeature('tests.chaos.run', projectId, experimentId ? { experiment: experimentId } : null);
  const experiment = await prisma.chaosExperiment.findFirst({ where: { id: experimentId, projectId }, select: { targetId: true } });
  if (!experiment) return { error: 'chaos.error.missing' };
  const target = await prisma.resource.findFirst({ where: { id: experiment.targetId, projectId }, select: { name: true } });
  if (!target) return { error: 'chaos.error.target' };
  if (confirm.trim() !== target.name) return { error: 'chaos.error.confirmTarget' };
  const result = await guarded(() => startRun(projectId, experimentId, user.id));
  refresh();
  if ('error' in result) return result;
  return { ok: true, runId: result.id };
}

export async function stopRunAction(projectId: string, runId: string): Promise<Result> {
  const user = await requireFeature('tests.chaos.stop', projectId, runId ? { chaosRun: runId } : null);
  await stopRun(projectId, runId, user.id);
  refresh();
  return { ok: true };
}

export async function finishRunAction(projectId: string, runId: string): Promise<Result> {
  await requireFeature('tests.chaos.stop', projectId, runId ? { chaosRun: runId } : null);
  await finishNow(projectId, runId);
  refresh();
  return { ok: true };
}

export async function confirmRestoredAction(projectId: string, runId: string): Promise<Result> {
  const user = await requireFeature('tests.chaos.run', projectId, runId ? { chaosRun: runId } : null);
  await confirmRestored(projectId, runId, user.id);
  refresh();
  return { ok: true };
}

export async function saveResilienceAction(projectId: string, relationId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('planning.dependencies.manage', projectId, relationId ? { relation: relationId } : null);
  const parsed = resilienceSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!(await saveResilience(projectId, relationId, parsed.data))) return { error: 'form.error.invalid' };
  await audit('resilience.declared', { relationId, behaviour: parsed.data.behaviour }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function metricKeysAction(projectId: string, resourceId: string): Promise<string[]> {
  await requireAccess('planning', 'view', projectId, resourceId ? { resource: resourceId } : null);
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true } });
  if (!resource) return [];
  return (await latestKeys(resource.id)).sort();
}
