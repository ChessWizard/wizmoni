'use server';

import { revalidatePath } from 'next/cache';
import { describeError } from '@/core/format/errors';
import type { ExecutionAction, ExecutionTask, RunOverrides } from '@/core/executions/model';
import { EXECUTION_ACTIONS, checkOverrides, hasOverrides, runOverridesSchema } from '@/core/executions/model';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { LogLine } from '@/services/executions/read';
import { changeExecution, executionLogs, executionTasks, jobHandle, runJob, setSchedulePaused } from '@/services/executions/read';
import type { Reachable } from '@/services/hosts/access';
import { reachable } from '@/services/hosts/access';
import { notifyChange } from '@/services/notifications/changes';
import { getResource } from '@/services/resources/repo';

type Resource = NonNullable<Awaited<ReturnType<typeof getResource>>>;
type Loaded = { resource: Resource; target: Reachable };
type Done = { ok: true; dryRun: boolean; execution?: string | null } | { error: string };

async function load(resourceId: string): Promise<Loaded | { error: string }> {
  const resource = await getResource(resourceId);
  if (!resource || resource.kind === 'cluster') return { error: 'executions.error.missing' };
  const target = await reachable(resource);
  if (!jobHandle(target)) return { error: 'executions.error.notJob' };
  return { resource, target };
}

async function record(loaded: Loaded, user: { id: string; name: string; email: string }, action: string, detail: Record<string, unknown>, summary: string): Promise<void> {
  await audit(`execution.${action}`, { name: loaded.resource.name, ...detail }, { projectId: loaded.resource.projectId, userId: user.id });
  await notifyChange({
    resource: loaded.resource,
    kind: 'change.execution',
    titleKey: 'notif.change.execution.title',
    bodyKey: 'notif.change.execution.body',
    params: { action, summary },
    page: 'executions',
    by: user,
  });
  revalidatePath('/p', 'layout');
}

function nowMs(): number {
  return Date.now();
}

export async function runJobAction(resourceId: string, input: RunOverrides, dryRun: boolean): Promise<Done> {
  const user = await requireFeature('resources.executions.run', { resource: resourceId });
  const parsed = runOverridesSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message?.startsWith('executions.') ? parsed.error.issues[0].message : 'executions.error.overrides' };
  const invalid = checkOverrides(parsed.data);
  if (invalid) return { error: invalid };
  const loaded = await load(resourceId);
  if ('error' in loaded) return loaded;
  try {
    const result = await runJob(loaded.target, parsed.data, dryRun, nowMs(), user.name || user.email);
    if (!dryRun) {
      const overrides = { args: parsed.data.args, env: parsed.data.env.map((entry) => entry.name), taskCount: parsed.data.taskCount, timeoutSeconds: parsed.data.timeoutSeconds };
      await record(loaded, user, 'run', { execution: result.execution, operation: result.operation, overrides: hasOverrides(parsed.data) ? overrides : null }, result.execution ?? '—');
    }
    return { ok: true, dryRun, execution: result.execution };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function executionAction(resourceId: string, action: ExecutionAction, execution: string, dryRun: boolean): Promise<Done> {
  const user = await requireFeature('resources.executions.run', { resource: resourceId });
  if (!(EXECUTION_ACTIONS as readonly string[]).includes(action) || !execution) return { error: 'executions.error.action' };
  const loaded = await load(resourceId);
  if ('error' in loaded) return loaded;
  try {
    const result = await changeExecution(loaded.target, action, execution, user.name || user.email, dryRun);
    if (!dryRun) await record(loaded, user, action, { execution, operation: result.operation }, execution);
    return { ok: true, dryRun, execution };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function scheduleAction(resourceId: string, schedule: string, paused: boolean, dryRun: boolean): Promise<Done> {
  const user = await requireFeature('resources.executions.schedule', { resource: resourceId });
  const loaded = await load(resourceId);
  if ('error' in loaded) return loaded;
  try {
    const result = await setSchedulePaused(loaded.target, schedule, paused, dryRun);
    if (!dryRun) await record(loaded, user, paused ? 'pause' : 'resume', { schedule, previous: result.previous ? 'paused' : 'running' }, schedule.split('/').pop() ?? schedule);
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function executionTasksAction(resourceId: string, execution: string): Promise<{ tasks: ExecutionTask[] } | { error: string }> {
  await requireFeature('resources.executions', { resource: resourceId });
  const loaded = await load(resourceId);
  if ('error' in loaded) return loaded;
  try {
    return { tasks: await executionTasks(loaded.target, execution) };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function executionLogsAction(resourceId: string, execution: string, task: string | null, previous: boolean): Promise<{ lines: LogLine[] } | { error: string }> {
  await requireFeature('resources.executions.logs', { resource: resourceId });
  const loaded = await load(resourceId);
  if ('error' in loaded) return loaded;
  try {
    return { lines: await executionLogs(loaded.target, execution, task, previous) };
  } catch (error) {
    return { error: describeError(error) };
  }
}
