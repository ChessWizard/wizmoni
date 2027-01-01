import type { ApiConfig, AwsTarget, AzureTarget, WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { assertNever, AWS_TARGET_DEFAULT, AZURE_TARGET_DEFAULT, runsOnPlatform, servesHttp } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { ecsServiceInfo, setEcsCount, setEcsSize } from '@/services/aws/ecs';
import { ecsTaskInfo } from '@/services/aws/ecs-tasks';
import { lambdaInfo, setLambdaMemory } from '@/services/aws/lambda';
import { appServiceInfo, setPlanInstances, setPlanSize } from '@/services/azure/app-service';
import { containerAppInfo, setAppReplicas, setAppSize } from '@/services/azure/container-apps';
import { containerJobInfo } from '@/services/azure/container-jobs';
import { dockerWorkerInfo, scaleCompose } from '@/services/docker/engine';
import { cloudRunPoolInfo, cloudRunServiceInfo, setCloudRunInstances, setCloudRunResources } from '@/services/gcp/run';
import { cloudRunJobInfo } from '@/services/gcp/jobs';
import { kubernetesWorkerInfo, resizeKubernetes, scaleKubernetes } from '@/services/kubernetes/api';
import { withConnection } from '@/services/credentials/connections';
import { apiSecretOf, getResource, workerSecretOf } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';

/**
 * Every place a service can run, behind one shape: read its instances and usage, change how
 * many there are, change how big each one is. Workers and APIs share it; a new platform is a
 * new case in each switch.
 */
export type PlatformTarget = Pick<WorkerConfig, 'platform' | 'cloudRun' | 'kubernetes' | 'docker' | 'aws' | 'azure'>;

const awsOf = (config: PlatformTarget): AwsTarget => ({ ...AWS_TARGET_DEFAULT, ...config.aws });
const azureOf = (config: PlatformTarget): AzureTarget => ({ ...AZURE_TARGET_DEFAULT, ...config.azure });

export async function platformInfo(target: PlatformTarget, credentialId: string | null, given: WorkerSecret): Promise<PlatformInfo> {
  try {
    const { config, secret } = await withConnection(target, credentialId, given);
    switch (config.platform) {
      case 'none':
        return EMPTY_PLATFORM;
      case 'cloud_run_service':
        return await cloudRunServiceInfo(credentialId, config.cloudRun);
      case 'cloud_run_worker_pool':
        return await cloudRunPoolInfo(credentialId, config.cloudRun);
      case 'cloud_run_job':
        return await cloudRunJobInfo(credentialId, config.cloudRun);
      case 'aws_ecs':
        return await ecsServiceInfo(credentialId, awsOf(config));
      case 'aws_ecs_task':
        return await ecsTaskInfo(credentialId, awsOf(config));
      case 'aws_lambda':
        return await lambdaInfo(credentialId, awsOf(config));
      case 'azure_container_app':
        return await containerAppInfo(credentialId, azureOf(config));
      case 'azure_container_job':
        return await containerJobInfo(credentialId, azureOf(config));
      case 'azure_app_service':
        return await appServiceInfo(credentialId, azureOf(config));
      case 'kubernetes':
        return await kubernetesWorkerInfo(config.kubernetes, secret);
      case 'docker':
        return await dockerWorkerInfo(config.docker, secret);
      default:
        return assertNever(config.platform);
    }
  } catch (error) {
    return { ...EMPTY_PLATFORM, error: describeError(error) };
  }
}

async function workerOf(workerId: string): Promise<{ worker: NonNullable<Awaited<ReturnType<typeof getResource>>>; config: PlatformTarget; secret: WorkerSecret }> {
  const worker = await getResource(workerId);
  if (!worker || !runsOnPlatform(worker.kind)) throw new Error('The service no longer exists.');
  const target = worker.config as WorkerConfig | ApiConfig;
  const resolved = await withConnection(target, worker.credentialId, servesHttp(worker.kind) ? await apiSecretOf(workerId) : await workerSecretOf(workerId));
  return { worker, ...resolved };
}

/** Change a worker's or an API's instance count on whatever platform runs it. The answer says `unchanged` where the platform was already set to it. */
export async function scaleWorker(workerId: string, instances: number): Promise<Record<string, unknown>> {
  const { worker, config, secret } = await workerOf(workerId);
  switch (config.platform) {
    case 'cloud_run_service':
      return { platform: config.platform, ...(await setCloudRunInstances(worker.credentialId, config.cloudRun, 'service', instances)) };
    case 'cloud_run_worker_pool':
      return { platform: config.platform, ...(await setCloudRunInstances(worker.credentialId, config.cloudRun, 'workerPool', instances)) };
    case 'kubernetes':
      if (config.kubernetes.workload === 'cronjob') throw new Error('A CronJob runs on its schedule; start it from the executions page instead of scaling it.');
      return { platform: config.platform, ...(await scaleKubernetes(config.kubernetes, secret, instances)) };
    case 'docker':
      return { platform: config.platform, command: await scaleCompose(config.docker, secret, instances) };
    case 'aws_ecs':
      return { platform: config.platform, ...(await setEcsCount(worker.credentialId, awsOf(config), instances)) };
    case 'azure_container_app':
      return { platform: config.platform, ...(await setAppReplicas(worker.credentialId, azureOf(config), instances)) };
    case 'azure_app_service':
      return { platform: config.platform, ...(await setPlanInstances(worker.credentialId, azureOf(config), instances)) };
    case 'aws_lambda':
      throw new Error('AWS starts as many instances of a function as there are calls, so there is no number to set.');
    case 'cloud_run_job':
    case 'aws_ecs_task':
    case 'azure_container_job':
      throw new Error('A job runs as executions; start one from the executions page instead of scaling it.');
    case 'none':
      throw new Error('This service has no platform connected, so wizmoni cannot change its instance count.');
    default:
      return assertNever(config.platform);
  }
}

/** Change the CPU and memory of each instance, where the platform allows it without editing files. */
export async function resizeWorker(workerId: string, shape: { cpu: string; memory: string }): Promise<Record<string, unknown>> {
  const { worker, config, secret } = await workerOf(workerId);
  switch (config.platform) {
    case 'cloud_run_service':
      return { platform: config.platform, ...(await setCloudRunResources(worker.credentialId, config.cloudRun, 'service', shape)) };
    case 'cloud_run_worker_pool':
      return { platform: config.platform, ...(await setCloudRunResources(worker.credentialId, config.cloudRun, 'workerPool', shape)) };
    case 'kubernetes':
      if (config.kubernetes.workload === 'cronjob') throw new Error('A CronJob is sized in its job template; change it there and wizmoni will see the new size.');
      return { platform: config.platform, ...(await resizeKubernetes(config.kubernetes, secret, shape)) };
    case 'docker':
      throw new Error('A compose service is sized in its compose file; change it there and wizmoni will see the new size.');
    case 'aws_ecs':
      return { platform: config.platform, ...(await setEcsSize(worker.credentialId, awsOf(config), shape)) };
    case 'aws_lambda':
      return { platform: config.platform, ...(await setLambdaMemory(worker.credentialId, awsOf(config), shape)) };
    case 'azure_container_app':
      return { platform: config.platform, ...(await setAppSize(worker.credentialId, azureOf(config), shape)) };
    case 'azure_app_service':
      return { platform: config.platform, ...(await setPlanSize(worker.credentialId, azureOf(config), shape)) };
    case 'cloud_run_job':
    case 'aws_ecs_task':
    case 'azure_container_job':
      throw new Error('A job is sized in its own definition; change it there and wizmoni will see the new size.');
    case 'none':
      throw new Error('This service has no platform connected, so wizmoni cannot change its size.');
    default:
      return assertNever(config.platform);
  }
}
