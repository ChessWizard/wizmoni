import type { ApiConfig, ClickHouseConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, ResourceKind, ServerHostConfig, WorkerConfig, ZitadelConfig } from '@/core/resources/kinds';

/**
 * Where a resource runs, read the same way whatever its kind: a Compute Engine VM, a Cloud Run
 * service or worker pool, a Kubernetes workload, a Docker container, a Memorystore instance, or
 * nowhere wizmoni can reach. The explorer, the logs, revisions, certificates and backups reach
 * a resource through this, beyond its own protocol; the resource's credential is the way in.
 */
export type HostTarget =
  | { type: 'gce'; project: string; zone: string; instance: string; disks: string[] }
  | { type: 'cloud_run_service'; project: string; region: string; name: string }
  | { type: 'cloud_run_worker_pool'; project: string; region: string; name: string }
  | { type: 'cloud_run_job'; project: string; region: string; name: string }
  | { type: 'kubernetes'; namespace: string; workload: 'deployment' | 'statefulset' | 'cronjob'; name: string; container: string }
  | { type: 'docker'; container: string; composeProject: string; composeService: string; unit?: boolean }
  | { type: 'memorystore'; project: string; region: string; instance: string }
  | { type: 'none' };

export type HostType = HostTarget['type'];

export function shownHost(host: HostTarget): HostType | 'systemd' {
  return host.type === 'docker' && host.unit ? 'systemd' : host.type;
}

function dockerHost({ container, composeProject, composeService, unit }: ServerHostConfig['docker']): HostTarget {
  return { type: 'docker', container, composeProject, composeService, ...(unit ? { unit } : {}) };
}

function serverHost(config: Partial<ServerHostConfig>): HostTarget {
  if (config.host === 'gce' && config.gce) return { type: 'gce', ...config.gce };
  if (config.host === 'docker' && config.docker) return dockerHost(config.docker);
  if (config.host === 'kubernetes' && config.kubernetes) {
    const target = config.kubernetes;
    return { type: 'kubernetes', namespace: target.namespace || 'default', workload: target.workload, name: target.name, container: target.container };
  }
  return { type: 'none' };
}

function platformHost(config: WorkerConfig | ApiConfig): HostTarget {
  switch (config.platform) {
    case 'cloud_run_service':
      return { type: 'cloud_run_service', ...config.cloudRun };
    case 'cloud_run_worker_pool':
      return { type: 'cloud_run_worker_pool', ...config.cloudRun };
    case 'cloud_run_job':
      return { type: 'cloud_run_job', ...config.cloudRun };
    case 'kubernetes':
      return { type: 'kubernetes', namespace: config.kubernetes.namespace || 'default', workload: config.kubernetes.workload, name: config.kubernetes.name, container: config.kubernetes.container };
    case 'docker':
      return dockerHost(config.docker);
    default:
      return { type: 'none' };
  }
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
    case 'redis': {
      const redis = config as RedisConfig;
      return redis.platform === 'gcp_memorystore' ? { type: 'memorystore', ...redis.memorystore } : serverHost(redis);
    }
    case 'proxy':
      return serverHost(config as ProxyConfig);
    case 'zitadel':
      return serverHost(config as ZitadelConfig);
    case 'worker':
    case 'api':
    case 'webapp':
      return platformHost(config as WorkerConfig | ApiConfig);
    default:
      return { type: 'none' };
  }
}

/** Whether the host names something wizmoni can find: a VM with its project and zone, a service with its region, a workload with its name. */
export function hostReady(host: HostTarget): boolean {
  switch (host.type) {
    case 'gce':
      return Boolean(host.project && host.zone && host.instance);
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job':
      return Boolean(host.project && host.region && host.name);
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

/** Google Cloud hosts are reached with a Google Cloud key; Docker and Kubernetes through a project connection. */
export function hostCloud(host: HostTarget): 'gcp' | 'connection' | null {
  if (host.type === 'gce' || host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool' || host.type === 'cloud_run_job' || host.type === 'memorystore') return 'gcp';
  if (host.type === 'docker' || host.type === 'kubernetes') return 'connection';
  return null;
}

/**
 * What a host lets wizmoni do beyond reading the resource itself. `revisions` lists what was
 * deployed; `traffic` moves requests between Cloud Run revisions; `rollout` restarts, pauses or
 * undoes a Kubernetes rollout; `certManager` reads and renews cert-manager certificates.
 */
export interface HostAbilities {
  logs: 'cloud_logging' | 'kubernetes' | 'docker' | null;
  revisions: 'cloud_run' | 'kubernetes' | null;
  executions: 'cloud_run' | 'kubernetes' | null;
  traffic: boolean;
  rollout: boolean;
  snapshots: boolean;
  configExport: boolean;
  certManager: boolean;
}

export function hostAbilities(host: HostTarget): HostAbilities {
  const ready = hostReady(host);
  const none: HostAbilities = { logs: null, revisions: null, executions: null, traffic: false, rollout: false, snapshots: false, configExport: false, certManager: false };
  if (!ready) return none;
  switch (host.type) {
    case 'gce':
      return { ...none, logs: 'cloud_logging', snapshots: host.disks.length > 0 };
    case 'cloud_run_service':
      return { ...none, logs: 'cloud_logging', revisions: 'cloud_run', traffic: true, configExport: true };
    case 'cloud_run_worker_pool':
      return { ...none, logs: 'cloud_logging', revisions: 'cloud_run', configExport: true };
    case 'cloud_run_job':
      return { ...none, logs: 'cloud_logging', executions: 'cloud_run' };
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

/** Links into the Google Cloud console for a host, when it lives there. */
export function consoleLinks(host: HostTarget): { key: 'console.vm' | 'console.cloudRun' | 'console.memorystore'; url: string }[] {
  if (!hostReady(host)) return [];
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
    case 'memorystore':
      return [{ key: 'console.memorystore', url: `https://console.cloud.google.com/memorystore/redis/locations/${encodeURIComponent(host.region)}/instances/${encodeURIComponent(host.instance)}/details/overview${project(host.project)}` }];
    default:
      return [];
  }
}

/** The Google Cloud project a host belongs to, for its logs and console links. */
export function hostProject(host: HostTarget): string | null {
  return host.type === 'gce' || host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool' || host.type === 'cloud_run_job' || host.type === 'memorystore' ? host.project || null : null;
}
