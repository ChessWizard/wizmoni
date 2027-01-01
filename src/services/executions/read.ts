import type { AzureTarget } from '@/core/azure/places';
import { azureExecution, azureJobSummary, azureSchedules, ecsContainers, ecsExecution, ecsJobSummary } from '@/core/executions/clouds';
import { describeError } from '@/core/format/errors';
import type { ExecutionAction, ExecutionTask, ExecutionsView, JobPlatform, JobSchedule, RunOverrides } from '@/core/executions/model';
import { cloudRunExecutionRow, cloudRunOverrides, cronJobSummary, kubeJobRow } from '@/core/executions/model';
import type { AwsTarget } from '@/core/resources/kinds';
import { ecsRun, ecsRuns, ecsSchedules, runEcsTask, setEcsSchedulePaused, stopEcsTask } from '@/services/aws/ecs-tasks';
import { placeOf } from '@/services/aws/ecs';
import { ecsTaskLogs } from '@/services/aws/logs';
import { containerJob, jobExecutions, startContainerJob, stopContainerExecution } from '@/services/azure/container-jobs';
import { azureLogs } from '@/services/azure/logs';
import type { Reachable } from '@/services/hosts/access';
import type { CloudRunTarget } from '@/services/gcp/run';
import {
  cancelCloudRunExecution,
  cloudRunExecution,
  cloudRunExecutionLogs,
  cloudRunExecutions,
  cloudRunJob,
  cloudRunTasks,
  deleteCloudRunExecution,
  jobSchedules,
  jobSummary,
  runCloudRunJob,
  setSchedulerPaused,
} from '@/services/gcp/jobs';
import type { KubeTarget } from '@/services/kubernetes/api';
import { cancelJob, cronJobJobs, cronJobOf, deleteJob, jobPods, jobTasks, podLog, runCronJob, setCronSuspended } from '@/services/kubernetes/jobs';

export type JobHandle = { platform: 'cloud_run'; run: CloudRunTarget } | { platform: 'kubernetes'; kube: KubeTarget } | { platform: 'aws_ecs'; aws: AwsTarget } | { platform: 'azure_job'; azure: AzureTarget };

export function jobHandle(target: Reachable): JobHandle | null {
  if (target.host.type === 'cloud_run_job') return { platform: 'cloud_run', run: { project: target.host.project, region: target.host.region, name: target.host.name } };
  if (target.host.type === 'kubernetes' && target.host.workload === 'cronjob' && target.kube) return { platform: 'kubernetes', kube: target.kube };
  if (target.host.type === 'aws_ecs_task') return { platform: 'aws_ecs', aws: target.host };
  if (target.host.type === 'azure_container_job') return { platform: 'azure_job', azure: target.host };
  return null;
}

function requireHandle(target: Reachable): JobHandle {
  const handle = jobHandle(target);
  if (!handle) throw new Error('The resource does not run as a job.');
  return handle;
}

function resourceName(handle: JobHandle): string {
  switch (handle.platform) {
    case 'cloud_run':
      return handle.run.name;
    case 'kubernetes':
      return handle.kube.name;
    case 'aws_ecs':
      return handle.aws.name;
    case 'azure_job':
      return handle.azure.name;
  }
}

async function ecsView(credentialId: string | null, aws: AwsTarget): Promise<Partial<ExecutionsView>> {
  const [{ definition, essential, tasks }, schedules] = await Promise.all([
    ecsRuns(credentialId, aws),
    ecsSchedules(credentialId, aws).then(
      (value) => ({ schedules: value.map(({ target: _target, ...schedule }): JobSchedule => schedule), error: null as string | null }),
      (error: unknown) => ({ schedules: [] as JobSchedule[], error: describeError(error) }),
    ),
  ]);
  return { job: ecsJobSummary(definition, tasks.length), schedules: schedules.schedules, scheduleError: schedules.error, rows: tasks.map((task) => ecsExecution(task, essential)) };
}

async function azureJobView(credentialId: string | null, azure: AzureTarget): Promise<Partial<ExecutionsView>> {
  const [job, executions] = await Promise.all([containerJob(credentialId, azure), jobExecutions(credentialId, azure)]);
  return { job: azureJobSummary(job, executions.length), schedules: azureSchedules(job), rows: executions.map((execution) => azureExecution(execution, job)) };
}

