import type { TargetKind } from '@/core/environments/model';
import { ecsEnvTarget, lambdaEnvTarget } from './aws';
import { appServiceEnvTarget, containerAppEnvTarget } from './azure';
import { cloudRunEnvTarget } from './cloud-run';
import { customerServerTarget } from './customer-server';
import { dockerEnvTarget } from './docker';
import { envFileTarget } from './env-file';
import { githubTarget } from './github';
import { gitlabTarget } from './gitlab';
import { kubernetesEnvTarget } from './kubernetes';
import type { TargetAdapter } from './types';

const ADAPTERS: Record<TargetKind, TargetAdapter> = {
  github: githubTarget,
  gitlab: gitlabTarget,
  cloud_run: cloudRunEnvTarget,
  aws_ecs: ecsEnvTarget,
  aws_lambda: lambdaEnvTarget,
  azure_container_app: containerAppEnvTarget,
  azure_app_service: appServiceEnvTarget,
  kubernetes: kubernetesEnvTarget,
  docker: dockerEnvTarget,
  env_file: envFileTarget,
  customer_server: customerServerTarget,
};

export function adapterFor(kind: string): TargetAdapter {
  return ADAPTERS[kind as TargetKind];
}

export type { ApplyResult, OutValue, RemoteState, RemoteValue, TargetAdapter, TargetRow } from './types';
