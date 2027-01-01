import { isDeepStrictEqual } from 'node:util';
import type { EcsContainerDefinition, EcsService, EcsTask, EcsTaskDefinition, TaskUsage } from '@/core/aws/ecs';
import { ecsLimits, ecsPlatform, onFargate, registrable, resizedDefinition, shareFromPct } from '@/core/aws/ecs';
import { arnName } from '@/core/aws/places';
import type { AwsTarget } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { cpuCores, memoryBytes } from '@/core/workers/quantity';
import { cachedFor, forgetReads } from '@/services/platforms/cached';
import { balancerOf } from './balancers';
import type { AwsPlace } from './client';
import { awsJson, awsPages } from './client';
import { AWS_METRICS_TTL_MS, awsDimensions, awsLatest } from './metrics';

const TASKS_PER_CALL = 100;
const TASKS_READ = 200;
const TASKS_MEASURED = 20;
const STOPPED_SHOWN = 5;
const WHY_MS = 60 * 60_000;

export function placeOf(credentialId: string | null, target: Pick<AwsTarget, 'region'>): AwsPlace {
  return { credentialId, region: target.region };
}

export function clusterOf(target: Pick<AwsTarget, 'cluster'>): string {
  return target.cluster || 'default';
}

export async function ecsService(place: AwsPlace, target: AwsTarget): Promise<EcsService> {
  const cluster = clusterOf(target);
  const found = await awsJson<{ services?: EcsService[] }>(place, 'ecs', 'DescribeServices', { cluster, services: [target.name] });
  const service = found.services?.find((item) => item.status !== 'INACTIVE');
  if (!service) throw new Error(`There is no ECS service "${target.name}" in the cluster "${arnName(cluster)}".`);
  return service;
}

export async function ecsTasks(place: AwsPlace, cluster: string, filter: { serviceName?: string; family?: string; startedBy?: string }, desiredStatus: 'RUNNING' | 'STOPPED', most = TASKS_READ): Promise<EcsTask[]> {
  const arns = await awsPages(
    (nextToken) => awsJson<{ taskArns?: string[]; nextToken?: string }>(place, 'ecs', 'ListTasks', { cluster, ...filter, desiredStatus, maxResults: TASKS_PER_CALL, nextToken }),
    (page) => page.taskArns,
    (page) => page.nextToken,
    most,
  );
  return describeTasks(place, cluster, arns);
}

export async function describeTasks(place: AwsPlace, cluster: string, tasks: readonly string[]): Promise<EcsTask[]> {
  const parts = Array.from({ length: Math.ceil(tasks.length / TASKS_PER_CALL) }, (_, index) => tasks.slice(index * TASKS_PER_CALL, (index + 1) * TASKS_PER_CALL));
  const found = await Promise.all(parts.map((part) => awsJson<{ tasks?: EcsTask[] }>(place, 'ecs', 'DescribeTasks', { cluster, tasks: part })));
  return found.flatMap((item) => item.tasks ?? []);
}

export interface TaskDefinitionReading {
  definition: EcsTaskDefinition;
  tags: { key?: string; value?: string }[];
}

/** A registered task definition never changes, so one named with its revision is read once a day. */
export function taskDefinition(place: AwsPlace, name: string): Promise<TaskDefinitionReading> {
  const load = async () => {
    const found = await awsJson<{ taskDefinition?: EcsTaskDefinition; tags?: { key?: string; value?: string }[] }>(place, 'ecs', 'DescribeTaskDefinition', { taskDefinition: name, include: ['TAGS'] });
    if (!found.taskDefinition) throw new Error(`There is no ECS task definition "${name}".`);
    return { definition: found.taskDefinition, tags: found.tags ?? [] };
  };
  return cachedFor(`aws:taskdef:${place.credentialId}:${place.region}:${name}`, /:\d+$/.test(name) ? 24 * 60 * 60_000 : 60_000, load);
}

interface Scaling {
  min: number | null;
  max: number | null;
}

