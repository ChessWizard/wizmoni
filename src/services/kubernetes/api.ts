import { readFile } from 'node:fs/promises';
import type { PodLike } from '@/core/kubernetes/pods';
import { podInstance, selectorText } from '@/core/kubernetes/pods';
import type { WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { summarizeInstances } from '@/core/workers/instances';
import { sameShape } from '@/core/workers/quantity';
import type { HttpAuth, TlsMaterial } from '@/services/net/http';
import { httpCall, httpJson } from '@/services/net/http';

/**
 * A Deployment or StatefulSet through the Kubernetes API: its replicas, readiness, restarts
 * and, when metrics-server runs, CPU and memory against the limits; scaling through the
 * `/scale` subresource and resizing through a patch of the container's resources. Inside a
 * cluster it uses the pod's service account; outside, an API address, a token and the CA.
 */
export type KubeTarget = WorkerConfig['kubernetes'];

interface KubeAccess {
  base: string;
  auth: HttpAuth;
  tls: TlsMaterial;
}

const SERVICE_ACCOUNT = '/var/run/secrets/kubernetes.io/serviceaccount';

export async function access(target: KubeTarget, secret: WorkerSecret): Promise<KubeAccess> {
  if (target.apiUrl) {
    return {
      base: target.apiUrl.replace(/\/$/, ''),
      auth: secret.kubeToken ? { mode: 'bearer', token: secret.kubeToken } : { mode: 'none' },
      tls: { ca: target.tls.ca, cert: target.tls.cert, key: secret.kubeKey, serverName: target.tls.serverName, insecure: target.tls.insecure },
    };
  }
  const host = process.env.KUBERNETES_SERVICE_HOST;
  if (!host) throw new Error('No API address is set and wizmoni is not running inside a Kubernetes cluster.');
  const [token, ca] = await Promise.all([readFile(`${SERVICE_ACCOUNT}/token`, 'utf8'), readFile(`${SERVICE_ACCOUNT}/ca.crt`, 'utf8')]);
  const port = process.env.KUBERNETES_SERVICE_PORT ?? '443';
  return { base: `https://${host.includes(':') ? `[${host}]` : host}:${port}`, auth: { mode: 'bearer', token: token.trim() }, tls: { ca } };
}

export function workloadPath(target: KubeTarget): string {
  if (target.workload === 'cronjob') return `/apis/batch/v1/namespaces/${encodeURIComponent(target.namespace || 'default')}/cronjobs/${encodeURIComponent(target.name)}`;
  const plural = target.workload === 'statefulset' ? 'statefulsets' : 'deployments';
  return `/apis/apps/v1/namespaces/${encodeURIComponent(target.namespace || 'default')}/${plural}/${encodeURIComponent(target.name)}`;
}

interface Container {
  name: string;
  image?: string;
  resources?: { limits?: Record<string, string>; requests?: Record<string, string> };
}

interface Workload {
  metadata?: { generation?: number; annotations?: Record<string, string> };
  spec?: { replicas?: number; selector?: Parameters<typeof selectorText>[0]; template?: { spec?: { containers?: Container[] } } };
  status?: { readyReplicas?: number; availableReplicas?: number; replicas?: number; currentRevision?: string };
}

interface PodMetricsList {
  items: { metadata?: { name?: string }; containers: { name: string; usage: { cpu?: string; memory?: string } }[] }[];
}

function containerOf(workload: Workload, name: string): Container | null {
  const containers = workload.spec?.template?.spec?.containers ?? [];
  return (name ? containers.find((container) => container.name === name) : containers[0]) ?? null;
}

export async function kubernetesWorkerInfo(target: KubeTarget, secret: WorkerSecret): Promise<PlatformInfo> {
  if (!target.name) return { ...EMPTY_PLATFORM, error: 'No workload name is configured.' };
  if (target.workload === 'cronjob') {
    const { cronJobInfo } = await import('./jobs');
    return cronJobInfo(target, secret);
  }
  const api = await access(target, secret);
  const call = <T,>(path: string) => httpJson<T>(`${api.base}${path}`, { auth: api.auth, tls: api.tls, timeoutMs: 10_000 });
  const workload = await call<Workload>(workloadPath(target));
  const container = containerOf(workload, target.container);
  const namespace = encodeURIComponent(target.namespace || 'default');
  const selector = encodeURIComponent(selectorText(workload.spec?.selector));
  const [pods, metrics] = await Promise.all([
    selector ? call<{ items: KubePod[] }>(`/api/v1/namespaces/${namespace}/pods?labelSelector=${selector}`).catch(() => null) : null,
    selector ? call<PodMetricsList>(`/apis/metrics.k8s.io/v1beta1/namespaces/${namespace}/pods?labelSelector=${selector}`).catch(() => null) : null,
  ]);
  const usage = new Map((metrics?.items ?? []).map((pod) => [pod.metadata?.name ?? '', (pod.containers.find((item) => item.name === container?.name) ?? pod.containers[0])?.usage ?? null]));
  const replicas = workload.spec?.replicas ?? null;
  const ready = workload.status?.readyReplicas ?? 0;
  const now = Date.now();
  const summary = pods ? summarizeInstances(pods.items.map((pod) => podInstance(pod, container?.name ?? '', usage.get(pod.metadata.name) ?? null, now))) : null;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    reachable: true,
    instances: ready,
    manualInstances: replicas,
    scalingMode: 'MANUAL',
    ready: replicas === null ? null : ready >= replicas,
    revision: workload.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? workload.status?.currentRevision ?? null,
    image: container?.image ?? null,
    cpuLimit: container?.resources?.limits?.cpu ?? null,
    memoryLimit: container?.resources?.limits?.memory ?? null,
    ...(summary ? { note: replicas === 0 ? { code: 'zero' as const, detail: '' } : ready >= (replicas ?? 1) ? null : summary.note } : {}),
  };
}

