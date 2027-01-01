import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { sameShape } from '@/core/workers/quantity';
import { gcpFetch } from './auth';
import { cloudRunMetrics } from './monitoring';

/** Cloud Run Admin API v2: read a service or a worker pool, and set how many instances it runs. */
const BASE = 'https://run.googleapis.com/v2';

interface RunService {
  name: string;
  uri?: string;
  latestReadyRevision?: string;
  scaling?: { minInstanceCount?: number; maxInstanceCount?: number; scalingMode?: string; manualInstanceCount?: number };
  template?: {
    scaling?: { minInstanceCount?: number; maxInstanceCount?: number };
    maxInstanceRequestConcurrency?: number;
    containers?: RunContainer[];
  };
  terminalCondition?: { state?: string };
}

interface RunContainer {
  name?: string;
  image?: string;
  resources?: { cpuIdle?: boolean; limits?: Record<string, string> };
  [field: string]: unknown;
}

interface RunWorkerPool {
  name: string;
  latestReadyRevision?: string;
  scaling?: { manualInstanceCount?: number };
  template?: { containers?: RunContainer[] };
  terminalCondition?: { state?: string };
}

export interface CloudRunTarget {
  project: string;
  region: string;
  name: string;
}

function servicePath(target: CloudRunTarget): string {
  return `${BASE}/projects/${target.project}/locations/${target.region}/services/${target.name}`;
}

function poolPath(target: CloudRunTarget): string {
  return `${BASE}/projects/${target.project}/locations/${target.region}/workerPools/${target.name}`;
}

export async function cloudRunServiceInfo(credentialId: string | null, target: CloudRunTarget): Promise<PlatformInfo> {
  const service = await gcpFetch<RunService>(credentialId, servicePath(target), { quotaProject: target.project });
  const metrics = await cloudRunMetrics(credentialId, target, 'service').catch(() => null);
  const template = service.template?.scaling ?? {};
  const level = service.scaling ?? {};
  const container = service.template?.containers?.[0]?.resources;
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: metrics?.instances ?? null,
    minInstances: level.minInstanceCount ?? template.minInstanceCount ?? 0,
    maxInstances: level.maxInstanceCount ?? template.maxInstanceCount ?? null,
    manualInstances: level.manualInstanceCount ?? null,
    scalingMode: level.scalingMode ?? 'AUTOMATIC',
    cpuThrottled: container?.cpuIdle ?? null,
    cpuLimit: container?.limits?.cpu ?? null,
    memoryLimit: container?.limits?.memory ?? null,
    cpuUtilization: metrics?.cpu ?? null,
    memoryUtilization: metrics?.memory ?? null,
    ready: service.terminalCondition?.state ? service.terminalCondition.state === 'CONDITION_SUCCEEDED' : null,
    revision: service.latestReadyRevision?.split('/').pop() ?? null,
    image: service.template?.containers?.[0]?.image ?? null,
    concurrencyLimit: service.template?.maxInstanceRequestConcurrency ?? null,
    url: service.uri ?? null,
  };
}

export async function cloudRunPoolInfo(credentialId: string | null, target: CloudRunTarget): Promise<PlatformInfo> {
  const pool = await gcpFetch<RunWorkerPool>(credentialId, poolPath(target), { quotaProject: target.project });
  const metrics = await cloudRunMetrics(credentialId, target, 'workerPool').catch(() => null);
  const manual = pool.scaling?.manualInstanceCount ?? null;
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: metrics?.instances ?? manual,
    manualInstances: manual,
    scalingMode: 'MANUAL',
    cpuUtilization: metrics?.cpu ?? null,
    memoryUtilization: metrics?.memory ?? null,
    ready: pool.terminalCondition?.state ? pool.terminalCondition.state === 'CONDITION_SUCCEEDED' : null,
    revision: pool.latestReadyRevision?.split('/').pop() ?? null,
    image: pool.template?.containers?.[0]?.image ?? null,
    cpuLimit: pool.template?.containers?.[0]?.resources?.limits?.cpu ?? null,
    memoryLimit: pool.template?.containers?.[0]?.resources?.limits?.memory ?? null,
  };
}

