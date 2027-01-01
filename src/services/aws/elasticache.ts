import type { CacheKind, CacheNodes } from '@/core/aws/elasticache';
import { CACHE_METRICS, cacheFromCluster, cacheFromGroup, cacheFromServerless, cacheMetrics, cacheNodes, policyIn, SERVERLESS_METRICS, speaksRedis } from '@/core/aws/elasticache';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlText } from '@/core/aws/xml';
import type { ManagedRedis, ProviderRedisMetrics } from '@/core/redis/managed';
import type { AwsTarget } from '@/core/resources/kinds';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsPages, awsQuery, inRegion } from './client';
import { placeOf } from './ecs';
import type { AwsMetric } from './metrics';
import { AWS_METRICS_TTL_MS, awsLatest } from './metrics';
import { AwsError } from './send';

const INSTANCE_TTL_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;
const SHARDS_MEASURED = 15;
const NAMESPACE = 'AWS/ElastiCache';

export interface CacheReading {
  kind: CacheKind;
  managed: ManagedRedis;
  nodes: CacheNodes;
}

/** Asked for something that is of another sort: ElastiCache answers with an error of its own instead of an empty list. */
async function perhaps<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof AwsError && /NotFound/.test(error.code)) return null;
    throw error;
  }
}

async function policyOf(place: AwsPlace, group: string): Promise<string | null> {
  if (!group) return null;
  return cachedFor(`aws:cache:policy:${place.credentialId}:${place.region}:${group}`, HOUR_MS, async () => {
    const parameters = await awsPages(
      (Marker) => awsQuery(place, 'elasticache', 'DescribeCacheParameters', { CacheParameterGroupName: group, MaxRecords: 100, Marker }),
      (page) => xmlList(page, 'Parameters'),
      (page) => xmlText(page, 'Marker'),
    );
    return policyIn(parameters);
  }).catch(() => null);
}

async function clusterNamed(place: AwsPlace, name: string): Promise<XmlElement | null> {
  const found = await perhaps(awsQuery(place, 'elasticache', 'DescribeCacheClusters', { CacheClusterId: name, ShowCacheNodeInfo: true }));
  return xmlList(found ?? undefined, 'CacheClusters')[0] ?? null;
}

const parameterGroup = (cluster: XmlElement | null): string => xmlText(cluster ?? undefined, 'CacheParameterGroup', 'CacheParameterGroupName');

/** A replication group, a cache of one node or a serverless cache, whichever has the name. */
async function find(place: AwsPlace, name: string): Promise<CacheReading> {
  const group = xmlList((await perhaps(awsQuery(place, 'elasticache', 'DescribeReplicationGroups', { ReplicationGroupId: name }))) ?? undefined, 'ReplicationGroups')[0];
  if (group) {
    const nodes = cacheNodes(group);
    const member = nodes.primaries[0] ? await clusterNamed(place, nodes.primaries[0]).catch(() => null) : null;
    return { kind: 'group', nodes, managed: cacheFromGroup(group, { version: xmlText(member ?? undefined, 'EngineVersion') || null, window: xmlText(member ?? undefined, 'PreferredMaintenanceWindow') || null, policy: await policyOf(place, parameterGroup(member)) }) };
  }
  const cluster = await clusterNamed(place, name);
  if (cluster) {
    if (!speaksRedis(xmlText(cluster, 'Engine'))) throw new Error(`The cache "${name}" runs ${xmlText(cluster, 'Engine')}, not Redis or Valkey.`);
    return { kind: 'cluster', nodes: { primaries: [name], replicas: [] }, managed: cacheFromCluster(cluster, await policyOf(place, parameterGroup(cluster))) };
  }
  const serverless = xmlList((await perhaps(awsQuery(place, 'elasticache', 'DescribeServerlessCaches', { ServerlessCacheName: name }))) ?? undefined, 'ServerlessCaches')[0];
  if (!serverless) throw new Error(`There is no ElastiCache cache "${name}"${inRegion(place)}.`);
  return { kind: 'serverless', nodes: { primaries: [name], replicas: [] }, managed: cacheFromServerless(serverless) };
}

export function elasticacheInstance(credentialId: string | null, target: AwsTarget): Promise<CacheReading> {
  const place = placeOf(credentialId, target);
  return cachedFor(`aws:cache:${credentialId}:${place.region}:${target.name}`, INSTANCE_TTL_MS, () => find(place, target.name));
}

/** In a group with several shards only the metrics tell which member leads. */
function leading(place: AwsPlace, nodes: CacheNodes): Promise<CacheNodes> {
  const all = nodes.primaries;
  if (nodes.replicas.length || all.length < 2) return Promise.resolve(nodes);
  return cachedFor(`aws:cache:leads:${place.credentialId}:${place.region}:${all.join()}`, INSTANCE_TTL_MS, async () => {
    const found = await awsLatest(place, Object.fromEntries(all.map((id) => [id, { namespace: NAMESPACE, name: 'IsMaster', stat: 'Maximum', dims: { CacheClusterId: id } }])));
    const primaries = all.filter((id) => found[id] === 1);
    return primaries.length ? { primaries, replicas: all.filter((id) => found[id] !== 1) } : nodes;
  });
}

export async function elasticacheMetrics(credentialId: string | null, target: AwsTarget): Promise<ProviderRedisMetrics> {
  const place = placeOf(credentialId, target);
  const { kind, nodes } = await elasticacheInstance(credentialId, target);
  return cachedFor(`aws:usage:cache:${credentialId}:${place.region}:${target.name}`, AWS_METRICS_TTL_MS, async () => {
    if (kind === 'serverless') {
      const dims = { clusterId: target.name };
      const metrics = Object.fromEntries(Object.entries(SERVERLESS_METRICS).map(([key, metric]) => [key, { ...metric, namespace: NAMESPACE, dims }]));
      return cacheMetrics(Date.now(), [await awsLatest(place, metrics)], null);
    }
    const { primaries, replicas } = await leading(place, nodes).catch(() => nodes);
    const measured = primaries.slice(0, SHARDS_MEASURED);
    const metrics: Record<string, AwsMetric> = {};
    for (const id of measured) for (const [key, metric] of Object.entries(CACHE_METRICS)) metrics[`${id}|${key}`] = { ...metric, namespace: NAMESPACE, dims: { CacheClusterId: id } };
    for (const id of replicas.slice(0, SHARDS_MEASURED)) metrics[`${id}|lag`] = { namespace: NAMESPACE, name: 'ReplicationLag', stat: 'Maximum', dims: { CacheClusterId: id } };
    const found = await awsLatest(place, metrics);
    const lags = replicas.map((id) => found[`${id}|lag`]).filter((value): value is number => typeof value === 'number');
    return cacheMetrics(Date.now(), measured.map((id) => Object.fromEntries(Object.keys(CACHE_METRICS).map((key) => [key, found[`${id}|${key}`] ?? null]))), lags.length ? Math.max(...lags) : null);
  });
}