export async function executionsOf(target: Reachable): Promise<ExecutionsView> {
  const handle = requireHandle(target);
  const platform: JobPlatform = handle.platform;
  const empty: ExecutionsView = { platform, resourceName: resourceName(handle), job: null, schedules: [], scheduleError: null, suspended: null, rows: [], error: null };
  if (handle.platform === 'aws_ecs' || handle.platform === 'azure_job') {
    try {
      return { ...empty, ...(handle.platform === 'aws_ecs' ? await ecsView(target.credentialId, handle.aws) : await azureJobView(target.credentialId, handle.azure)) };
    } catch (error) {
      return { ...empty, error: describeError(error) };
    }
  }
  if (handle.platform === 'cloud_run') {
    try {
      const [job, executions, schedules] = await Promise.all([
        cloudRunJob(target.credentialId, handle.run),
        cloudRunExecutions(target.credentialId, handle.run),
        jobSchedules(target.credentialId, handle.run).then(
          (value) => ({ ...value, error: null as string | null }),
          (error: unknown) => ({ schedules: [] as JobSchedule[], accounts: new Set<string>(), error: describeError(error) }),
        ),
      ]);
      return {
        ...empty,
        job: jobSummary(job),
        schedules: schedules.schedules,
        scheduleError: schedules.error,
        rows: executions.map((execution) => cloudRunExecutionRow(execution, schedules.accounts)),
      };
    } catch (error) {
      return { ...empty, error: describeError(error) };
    }
  }
  try {
    const [cron, jobs] = await Promise.all([cronJobOf(handle.kube, target.platformSecret), cronJobJobs(handle.kube, target.platformSecret)]);
    const schedule: JobSchedule = {
      id: handle.kube.name,
      label: handle.kube.name,
      schedule: cron.spec?.schedule ?? '',
      timeZone: cron.spec?.timeZone ?? null,
      paused: Boolean(cron.spec?.suspend),
      lastRun: cron.status?.lastScheduleTime ?? null,
      nextRun: null,
      source: 'cronjob',
    };
    return {
      ...empty,
      job: cronJobSummary(cron, handle.kube.container, jobs.length),
      schedules: [schedule],
      suspended: Boolean(cron.spec?.suspend),
      rows: jobs.map(kubeJobRow),
    };
  } catch (error) {
    return { ...empty, error: describeError(error) };
  }
}

export async function executionTasks(target: Reachable, execution: string): Promise<ExecutionTask[]> {
  const handle = requireHandle(target);
  switch (handle.platform) {
    case 'cloud_run':
      return cloudRunTasks(target.credentialId, handle.run, execution);
    case 'kubernetes':
      return jobTasks(handle.kube, target.platformSecret, execution);
    case 'aws_ecs':
      return ecsContainers(await ecsRun(target.credentialId, handle.aws, execution));
    case 'azure_job':
      return [];
  }
}

export interface LogLine {
  at: string;
  text: string;
  severity: string | null;
  source: string | null;
}

function splitTimestamped(text: string, source: string): LogLine[] {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const space = line.indexOf(' ');
      const stamp = space > 0 ? line.slice(0, space) : '';
      return Number.isFinite(Date.parse(stamp)) ? { at: stamp, text: line.slice(space + 1), severity: null, source } : { at: '', text: line, severity: null, source };
    });
}

const LINES = 1_000;
const DAY_MS = 24 * 60 * 60_000;

interface Written {
  at: number;
  text: string;
  level: string;
  source: string;
}

function asLines(entries: readonly Written[]): LogLine[] {
  return entries.map((entry) => ({ at: entry.at ? new Date(entry.at).toISOString() : '', text: entry.text, severity: entry.level.toUpperCase(), source: entry.source })).sort((a, b) => a.at.localeCompare(b.at));
}

/** A minute before a run began to some minutes after it ended: lines arrive late. */
function around(started: string | null | undefined, finished: string | null | undefined): { from: number; to: number } {
  const from = started ? Date.parse(started) : NaN;
  const to = finished ? Date.parse(finished) + 5 * 60_000 : Date.now();
  return { from: (Number.isFinite(from) ? from : to - DAY_MS) - 60_000, to: Math.min(to, Date.now()) };
}