/**
 * Set the instance count. A worker pool takes it as its manual count. A service in manual
 * scaling mode the same; otherwise the service-level minimum is raised or lowered, which
 * keeps that many instances warm without creating a revision.
 */
export async function setCloudRunInstances(
  credentialId: string | null,
  target: CloudRunTarget,
  kind: 'service' | 'workerPool',
  instances: number,
): Promise<{ field: string; previous: number | null; unchanged?: true }> {
  if (kind === 'workerPool') {
    const pool = await gcpFetch<RunWorkerPool>(credentialId, poolPath(target), { quotaProject: target.project });
    if (pool.scaling?.manualInstanceCount === instances) return { field: 'scaling.manualInstanceCount', previous: instances, unchanged: true };
    await gcpFetch(credentialId, `${poolPath(target)}?updateMask=scaling.manualInstanceCount`, {
      method: 'PATCH',
      body: { scaling: { manualInstanceCount: instances } },
      quotaProject: target.project,
    });
    return { field: 'scaling.manualInstanceCount', previous: pool.scaling?.manualInstanceCount ?? null };
  }
  const service = await gcpFetch<RunService>(credentialId, servicePath(target), { quotaProject: target.project });
  const manual = service.scaling?.scalingMode === 'MANUAL';
  const field = manual ? 'manualInstanceCount' : 'minInstanceCount';
  const previous = manual ? service.scaling?.manualInstanceCount : service.scaling?.minInstanceCount;
  if (previous === instances) return { field: `scaling.${field}`, previous, unchanged: true };
  await gcpFetch(credentialId, `${servicePath(target)}?updateMask=scaling.${field}`, {
    method: 'PATCH',
    body: { scaling: { [field]: instances } },
    quotaProject: target.project,
  });
  return { field: `scaling.${field}`, previous: previous ?? null };
}

/**
 * Set the first container's CPU and memory limits. The whole container list is sent back as it
 * was read, with only the limits changed, because the API replaces the list it is given. This
 * creates a new revision; traffic moves to it as Cloud Run normally does.
 */
export async function setCloudRunResources(
  credentialId: string | null,
  target: CloudRunTarget,
  kind: 'service' | 'workerPool',
  shape: { cpu: string; memory: string },
): Promise<{ field: string; previous: Record<string, string>; unchanged?: true }> {
  const path = kind === 'service' ? servicePath(target) : poolPath(target);
  const current = await gcpFetch<RunService | RunWorkerPool>(credentialId, path, { quotaProject: target.project });
  const containers = [...(current.template?.containers ?? [])];
  if (!containers.length) throw new Error('The Cloud Run resource has no container to resize.');
  const previous = containers[0].resources?.limits ?? {};
  if (sameShape(previous, shape)) return { field: 'template.containers[0].resources.limits', previous, unchanged: true };
  containers[0] = { ...containers[0], resources: { ...containers[0].resources, limits: { ...previous, cpu: shape.cpu, memory: shape.memory } } };
  await gcpFetch(credentialId, `${path}?updateMask=template.containers`, {
    method: 'PATCH',
    body: { template: { containers } },
    quotaProject: target.project,
  });
  return { field: 'template.containers[0].resources.limits', previous };
}

export type CloudRunKind = 'service' | 'workerPool';

/** The service or worker pool as the API describes it. */
export function cloudRunResource(credentialId: string | null, target: CloudRunTarget, kind: CloudRunKind): Promise<Record<string, unknown>> {
  return gcpFetch<Record<string, unknown>>(credentialId, kind === 'service' ? servicePath(target) : poolPath(target), { quotaProject: target.project });
}

