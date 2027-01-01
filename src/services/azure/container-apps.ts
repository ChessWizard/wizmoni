import type { AppContainer, AppReplica, AppRevision, AppTemplate, ContainerApp, ReplicaUsage, TrafficWeight } from '@/core/azure/container-apps';
import { consumptionSize, containerAppPlatform, onConsumption } from '@/core/azure/container-apps';
import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import type { PlatformInfo } from '@/core/workers/derive';
import { cpuCores, memoryBytes, sameShape } from '@/core/workers/quantity';
import { cachedFor } from '@/services/platforms/cached';
import { azureChange, azurePages, azureResource } from './client';
import { AZURE_METRICS_TTL_MS, azureSeries, newestBy } from './metrics';

const version = AZURE_API.app;
const REVISIONS_READ = 5;
const NANO = 1e9;

export const containerApp = (credentialId: string | null, target: AzureTarget): Promise<ContainerApp> => azureResource<ContainerApp>(credentialId, 'containerApp', target, { version });

/** Revisions, newest first. Without `all` only those that serve; the inactive ones have to be asked for. */
export async function appRevisions(credentialId: string | null, target: AzureTarget, all: boolean): Promise<AppRevision[]> {
  const found = await azurePages<AppRevision>(credentialId, `${azureId('containerApp', target)}/revisions`, { version, query: all ? undefined : { $filter: 'properties/active eq true' } }, 500);
  return found.sort((a, b) => (b.properties?.createdTime ?? '').localeCompare(a.properties?.createdTime ?? ''));
}

async function replicasOf(credentialId: string | null, target: AzureTarget, revision: string): Promise<AppReplica[]> {
  return azurePages<AppReplica>(credentialId, `${azureId('containerApp', target)}/revisions/${encodeURIComponent(revision)}/replicas`, { version });
}

function usageOf(credentialId: string | null, target: AzureTarget): Promise<Map<string, ReplicaUsage>> {
  const id = azureId('containerApp', target);
  return cachedFor(`azure:usage:${credentialId}:${id}`, AZURE_METRICS_TTL_MS, async () => {
    const to = Date.now();
    const filter = "podName eq '*'";
    const found = await azureSeries(credentialId, id, { cores: { name: 'UsageNanoCores', stat: 'average', filter }, memory: { name: 'WorkingSetBytes', stat: 'average', filter } }, { from: to - 10 * 60_000, to, interval: 'PT1M' });
    const cores = newestBy(found.cores, 'podName');
    const memory = newestBy(found.memory, 'podName');
    return new Map([...new Set([...cores.keys(), ...memory.keys()])].map((name) => [name, { cores: cores.has(name) ? cores.get(name)! / NANO : null, memory: memory.get(name) ?? null }]));
  });
}

export async function containerAppInfo(credentialId: string | null, target: AzureTarget): Promise<PlatformInfo> {
  const [app, revisions, usage] = await Promise.all([containerApp(credentialId, target), appRevisions(credentialId, target, false), usageOf(credentialId, target).catch(() => new Map<string, ReplicaUsage>())]);
  const serving = revisions.filter((item) => item.name && item.properties?.active !== false).slice(0, REVISIONS_READ);
  const replicas = await Promise.all(serving.map(async (item) => ({ revision: item.name!, template: item.properties?.template, list: item.properties?.replicas === 0 ? [] : await replicasOf(credentialId, target, item.name!) })));
  return containerAppPlatform({ app, replicas, usage });
}

/** What is not named in the patch stays as it is. A changed template makes a new revision, and Azure refuses one that repeats the suffix of an earlier revision, so without a new suffix it is told to choose. */
export function patchContainerApp(credentialId: string | null, target: AzureTarget, properties: { template?: Partial<AppTemplate>; configuration?: Record<string, unknown> }): Promise<{ status: number; watch: string | null }> {
  const template = properties.template ? { template: { revisionSuffix: null, ...properties.template } } : {};
  return azureChange(credentialId, azureId('containerApp', target), { method: 'PATCH', version, body: { properties: { ...properties, ...template } }, timeoutMs: 60_000 });
}

/** The least number of replicas that are kept; the most is raised with it when it is lower. */
export async function setAppReplicas(credentialId: string | null, target: AzureTarget, instances: number): Promise<{ field: string; previous: number | null; most: number; unchanged?: true }> {
  const scale = (await containerApp(credentialId, target)).properties?.template?.scale ?? {};
  const about = { field: 'template.scale.minReplicas', previous: scale.minReplicas ?? 0, most: Math.max(scale.maxReplicas ?? 10, instances, 1) };
  if (about.previous === instances) return { ...about, unchanged: true };
  await patchContainerApp(credentialId, target, { template: { scale: { minReplicas: instances, maxReplicas: about.most } } });
  return about;
}

export async function setAppSize(credentialId: string | null, target: AzureTarget, shape: { cpu: string; memory: string }): Promise<{ field: string; previous: Record<string, string>; now: Record<string, string>; unchanged?: true }> {
  const app = await containerApp(credentialId, target);
  const containers = structuredClone(app.properties?.template?.containers ?? []);
  const [main] = containers;
  if (!main) throw new Error('The container app has no container to resize.');
  const cores = cpuCores(shape.cpu);
  const memory = memoryBytes(shape.memory);
  if (cores === null || memory === null) throw new Error('The size is not one Azure understands.');
  const size = onConsumption(app) && containers.length === 1 ? consumptionSize(cores, memory) : { cpu: cores, memory: `${Number((memory / 1024 ** 3).toFixed(2))}Gi` };
  if (!size) throw new Error('On the consumption plan a container app has at most 4 vCPUs and 8 GiB of memory.');
  const text = (container: AppContainer): Record<string, string> => ({ cpu: `${container.resources?.cpu ?? '—'}`, memory: container.resources?.memory ?? '—' });
  const previous = text(main);
  main.resources = { cpu: size.cpu, memory: size.memory };
  const about = { field: 'template.containers[0].resources', previous, now: text(main) };
  if (sameShape(about.previous, about.now)) return { ...about, unchanged: true };
  await patchContainerApp(credentialId, target, { template: { containers } });
  return about;
}

export async function setAppTraffic(credentialId: string | null, target: AzureTarget, traffic: TrafficWeight[]): Promise<{ previous: TrafficWeight[] }> {
  const app = await containerApp(credentialId, target);
  const ingress = app.properties?.configuration?.ingress;
  if (!ingress) throw new Error('The container app takes no requests, so there is nothing to share out.');
  await patchContainerApp(credentialId, target, { configuration: { ingress: { traffic } } });
  return { previous: ingress.traffic ?? [] };
}

export function changeRevision(credentialId: string | null, target: AzureTarget, revision: string, action: 'activate' | 'deactivate' | 'restart'): Promise<{ status: number; watch: string | null }> {
  return azureChange(credentialId, `${azureId('containerApp', target)}/revisions/${encodeURIComponent(revision)}/${action}`, { method: 'POST', version });
}