const scalingId = (service: EcsService): string => `service/${arnName(service.clusterArn)}/${service.serviceName}`;
const scalingKey = (place: AwsPlace, service: EcsService): string => `aws:scaling:${place.credentialId}:${place.region}:${scalingId(service)}`;

function scalingOf(place: AwsPlace, service: EcsService): Promise<Scaling | null> {
  return cachedFor(scalingKey(place, service), 5 * 60_000, async () => {
    const found = await awsJson<{ ScalableTargets?: { MinCapacity?: number; MaxCapacity?: number }[] }>(place, 'scaling', 'DescribeScalableTargets', { ServiceNamespace: 'ecs', ResourceIds: [scalingId(service)], ScalableDimension: 'ecs:service:DesiredCount' });
    const [item] = found.ScalableTargets ?? [];
    return item ? { min: item.MinCapacity ?? null, max: item.MaxCapacity ?? null } : null;
  });
}

function usageOf(place: AwsPlace, cluster: string, service: string): Promise<TaskUsage> {
  return cachedFor(`aws:usage:ecs:${place.credentialId}:${place.region}:${cluster}:${service}`, AWS_METRICS_TTL_MS, async () => {
    const dims = { ClusterName: cluster, ServiceName: service };
    const found = await awsLatest(place, { cpu: { namespace: 'AWS/ECS', name: 'CPUUtilization', stat: 'Average', dims }, memory: { namespace: 'AWS/ECS', name: 'MemoryUtilization', stat: 'Average', dims } });
    return { cpu: shareFromPct(found.cpu), memory: shareFromPct(found.memory) };
  });
}

/** Usage per task exists only where Container Insights observes the cluster in detail. */
function taskUsageOf(place: AwsPlace, cluster: string, service: string, tasks: readonly string[]): Promise<Map<string, TaskUsage>> {
  const measured = tasks.slice(0, TASKS_MEASURED);
  return cachedFor(`aws:usage:tasks:${place.credentialId}:${place.region}:${cluster}:${service}:${measured.join()}`, AWS_METRICS_TTL_MS, async () => {
    const dims = { ClusterName: cluster, ServiceName: service };
    const known = measured.length ? await awsDimensions(place, 'ECS/ContainerInsights', 'TaskCpuUtilization', dims) : [];
    if (!known.some((item) => item.TaskId)) return new Map();
    const metrics = Object.fromEntries(measured.flatMap((TaskId) => ['Cpu', 'Memory'].map((what) => [`${TaskId}:${what}`, { namespace: 'ECS/ContainerInsights', name: `Task${what}Utilization`, stat: 'Average', dims: { ...dims, TaskId } }])));
    const found = await awsLatest(place, metrics);
    return new Map(measured.map((task) => [task, { cpu: shareFromPct(found[`${task}:Cpu`]), memory: shareFromPct(found[`${task}:Memory`]) }]));
  });
}

const stoppedAt = (task: EcsTask): number => (task.stoppedAt ?? task.createdAt ?? 0) * 1000;

/** Where fewer tasks run than should, the ones that ended lately tell why. */
async function endedLately(place: AwsPlace, cluster: string, target: AwsTarget, now: number): Promise<EcsTask[]> {
  const tasks = await ecsTasks(place, cluster, { serviceName: target.name }, 'STOPPED', TASKS_PER_CALL);
  return tasks.filter((task) => now - stoppedAt(task) < WHY_MS && task.stopCode !== 'ServiceSchedulerInitiated' && task.stopCode !== 'UserInitiated').sort((a, b) => stoppedAt(b) - stoppedAt(a)).slice(0, STOPPED_SHOWN);
}

