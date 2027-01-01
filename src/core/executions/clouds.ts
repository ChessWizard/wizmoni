import type { AppJob, AppJobExecution } from '../azure/container-apps';
import type { EcsTask, EcsTaskDefinition } from '../aws/ecs';
import { mainContainer, millis } from '../aws/ecs';
import { arnName } from '../aws/places';
import type { ExecutionRow, ExecutionState, ExecutionTask, JobSchedule, JobSummary } from './model';

const iso = (seconds: number | undefined): string | null => {
  const at = millis(seconds);
  return at === null ? null : new Date(at).toISOString();
};

const ONE = { total: 1, running: 0, succeeded: 0, failed: 0, cancelled: 0, retried: 0 };

function counted(state: ExecutionState, total: number): ExecutionRow['tasks'] {
  return { ...ONE, total, ...(state === 'pending' ? {} : { [state]: total }) };
}

const WAITING = new Set(['PROVISIONING', 'PENDING', 'ACTIVATING']);

/** A task of ECS that ran to its end: it succeeded when every essential container left with 0. */
export function ecsTaskState(task: EcsTask, essential?: ReadonlySet<string>): ExecutionState {
  const status = task.lastStatus ?? '';
  if (WAITING.has(status)) return 'pending';
  if (status !== 'STOPPED' && status !== 'DELETED') return 'running';
  if (task.stopCode === 'UserInitiated') return 'cancelled';
  const containers = (task.containers ?? []).filter((item) => !essential?.size || essential.has(item.name ?? ''));
  return containers.length > 0 && containers.every((item) => item.exitCode === 0) ? 'succeeded' : 'failed';
}

/** EventBridge signs what it starts: `events-rule/<rule>` and `chronos-schedule/<schedule>`. */
const SCHEDULED = /^(?:events-rule|chronos-schedule)\//;

export function ecsExecution(task: EcsTask, essential?: ReadonlySet<string>): ExecutionRow {
  const state = ecsTaskState(task, essential);
  const failed = task.containers?.find((item) => (item.exitCode ?? 0) !== 0 || item.reason);
  return {
    name: arnName(task.taskArn),
    created: iso(task.createdAt),
    started: iso(task.startedAt),
    finished: iso(task.stoppedAt),
    state,
    tasks: counted(state, 1),
    trigger: SCHEDULED.test(task.startedBy ?? '') ? 'schedule' : task.startedBy ? 'manual' : 'unknown',
    by: task.startedBy ?? null,
    cancelledBy: null,
    message: state === 'failed' || state === 'cancelled' ? [failed?.reason, task.stoppedReason].filter(Boolean).join(' — ') || (failed ? `${failed.name}: exit ${failed.exitCode}` : null) : null,
    logUrl: null,
  };
}

/** The containers of a task, each with how it ended. */
export function ecsContainers(task: EcsTask): ExecutionTask[] {
  const whole = ecsTaskState(task);
  return (task.containers ?? []).map((item, index) => ({
    name: item.name ?? String(index),
    index,
    state: item.exitCode === undefined ? (whole === 'succeeded' ? 'failed' : whole) : item.exitCode === 0 ? 'succeeded' : whole === 'cancelled' ? 'cancelled' : 'failed',
    started: iso(task.startedAt),
    finished: iso(task.stoppedAt),
    exitCode: item.exitCode ?? null,
    retries: 0,
    message: item.reason ?? null,
    node: [task.capacityProviderName ?? task.launchType, task.availabilityZone].filter(Boolean).join(' · ') || null,
  }));
}

export function ecsJobSummary(definition: EcsTaskDefinition, count: number): JobSummary {
  const main = mainContainer(definition);
  return {
    image: main?.image ?? null,
    container: main?.name ?? null,
    command: main?.entryPoint ?? [],
    args: main?.command ?? [],
    envNames: [...(main?.environment ?? []).flatMap((item) => item.name ?? []), ...(main?.secrets ?? []).map((item) => item.name)],
    taskCount: 1,
    parallelism: null,
    maxRetries: null,
    timeoutSeconds: null,
    serviceAccount: definition.taskRoleArn ? arnName(definition.taskRoleArn) : null,
    executionCount: count,
  };
}

/** The family of `arn:…:task-definition/report:12`, `report:12` or `report`. */
export function taskFamily(definition: string | undefined): string {
  return (arnName(definition) || definition || '').split(':')[0];
}

export interface EcsScheduleTarget {
  taskDefinition: string;
  count: number | null;
  launchType: string | null;
  network: { subnets: string[]; securityGroups: string[]; assignPublicIp: string | null } | null;
}

export type CloudSchedule = JobSchedule & { target: EcsScheduleTarget };

const JOB_STATES: Record<string, ExecutionState> = { Running: 'running', Processing: 'pending', Unknown: 'pending', Degraded: 'running', Succeeded: 'succeeded', Failed: 'failed', Stopped: 'cancelled' };

export function azureJobState(execution: AppJobExecution): ExecutionState {
  return JOB_STATES[execution.properties?.status ?? ''] ?? 'pending';
}

export function azureExecution(execution: AppJobExecution, job: AppJob): ExecutionRow {
  const state = azureJobState(execution);
  const settings = job.properties?.configuration;
  const trigger = settings?.triggerType;
  const own = trigger === 'Schedule' ? settings?.scheduleTriggerConfig : trigger === 'Event' ? settings?.eventTriggerConfig : settings?.manualTriggerConfig;
  return {
    name: execution.name ?? '',
    created: execution.properties?.startTime ?? null,
    started: execution.properties?.startTime ?? null,
    finished: execution.properties?.endTime ?? null,
    state,
    tasks: counted(state, own?.parallelism ?? 1),
    trigger: trigger === 'Manual' ? 'manual' : 'unknown',
    by: null,
    cancelledBy: null,
    message: null,
    logUrl: null,
  };
}

export function azureJobSummary(job: AppJob, count: number): JobSummary {
  const main = job.properties?.template?.containers?.[0];
  const settings = job.properties?.configuration;
  const own = settings?.scheduleTriggerConfig ?? settings?.eventTriggerConfig ?? settings?.manualTriggerConfig;
  return {
    image: main?.image ?? null,
    container: main?.name ?? null,
    command: main?.command ?? [],
    args: main?.args ?? [],
    envNames: (main?.env ?? []).map((item) => item.name),
    taskCount: own?.replicaCompletionCount ?? null,
    parallelism: own?.parallelism ?? null,
    maxRetries: settings?.replicaRetryLimit ?? null,
    timeoutSeconds: settings?.replicaTimeout ?? null,
    serviceAccount: null,
    executionCount: count,
  };
}

export function azureSchedules(job: AppJob): JobSchedule[] {
  const expression = job.properties?.configuration?.triggerType === 'Schedule' ? job.properties.configuration.scheduleTriggerConfig?.cronExpression : undefined;
  return expression ? [{ id: job.name ?? '', label: job.name ?? '', schedule: expression, timeZone: 'UTC', paused: false, lastRun: null, nextRun: null, source: 'azure_job', fixed: true }] : [];
}
