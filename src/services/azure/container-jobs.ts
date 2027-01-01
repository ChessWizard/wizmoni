import type { AppJob, AppJobExecution, AppTemplate } from '@/core/azure/container-apps';
import { appLimits } from '@/core/azure/container-apps';
import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import { azureJobState } from '@/core/executions/clouds';
import type { RunOverrides } from '@/core/executions/model';
import { hasOverrides } from '@/core/executions/model';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { coresText, memoryText } from '@/core/workers/instances';
import { azureCall, azureChange, azurePages, azureResource } from './client';

const version = AZURE_API.app;

export const containerJob = (credentialId: string | null, target: AzureTarget): Promise<AppJob> => azureResource<AppJob>(credentialId, 'containerJob', target, { version });

/** Executions, newest first. */
export async function jobExecutions(credentialId: string | null, target: AzureTarget, most = 100): Promise<AppJobExecution[]> {
  const found = await azurePages<AppJobExecution>(credentialId, `${azureId('containerJob', target)}/executions`, { version }, 1_000);
  return found.sort((a, b) => (b.properties?.startTime ?? '').localeCompare(a.properties?.startTime ?? '')).slice(0, most);
}

export async function containerJobInfo(credentialId: string | null, target: AzureTarget): Promise<PlatformInfo> {
  const [job, executions] = await Promise.all([containerJob(credentialId, target), jobExecutions(credentialId, target, 20)]);
  const settings = job.properties?.configuration;
  const own = settings?.scheduleTriggerConfig ?? settings?.eventTriggerConfig ?? settings?.manualTriggerConfig;
  const active = executions.filter((item) => ['running', 'pending'].includes(azureJobState(item)));
  const finished = executions.find((item) => !['running', 'pending'].includes(azureJobState(item)));
  const limits = appLimits(job.properties?.template);
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: active.length * (own?.parallelism ?? 1),
    manualInstances: own?.replicaCompletionCount ?? null,
    maxInstances: own?.parallelism ?? null,
    scalingMode: 'JOB',
    ready: finished ? azureJobState(finished) === 'succeeded' : null,
    image: job.properties?.template?.containers?.[0]?.image ?? null,
    cpuLimit: coresText(limits.cores),
    memoryLimit: memoryText(limits.memory),
    job: { lastFinished: finished?.name ?? null, lastState: finished ? azureJobState(finished) : null, latest: executions[0]?.name ?? null },
  };
}

function overridden(template: AppTemplate, overrides: RunOverrides): { containers: unknown[]; initContainers?: unknown[] } {
  const containers = structuredClone(template.containers ?? []);
  const [main] = containers;
  if (!main) throw new Error('The job has no container to start.');
  if (overrides.args) main.args = overrides.args;
  if (overrides.env.length) main.env = [...(main.env ?? []).filter((item) => !overrides.env.some((own) => own.name === item.name)), ...overrides.env];
  return { containers, ...(template.initContainers?.length ? { initContainers: template.initContainers } : {}) };
}

/** Start the job now. With other arguments or variables the whole template goes along, as Azure expects it. */
export async function startContainerJob(credentialId: string | null, target: AzureTarget, overrides: RunOverrides, dryRun: boolean): Promise<string | null> {
  const job = await containerJob(credentialId, target);
  if (overrides.taskCount !== null || overrides.timeoutSeconds !== null) throw new Error('A job of Azure Container Apps takes its number of replicas and its time limit from its own settings.');
  const body = hasOverrides(overrides) ? overridden(job.properties?.template ?? {}, overrides) : undefined;
  if (dryRun) return null;
  const started = await azureCall<{ name?: string }>(credentialId, `${azureId('containerJob', target)}/start`, { method: 'POST', version, body });
  return started.name ?? null;
}

export function stopContainerExecution(credentialId: string | null, target: AzureTarget, execution: string): Promise<{ status: number; watch: string | null }> {
  return azureChange(credentialId, `${azureId('containerJob', target)}/executions/${encodeURIComponent(execution)}/stop`, { method: 'POST', version });
}
