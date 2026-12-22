import type { EnvFromSource, KubeContainerLike } from '@/core/environments/places';
import { shadowedBy, withEnvFrom } from '@/core/environments/places';
import { kubernetesTargetSchema } from '@/core/environments/model';
import type { WorkerSecret } from '@/core/resources/kinds';
import { reachable } from '@/services/hosts/access';
import type { KubeTarget } from '@/services/kubernetes/api';
import { kubeJson, workloadPath } from '@/services/kubernetes/api';
import { HttpError } from '@/services/net/http';
import type { ResourceRecord } from '@/services/resources/repo';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { ApplyInput, TargetAdapter, TargetRow } from './types';

interface KubeData {
  data?: Record<string, string>;
  binaryData?: Record<string, string>;
}

interface PodTemplate {
  spec?: { containers?: KubeContainerLike[] };
}

interface WorkloadLike {
  spec?: { template?: PodTemplate; jobTemplate?: { spec?: { template?: PodTemplate } } };
}

interface Place {
  target: KubeTarget;
  secret: WorkerSecret;
  namespace: string;
}

async function placeOf(row: TargetRow): Promise<Place> {
  if (!row.resource) throw new EnvError('env.error.resource');
  const found = await reachable(row.resource as unknown as ResourceRecord);
  if (!found.kube?.name) throw new EnvError('env.error.resource');
  return { target: found.kube, secret: found.platformSecret, namespace: encodeURIComponent(found.kube.namespace || 'default') };
}

type ObjectKind = 'secrets' | 'configmaps';

function pathOf(place: Place, kind: ObjectKind, name = ''): string {
  return `/api/v1/namespaces/${place.namespace}/${kind}${name ? `/${encodeURIComponent(name)}` : ''}`;
}

async function objectOf(place: Place, kind: ObjectKind, name: string): Promise<KubeData | null> {
  try {
    return await kubeJson<KubeData>(place.target, place.secret, pathOf(place, kind, name));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

async function containerOf(place: Place): Promise<KubeContainerLike | null> {
  const workload = await kubeJson<WorkloadLike>(place.target, place.secret, workloadPath(place.target));
  const template = place.target.workload === 'cronjob' ? workload.spec?.jobTemplate?.spec?.template : workload.spec?.template;
  const containers = template?.spec?.containers ?? [];
  return (place.target.container ? containers.find((item) => item.name === place.target.container) : containers[0]) ?? null;
}

async function saveObject(place: Place, kind: ObjectKind, name: string, exists: boolean, data: Record<string, string | null>, dryRun: boolean): Promise<void> {
  if (exists) {
    await kubeJson(place.target, place.secret, pathOf(place, kind, name), { method: 'PATCH', body: { data }, dryRun });
    return;
  }
  const kept = Object.fromEntries(Object.entries(data).filter((entry): entry is [string, string] => entry[1] !== null));
  await kubeJson(place.target, place.secret, pathOf(place, kind), {
    method: 'POST',
    contentType: 'application/json',
    body: { apiVersion: 'v1', kind: kind === 'secrets' ? 'Secret' : 'ConfigMap', metadata: { name, labels: { 'app.kubernetes.io/managed-by': 'wizmoni' } }, ...(kind === 'secrets' ? { type: 'Opaque' } : {}), data: kept },
    dryRun,
  });
}

function dataFor(input: ApplyInput, kind: 'secret' | 'variable'): Record<string, string | null> {
  const encode = (value: string) => (kind === 'secret' ? Buffer.from(value, 'utf8').toString('base64') : value);
  return {
    ...Object.fromEntries(input.remove.filter((item) => item.kind === kind).map((item) => [item.name, null])),
    ...Object.fromEntries(input.set.filter((item) => item.kind === kind).map((item) => [item.name, encode(item.value)])),
  };
}

function rollout(place: Place, container: string, envFrom: EnvFromSource[] | null, now: Date): Record<string, unknown> {
  const template = {
    metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': now.toISOString() } },
    ...(envFrom ? { spec: { containers: [{ name: container, envFrom }] } } : {}),
  };
  return place.target.workload === 'cronjob' ? { spec: { jobTemplate: { spec: { template } } } } : { spec: { template } };
}

export const kubernetesEnvTarget: TargetAdapter = {
  async read(row) {
    const place = await placeOf(row);
    const config = kubernetesTargetSchema.parse(row.config);
    const [secret, configMap, container] = await Promise.all([objectOf(place, 'secrets', config.secretName), objectOf(place, 'configmaps', config.configName), containerOf(place)]);
    const values = [
      ...Object.entries(secret?.data ?? {}).map(([name, data]) => {
        const value = Buffer.from(data, 'base64').toString('utf8');
        return { name, kind: 'secret' as const, value, print: printOf(value), updatedAt: null };
      }),
      ...Object.entries(configMap?.data ?? {}).map(([name, value]) => ({ name, kind: 'variable' as const, value, print: printOf(value), updatedAt: null })),
    ];
    return { values, exists: Boolean(secret || configMap), warnings: [], shadowed: shadowedBy(container, values.map((item) => item.name)) };
  },

  async apply(row, input) {
    const place = await placeOf(row);
    const config = kubernetesTargetSchema.parse(row.config);
    const [secret, configMap, container] = await Promise.all([objectOf(place, 'secrets', config.secretName), objectOf(place, 'configmaps', config.configName), containerOf(place)]);
    if (!container) throw new EnvError('env.error.container');
    const secrets = dataFor(input, 'secret');
    const variables = dataFor(input, 'variable');
    if (Object.keys(secrets).length) await saveObject(place, 'secrets', config.secretName, secret !== null, secrets, input.dryRun);
    if (Object.keys(variables).length) await saveObject(place, 'configmaps', config.configName, configMap !== null, variables, input.dryRun);
    const hasSecret = secret !== null || Object.values(secrets).some((value) => value !== null);
    const hasConfig = configMap !== null || Object.values(variables).some((value) => value !== null);
    const envFrom = config.attach ? withEnvFrom(container.envFrom, hasSecret ? config.secretName : null, hasConfig ? config.configName : null) : null;
    await kubeJson(place.target, place.secret, workloadPath(place.target), { method: 'PATCH', contentType: 'application/strategic-merge-patch+json', body: rollout(place, container.name, envFrom, new Date()), dryRun: input.dryRun });
    const shadowed = shadowedBy(container, input.set.map((item) => item.name));
    return { detail: { attached: envFrom !== null, workload: place.target.name, validated: input.dryRun, shadowed }, warnings: shadowed.length ? ['env.warning.shadowed'] : [] };
  },
};
