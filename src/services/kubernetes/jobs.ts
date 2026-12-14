import type { CronJobLike, ExecutionTask, KubeJobLike, RunOverrides } from '@/core/executions/model';
import { CANCEL_ANNOTATION, jobFromCronJob, kubeJobState, kubePodTask, manualJobName } from '@/core/executions/model';
import type { WorkerSecret } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import type { KubePod, KubeTarget } from './api';
import { kubeJson, kubeText, workloadPath } from './api';

export type KubeJob = KubeJobLike & { metadata: NonNullable<KubeJobLike['metadata']> & { name: string; uid?: string } };

function namespaceOf(target: KubeTarget): string {
  return encodeURIComponent(target.namespace || 'default');
}

function assertCron(target: KubeTarget): void {
  if (target.workload !== 'cronjob') throw new Error('The workload is not a CronJob.');
  if (!target.name) throw new Error('No CronJob name is configured.');
}

export async function cronJobOf(target: KubeTarget, secret: WorkerSecret): Promise<CronJobLike> {
  assertCron(target);
  return kubeJson<CronJobLike>(target, secret, workloadPath(target));
}

export async function cronJobJobs(target: KubeTarget, secret: WorkerSecret): Promise<KubeJob[]> {
  assertCron(target);
  const list = await kubeJson<{ items: KubeJob[] }>(target, secret, `/apis/batch/v1/namespaces/${namespaceOf(target)}/jobs?limit=1000`);
  return list.items
    .filter((job) => job.metadata.ownerReferences?.some((owner) => owner.kind === 'CronJob' && owner.name === target.name))
    .sort((a, b) => (b.metadata.creationTimestamp ?? '').localeCompare(a.metadata.creationTimestamp ?? ''));
}

async function ownedJob(target: KubeTarget, secret: WorkerSecret, name: string): Promise<KubeJob> {
  const job = await kubeJson<KubeJob>(target, secret, `/apis/batch/v1/namespaces/${namespaceOf(target)}/jobs/${encodeURIComponent(name)}`);
  if (!job.metadata.ownerReferences?.some((owner) => owner.kind === 'CronJob' && owner.name === target.name)) throw new Error('That job does not belong to this CronJob.');
  return job;
}

export async function jobPods(target: KubeTarget, secret: WorkerSecret, job: string): Promise<KubePod[]> {
  const list = await kubeJson<{ items: KubePod[] }>(target, secret, `/api/v1/namespaces/${namespaceOf(target)}/pods?labelSelector=${encodeURIComponent(`job-name=${job}`)}`);
  return list.items.sort((a, b) => (a.metadata.creationTimestamp ?? '').localeCompare(b.metadata.creationTimestamp ?? ''));
}

export async function cronJobPods(target: KubeTarget, secret: WorkerSecret): Promise<KubePod[]> {
  const jobs = (await cronJobJobs(target, secret)).slice(0, 20);
  if (!jobs.length) return [];
  const selector = `job-name in (${jobs.map((job) => job.metadata.name).join(',')})`;
  const list = await kubeJson<{ items: KubePod[] }>(target, secret, `/api/v1/namespaces/${namespaceOf(target)}/pods?labelSelector=${encodeURIComponent(selector)}`);
  return list.items;
}

export async function jobTasks(target: KubeTarget, secret: WorkerSecret, job: string): Promise<ExecutionTask[]> {
  await ownedJob(target, secret, job);
  return (await jobPods(target, secret, job)).map((pod) => kubePodTask(pod, target.container));
}

export async function runCronJob(target: KubeTarget, secret: WorkerSecret, overrides: RunOverrides, dryRun: boolean, now: number): Promise<{ job: string }> {
  const cron = await cronJobOf(target, secret);
  const name = manualJobName(target.name, now);
  const manifest = jobFromCronJob(cron, name, target.container, overrides);
  await kubeJson(target, secret, `/apis/batch/v1/namespaces/${namespaceOf(target)}/jobs`, { method: 'POST', body: manifest, contentType: 'application/json', dryRun });
  return { job: name };
}

export async function setCronSuspended(target: KubeTarget, secret: WorkerSecret, suspend: boolean, dryRun: boolean): Promise<{ previous: boolean }> {
  const cron = await cronJobOf(target, secret);
  await kubeJson(target, secret, workloadPath(target), { method: 'PATCH', body: { spec: { suspend } }, dryRun });
  return { previous: Boolean(cron.spec?.suspend) };
}

export async function cancelJob(target: KubeTarget, secret: WorkerSecret, name: string, by: string, dryRun: boolean): Promise<{ state: string }> {
  const job = await ownedJob(target, secret, name);
  const state = kubeJobState(job);
  if (state !== 'running' && state !== 'pending') throw new Error('Only a job that has not finished can be stopped.');
  await kubeJson(target, secret, `/apis/batch/v1/namespaces/${namespaceOf(target)}/jobs/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    body: { metadata: { annotations: { [CANCEL_ANNOTATION]: by } }, spec: { suspend: true } },
    dryRun,
  });
  return { state };
}

export async function deleteJob(target: KubeTarget, secret: WorkerSecret, name: string, dryRun: boolean): Promise<{ state: string }> {
  const job = await ownedJob(target, secret, name);
  await kubeJson(target, secret, `/apis/batch/v1/namespaces/${namespaceOf(target)}/jobs/${encodeURIComponent(name)}?propagationPolicy=Background`, { method: 'DELETE', dryRun });
  return { state: kubeJobState(job) };
}

export async function podLog(target: KubeTarget, secret: WorkerSecret, job: string, pod: string, previous: boolean): Promise<string> {
  await ownedJob(target, secret, job);
  const pods = await jobPods(target, secret, job);
  const found = pods.find((item) => item.metadata.name === pod);
  if (!found) throw new Error('That pod does not belong to this job.');
  const query = new URLSearchParams({ tailLines: '1000', timestamps: 'true' });
  if (target.container) query.set('container', target.container);
  if (previous) query.set('previous', 'true');
  return kubeText(target, secret, `/api/v1/namespaces/${namespaceOf(target)}/pods/${encodeURIComponent(pod)}/log?${query.toString()}`);
}

export async function cronJobInfo(target: KubeTarget, secret: WorkerSecret): Promise<PlatformInfo> {
  const [cron, jobs] = await Promise.all([cronJobOf(target, secret), cronJobJobs(target, secret)]);
  const containers = cron.spec?.jobTemplate?.spec?.template?.spec?.containers ?? [];
  const container = (target.container ? containers.find((item) => item.name === target.container) : null) ?? containers[0];
  const resources = (container?.resources ?? {}) as { limits?: Record<string, string> };
  const finished = jobs.find((job) => {
    const state = kubeJobState(job);
    return state !== 'running' && state !== 'pending';
  });
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: jobs.reduce((sum, job) => sum + (job.status?.active ?? 0), 0),
    manualInstances: cron.spec?.jobTemplate?.spec?.completions ?? 1,
    maxInstances: cron.spec?.jobTemplate?.spec?.parallelism ?? 1,
    scalingMode: cron.spec?.suspend ? 'SUSPENDED' : 'CRON',
    ready: finished ? kubeJobState(finished) === 'succeeded' : null,
    restarts: jobs.reduce((sum, job) => sum + (job.status?.failed ?? 0), 0),
    revision: jobs[0]?.metadata.name ?? null,
    image: (container?.image as string | undefined) ?? null,
    cpuLimit: resources.limits?.cpu ?? null,
    memoryLimit: resources.limits?.memory ?? null,
    job: { lastFinished: finished?.metadata.name ?? null, lastState: finished ? kubeJobState(finished) : null },
  };
}
