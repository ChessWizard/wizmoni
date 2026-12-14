import { describeError } from '@/core/format/errors';
import type { ExecutionAction, ExecutionTask, ExecutionsView, JobSchedule, RunOverrides } from '@/core/executions/model';
import { cloudRunExecutionRow, cloudRunOverrides, cronJobSummary, kubeJobRow } from '@/core/executions/model';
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

export type JobHandle = { platform: 'cloud_run'; run: CloudRunTarget } | { platform: 'kubernetes'; kube: KubeTarget };

export function jobHandle(target: Reachable): JobHandle | null {
  if (target.host.type === 'cloud_run_job') return { platform: 'cloud_run', run: { project: target.host.project, region: target.host.region, name: target.host.name } };
  if (target.host.type === 'kubernetes' && target.host.workload === 'cronjob' && target.kube) return { platform: 'kubernetes', kube: target.kube };
  return null;
}

function requireHandle(target: Reachable): JobHandle {
  const handle = jobHandle(target);
  if (!handle) throw new Error('The resource does not run as a job.');
  return handle;
}

function resourceName(handle: JobHandle): string {
  return handle.platform === 'cloud_run' ? handle.run.name : handle.kube.name;
}

export async function executionsOf(target: Reachable): Promise<ExecutionsView> {
  const handle = requireHandle(target);
  const empty: ExecutionsView = { platform: handle.platform, resourceName: resourceName(handle), job: null, schedules: [], scheduleError: null, suspended: null, rows: [], error: null };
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
  if (handle.platform === 'cloud_run') return cloudRunTasks(target.credentialId, handle.run, execution);
  return jobTasks(handle.kube, target.platformSecret, execution);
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

export async function executionLogs(target: Reachable, execution: string, task: string | null, previous = false): Promise<LogLine[]> {
  const handle = requireHandle(target);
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

export async function runJob(target: Reachable, overrides: RunOverrides, dryRun: boolean, now: number): Promise<{ execution: string | null; operation: string | null }> {
  const handle = requireHandle(target);
  if (handle.platform === 'cloud_run') {
    const job = await cloudRunJob(target.credentialId, handle.run);
    return runCloudRunJob(target.credentialId, handle.run, cloudRunOverrides(overrides, jobSummary(job).container), dryRun);
  }
  const created = await runCronJob(handle.kube, target.platformSecret, overrides, dryRun, now);
  return { execution: created.job, operation: null };
}

export async function changeExecution(target: Reachable, action: ExecutionAction, execution: string, by: string, dryRun: boolean): Promise<{ operation: string | null }> {
  const handle = requireHandle(target);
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
  const { schedules } = await jobSchedules(target.credentialId, handle.run);
  if (!schedules.some((item) => item.id === schedule)) throw new Error('That schedule does not start this job.');
  return setSchedulerPaused(target.credentialId, handle.run.project, schedule, paused, dryRun);
}
