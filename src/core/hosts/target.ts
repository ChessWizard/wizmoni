import type { AwsTarget, AzureTarget, ApiConfig, ClickHouseConfig, MachineConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, ResourceKind, ServerHostConfig, WorkerConfig, ZitadelConfig } from '@/core/resources/kinds';
import { AWS_TARGET_DEFAULT, AZURE_TARGET_DEFAULT } from '@/core/resources/kinds';
import { arnName, awsConsole } from '../aws/places';
import { azureId, azurePortal, azureSiteId } from '../azure/places';
import type { CloudId } from '../providers/registry';

/**
 * Where a resource runs, read the same way whatever its kind: a virtual machine, a container
 * service, a function, a job or a managed store of a cloud, a Kubernetes workload, a Docker
 * container, or nowhere wizmoni can reach. The explorer, the logs, revisions, certificates and
 * backups reach a resource through this, beyond its own protocol; the resource's credential is
 * the way in.
 */
export type HostTarget =
  | { type: 'gce'; project: string; zone: string; instance: string; disks: string[] }
  | { type: 'cloud_run_service'; project: string; region: string; name: string }
  | { type: 'cloud_run_worker_pool'; project: string; region: string; name: string }
  | { type: 'cloud_run_job'; project: string; region: string; name: string }
  | { type: 'cloud_sql'; project: string; instance: string }
  | { type: 'kubernetes'; namespace: string; workload: 'deployment' | 'statefulset' | 'cronjob'; name: string; container: string }
  | { type: 'docker'; container: string; composeProject: string; composeService: string; unit?: boolean }
  | { type: 'memorystore'; project: string; region: string; instance: string }
  | AwsHost
  | AzureHost
  | { type: 'none' };

export const AWS_HOST_TYPES = ['aws_ec2', 'aws_ecs', 'aws_ecs_task', 'aws_lambda', 'aws_rds', 'aws_elasticache'] as const;
export type AwsHostType = (typeof AWS_HOST_TYPES)[number];
export const AZURE_HOST_TYPES = ['azure_vm', 'azure_container_app', 'azure_container_job', 'azure_app_service', 'azure_postgres', 'azure_redis'] as const;
export type AzureHostType = (typeof AZURE_HOST_TYPES)[number];

export type HostType = HostTarget['type'];
export type AwsHost = { [T in AwsHostType]: { type: T } & AwsTarget }[AwsHostType];
export type AzureHost = { [T in AzureHostType]: { type: T } & AzureTarget }[AzureHostType];

export function isAwsHost(host: HostTarget): host is AwsHost {
  return (AWS_HOST_TYPES as readonly string[]).includes(host.type);
}

export function isAzureHost(host: HostTarget): host is AzureHost {
  return (AZURE_HOST_TYPES as readonly string[]).includes(host.type);
}

export function shownHost(host: HostTarget): HostType | 'systemd' {
  return host.type === 'docker' && host.unit ? 'systemd' : host.type;
}

function dockerHost({ container, composeProject, composeService, unit }: ServerHostConfig['docker']): HostTarget {
  return { type: 'docker', container, composeProject, composeService, ...(unit ? { unit } : {}) };
}

function serverHost(config: Partial<ServerHostConfig>): HostTarget {
  switch (config.host) {
    case 'gce':
      return config.gce ? { type: 'gce', ...config.gce } : { type: 'none' };
    case 'docker':
      return config.docker ? dockerHost(config.docker) : { type: 'none' };
    case 'kubernetes': {
      const target = config.kubernetes;
      return target ? { type: 'kubernetes', namespace: target.namespace || 'default', workload: target.workload, name: target.name, container: target.container } : { type: 'none' };
    }
    case 'cloud_sql':
      return { type: 'cloud_sql', project: config.cloudSql?.project ?? '', instance: config.cloudSql?.instance ?? '' };
    case 'aws_ec2':
    case 'aws_ecs':
    case 'aws_rds':
      return { ...AWS_TARGET_DEFAULT, ...config.aws, type: config.host };
    case 'azure_vm':
    case 'azure_container_app':
    case 'azure_postgres':
      return { ...AZURE_TARGET_DEFAULT, ...config.azure, type: config.host };
    default:
      return { type: 'none' };
  }
}

