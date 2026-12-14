import type { ExecutionTask, JobSchedule, JobSummary, RunExecutionLike, RunTaskLike } from '@/core/executions/model';
import { cloudRunExecutionState, cloudRunTask, parseSeconds, schedulerTargetsJob } from '@/core/executions/model';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { gcpFetch } from './auth';
import type { CloudRunTarget } from './run';

const BASE = 'https://run.googleapis.com/v2';
const SCHEDULER = 'https://cloudscheduler.googleapis.com/v1';

interface RunJobContainer {
  name?: string;
  image?: string;
  command?: string[];
  args?: string[];
  env?: { name: string; value?: string }[];
  resources?: { limits?: Record<string, string> };
}

export interface RunJob {
  name: string;
  executionCount?: number;
  latestCreatedExecution?: { name?: string; createTime?: string; completionTime?: string; completionStatus?: string };
  terminalCondition?: { state?: string; message?: string };
  template?: {
    taskCount?: number;
    parallelism?: number;
    template?: { containers?: RunJobContainer[]; maxRetries?: number; timeout?: string; serviceAccount?: string };
  };
}

export type RunExecution = RunExecutionLike & { name: string };

export function jobPath(target: CloudRunTarget): string {
  return `${BASE}/projects/${target.project}/locations/${target.region}/jobs/${target.name}`;
}

function executionPath(target: CloudRunTarget, execution: string): string {
  return `${jobPath(target)}/executions/${encodeURIComponent(execution)}`;
}

export function cloudRunJob(credentialId: string | null, target: CloudRunTarget): Promise<RunJob> {
  return gcpFetch<RunJob>(credentialId, jobPath(target), { quotaProject: target.project });
}

export function jobSummary(job: RunJob): JobSummary {
  const task = job.template?.template;
  const container = task?.containers?.[0];
  return {
    image: container?.image ?? null,
    container: container?.name ?? null,
    command: container?.command ?? [],
    args: container?.args ?? [],
    envNames: (container?.env ?? []).map((item) => item.name),
    taskCount: job.template?.taskCount ?? 1,
    parallelism: job.template?.parallelism ?? null,
    maxRetries: task?.maxRetries ?? 3,
    timeoutSeconds: parseSeconds(task?.timeout),
    serviceAccount: task?.serviceAccount ?? null,
    executionCount: job.executionCount ?? null,
  };
}