export async function ecsServiceInfo(credentialId: string | null, target: AwsTarget): Promise<PlatformInfo> {
  const place = placeOf(credentialId, target);
  const cluster = clusterOf(target);
  const [service, running] = await Promise.all([ecsService(place, target), ecsTasks(place, cluster, { serviceName: target.name }, 'RUNNING')]);
  const short = (service.runningCount ?? 0) < (service.desiredCount ?? 0);
  const name = arnName(service.clusterArn) || arnName(cluster);
  const serviceName = service.serviceName ?? target.name;
  const [ended, definition, scaling, usage, perTask, balancer] = await Promise.all([
    short ? endedLately(place, cluster, target, Date.now()).catch(() => []) : [],
    service.taskDefinition ? taskDefinition(place, service.taskDefinition).then((found) => found.definition).catch(() => null) : null,
    scalingOf(place, service).catch(() => null),
    usageOf(place, name, serviceName).catch(() => null),
    taskUsageOf(place, name, serviceName, running.map((task) => arnName(task.taskArn))).catch(() => new Map<string, TaskUsage>()),
    service.loadBalancers?.[0]?.targetGroupArn ? balancerOf(place, service.loadBalancers[0].targetGroupArn).catch(() => null) : null,
  ]);
  return ecsPlatform({ service, tasks: [...running, ...ended], definition, scaling, usage, perTask, url: balancer?.url ?? null });
}

/** Set how many tasks a service keeps. Where the service scales by itself, its limits move along, or it would be scaled back at once. */
export async function setEcsCount(credentialId: string | null, target: AwsTarget, instances: number): Promise<{ field: string; previous: number | null; scaling?: { previous: Scaling; now: Scaling }; unchanged?: true }> {
  const place = placeOf(credentialId, target);
  const service = await ecsService(place, target);
  forgetReads(scalingKey(place, service));
  const limits = await scalingOf(place, service).catch(() => null);
  const previous = service.desiredCount ?? null;
  const outside = limits && ((limits.min ?? 0) > instances || (limits.max ?? instances) < instances);
  const now: Scaling | null = limits && outside ? { min: Math.min(limits.min ?? instances, instances), max: Math.max(limits.max ?? instances, instances) } : null;
  if (previous === instances && !now) return { field: 'desiredCount', previous, unchanged: true };
  if (now) await awsJson(place, 'scaling', 'RegisterScalableTarget', { ServiceNamespace: 'ecs', ResourceId: scalingId(service), ScalableDimension: 'ecs:service:DesiredCount', MinCapacity: now.min, MaxCapacity: now.max });
  await awsJson(place, 'ecs', 'UpdateService', { cluster: clusterOf(target), service: target.name, desiredCount: instances });
  forgetReads(scalingKey(place, service));
  return { field: 'desiredCount', previous, ...(limits && now ? { scaling: { previous: limits, now } } : {}) };
}

export interface EcsRelease {
  taskDefinition: string;
  previous: string | null;
}

async function register(place: AwsPlace, definition: EcsTaskDefinition, tags: { key?: string; value?: string }[]): Promise<string> {
  const { taskDefinition: made } = await awsJson<{ taskDefinition?: EcsTaskDefinition }>(place, 'ecs', 'RegisterTaskDefinition', registrable(definition, tags));
  if (!made?.taskDefinitionArn) throw new Error('AWS did not register the new task definition.');
  forgetReads(`aws:taskdef:${place.credentialId}:${place.region}:${made.family}`);
  return made.taskDefinitionArn;
}

/** A new revision of a task that no service runs: whatever starts the family without naming a revision takes it next time. */
export async function registerTask(credentialId: string | null, target: AwsTarget, change: (definition: EcsTaskDefinition) => EcsTaskDefinition): Promise<string> {
  const place = placeOf(credentialId, target);
  const { definition, tags } = await taskDefinition(place, target.name);
  return register(place, change(definition), tags);
}