function platformHost(config: WorkerConfig | ApiConfig): HostTarget {
  switch (config.platform) {
    case 'cloud_run_service':
      return { type: 'cloud_run_service', ...config.cloudRun };
    case 'cloud_run_worker_pool':
      return { type: 'cloud_run_worker_pool', ...config.cloudRun };
    case 'cloud_run_job':
      return { type: 'cloud_run_job', ...config.cloudRun };
    case 'aws_ecs':
    case 'aws_ecs_task':
    case 'aws_lambda':
      return { ...AWS_TARGET_DEFAULT, ...config.aws, type: config.platform };
    case 'azure_container_app':
    case 'azure_container_job':
    case 'azure_app_service':
      return { ...AZURE_TARGET_DEFAULT, ...config.azure, type: config.platform };
    case 'kubernetes':
      return { type: 'kubernetes', namespace: config.kubernetes.namespace || 'default', workload: config.kubernetes.workload, name: config.kubernetes.name, container: config.kubernetes.container };
    case 'docker':
      return dockerHost(config.docker);
    default:
      return { type: 'none' };
  }
}

function redisHost(config: RedisConfig): HostTarget {
  if (config.platform === 'gcp_memorystore') return { type: 'memorystore', ...config.memorystore };
  if (config.platform === 'aws_elasticache') return { ...AWS_TARGET_DEFAULT, ...config.aws, type: 'aws_elasticache' };
  if (config.platform === 'azure_redis') return { ...AZURE_TARGET_DEFAULT, ...config.azure, type: 'azure_redis' };
  return serverHost(config);
}

function machineHost(config: MachineConfig): HostTarget {
  if (config.host === 'gce') return { type: 'gce', project: '', zone: '', instance: '', disks: [], ...config.gce };
  if (config.host === 'aws_ec2') return { ...AWS_TARGET_DEFAULT, ...config.aws, type: 'aws_ec2' };
  if (config.host === 'azure_vm') return { ...AZURE_TARGET_DEFAULT, ...config.azure, type: 'azure_vm' };
  return { type: 'none' };
}

/** The host of a resource from its kind and configuration; endpoints and clusters have none of their own. */
export function hostOf(kind: ResourceKind, config: unknown): HostTarget {
  switch (kind) {
    case 'nats':
      return serverHost(config as NatsConfig);
    case 'clickhouse':
      return serverHost(config as ClickHouseConfig);
    case 'postgres':
      return serverHost(config as PostgresConfig);
    case 'redis':
      return redisHost(config as RedisConfig);
    case 'proxy':
      return serverHost(config as ProxyConfig);
    case 'zitadel':
      return serverHost(config as ZitadelConfig);
    case 'worker':
    case 'api':
    case 'webapp':
      return platformHost(config as WorkerConfig | ApiConfig);
    case 'machine':
      return machineHost(config as MachineConfig);
    default:
      return { type: 'none' };
  }
}

/** Whether the host names something wizmoni can find: a VM with its project and zone, a service with its region, a workload with its name. */
export function hostReady(host: HostTarget): boolean {
  if (isAwsHost(host)) return Boolean(host.region && host.name);
  if (isAzureHost(host)) return Boolean(host.subscription && host.group && host.name);
  switch (host.type) {
    case 'gce':
      return Boolean(host.project && host.zone && host.instance);
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job':
      return Boolean(host.project && host.region && host.name);
    case 'cloud_sql':
      return Boolean(host.project && host.instance);
    case 'kubernetes':
      return Boolean(host.name);
    case 'docker':
      return Boolean(host.container || host.composeService);
    case 'memorystore':
      return Boolean(host.project && host.region && host.instance);
    default:
      return false;
  }
}

