import { z } from 'zod';

export const EXECUTION_STATES = ['pending', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];

export interface TaskCounts {
  total: number;
  running: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  retried: number;
}

export interface ExecutionRow {
  name: string;
  created: string | null;
  started: string | null;
  finished: string | null;
  state: ExecutionState;
  tasks: TaskCounts;
  trigger: 'manual' | 'schedule' | 'unknown';
  by: string | null;
  cancelledBy: string | null;
  message: string | null;
  logUrl: string | null;
}

export interface ExecutionTask {
  name: string;
  index: number | null;
  state: ExecutionState;
  started: string | null;
  finished: string | null;
  exitCode: number | null;
  retries: number;
  message: string | null;
  node: string | null;
}

export interface JobSchedule {
  id: string;
  label: string;
  schedule: string;
  timeZone: string | null;
  paused: boolean;
  lastRun: string | null;
  nextRun: string | null;
  source: 'cloud_scheduler' | 'cronjob' | 'eventbridge' | 'azure_job';
  /** Part of the job itself: it cannot be paused without changing the job. */
  fixed?: boolean;
}

export interface JobSummary {
  image: string | null;
  container: string | null;
  command: string[];
  args: string[];
  envNames: string[];
  taskCount: number | null;
  parallelism: number | null;
  maxRetries: number | null;
  timeoutSeconds: number | null;
  serviceAccount: string | null;
  executionCount: number | null;
}

export const JOB_PLATFORMS = ['cloud_run', 'kubernetes', 'aws_ecs', 'azure_job'] as const;
export type JobPlatform = (typeof JOB_PLATFORMS)[number];

/** What differs between the platforms: how much they remember, and what can be changed about a run. */
export const JOB_ABILITIES: Record<JobPlatform, { remove: boolean; taskCount: boolean; timeout: boolean; previous: boolean; briefHistory: boolean }> = {
  cloud_run: { remove: true, taskCount: true, timeout: true, previous: false, briefHistory: false },
  kubernetes: { remove: true, taskCount: true, timeout: true, previous: true, briefHistory: false },
  aws_ecs: { remove: false, taskCount: false, timeout: false, previous: false, briefHistory: true },
  azure_job: { remove: false, taskCount: false, timeout: false, previous: false, briefHistory: false },
};

export interface ExecutionsView {
  platform: JobPlatform;
  resourceName: string;
  job: JobSummary | null;
  schedules: JobSchedule[];
  scheduleError: string | null;
  suspended: boolean | null;
  rows: ExecutionRow[];
  error: string | null;
}

export const EXECUTION_ACTIONS = ['cancel', 'delete'] as const;
export type ExecutionAction = (typeof EXECUTION_ACTIONS)[number];

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const runOverridesSchema = z
  .object({
    args: z.array(z.string()).max(200).nullable().default(null),
    env: z
      .array(z.object({ name: z.string().trim().regex(ENV_NAME, 'executions.error.envName'), value: z.string() }))
      .max(100)
      .default([]),
    taskCount: z.number().int().min(1).max(10_000).nullable().default(null),
    timeoutSeconds: z.number().int().min(1).max(7 * 24 * 3600).nullable().default(null),
  })
  .default({ args: null, env: [], taskCount: null, timeoutSeconds: null });
export type RunOverrides = z.infer<typeof runOverridesSchema>;

export const NO_OVERRIDES: RunOverrides = { args: null, env: [], taskCount: null, timeoutSeconds: null };

export function hasOverrides(overrides: RunOverrides): boolean {
  return overrides.args !== null || overrides.env.length > 0 || overrides.taskCount !== null || overrides.timeoutSeconds !== null;
}

export function checkOverrides(overrides: RunOverrides): string | null {
  const names = overrides.env.map((entry) => entry.name);
  if (names.some((name) => !ENV_NAME.test(name))) return 'executions.error.envName';
  if (new Set(names).size !== names.length) return 'executions.error.envDuplicate';
  return null;
}

export function argsFromText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '');
}

export function envFromText(text: string): { name: string; value: string }[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const at = line.indexOf('=');
      return at < 0 ? { name: line.trim(), value: '' } : { name: line.slice(0, at).trim(), value: line.slice(at + 1) };
    });
}

export function durationSeconds(start: string | null, end: string | null, now: number): number | null {
  const from = start ? Date.parse(start) : NaN;
  if (!Number.isFinite(from)) return null;
  const to = end ? Date.parse(end) : now;
  return Number.isFinite(to) ? Math.max(0, Math.round((to - from) / 1000)) : null;
}

export function parseSeconds(value: string | undefined | null): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(value.trim());
  return match ? Math.round(Number(match[1])) : null;
}