export async function cloudRunExecutions(credentialId: string | null, target: CloudRunTarget, limit = 200): Promise<RunExecution[]> {
  const executions: RunExecution[] = [];
  let pageToken = '';
  do {
    const page = await gcpFetch<{ executions?: RunExecution[]; nextPageToken?: string }>(
      credentialId,
      `${jobPath(target)}/executions?pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
      { quotaProject: target.project },
    );
    executions.push(...(page.executions ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken && executions.length < limit);
  return executions.sort((a, b) => (b.createTime ?? '').localeCompare(a.createTime ?? ''));
}

export function cloudRunExecution(credentialId: string | null, target: CloudRunTarget, execution: string): Promise<RunExecution> {
  return gcpFetch<RunExecution>(credentialId, executionPath(target, execution), { quotaProject: target.project });
}

export async function cloudRunTasks(credentialId: string | null, target: CloudRunTarget, execution: string): Promise<ExecutionTask[]> {
  const tasks: RunTaskLike[] = [];
  let pageToken = '';
  do {
    const page = await gcpFetch<{ tasks?: RunTaskLike[]; nextPageToken?: string }>(
      credentialId,
      `${executionPath(target, execution)}/tasks?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
      { quotaProject: target.project },
    );
    tasks.push(...(page.tasks ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken && tasks.length < 1000);
  return tasks.map(cloudRunTask).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

export async function runCloudRunJob(
  credentialId: string | null,
  target: CloudRunTarget,
  overrides: Record<string, unknown> | null,
  validateOnly: boolean,
): Promise<{ operation: string | null; execution: string | null }> {
  const body: Record<string, unknown> = { validateOnly };
  if (overrides) body.overrides = overrides;
  const operation = await gcpFetch<{ name?: string; metadata?: { name?: string } }>(credentialId, `${jobPath(target)}:run`, {
    method: 'POST',
    body,
    quotaProject: target.project,
    timeoutMs: 60_000,
  });
  return { operation: operation.name ?? null, execution: operation.metadata?.name?.split('/').pop() ?? null };
}

export async function cancelCloudRunExecution(credentialId: string | null, target: CloudRunTarget, execution: string, validateOnly: boolean): Promise<string | null> {
  const operation = await gcpFetch<{ name?: string }>(credentialId, `${executionPath(target, execution)}:cancel`, {
    method: 'POST',
    body: { validateOnly },
    quotaProject: target.project,
  });
  return operation.name ?? null;
}

export async function deleteCloudRunExecution(credentialId: string | null, target: CloudRunTarget, execution: string, validateOnly: boolean): Promise<string | null> {
  const operation = await gcpFetch<{ name?: string }>(credentialId, `${executionPath(target, execution)}${validateOnly ? '?validateOnly=true' : ''}`, {
    method: 'DELETE',
    quotaProject: target.project,
  });
  return operation.name ?? null;
}

interface SchedulerJob {
  name: string;
  description?: string;
  schedule?: string;
  timeZone?: string;
  state?: string;
  scheduleTime?: string;
  lastAttemptTime?: string;
  httpTarget?: { uri?: string; oauthToken?: { serviceAccountEmail?: string } };
}

async function projectNumber(credentialId: string | null, project: string): Promise<string | null> {
  try {
    const answer = await gcpFetch<{ projectNumber?: string }>(credentialId, `https://cloudresourcemanager.googleapis.com/v1/projects/${encodeURIComponent(project)}`, { quotaProject: project });
    return answer.projectNumber ?? null;
  } catch {
    return null;
  }
}

export async function jobSchedules(credentialId: string | null, target: CloudRunTarget): Promise<{ schedules: JobSchedule[]; accounts: Set<string> }> {
  const [number, list] = await Promise.all([
    projectNumber(credentialId, target.project),
    (async () => {
      const jobs: SchedulerJob[] = [];
      let pageToken = '';
      do {
        const page = await gcpFetch<{ jobs?: SchedulerJob[]; nextPageToken?: string }>(
          credentialId,
          `${SCHEDULER}/projects/${target.project}/locations/${target.region}/jobs?pageSize=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
          { quotaProject: target.project },
        );
        jobs.push(...(page.jobs ?? []));
        pageToken = page.nextPageToken ?? '';
      } while (pageToken && jobs.length < 2000);
      return jobs;
    })(),
  ]);
  const matched = list.filter((job) => schedulerTargetsJob(job.httpTarget?.uri, { project: target.project, projectNumber: number, region: target.region, name: target.name }));
  const accounts = new Set(matched.map((job) => job.httpTarget?.oauthToken?.serviceAccountEmail).filter((email): email is string => Boolean(email)));
  return {
    accounts,
    schedules: matched.map((job) => ({
      id: job.name,
      label: job.name.split('/').pop() ?? job.name,
      schedule: job.schedule ?? '',
      timeZone: job.timeZone ?? null,
      paused: job.state === 'PAUSED',
      lastRun: job.lastAttemptTime ?? null,
      nextRun: job.state === 'ENABLED' ? (job.scheduleTime ?? null) : null,
      source: 'cloud_scheduler' as const,
    })),
  };
}

export async function setSchedulerPaused(credentialId: string | null, project: string, schedulerJob: string, paused: boolean, validateOnly: boolean): Promise<{ previous: boolean }> {
  if (!/^projects\/[^/]+\/locations\/[^/]+\/jobs\/[^/]+$/.test(schedulerJob)) throw new Error('That is not a Cloud Scheduler job.');
  const current = await gcpFetch<SchedulerJob>(credentialId, `${SCHEDULER}/${schedulerJob}`, { quotaProject: project });
  if (!validateOnly) await gcpFetch(credentialId, `${SCHEDULER}/${schedulerJob}:${paused ? 'pause' : 'resume'}`, { method: 'POST', body: {}, quotaProject: project });
  return { previous: current.state === 'PAUSED' };
}

interface LogEntry {
  timestamp?: string;
  severity?: string;
  textPayload?: string;
  jsonPayload?: Record<string, unknown>;
  labels?: Record<string, string>;
}

export async function cloudRunExecutionLogs(
  credentialId: string | null,
  target: CloudRunTarget,
  execution: string,
  since: string | null,
  task: number | null,
): Promise<{ at: string; severity: string; text: string; task: string | null }[]> {
  const parts = [
    'resource.type="cloud_run_job"',
    `resource.labels.job_name=${JSON.stringify(target.name)}`,
    `resource.labels.location=${JSON.stringify(target.region)}`,
    `labels."run.googleapis.com/execution_name"=${JSON.stringify(execution)}`,
  ];
  if (task !== null) parts.push(`labels."run.googleapis.com/task_index"=${JSON.stringify(String(task))}`);
  if (since) parts.push(`timestamp>=${JSON.stringify(new Date(Date.parse(since) - 60_000).toISOString())}`);
  const page = await gcpFetch<{ entries?: LogEntry[] }>(credentialId, 'https://logging.googleapis.com/v2/entries:list', {
    method: 'POST',
    body: { resourceNames: [`projects/${target.project}`], filter: parts.join('\n'), orderBy: 'timestamp desc', pageSize: 500 },
    quotaProject: target.project,
    timeoutMs: 30_000,
  });
  return (page.entries ?? [])
    .map((entry) => ({
      at: entry.timestamp ?? '',
      severity: entry.severity ?? 'DEFAULT',
      text: entry.textPayload ?? (entry.jsonPayload ? String(entry.jsonPayload.message ?? entry.jsonPayload.msg ?? JSON.stringify(entry.jsonPayload)) : ''),
      task: entry.labels?.['run.googleapis.com/task_index'] ?? null,
    }))
    .reverse();
}

export async function cloudRunJobInfo(credentialId: string | null, target: CloudRunTarget): Promise<PlatformInfo> {
  const [job, executions] = await Promise.all([cloudRunJob(credentialId, target), cloudRunExecutions(credentialId, target, 20)]);
  const container = job.template?.template?.containers?.[0];
  const active = executions.filter((execution) => {
    const state = cloudRunExecutionState(execution);
    return state === 'running' || state === 'pending';
  });
  const finished = executions.find((execution) => {
    const state = cloudRunExecutionState(execution);
    return state !== 'running' && state !== 'pending';
  });
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: active.reduce((sum, execution) => sum + (execution.runningCount ?? 0), 0),
    manualInstances: job.template?.taskCount ?? null,
    maxInstances: job.template?.parallelism ?? null,
    scalingMode: 'JOB',
    ready: finished ? cloudRunExecutionState(finished) === 'succeeded' : null,
    restarts: executions.reduce((sum, execution) => sum + (execution.retriedCount ?? 0), 0),
    revision: job.latestCreatedExecution?.name?.split('/').pop() ?? null,
    image: container?.image ?? null,
    cpuLimit: container?.resources?.limits?.cpu ?? null,
    memoryLimit: container?.resources?.limits?.memory ?? null,
    job: { lastFinished: finished?.name?.split('/').pop() ?? null, lastState: finished ? cloudRunExecutionState(finished) : null },
  };
}