/** Register a new revision of the service's task definition and let the service roll to it. */
export async function releaseEcs(credentialId: string | null, target: AwsTarget, change: (definition: EcsTaskDefinition, service: EcsService) => EcsTaskDefinition | null, from?: string): Promise<EcsRelease> {
  const place = placeOf(credentialId, target);
  const service = await ecsService(place, target);
  const base = from ?? service.taskDefinition;
  if (!base) throw new Error('The ECS service has no task definition to start from.');
  const { definition, tags } = await taskDefinition(place, base);
  const next = change(definition, service);
  if (!next) return { taskDefinition: base, previous: service.taskDefinition ?? null };
  const arn = await register(place, next, tags);
  await awsJson(place, 'ecs', 'UpdateService', { cluster: clusterOf(target), service: target.name, taskDefinition: arn });
  return { taskDefinition: arn, previous: service.taskDefinition ?? null };
}

export async function setEcsSize(credentialId: string | null, target: AwsTarget, shape: { cpu: string; memory: string }): Promise<{ field: string; previous: Record<string, string>; now: Record<string, string>; revision: string; unchanged?: true }> {
  const cores = cpuCores(shape.cpu);
  const memory = memoryBytes(shape.memory);
  if (cores === null || memory === null) throw new Error('The size is not one ECS understands.');
  const sizes: Record<string, string>[] = [];
  let same = false;
  const text = (definition: EcsTaskDefinition): Record<string, string> => {
    const limits = ecsLimits(definition);
    return { cpu: limits.cores === null ? '—' : `${Math.round(limits.cores * 1024)}`, memory: limits.memory === null ? '—' : `${Math.round(limits.memory / 1024 ** 2)}` };
  };
  const release = await releaseEcs(credentialId, target, (definition, service) => {
    const next = resizedDefinition(definition, { cores, memory }, onFargate(definition, service));
    sizes.push(text(definition), text(next));
    same = isDeepStrictEqual(next, registrable(definition));
    return same ? null : next;
  });
  return { field: 'taskDefinition', previous: sizes[0], now: sizes[1], revision: arnName(release.taskDefinition), ...(same ? { unchanged: true as const } : {}) };
}

/** A service goes to a revision that is registered already: forwards, or back. */
export async function runEcsRevision(credentialId: string | null, target: AwsTarget, revision: string): Promise<EcsRelease> {
  const place = placeOf(credentialId, target);
  const service = await ecsService(place, target);
  const { definition } = await taskDefinition(place, revision);
  if (definition.status === 'INACTIVE') throw new Error(`The task definition ${revision} was deregistered; deploy it as a new revision instead.`);
  const arn = definition.taskDefinitionArn ?? revision;
  await awsJson(place, 'ecs', 'UpdateService', { cluster: clusterOf(target), service: target.name, taskDefinition: arn });
  return { taskDefinition: arn, previous: service.taskDefinition ?? null };
}

/** Replace every task with a new one of the same revision, a few at a time. */
export async function restartEcs(credentialId: string | null, target: AwsTarget): Promise<{ deployment: string | null }> {
  const found = await awsJson<{ service?: EcsService }>(placeOf(credentialId, target), 'ecs', 'UpdateService', { cluster: clusterOf(target), service: target.name, forceNewDeployment: true });
  return { deployment: found.service?.deployments?.find((item) => item.status === 'PRIMARY')?.id ?? null };
}

/** The revisions of a task definition family, newest first. */
export async function taskDefinitions(place: AwsPlace, family: string, most: number): Promise<TaskDefinitionReading[]> {
  const found = await awsJson<{ taskDefinitionArns?: string[] }>(place, 'ecs', 'ListTaskDefinitions', { familyPrefix: family, sort: 'DESC', maxResults: Math.min(100, most) });
  return Promise.all((found.taskDefinitionArns ?? []).slice(0, most).map((arn) => taskDefinition(place, arn)));
}

export function withImage(definition: EcsTaskDefinition, container: string | undefined, image: string): EcsTaskDefinition {
  const next = registrable(definition);
  const chosen = (next.containerDefinitions ?? []).find((item: EcsContainerDefinition) => item.name === container) ?? next.containerDefinitions?.[0];
  if (!chosen) throw new Error('The task definition has no container.');
  chosen.image = image;
  return next;
}