export interface RunCondition {
  type?: string;
  state?: string;
  reason?: string;
  message?: string;
}

export interface RunExecutionLike {
  name?: string;
  createTime?: string;
  startTime?: string;
  completionTime?: string;
  creator?: string;
  taskCount?: number;
  runningCount?: number;
  succeededCount?: number;
  failedCount?: number;
  cancelledCount?: number;
  retriedCount?: number;
  conditions?: RunCondition[];
  logUri?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export function cloudRunExecutionState(execution: RunExecutionLike): ExecutionState {
  const completed = execution.conditions?.find((condition) => condition.type === 'Completed');
  const done = Boolean(execution.completionTime) || completed?.state === 'CONDITION_SUCCEEDED' || completed?.state === 'CONDITION_FAILED';
  const cancelled = execution.cancelledCount ?? 0;
  const failed = execution.failedCount ?? 0;
  if (done) {
    if (cancelled > 0 && failed === 0) return 'cancelled';
    if (completed?.state === 'CONDITION_FAILED' || failed > 0) return 'failed';
    return 'succeeded';
  }
  if (cancelled > 0 && !(execution.runningCount ?? 0)) return 'cancelled';
  return execution.startTime || (execution.runningCount ?? 0) > 0 ? 'running' : 'pending';
}

function conditionMessage(conditions: RunCondition[] | undefined): string | null {
  const bad = (conditions ?? []).find((condition) => condition.state === 'CONDITION_FAILED' && (condition.message || condition.reason));
  return bad ? (bad.message || bad.reason || null) : null;
}

export function cloudRunExecutionRow(execution: RunExecutionLike, schedulerAccounts: ReadonlySet<string>): ExecutionRow {
  const creator = execution.creator ?? null;
  const name = (execution.name ?? '').split('/').pop() ?? '';
  return {
    name,
    created: execution.createTime ?? null,
    started: execution.startTime ?? null,
    finished: execution.completionTime ?? null,
    state: cloudRunExecutionState(execution),
    tasks: {
      total: execution.taskCount ?? 0,
      running: execution.runningCount ?? 0,
      succeeded: execution.succeededCount ?? 0,
      failed: execution.failedCount ?? 0,
      cancelled: execution.cancelledCount ?? 0,
      retried: execution.retriedCount ?? 0,
    },
    trigger: creator && schedulerAccounts.has(creator) ? 'schedule' : creator ? 'manual' : 'unknown',
    by: creator,
    cancelledBy: null,
    message: conditionMessage(execution.conditions),
    logUrl: execution.logUri ?? null,
  };
}

export interface RunTaskLike {
  name?: string;
  index?: number;
  startTime?: string;
  completionTime?: string;
  retried?: number;
  conditions?: RunCondition[];
  lastAttemptResult?: { status?: { code?: number; message?: string }; exitCode?: number };
}

export function cloudRunTask(task: RunTaskLike): ExecutionTask {
  const completed = task.conditions?.find((condition) => condition.type === 'Completed');
  const code = task.lastAttemptResult?.status?.code ?? 0;
  let state: ExecutionState = task.startTime ? 'running' : 'pending';
  if (completed?.state === 'CONDITION_SUCCEEDED') state = 'succeeded';
  else if (completed?.state === 'CONDITION_FAILED') state = completed.reason === 'Cancelled' ? 'cancelled' : 'failed';
  else if (task.completionTime) state = code === 0 ? 'succeeded' : 'failed';
  return {
    name: (task.name ?? '').split('/').pop() ?? '',
    index: task.index ?? null,
    state,
    started: task.startTime ?? null,
    finished: task.completionTime ?? null,
    exitCode: task.lastAttemptResult?.exitCode ?? null,
    retries: task.retried ?? 0,
    message: task.lastAttemptResult?.status?.message || conditionMessage(task.conditions),
    node: null,
  };
}

export interface KubeJobLike {
  metadata?: { name?: string; creationTimestamp?: string; annotations?: Record<string, string>; ownerReferences?: { kind: string; name: string }[] };
  spec?: { suspend?: boolean; completions?: number; parallelism?: number; backoffLimit?: number };
  status?: {
    active?: number;
    succeeded?: number;
    failed?: number;
    ready?: number;
    startTime?: string;
    completionTime?: string;
    conditions?: { type: string; status: string; reason?: string; message?: string; lastTransitionTime?: string }[];
  };
}

export const CANCEL_ANNOTATION = 'wizmoni.io/cancelled-by';

export function kubeJobState(job: KubeJobLike): ExecutionState {
  const conditions = job.status?.conditions ?? [];
  const on = (type: string) => conditions.some((condition) => condition.type === type && condition.status === 'True');
  if (on('Complete')) return 'succeeded';
  if (on('Failed')) return 'failed';
  if (job.spec?.suspend) return 'cancelled';
  if ((job.status?.active ?? 0) > 0 || job.status?.startTime) return 'running';
  return 'pending';
}

export function kubeJobRow(job: KubeJobLike): ExecutionRow {
  const conditions = job.status?.conditions ?? [];
  const failed = conditions.find((condition) => condition.type === 'Failed' && condition.status === 'True');
  const finishedAt = job.status?.completionTime ?? failed?.lastTransitionTime ?? null;
  const manual = job.metadata?.annotations?.['cronjob.kubernetes.io/instantiate'] === 'manual';
  const fromCron = job.metadata?.ownerReferences?.some((owner) => owner.kind === 'CronJob') ?? false;
  const state = kubeJobState(job);
  return {
    name: job.metadata?.name ?? '',
    created: job.metadata?.creationTimestamp ?? null,
    started: job.status?.startTime ?? null,
    finished: state === 'running' || state === 'pending' ? null : finishedAt,
    state,
    tasks: {
      total: job.spec?.completions ?? 1,
      running: job.status?.active ?? 0,
      succeeded: job.status?.succeeded ?? 0,
      failed: job.status?.failed ?? 0,
      cancelled: 0,
      retried: Math.max(0, (job.status?.failed ?? 0) - (state === 'failed' ? 1 : 0)),
    },
    trigger: manual ? 'manual' : fromCron ? 'schedule' : 'unknown',
    by: null,
    cancelledBy: job.metadata?.annotations?.[CANCEL_ANNOTATION] ?? null,
    message: failed ? (failed.message || failed.reason || null) : null,
    logUrl: null,
  };
}

export interface KubePodLike {
  metadata: { name: string; labels?: Record<string, string> };
  spec?: { nodeName?: string };
  status?: {
    phase?: string;
    startTime?: string;
    reason?: string;
    message?: string;
    containerStatuses?: { name: string; restartCount?: number; state?: Record<string, { reason?: string; exitCode?: number; finishedAt?: string; message?: string } | undefined> }[];
  };
}

export function kubePodTask(pod: KubePodLike, container: string): ExecutionTask {
  const statuses = pod.status?.containerStatuses ?? [];
  const status = (container ? statuses.find((item) => item.name === container) : null) ?? statuses[0];
  const terminated = status?.state?.terminated;
  const phase = pod.status?.phase ?? '';
  const state: ExecutionState = phase === 'Succeeded' ? 'succeeded' : phase === 'Failed' ? 'failed' : phase === 'Running' ? 'running' : 'pending';
  const index = pod.metadata.labels?.['batch.kubernetes.io/job-completion-index'];
  return {
    name: pod.metadata.name,
    index: index === undefined ? null : Number(index),
    state,
    started: pod.status?.startTime ?? null,
    finished: terminated?.finishedAt ?? null,
    exitCode: terminated?.exitCode ?? null,
    retries: status?.restartCount ?? 0,
    message: terminated?.message || terminated?.reason || pod.status?.message || pod.status?.reason || status?.state?.waiting?.reason || null,
    node: pod.spec?.nodeName ?? null,
  };
}

export function manualJobName(cron: string, now: number): string {
  const stamp = Math.floor(now / 1000).toString(36);
  const suffix = `-manual-${stamp}`;
  return `${cron.slice(0, 63 - suffix.length).replace(/[-.]+$/, '')}${suffix}`;
}

interface KubeContainerLike {
  name: string;
  args?: string[];
  env?: ({ name: string; value?: string } & Record<string, unknown>)[];
  [field: string]: unknown;
}

export interface CronJobLike {
  metadata?: { name?: string; uid?: string; namespace?: string };
  spec?: {
    schedule?: string;
    timeZone?: string;
    suspend?: boolean;
    jobTemplate?: {
      metadata?: { labels?: Record<string, string>; annotations?: Record<string, string> };
      spec?: Record<string, unknown> & {
        completions?: number;
        parallelism?: number;
        activeDeadlineSeconds?: number;
        template?: { metadata?: Record<string, unknown>; spec?: Record<string, unknown> & { containers?: KubeContainerLike[] } };
      };
    };
  };
  status?: { lastScheduleTime?: string; lastSuccessfulTime?: string; active?: { name: string }[] };
}

export function withEnv(current: KubeContainerLike['env'], overrides: { name: string; value: string }[]): KubeContainerLike['env'] {
  const list = [...(current ?? [])];
  for (const entry of overrides) {
    const at = list.findIndex((item) => item.name === entry.name);
    if (at >= 0) list[at] = { name: entry.name, value: entry.value };
    else list.push({ name: entry.name, value: entry.value });
  }
  return list;
}

export function jobFromCronJob(cron: CronJobLike, name: string, container: string, overrides: RunOverrides): Record<string, unknown> {
  const template = cron.spec?.jobTemplate ?? {};
  const spec = { ...(template.spec ?? {}) };
  const podTemplate = { ...(spec.template ?? {}) };
  const podSpec = { ...(podTemplate.spec ?? {}) };
  const containers = [...(podSpec.containers ?? [])];
  const at = Math.max(0, container ? containers.findIndex((item) => item.name === container) : 0);
  if (containers[at]) {
    const next: KubeContainerLike = { ...containers[at] };
    if (overrides.args !== null) next.args = overrides.args;
    if (overrides.env.length) next.env = withEnv(next.env, overrides.env);
    containers[at] = next;
  }
  podSpec.containers = containers;
  podTemplate.spec = podSpec;
  spec.template = podTemplate;
  if (overrides.taskCount !== null) {
    spec.completions = overrides.taskCount;
    if (spec.parallelism !== undefined && spec.parallelism > overrides.taskCount) spec.parallelism = overrides.taskCount;
  }
  if (overrides.timeoutSeconds !== null) spec.activeDeadlineSeconds = overrides.timeoutSeconds;
  return {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: {
      name,
      labels: { ...(template.metadata?.labels ?? {}) },
      annotations: { ...(template.metadata?.annotations ?? {}), 'cronjob.kubernetes.io/instantiate': 'manual' },
      ownerReferences: cron.metadata?.uid ? [{ apiVersion: 'batch/v1', kind: 'CronJob', name: cron.metadata.name ?? '', uid: cron.metadata.uid, controller: true }] : [],
    },
    spec,
  };
}

export function cronJobSummary(cron: CronJobLike, container: string, executionCount: number): JobSummary {
  const spec = cron.spec?.jobTemplate?.spec;
  const containers = spec?.template?.spec?.containers ?? [];
  const chosen = (container ? containers.find((item) => item.name === container) : null) ?? containers[0];
  return {
    image: (chosen?.image as string | undefined) ?? null,
    container: chosen?.name ?? null,
    command: (chosen?.command as string[] | undefined) ?? [],
    args: chosen?.args ?? [],
    envNames: (chosen?.env ?? []).map((item) => item.name),
    taskCount: spec?.completions ?? 1,
    parallelism: spec?.parallelism ?? 1,
    maxRetries: (spec?.backoffLimit as number | undefined) ?? 6,
    timeoutSeconds: spec?.activeDeadlineSeconds ?? null,
    serviceAccount: (spec?.template?.spec?.serviceAccountName as string | undefined) ?? null,
    executionCount,
  };
}

export function cloudRunOverrides(overrides: RunOverrides, container: string | null): Record<string, unknown> | null {
  if (!hasOverrides(overrides)) return null;
  const body: Record<string, unknown> = {};
  if (overrides.args !== null || overrides.env.length) {
    const entry: Record<string, unknown> = {};
    if (container) entry.name = container;
    if (overrides.args !== null) {
      entry.args = overrides.args;
      if (!overrides.args.length) entry.clearArgs = true;
    }
    if (overrides.env.length) entry.env = overrides.env.map((item) => ({ name: item.name, value: item.value }));
    body.containerOverrides = [entry];
  }
  if (overrides.taskCount !== null) body.taskCount = overrides.taskCount;
  if (overrides.timeoutSeconds !== null) body.timeout = `${overrides.timeoutSeconds}s`;
  return body;
}

export function schedulerTargetsJob(uri: string | undefined, job: { project: string; projectNumber?: string | null; region: string; name: string }): boolean {
  if (!uri) return false;
  const escaped = job.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp(`/jobs/${escaped}:run(?:$|[?#])`).test(uri)) return false;
  const owners = [job.project, job.projectNumber].filter(Boolean) as string[];
  const v2 = /\/v2\/projects\/([^/]+)\/locations\/([^/]+)\/jobs\//.exec(uri);
  if (v2) return owners.includes(v2[1]) && v2[2] === job.region;
  const v1 = /^https:\/\/([a-z0-9-]+)-run\.googleapis\.com\/apis\/run\.googleapis\.com\/v1\/namespaces\/([^/]+)\/jobs\//.exec(uri);
  if (v1) return owners.includes(v1[2]) && v1[1] === job.region;
  return false;
}

export function canCancel(state: ExecutionState): boolean {
  return state === 'running' || state === 'pending';
}
