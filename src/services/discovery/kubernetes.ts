import type { FoundThing } from '@/core/discovery/model';
import { SERVER_PORTS, serverAddress, thingOf } from '@/core/discovery/model';
import type { WorkerSecret } from '@/core/resources/kinds';
import { SERVER_HOST_DEFAULT } from '@/core/resources/kinds';
import { withConnection } from '@/services/credentials/connections';
import type { KubeTarget } from '@/services/kubernetes/api';
import { kubeJson } from '@/services/kubernetes/api';
import type { Look } from './look';
import { lookAt } from './look';

interface Meta {
  name?: string;
  namespace?: string;
}

interface PodSpec {
  containers?: { image?: string; ports?: { containerPort?: number }[]; env?: { name?: string }[] }[];
}

export interface KubeWorkloadItem {
  metadata?: Meta;
  spec?: { replicas?: number; suspend?: boolean; template?: { metadata?: { labels?: Record<string, string> }; spec?: PodSpec }; jobTemplate?: { spec?: { template?: { spec?: PodSpec } } } };
  status?: { readyReplicas?: number };
}

export interface KubeServiceItem {
  metadata?: Meta;
  spec?: { type?: string; selector?: Record<string, string>; ports?: { port?: number; targetPort?: number | string }[] };
  status?: { loadBalancer?: { ingress?: { ip?: string; hostname?: string }[] } };
}

export interface KubeIngressItem {
  metadata?: Meta;
  spec?: { tls?: { hosts?: string[] }[]; rules?: { host?: string; http?: { paths?: { path?: string; backend?: { service?: { name?: string } } }[] } }[] };
}

interface KubeList<T> {
  items?: T[];
  metadata?: { continue?: string };
}

const SYSTEM = /^(?:kube-(?:system|public|node-lease)|gke-[\w-]+|gmp-[\w-]+|amazon-[\w-]+|calico-[\w-]+|tigera-[\w-]+)$/;
const PAGES = 10;

export interface ClusterListing {
  workloads: Record<'deployment' | 'statefulset' | 'cronjob', KubeWorkloadItem[]>;
  services: KubeServiceItem[];
  ingresses: KubeIngressItem[];
}

function addressOf(item: KubeWorkloadItem, listing: ClusterListing): { services: KubeServiceItem[]; url: string } {
  const labels = item.spec?.template?.metadata?.labels ?? {};
  const inPlace = <T extends { metadata?: Meta }>(list: T[]) => list.filter((entry) => entry.metadata?.namespace === item.metadata?.namespace);
  const services = inPlace(listing.services).filter(({ spec }) => spec?.selector && Object.keys(spec.selector).length > 0 && Object.entries(spec.selector).every(([key, value]) => labels[key] === value));
  const names = new Set(services.map((service) => service.metadata?.name));
  for (const { spec } of inPlace(listing.ingresses)) {
    for (const { host, http } of spec?.rules ?? []) {
      const path = http?.paths?.find((entry) => names.has(entry.backend?.service?.name));
      if (host && path && !host.startsWith('*')) return { services, url: `${spec?.tls?.some((entry) => !entry.hosts || entry.hosts.includes(host)) ? 'https' : 'http'}://${host}${path.path?.startsWith('/') ? path.path.replace(/[(*].*$/, '') : '/'}` };
    }
  }
  return { services, url: '' };
}

export function workloadThings(listing: ClusterListing): FoundThing[] {
  return (['deployment', 'statefulset', 'cronjob'] as const).flatMap((workload) =>
    listing.workloads[workload].flatMap((item) => {
      const { name = '', namespace = 'default' } = item.metadata ?? {};
      if (!name) return [];
      const containers = (workload === 'cronjob' ? item.spec?.jobTemplate?.spec?.template?.spec : item.spec?.template?.spec)?.containers ?? [];
      const { services, url } = workload === 'cronjob' ? { services: [], url: '' } : addressOf(item, listing);
      const wanted = item.spec?.replicas ?? 1;
      const target = { type: 'kubernetes' as const, namespace, workload, name, container: '' };
      const seen = {
        image: containers[0]?.image,
        ports: containers.flatMap((container) => container.ports?.flatMap((port) => port.containerPort ?? []) ?? []),
        env: containers.flatMap((container) => container.env?.flatMap((entry) => entry.name ?? []) ?? []),
        served: Boolean(url) || services.some((service) => service.spec?.type === 'LoadBalancer'),
        place: namespace,
        up: workload === 'cronjob' ? !item.spec?.suspend : wanted === 0 ? false : (item.status?.readyReplicas ?? 0) > 0,
        url,
        ...(SYSTEM.test(namespace) ? { helper: true } : {}),
      };
      const { kind } = thingOf(target, seen);
      const port = SERVER_PORTS[kind]?.[0];
      const service = services[0];
      if (!port || !service) return [thingOf(target, seen)];
      const outside = service.status?.loadBalancer?.ingress?.[0];
      return [thingOf(target, { ...seen, address: serverAddress(kind, outside?.hostname || outside?.ip || `${service.metadata?.name}.${namespace}.svc`, port) })];
    }),
  );
}

async function listed<T>(target: KubeTarget, secret: WorkerSecret, group: string, plural: string, namespace: string): Promise<T[]> {
  const out: T[] = [];
  let next = '';
  for (let page = 0; page < PAGES; page += 1) {
    const found: KubeList<T> = await kubeJson<KubeList<T>>(target, secret, `${group}${namespace ? `/namespaces/${encodeURIComponent(namespace)}` : ''}/${plural}?limit=500${next ? `&continue=${encodeURIComponent(next)}` : ''}`, { timeoutMs: 20_000 });
    out.push(...(found.items ?? []));
    next = found.metadata?.continue ?? '';
    if (!next) break;
  }
  return out;
}

/** Deployments, stateful sets and cron jobs of a cluster, or of one namespace when the token may read only that. */
export async function lookInKubernetes(credentialId: string, namespace: string): Promise<Look> {
  const { config, secret } = await withConnection({ platform: 'kubernetes', kubernetes: SERVER_HOST_DEFAULT.kubernetes } as Parameters<typeof withConnection>[0], credentialId, {});
  const read = <T,>(group: string, plural: string) => listed<T>(config.kubernetes, secret, group, plural, namespace);
  const listing: ClusterListing = { workloads: { deployment: [], statefulset: [], cronjob: [] }, services: [], ingresses: [] };
  [listing.services, listing.ingresses] = await Promise.all([read<KubeServiceItem>('/api/v1', 'services').catch(() => []), read<KubeIngressItem>('/apis/networking.k8s.io/v1', 'ingresses').catch(() => [])]);
  const part = (name: string, group: string, workload: keyof ClusterListing['workloads']) => ({
    part: name,
    read: async () => workloadThings({ ...listing, workloads: { deployment: [], statefulset: [], cronjob: [], [workload]: await read<KubeWorkloadItem>(group, `${workload}s`) } }),
  });
  return lookAt([part('Deployments', '/apis/apps/v1', 'deployment'), part('StatefulSets', '/apis/apps/v1', 'statefulset'), part('CronJobs', '/apis/batch/v1', 'cronjob')]);
}
