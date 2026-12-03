import { readFile } from 'node:fs/promises';
import type { WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { cpuCores, memoryBytes } from '@/core/workers/quantity';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import type { HttpAuth, TlsMaterial } from '@/services/net/http';
import { httpJson } from '@/services/net/http';

/**
 * A Deployment or StatefulSet through the Kubernetes API: its replicas, readiness, restarts
 * and, when metrics-server runs, CPU and memory against the limits; scaling through the
 * `/scale` subresource and resizing through a patch of the container's resources. Inside a
 * cluster it uses the pod's service account; outside, an API address, a token and the CA.
 */
type KubeTarget = WorkerConfig['kubernetes'];

interface KubeAccess {
  base: string;
  auth: HttpAuth;
  tls: TlsMaterial;
}

const SERVICE_ACCOUNT = '/var/run/secrets/kubernetes.io/serviceaccount';

async function access(target: KubeTarget, secret: WorkerSecret): Promise<KubeAccess> {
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

function workloadPath(target: KubeTarget): string {
  const plural = target.workload === 'statefulset' ? 'statefulsets' : 'deployments';
  return `/apis/apps/v1/namespaces/${encodeURIComponent(target.namespace || 'default')}/${plural}/${encodeURIComponent(target.name)}`;
}

interface Container {
  name: string;
  resources?: { limits?: Record<string, string>; requests?: Record<string, string> };
}

interface Workload {
  metadata?: { generation?: number; annotations?: Record<string, string> };
  spec?: { replicas?: number; selector?: { matchLabels?: Record<string, string> }; template?: { spec?: { containers?: Container[] } } };
  status?: { readyReplicas?: number; availableReplicas?: number; replicas?: number; currentRevision?: string };
}

interface PodList {
  items: { status?: { containerStatuses?: { restartCount?: number }[] } }[];
}

interface PodMetricsList {
  items: { containers: { name: string; usage: { cpu?: string; memory?: string } }[] }[];
}

function containerOf(workload: Workload, name: string): Container | null {
  const containers = workload.spec?.template?.spec?.containers ?? [];
  return (name ? containers.find((container) => container.name === name) : containers[0]) ?? null;
}

function selectorOf(workload: Workload): string {
  return Object.entries(workload.spec?.selector?.matchLabels ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
}

export async function kubernetesWorkerInfo(target: KubeTarget, secret: WorkerSecret): Promise<PlatformInfo> {
  if (!target.name) return { ...EMPTY_PLATFORM, error: 'No workload name is configured.' };
  const api = await access(target, secret);
  const call = <T,>(path: string) => httpJson<T>(`${api.base}${path}`, { auth: api.auth, tls: api.tls, timeoutMs: 10_000 });
  const workload = await call<Workload>(workloadPath(target));
  const container = containerOf(workload, target.container);
  const namespace = encodeURIComponent(target.namespace || 'default');
  const selector = encodeURIComponent(selectorOf(workload));
  const [pods, metrics] = await Promise.all([
    selector ? call<PodList>(`/api/v1/namespaces/${namespace}/pods?labelSelector=${selector}`).catch(() => null) : null,
    selector ? call<PodMetricsList>(`/apis/metrics.k8s.io/v1beta1/namespaces/${namespace}/pods?labelSelector=${selector}`).catch(() => null) : null,
  ]);
  const cpuLimit = cpuCores(container?.resources?.limits?.cpu ?? container?.resources?.requests?.cpu);
  const memoryLimit = memoryBytes(container?.resources?.limits?.memory ?? container?.resources?.requests?.memory);
  let cpu = 0;
  let memory = 0;
  let measured = 0;
  for (const pod of metrics?.items ?? []) {
    const usage = pod.containers.find((item) => item.name === container?.name) ?? pod.containers[0];
    if (!usage) continue;
    cpu += cpuCores(usage.usage.cpu) ?? 0;
    memory += memoryBytes(usage.usage.memory) ?? 0;
    measured += 1;
  }
  const replicas = workload.spec?.replicas ?? null;
  const ready = workload.status?.readyReplicas ?? 0;
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: ready,
    manualInstances: replicas,
    scalingMode: 'MANUAL',
    cpuUtilization: measured && cpuLimit ? cpu / measured / cpuLimit : null,
    memoryUtilization: measured && memoryLimit ? memory / measured / memoryLimit : null,
    ready: replicas === null ? null : ready >= replicas,
    restarts: pods ? pods.items.reduce((total, pod) => total + (pod.status?.containerStatuses ?? []).reduce((sum, status) => sum + (status.restartCount ?? 0), 0), 0) : null,
    revision: workload.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? workload.status?.currentRevision ?? null,
    cpuLimit: container?.resources?.limits?.cpu ?? null,
    memoryLimit: container?.resources?.limits?.memory ?? null,
  };
}

export async function scaleKubernetes(target: KubeTarget, secret: WorkerSecret, replicas: number): Promise<{ field: string; previous: number | null }> {
  const api = await access(target, secret);
  const path = `${api.base}${workloadPath(target)}/scale`;
  const current = await httpJson<{ spec?: { replicas?: number } }>(path, { auth: api.auth, tls: api.tls });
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
export async function resizeKubernetes(target: KubeTarget, secret: WorkerSecret, shape: { cpu: string; memory: string }): Promise<{ container: string; previous: Record<string, string> }> {
  const api = await access(target, secret);
  const path = `${api.base}${workloadPath(target)}`;
  const workload = await httpJson<Workload>(path, { auth: api.auth, tls: api.tls });
  const container = containerOf(workload, target.container);
  if (!container) throw new Error('The workload has no container to resize.');
  const resources = { cpu: shape.cpu, memory: shape.memory };
  await httpJson(path, {
    method: 'PATCH',
    headers: { 'content-type': 'application/strategic-merge-patch+json' },
    body: JSON.stringify({ spec: { template: { spec: { containers: [{ name: container.name, resources: { limits: resources, requests: resources } }] } } } }),
    auth: api.auth,
    tls: api.tls,
  });
  return { container: container.name, previous: container.resources?.limits ?? {} };
}
