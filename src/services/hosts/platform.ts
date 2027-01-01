import { describeError } from '@/core/format/errors';
import { hostOf, hostReady } from '@/core/hosts/target';
import { vmPlatform } from '@/core/machines/virtual';
import type { MachineConfig, ResourceKind, ServerHostConfig, WorkerSecret } from '@/core/resources/kinds';
import type { VirtualMachine } from '@/core/machines/virtual';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { ec2MachineOf } from '@/services/aws/ec2';
import { ecsServiceInfo } from '@/services/aws/ecs';
import { rdsInfo } from '@/services/aws/rds';
import { containerAppInfo } from '@/services/azure/container-apps';
import { azurePostgresInfo } from '@/services/azure/postgres';
import { azureMachineOf } from '@/services/azure/vm';
import { cloudSqlInfo } from '@/services/gcp/cloud-sql';
import { gceMachineOf } from '@/services/gcp/machine';
import { cachedFor } from '@/services/platforms/cached';
import { platformInfo } from '@/services/platforms/workers';

const NO_CLOUD_RUN = { project: '', region: '', name: '' };
/** Several servers may live on one machine; one reading serves them all. */
const PLACE_TTL_MS = 12_000;

/** A machine of a cloud as that cloud describes it, or null when the machine is read through the agent on it. */
export async function cloudMachine(config: MachineConfig, credentialId: string | null): Promise<VirtualMachine | null> {
  const host = hostOf('machine', config);
  switch (host.type) {
    case 'gce':
      return gceMachineOf(credentialId, host);
    case 'aws_ec2':
      return ec2MachineOf(credentialId, host);
    case 'azure_vm':
      return azureMachineOf(credentialId, host);
    default:
      return null;
  }
}

function readerOf(kind: ResourceKind, config: ServerHostConfig, credentialId: string | null): (() => Promise<PlatformInfo>) | null {
  const host = hostOf(kind, config);
  if (!hostReady(host)) return null;
  switch (host.type) {
    case 'gce':
      return async () => vmPlatform(await gceMachineOf(credentialId, host));
    case 'cloud_sql':
      return () => cloudSqlInfo(credentialId, host);
    case 'aws_ec2':
      return async () => vmPlatform(await ec2MachineOf(credentialId, host));
    case 'aws_ecs':
      return () => ecsServiceInfo(credentialId, host);
    case 'aws_rds':
      return () => rdsInfo(credentialId, host);
    case 'azure_vm':
      return async () => vmPlatform(await azureMachineOf(credentialId, host));
    case 'azure_container_app':
      return () => containerAppInfo(credentialId, host);
    case 'azure_postgres':
      return () => azurePostgresInfo(credentialId, host);
    default:
      return null;
  }
}

/** What the place a server runs in tells about it. Null where wizmoni knows no such place; a place that does not answer says why. */
export async function hostPlatform(kind: ResourceKind, config: ServerHostConfig, credentialId: string | null, secret: WorkerSecret): Promise<PlatformInfo | null> {
  if (config.host === 'docker' || config.host === 'kubernetes') {
    if (config.host === 'docker' && !config.docker.container && !config.docker.composeService) return null;
    if (config.host === 'kubernetes' && !config.kubernetes.name) return null;
    return platformInfo({ platform: config.host, cloudRun: NO_CLOUD_RUN, kubernetes: config.kubernetes, docker: config.docker }, credentialId, { kubeToken: secret.kubeToken, kubeKey: secret.kubeKey, dockerKey: secret.dockerKey });
  }
  const read = readerOf(kind, config, credentialId);
  if (!read) return null;
  try {
    return await cachedFor(`place:${credentialId ?? ''}:${JSON.stringify(hostOf(kind, config))}`, PLACE_TTL_MS, read);
  } catch (error) {
    return { ...EMPTY_PLATFORM, error: describeError(error) };
  }
}
