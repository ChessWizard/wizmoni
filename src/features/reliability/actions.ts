'use server';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import type { CheckResult } from '@/core/checks/model';
import { checkInputSchema } from '@/core/checks/model';
import { manualDeploySchema } from '@/core/deploys/model';
import type { DeployView } from '@/core/deploys/model';
import { logMetricInputSchema } from '@/core/logmetrics/model';
import { sloInputSchema } from '@/core/slo/model';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { CheckError, deleteCheck, runCheckNow, saveCheck, setCheckEnabled, testCheck } from '@/services/checks/manage';
import { prisma } from '@/services/db/client';
import { deleteDeploy, deploysPage, recordDeploy } from '@/services/deploys/record';
import type { LogCount } from '@/services/logmetrics/runner';
import { LogMetricError, deleteLogMetric, runLogMetricNow, saveLogMetric, setLogMetricEnabled, testLogMetric } from '@/services/logmetrics/runner';
import { latestKeys } from '@/services/metrics/store';
import { SloError, deleteSlo, saveSlo, setSloEnabled } from '@/services/slo/manage';

type Result = { ok: true } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function known(error: unknown): string | null {
  if (error instanceof CheckError || error instanceof SloError || error instanceof LogMetricError) return error.message;
  return null;
}

async function inProject(projectId: string): Promise<boolean> {
  return Boolean(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }));
}

export async function saveSloAction(projectId: string, id: string | null, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.slos.manage', projectId, id ? { slo: id } : null);
  const parsed = sloInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    const saved = await saveSlo(projectId, id, parsed.data);
    await audit(id ? 'slo.updated' : 'slo.created', { id: saved.id, name: saved.name, objective: saved.objective, windowDays: saved.windowDays }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function setSloEnabledAction(projectId: string, id: string, enabled: boolean): Promise<Result> {
  const user = await requireFeature('reliability.slos.manage', projectId, id ? { slo: id } : null);
  try {
    const saved = await setSloEnabled(projectId, id, enabled);
    await audit(enabled ? 'slo.enabled' : 'slo.disabled', { id, name: saved.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function deleteSloAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('reliability.slos.manage', projectId, id ? { slo: id } : null);
  try {
    const removed = await deleteSlo(projectId, id);
    await audit('slo.deleted', { id, name: removed.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function seriesKeysAction(projectId: string, sourceId: string): Promise<{ keys: string[] } | { error: string }> {
  await requireAccess('reliability', 'view', projectId, sourceId ? { resource: sourceId } : null);
  if (sourceId.startsWith('logm:')) return { keys: ['count', 'per_min'] };
  const resource = await prisma.resource.findFirst({ where: { id: sourceId, projectId }, select: { id: true } });
  if (!resource) return { error: 'slo.error.source' };
  return { keys: (await latestKeys(resource.id)).sort() };
}

export async function saveCheckAction(projectId: string, id: string | null, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.checks.manage', projectId, id ? { check: id } : null);
  const parsed = checkInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    const saved = await saveCheck(projectId, id, parsed.data);
    await audit(id ? 'check.updated' : 'check.created', { id: saved.id, name: saved.name, kind: saved.kind, secrets: parsed.data.secrets.map((item) => item.name) }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function testCheckAction(projectId: string, id: string | null, input: unknown): Promise<{ result: CheckResult } | { error: string }> {
  await requireFeature('reliability.checks.manage', projectId, id ? { check: id } : null);
  const parsed = checkInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    return { result: await testCheck(projectId, id, parsed.data) };
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
}

export async function runCheckNowAction(projectId: string, id: string): Promise<{ result: CheckResult } | { error: string }> {
  await requireFeature('reliability.checks.run', projectId, id ? { check: id } : null);
  try {
    const result = await runCheckNow(projectId, id);
    refresh();
    return { result };
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
}

export async function setCheckEnabledAction(projectId: string, id: string, enabled: boolean): Promise<Result> {
  const user = await requireFeature('reliability.checks.manage', projectId, id ? { check: id } : null);
  try {
    const saved = await setCheckEnabled(projectId, id, enabled);
    await audit(enabled ? 'check.enabled' : 'check.disabled', { id, name: saved.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function deleteCheckAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('reliability.checks.manage', projectId, id ? { check: id } : null);
  try {
    const removed = await deleteCheck(projectId, id);
    await audit('check.deleted', { id, name: removed.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function saveLogMetricAction(projectId: string, id: string | null, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.logMetrics.manage', projectId, id ? { logMetric: id } : null);
  const parsed = logMetricInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    const saved = await saveLogMetric(projectId, id, parsed.data);
    await audit(id ? 'logMetric.updated' : 'logMetric.created', { id: saved.id, name: saved.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function testLogMetricAction(projectId: string, input: unknown): Promise<{ result: LogCount } | { error: string }> {
  await requireFeature('reliability.logMetrics.manage', projectId);
  const parsed = logMetricInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    return { result: await testLogMetric(projectId, parsed.data) };
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
}

export async function runLogMetricNowAction(projectId: string, id: string): Promise<{ result: LogCount } | { error: string }> {
  await requireFeature('reliability.logMetrics.run', projectId, id ? { logMetric: id } : null);
  try {
    const result = await runLogMetricNow(projectId, id);
    refresh();
    return { result };
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
}

export async function setLogMetricEnabledAction(projectId: string, id: string, enabled: boolean): Promise<Result> {
  const user = await requireFeature('reliability.logMetrics.manage', projectId, id ? { logMetric: id } : null);
  try {
    const saved = await setLogMetricEnabled(projectId, id, enabled);
    await audit(enabled ? 'logMetric.enabled' : 'logMetric.disabled', { id, name: saved.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function deleteLogMetricAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('reliability.logMetrics.manage', projectId, id ? { logMetric: id } : null);
  try {
    const removed = await deleteLogMetric(projectId, id);
    await audit('logMetric.deleted', { id, name: removed.name }, { projectId, userId: user.id });
  } catch (error) {
    const message = known(error);
    if (message) return { error: message };
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function addDeployAction(projectId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('reliability.deploys.add', projectId);
  const parsed = manualDeploySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!(await inProject(projectId))) return { error: 'form.error.invalid' };
  if (parsed.data.resourceId) {
    const found = await prisma.resource.findFirst({ where: { id: parsed.data.resourceId, projectId }, select: { id: true } });
    if (!found) return { error: 'deploy.error.resource' };
  }
  const marker = await recordDeploy({
    projectId,
    resourceId: parsed.data.resourceId,
    source: 'manual',
    at: parsed.data.at ? new Date(parsed.data.at) : undefined,
    version: parsed.data.version,
    description: parsed.data.description,
    link: parsed.data.link,
    author: user.name,
  });
  await audit('deploy.recorded', { id: marker.id, resourceId: marker.resourceId, version: marker.version, manual: true }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function deleteDeployAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('reliability.deploys.delete', projectId, id ? { deploy: id } : null);
  if (!(await deleteDeploy(projectId, id))) return { error: 'deploy.error.missing' };
  await audit('deploy.deleted', { id }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function loadDeploysAction(projectId: string, cursor: string | null, resourceId: string | null): Promise<{ items: DeployView[]; next: string | null }> {
  await requireFeature('reliability.deploys', projectId);
  return deploysPage(projectId, cursor, resourceId);
}
