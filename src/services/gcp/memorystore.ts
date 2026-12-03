import type { ManagedRedis, MemorystoreMetric, ProviderRedisMetrics } from '@/core/redis/managed';
import { MEMORYSTORE_METRICS, memorystoreFrom, providerMetricsFrom } from '@/core/redis/managed';
import type { MonitoringSeriesList } from '@/core/metrics/monitoring-series';
import { gcpFetch } from './auth';
import { query } from './monitoring';

/**
 * Memorystore for Redis through Google's APIs: the instance from the Admin API and its
 * metrics from Cloud Monitoring. Both work from anywhere the credential does, so a
 * Memorystore instance can be watched even where its private address cannot be reached.
 * The credential needs `redis.instances.get` (Memorystore Redis Viewer) and
 * `monitoring.timeSeries.list` (Monitoring Viewer).
 */
export interface MemorystoreTarget {
  project: string;
  region: string;
  instance: string;
}

interface Cached<T> {
  at: number;
  key: string;
  value: T;
}

const store = globalThis as typeof globalThis & { __wizmoniMemorystore?: Map<string, Cached<unknown>> };
const cache: Map<string, Cached<unknown>> = store.__wizmoniMemorystore ?? new Map();
store.__wizmoniMemorystore = cache;

/** The instance changes rarely; its metrics once a minute, which is how often Memorystore writes them. */
const INSTANCE_TTL_MS = 5 * 60_000;
const METRICS_TTL_MS = 55_000;

async function cached<T>(name: string, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(name) as Cached<T> | undefined;
  if (hit && hit.key === key && Date.now() - hit.at < ttl) return hit.value;
  const value = await load();
  cache.set(name, { at: Date.now(), key, value });
  return value;
}

function instancePath(target: MemorystoreTarget): string {
  return `projects/${target.project}/locations/${target.region}/instances/${target.instance}`;
}

/** The instance and, separately, its server CA (public certificates) for a TLS connection. */
export async function memorystoreInstance(credentialId: string | null, target: MemorystoreTarget, cacheKey: string): Promise<{ managed: ManagedRedis; serverCa: string | null }> {
  return cached(`instance:${cacheKey}`, `${credentialId}|${instancePath(target)}`, INSTANCE_TTL_MS, async () => {
    const raw = await gcpFetch<Record<string, unknown>>(credentialId, `https://redis.googleapis.com/v1/${instancePath(target)}`, { quotaProject: target.project });
    const certs = Array.isArray(raw.serverCaCerts) ? (raw.serverCaCerts as { cert?: string }[]).map((cert) => cert.cert).filter(Boolean) : [];
    return { managed: memorystoreFrom(raw), serverCa: certs.length ? certs.join('\n') : null };
  });
}

function filterFor(target: MemorystoreTarget, type: string): string {
  const id = target.instance.replace(/"/g, '');
  return [
    `metric.type="redis.googleapis.com/${type}"`,
    'resource.type="redis_instance"',
    `resource.labels.region="${target.region.replace(/"/g, '')}"`,
    `(resource.labels.instance_id="${id}" OR resource.labels.instance_id=ends_with("/instances/${id}"))`,
    'metric.labels.role="primary"',
  ].join(' AND ');
}

/**
 * The instance's metrics for the newest minute. With INFO available only the system memory
 * ratio is asked for, since INFO has no such figure; without it, everything Memorystore
 * measures that wizmoni shows.
 */
export async function memorystoreMetrics(credentialId: string | null, target: MemorystoreTarget, cacheKey: string, full: boolean): Promise<ProviderRedisMetrics> {
  const names = (full ? Object.keys(MEMORYSTORE_METRICS) : ['systemMemoryRatio']) as MemorystoreMetric[];
  return cached(`metrics:${cacheKey}:${full ? 'full' : 'lean'}`, `${credentialId}|${instancePath(target)}`, METRICS_TTL_MS, async () => {
    const lists: Partial<Record<MemorystoreMetric, MonitoringSeriesList>> = {};
    await Promise.all(
      names.map(async (name) => {
        const metric = MEMORYSTORE_METRICS[name] as { type: string; aligner: string; reducer?: string; groupBy?: string };
        const groupBy = metric.groupBy ? [`metric.labels.${metric.groupBy}`] : [];
        lists[name] = await query<MonitoringSeriesList>(credentialId, target.project, filterFor(target, metric.type), metric.aligner, metric.reducer ?? 'REDUCE_SUM', groupBy).catch(() => ({}));
      }),
    );
    return providerMetricsFrom(Date.now(), lists);
  });
}