export async function executionLogs(target: Reachable, execution: string, task: string | null, previous = false): Promise<LogLine[]> {
  const handle = requireHandle(target);
  if (handle.platform === 'aws_ecs') {
    const run = await ecsRun(target.credentialId, handle.aws, execution);
    const row = ecsExecution(run);
    return asLines(await ecsTaskLogs(placeOf(target.credentialId, handle.aws), run.taskDefinitionArn ?? handle.aws.name, execution, task ?? '', { ...around(row.created, row.finished), level: 'all', text: '', limit: LINES, source: '' }));
  }
  if (handle.platform === 'azure_job') {
    const row = (await jobExecutions(target.credentialId, handle.azure, 1_000)).find((item) => item.name === execution);
    const range = around(row?.properties?.startTime, row?.properties?.endTime);
    return asLines((await azureLogs(target.credentialId, { type: 'azure_container_job', ...handle.azure }, { ...range, level: 'all', text: '', limit: LINES, source: '' }, { execution, container: task ?? undefined })).entries);
  }
  if (handle.platform === 'cloud_run') {
    const detail = await cloudRunExecution(target.credentialId, handle.run, execution);
    const index = task === null || task === '' ? null : Number(task);
    const entries = await cloudRunExecutionLogs(target.credentialId, handle.run, execution, detail.createTime ?? null, Number.isFinite(index) ? index : null);
    return entries.map((entry) => ({ at: entry.at, text: entry.text, severity: entry.severity, source: entry.task === null ? null : `task ${entry.task}` }));
  }
  const pods = task ? [task] : (await jobPods(handle.kube, target.platformSecret, execution)).map((pod) => pod.metadata.name).slice(0, 10);
  const parts = await Promise.all(pods.map(async (pod) => splitTimestamped(await podLog(handle.kube, target.platformSecret, execution, pod, previous), pod)));
  return parts.flat().sort((a, b) => a.at.localeCompare(b.at));
}

export async function runJob(target: Reachable, overrides: RunOverrides, dryRun: boolean, now: number, by = 'manual'): Promise<{ execution: string | null; operation: string | null }> {
  const handle = requireHandle(target);
  if (handle.platform === 'aws_ecs') return { execution: await runEcsTask(target.credentialId, handle.aws, overrides, by, dryRun), operation: null };
  if (handle.platform === 'azure_job') return { execution: await startContainerJob(target.credentialId, handle.azure, overrides, dryRun), operation: null };
  if (handle.platform === 'cloud_run') {
    const job = await cloudRunJob(target.credentialId, handle.run);
    return runCloudRunJob(target.credentialId, handle.run, cloudRunOverrides(overrides, jobSummary(job).container), dryRun);
  }
  const created = await runCronJob(handle.kube, target.platformSecret, overrides, dryRun, now);
  return { execution: created.job, operation: null };
}

export async function changeExecution(target: Reachable, action: ExecutionAction, execution: string, by: string, dryRun: boolean): Promise<{ operation: string | null }> {
  const handle = requireHandle(target);
  if (handle.platform === 'aws_ecs' || handle.platform === 'azure_job') {
    if (action !== 'cancel') throw new Error('The platform keeps the record of a run itself and lets nobody delete it.');
    if (handle.platform === 'aws_ecs') await stopEcsTask(target.credentialId, handle.aws, execution, by, dryRun);
    else if (!dryRun) await stopContainerExecution(target.credentialId, handle.azure, execution);
    return { operation: null };
  }
  if (handle.platform === 'cloud_run') {
    const operation = action === 'cancel' ? await cancelCloudRunExecution(target.credentialId, handle.run, execution, dryRun) : await deleteCloudRunExecution(target.credentialId, handle.run, execution, dryRun);
    return { operation };
  }
  if (action === 'cancel') await cancelJob(handle.kube, target.platformSecret, execution, by, dryRun);
  else await deleteJob(handle.kube, target.platformSecret, execution, dryRun);
  return { operation: null };
}

export async function setSchedulePaused(target: Reachable, schedule: string, paused: boolean, dryRun: boolean): Promise<{ previous: boolean }> {
  const handle = requireHandle(target);
  if (handle.platform === 'kubernetes') return setCronSuspended(handle.kube, target.platformSecret, paused, dryRun);
  if (handle.platform === 'aws_ecs') return setEcsSchedulePaused(target.credentialId, handle.aws, schedule, paused, dryRun);
  if (handle.platform === 'azure_job') throw new Error('The schedule is part of the job of Azure Container Apps, which has no pause; change the trigger of the job instead.');
  const { schedules } = await jobSchedules(target.credentialId, handle.run);
  if (!schedules.some((item) => item.id === schedule)) throw new Error('That schedule does not start this job.');
  return setSchedulerPaused(target.credentialId, handle.run.project, schedule, paused, dryRun);
}