export interface RunRevision {
  name: string;
  uid?: string;
  createTime?: string;
  generation?: string;
  launchStage?: string;
  scaling?: { minInstanceCount?: number; maxInstanceCount?: number };
  maxInstanceRequestConcurrency?: number;
  containers?: RunContainer[];
  conditions?: { type?: string; state?: string; reason?: string; message?: string }[];
  serviceAccount?: string;
  [field: string]: unknown;
}

/** Every revision of a service or worker pool, newest first. */
export async function cloudRunRevisions(credentialId: string | null, target: CloudRunTarget, kind: CloudRunKind): Promise<RunRevision[]> {
  const parent = kind === 'service' ? servicePath(target) : poolPath(target);
  const revisions: RunRevision[] = [];
  let pageToken = '';
  do {
    const page = await gcpFetch<{ revisions?: RunRevision[]; nextPageToken?: string }>(credentialId, `${parent}/revisions?pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { quotaProject: target.project });
    revisions.push(...(page.revisions ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken && revisions.length < 500);
  return revisions.sort((a, b) => (b.createTime ?? '').localeCompare(a.createTime ?? ''));
}

export interface TrafficTarget {
  type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST' | 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION';
  revision?: string;
  percent: number;
  tag?: string;
}

/**
 * Split a service's requests, or a worker pool's instances, between revisions. With
 * `validateOnly` Cloud Run checks the change and makes none, which is how a dry run is done.
 */
export async function setCloudRunSplit(
  credentialId: string | null,
  target: CloudRunTarget,
  kind: CloudRunKind,
  split: TrafficTarget[],
  validateOnly: boolean,
): Promise<{ field: string; previous: unknown; operation: string | null }> {
  const path = kind === 'service' ? servicePath(target) : poolPath(target);
  const field = kind === 'service' ? 'traffic' : 'instanceSplits';
  const current = await gcpFetch<Record<string, unknown>>(credentialId, path, { quotaProject: target.project });
  const operation = await gcpFetch<{ name?: string }>(credentialId, `${path}?updateMask=${field}${validateOnly ? '&validateOnly=true' : ''}`, {
    method: 'PATCH',
    body: { [field]: split },
    quotaProject: target.project,
  });
  return { field, previous: current[field] ?? null, operation: operation.name ?? null };
}

export function cloudRunPath(target: CloudRunTarget, kind: CloudRunKind): string {
  return kind === 'service' ? servicePath(target) : poolPath(target);
}

export function cloudRunRevision(credentialId: string | null, target: CloudRunTarget, kind: CloudRunKind, revision: string): Promise<RunRevision> {
  return gcpFetch<RunRevision>(credentialId, `${cloudRunPath(target, kind)}/revisions/${encodeURIComponent(revision)}`, { quotaProject: target.project });
}

export async function patchCloudRun(
  credentialId: string | null,
  target: CloudRunTarget,
  kind: CloudRunKind,
  fields: string[],
  body: Record<string, unknown>,
  validateOnly: boolean,
): Promise<string | null> {
  const operation = await gcpFetch<{ name?: string }>(credentialId, `${cloudRunPath(target, kind)}?updateMask=${fields.join(',')}${validateOnly ? '&validateOnly=true' : ''}`, {
    method: 'PATCH',
    body,
    quotaProject: target.project,
    timeoutMs: 60_000,
  });
  return operation.name ?? null;
}

export async function deleteCloudRunRevision(credentialId: string | null, target: CloudRunTarget, kind: CloudRunKind, revision: string, etag: string | undefined, validateOnly: boolean): Promise<string | null> {
  const query = [validateOnly ? 'validateOnly=true' : '', etag ? `etag=${encodeURIComponent(etag)}` : ''].filter(Boolean).join('&');
  const operation = await gcpFetch<{ name?: string }>(credentialId, `${cloudRunPath(target, kind)}/revisions/${encodeURIComponent(revision)}${query ? `?${query}` : ''}`, {
    method: 'DELETE',
    quotaProject: target.project,
  });
  return operation.name ?? null;
}