export async function scaleKubernetes(target: KubeTarget, secret: WorkerSecret, replicas: number): Promise<{ field: string; previous: number | null; unchanged?: true }> {
  const api = await access(target, secret);
  const path = `${api.base}${workloadPath(target)}/scale`;
  const current = await httpJson<{ spec?: { replicas?: number } }>(path, { auth: api.auth, tls: api.tls });
  if ((current.spec?.replicas ?? 0) === replicas) return { field: 'spec.replicas', previous: replicas, unchanged: true };
  await httpJson(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/merge-patch+json' },
    body: JSON.stringify({ spec: { replicas } }),
    auth: api.auth,
    tls: api.tls,
  });
  return { field: 'spec.replicas', previous: current.spec?.replicas ?? null };
}

/** Sets the container's CPU and memory, as both request and limit; Kubernetes rolls the pods. */
export async function resizeKubernetes(target: KubeTarget, secret: WorkerSecret, shape: { cpu: string; memory: string }): Promise<{ container: string; previous: Record<string, string>; unchanged?: true }> {
  const api = await access(target, secret);
  const path = `${api.base}${workloadPath(target)}`;
  const workload = await httpJson<Workload>(path, { auth: api.auth, tls: api.tls });
  const container = containerOf(workload, target.container);
  if (!container) throw new Error('The workload has no container to resize.');
  const resources = { cpu: shape.cpu, memory: shape.memory };
  const previous = container.resources?.limits ?? {};
  if (sameShape(previous, shape) && sameShape(container.resources?.requests ?? {}, shape)) return { container: container.name, previous, unchanged: true };
  await httpJson(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/strategic-merge-patch+json' },
    body: JSON.stringify({ spec: { template: { spec: { containers: [{ name: container.name, resources: { limits: resources, requests: resources } }] } } } }),
    auth: api.auth,
    tls: api.tls,
  });
  return { container: container.name, previous };
}

/** A GET, PATCH or POST on the Kubernetes API with the target's credentials; `dryRun` asks the server to check a write without making it. */
export async function kubeJson<T>(
  target: KubeTarget,
  secret: WorkerSecret,
  path: string,
  init: { method?: string; body?: unknown; contentType?: string; dryRun?: boolean; timeoutMs?: number } = {},
): Promise<T> {
  const api = await access(target, secret);
  const url = new URL(`${api.base}${path}`);
  if (init.dryRun) url.searchParams.set('dryRun', 'All');
  return httpJson<T>(url.toString(), {
    method: init.method ?? 'GET',
    headers: init.body === undefined ? undefined : { 'content-type': init.contentType ?? 'application/merge-patch+json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    auth: api.auth,
    tls: api.tls,
    timeoutMs: init.timeoutMs ?? 10_000,
  });
}

/** A text answer of the API, such as a pod's log. */
export async function kubeText(target: KubeTarget, secret: WorkerSecret, path: string, timeoutMs = 15_000): Promise<string> {
  const api = await access(target, secret);
  const result = await httpCall(`${api.base}${path}`, { auth: api.auth, tls: api.tls, timeoutMs, maxBytes: 16 * 1024 * 1024, headers: { accept: 'text/plain, */*' } });
  if (result.status < 200 || result.status >= 300) throw new Error(`${path.split('?')[0]} answered ${result.status}: ${result.body.trim().slice(0, 200)}`);
  return result.body;
}

export interface KubeWorkload {
  metadata?: { name?: string; uid?: string; generation?: number; annotations?: Record<string, string>; labels?: Record<string, string>; creationTimestamp?: string };
  spec?: {
    replicas?: number;
    paused?: boolean;
    strategy?: Record<string, unknown>;
    selector?: Parameters<typeof selectorText>[0];
    template?: { metadata?: { annotations?: Record<string, string>; labels?: Record<string, string> }; spec?: Record<string, unknown> & { containers?: (Container & { image?: string })[] } };
  };
  status?: Record<string, unknown> & { readyReplicas?: number; updatedReplicas?: number; availableReplicas?: number; replicas?: number; observedGeneration?: number; conditions?: { type: string; status: string; reason?: string; message?: string; lastUpdateTime?: string }[] };
}

export async function workloadOf(target: KubeTarget, secret: WorkerSecret): Promise<KubeWorkload> {
  if (!target.name) throw new Error('No workload name is configured.');
  return kubeJson<KubeWorkload>(target, secret, workloadPath(target));
}

/** The label selector of a workload, as the API takes it in `labelSelector`. */
export function workloadSelector(workload: KubeWorkload): string {
  return selectorText(workload.spec?.selector);
}

export type KubePod = PodLike;

/** The pods a workload runs, found through its selector. */
export async function workloadPods(target: KubeTarget, secret: WorkerSecret): Promise<{ workload: KubeWorkload; pods: KubePod[] }> {
  const workload = await workloadOf(target, secret);
  if (target.workload === 'cronjob') {
    const { cronJobPods } = await import('./jobs');
    return { workload, pods: await cronJobPods(target, secret) };
  }
  const selector = workloadSelector(workload);
  if (!selector) return { workload, pods: [] };
  const namespace = encodeURIComponent(target.namespace || 'default');
  const list = await kubeJson<{ items: KubePod[] }>(target, secret, `/api/v1/namespaces/${namespace}/pods?labelSelector=${encodeURIComponent(selector)}`);
  return { workload, pods: list.items };
}
