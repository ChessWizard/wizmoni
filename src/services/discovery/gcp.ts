import type { FoundThing } from '@/core/discovery/model';
import { serverAddress, thingOf } from '@/core/discovery/model';
import type { CloudSqlInstance } from '@/core/gcp/cloud-sql';
import type { GceInstance } from '@/core/costs/savings';
import { gcpFetch } from '@/services/gcp/auth';
import { computeInstances } from '@/services/gcp/inventory';
import { listSqlInstances } from '@/services/gcp/security';
import type { Look } from './look';
import { lookAt } from './look';

const RUN = 'https://run.googleapis.com/apis';
const PAGES = 10;

interface PodSpec {
  containers?: { image?: string; ports?: { containerPort?: number }[]; env?: { name?: string }[] }[];
}

interface RunItem {
  metadata?: { name?: string; labels?: Record<string, string>; annotations?: Record<string, string> };
  spec?: { template?: { spec?: PodSpec & { template?: { spec?: PodSpec } } } };
  status?: { url?: string; conditions?: { type?: string; status?: string }[] };
}

/** Everything Cloud Run holds of one sort, in all regions: the global address of its first API answers for every region at once. */
async function runItems(credentialId: string, project: string, path: string): Promise<RunItem[]> {
  const out: RunItem[] = [];
  let next = '';
  for (let page = 0; page < PAGES; page += 1) {
    const query = new URLSearchParams({ limit: '200', ...(next ? { continue: next } : {}) });
    const found = await gcpFetch<{ items?: RunItem[]; metadata?: { continue?: string } }>(credentialId, `${RUN}/${path.replace('{project}', encodeURIComponent(project))}?${query.toString()}`, { quotaProject: project, timeoutMs: 30_000 });
    out.push(...(found.items ?? []));
    next = found.metadata?.continue ?? '';
    if (!next) break;
  }
  return out;
}

const RUN_KINDS = {
  cloud_run_service: { part: 'Cloud Run services', path: 'serving.knative.dev/v1/namespaces/{project}/services' },
  cloud_run_worker_pool: { part: 'Cloud Run worker pools', path: 'run.googleapis.com/v1/namespaces/{project}/workerpools' },
  cloud_run_job: { part: 'Cloud Run jobs', path: 'run.googleapis.com/v1/namespaces/{project}/jobs' },
} as const;

export function runThing(type: keyof typeof RUN_KINDS, project: string, item: RunItem): FoundThing[] {
  const name = item.metadata?.name ?? '';
  const region = item.metadata?.labels?.['cloud.googleapis.com/location'] ?? '';
  if (!name || !region) return [];
  const spec = item.spec?.template?.spec;
  const containers = spec?.containers ?? spec?.template?.spec?.containers ?? [];
  const open = item.metadata?.annotations?.['run.googleapis.com/ingress-status'] ?? item.metadata?.annotations?.['run.googleapis.com/ingress'] ?? 'all';
  const ready = item.status?.conditions?.find((condition) => condition.type === 'Ready')?.status;
  return [
    thingOf({ type, project, region, name }, {
      place: region,
      image: containers[0]?.image,
      ports: type === 'cloud_run_service' ? containers.flatMap((container) => container.ports?.flatMap((port) => port.containerPort ?? []) ?? []) : [],
      env: containers.flatMap((container) => container.env?.flatMap((entry) => entry.name ?? []) ?? []),
      served: type === 'cloud_run_service',
      up: ready === undefined ? null : ready !== 'False',
      url: open === 'all' ? item.status?.url : null,
    }),
  ];
}

const last = (path: string | undefined): string => path?.split('/').at(-1) ?? '';

function sqlThing(project: string, instance: CloudSqlInstance): FoundThing[] {
  if (!instance.name || !instance.databaseVersion?.startsWith('POSTGRES')) return [];
  const addresses = instance.ipAddresses ?? [];
  const address = addresses.find((item) => item.type === 'PRIMARY') ?? addresses.find((item) => item.type === 'PRIVATE');
  return [
    thingOf({ type: 'cloud_sql', project, instance: instance.name }, {
      type: 'postgres',
      place: instance.region ?? '',
      detail: [`PostgreSQL ${instance.databaseVersion.replace(/\D+/, '')}`, instance.settings?.tier].filter(Boolean).join(' · '),
      up: instance.state === 'RUNNABLE' && instance.settings?.activationPolicy !== 'NEVER',
      address: address?.ipAddress ? serverAddress('postgres', address.ipAddress, 5432) : null,
    }),
  ];
}

interface RedisItem {
  name?: string;
  displayName?: string;
  host?: string;
  port?: number;
  tier?: string;
  memorySizeGb?: number;
  redisVersion?: string;
  state?: string;
}

async function memorystoreThings(credentialId: string, project: string): Promise<FoundThing[]> {
  const found = await gcpFetch<{ instances?: RedisItem[] }>(credentialId, `https://redis.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/-/instances?pageSize=1000`, { quotaProject: project, timeoutMs: 30_000 });
  return (found.instances ?? []).flatMap((item) => {
    const [, region, instance] = /\/locations\/([^/]+)\/instances\/([^/]+)$/.exec(item.name ?? '') ?? [];
    if (!region || !instance) return [];
    return [
      thingOf({ type: 'memorystore', project, region, instance }, {
        type: 'redis',
        name: item.displayName || instance,
        place: region,
        detail: [item.redisVersion?.replace(/^REDIS_/, 'Redis ').replace(/_/g, '.').replace(/\.X$/i, ''), item.memorySizeGb ? `${item.memorySizeGb} GB` : null, item.host].filter(Boolean).join(' · '),
        up: item.state === 'READY',
      }),
    ];
  });
}

function vmThing(project: string, instance: GceInstance & { labels?: Record<string, string> }): FoundThing {
  const zone = last(instance.zone);
  return thingOf({ type: 'gce', project, zone, instance: instance.name, disks: (instance.disks ?? []).map((disk) => last(disk.source)).filter(Boolean) }, {
    place: zone,
    detail: last(instance.machineType),
    up: instance.status === 'RUNNING',
    helper: instance.name.startsWith('gke-') || instance.labels?.['goog-gke-node'] !== undefined,
  });
}

export function lookInGoogle(credentialId: string, project: string): Promise<Look> {
  return lookAt([
    ...(Object.keys(RUN_KINDS) as (keyof typeof RUN_KINDS)[]).map((type) => ({ part: RUN_KINDS[type].part, read: async () => (await runItems(credentialId, project, RUN_KINDS[type].path)).flatMap((item) => runThing(type, project, item)) })),
    { part: 'Compute Engine', read: async () => (await computeInstances(credentialId, project)).map((instance) => vmThing(project, instance)) },
    { part: 'Cloud SQL', read: async () => ((await listSqlInstances(credentialId, project)) as CloudSqlInstance[]).flatMap((instance) => sqlThing(project, instance)) },
    { part: 'Memorystore', read: () => memorystoreThings(credentialId, project) },
  ]);
}