/** Which kind of connection reaches a host: that of its cloud, or for Docker and Kubernetes a connection of the project. */
export function hostCloud(host: HostTarget): CloudId | 'connection' | null {
  if (isAwsHost(host)) return 'aws';
  if (isAzureHost(host)) return 'azure';
  if (host.type === 'docker' || host.type === 'kubernetes') return 'connection';
  return host.type === 'none' ? null : 'gcp';
}

/**
 * What a host lets wizmoni do beyond reading the resource itself. `revisions` lists what was
 * deployed; `traffic` moves requests between revisions; `rollout` restarts, pauses or undoes a
 * Kubernetes rollout; `certManager` reads and renews cert-manager certificates.
 */
export interface HostAbilities {
  logs: 'cloud_logging' | 'cloudwatch' | 'azure_monitor' | 'kubernetes' | 'docker' | null;
  revisions: 'cloud_run' | 'kubernetes' | 'aws' | 'azure' | null;
  executions: 'cloud_run' | 'kubernetes' | 'aws' | 'azure' | null;
  traffic: boolean;
  rollout: boolean;
  snapshots: boolean;
  configExport: boolean;
  certManager: boolean;
}

const NO_ABILITIES: HostAbilities = { logs: null, revisions: null, executions: null, traffic: false, rollout: false, snapshots: false, configExport: false, certManager: false };

const CLOUD_ABILITIES: Record<AwsHostType | AzureHostType, Partial<HostAbilities>> = {
  aws_ec2: { logs: 'cloudwatch', snapshots: true },
  aws_ecs: { logs: 'cloudwatch', revisions: 'aws', configExport: true },
  aws_ecs_task: { logs: 'cloudwatch', executions: 'aws', configExport: true },
  aws_lambda: { logs: 'cloudwatch', revisions: 'aws', traffic: true, configExport: true },
  aws_rds: { logs: 'cloudwatch', snapshots: true },
  aws_elasticache: { logs: 'cloudwatch', snapshots: true },
  azure_vm: { logs: 'azure_monitor', snapshots: true },
  azure_container_app: { logs: 'azure_monitor', revisions: 'azure', traffic: true, configExport: true },
  azure_container_job: { logs: 'azure_monitor', executions: 'azure', configExport: true },
  azure_app_service: { logs: 'azure_monitor', revisions: 'azure', traffic: true, configExport: true },
  azure_postgres: { logs: 'azure_monitor', snapshots: true },
  azure_redis: {},
};

export function hostAbilities(host: HostTarget): HostAbilities {
  const none = NO_ABILITIES;
  if (!hostReady(host)) return none;
  if (isAwsHost(host) || isAzureHost(host)) return { ...none, ...CLOUD_ABILITIES[host.type] };
  switch (host.type) {
    case 'gce':
      return { ...none, logs: 'cloud_logging', snapshots: host.disks.length > 0 };
    case 'cloud_run_service':
      return { ...none, logs: 'cloud_logging', revisions: 'cloud_run', traffic: true, configExport: true };
    case 'cloud_run_worker_pool':
      return { ...none, logs: 'cloud_logging', revisions: 'cloud_run', configExport: true };
    case 'cloud_run_job':
      return { ...none, logs: 'cloud_logging', executions: 'cloud_run' };
    case 'cloud_sql':
      return { ...none, logs: 'cloud_logging', snapshots: true };
    case 'kubernetes':
      if (host.workload === 'cronjob') return { ...none, logs: 'kubernetes', executions: 'kubernetes', configExport: true };
      return { ...none, logs: 'kubernetes', revisions: 'kubernetes', rollout: host.workload === 'deployment', configExport: true, certManager: true };
    case 'docker':
      return { ...none, logs: 'docker', configExport: true };
    case 'memorystore':
      return { ...none, logs: 'cloud_logging' };
    default:
      return none;
  }
}

export type ConsoleKey = 'console.vm' | 'console.cloudRun' | 'console.memorystore' | 'console.cloudSql' | 'console.aws' | 'console.azure';

function awsConsolePath(host: AwsHost): string {
  const region = `?region=${encodeURIComponent(host.region)}`;
  const name = encodeURIComponent(host.name.split(':')[0]);
  const cluster = encodeURIComponent(arnName(host.cluster) || 'default');
  switch (host.type) {
    case 'aws_ec2':
      return host.name.startsWith('i-') ? `ec2/home${region}#InstanceDetails:instanceId=${name}` : `ec2/home${region}#Instances:tag:Name=${name}`;
    case 'aws_ecs':
      return `ecs/v2/clusters/${cluster}/services/${name}/health${region}`;
    case 'aws_ecs_task':
      return `ecs/v2/task-definitions/${name}${region}`;
    case 'aws_lambda':
      return `lambda/home${region}#/functions/${name}`;
    case 'aws_rds':
      return `rds/home${region}#databases:search=${name}`;
    case 'aws_elasticache':
      return `elasticache/home${region}#/redis/${name}`;
  }
}

const AZURE_KIND = { azure_vm: 'vm', azure_container_app: 'containerApp', azure_container_job: 'containerJob', azure_app_service: 'appService', azure_postgres: 'postgres', azure_redis: 'redis' } as const;

/** The id of an Azure host in the management API. */
export function azureHostId(host: AzureHost): string {
  return host.type === 'azure_app_service' ? azureSiteId(host) : azureId(AZURE_KIND[host.type], host);
}

/** Links into the console of the cloud a host lives in. */
export function consoleLinks(host: HostTarget): { key: ConsoleKey; url: string }[] {
  if (!hostReady(host)) return [];
  if (isAwsHost(host)) return [{ key: 'console.aws', url: awsConsole(host.region, awsConsolePath(host)) }];
  if (isAzureHost(host)) return /^[0-9a-f-]{36}$/i.test(host.subscription) ? [{ key: 'console.azure', url: azurePortal('public', azureHostId(host)) }] : [];
  const project = (value: string) => `?project=${encodeURIComponent(value)}`;
  switch (host.type) {
    case 'gce':
      return [{ key: 'console.vm', url: `https://console.cloud.google.com/compute/instancesDetail/zones/${encodeURIComponent(host.zone)}/instances/${encodeURIComponent(host.instance)}${project(host.project)}` }];
    case 'cloud_run_service':
      return [{ key: 'console.cloudRun', url: `https://console.cloud.google.com/run/detail/${encodeURIComponent(host.region)}/${encodeURIComponent(host.name)}/revisions${project(host.project)}` }];
    case 'cloud_run_worker_pool':
      return [{ key: 'console.cloudRun', url: `https://console.cloud.google.com/run${project(host.project)}` }];
    case 'cloud_run_job':
      return [{ key: 'console.cloudRun', url: `https://console.cloud.google.com/run/jobs/details/${encodeURIComponent(host.region)}/${encodeURIComponent(host.name)}/executions${project(host.project)}` }];
    case 'cloud_sql':
      return [{ key: 'console.cloudSql', url: `https://console.cloud.google.com/sql/instances/${encodeURIComponent(host.instance)}/overview${project(host.project)}` }];
    case 'memorystore':
      return [{ key: 'console.memorystore', url: `https://console.cloud.google.com/memorystore/redis/locations/${encodeURIComponent(host.region)}/instances/${encodeURIComponent(host.instance)}/details/overview${project(host.project)}` }];
    default:
      return [];
  }
}

/** The Google Cloud project a host belongs to, for its logs and console links. */
/** The hosts an audit trail of a cloud tells about: everything that runs on one. */
export const CLOUD_HOST_TYPES: readonly HostType[] = ['gce', 'cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job', 'cloud_sql', 'memorystore', ...AWS_HOST_TYPES, ...AZURE_HOST_TYPES];

export function hostProject(host: HostTarget): string | null {
  return 'project' in host ? host.project || null : null;
}
