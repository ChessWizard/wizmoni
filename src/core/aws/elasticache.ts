import type { ManagedRedis, ProviderRedisMetrics } from '../redis/managed';
import { NO_REDIS_METRICS } from '../redis/managed';
import type { XmlElement, XmlValue } from './xml';
import { xmlList, xmlNumber, xmlText, xmlTexts } from './xml';

export type CacheKind = 'group' | 'cluster' | 'serverless';

/** `available` is READY; the other words of ElastiCache are kept, in the capitals every provider's state is shown in. */
export function cacheState(status: string): string | null {
  if (!status) return null;
  if (status === 'available') return 'READY';
  if (status === 'modifying' || status === 'snapshotting') return 'UPDATING';
  return status.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

const switched = (value: XmlValue | undefined, name: string): boolean | null => {
  const text = xmlText(value, name);
  return text ? text === 'true' || text === 'enabled' : null;
};

interface Extra {
  version?: string | null;
  policy?: string | null;
  window?: string | null;
}

export interface CacheNodes {
  primaries: string[];
  replicas: string[];
}

/** Who leads and who follows; where a group does not say, every member may lead. */
export function cacheNodes(group: XmlElement): CacheNodes {
  const members = xmlList(group, 'NodeGroups').flatMap((shard) => xmlList(shard, 'NodeGroupMembers')).map((member) => ({ id: xmlText(member, 'CacheClusterId'), role: xmlText(member, 'CurrentRole') }));
  if (members.every((member) => !member.role)) return { primaries: members.map((member) => member.id), replicas: [] };
  return { primaries: members.filter((member) => member.role === 'primary').map((member) => member.id), replicas: members.filter((member) => member.role !== 'primary').map((member) => member.id) };
}

export function cacheFromGroup(group: XmlElement, extra: Extra = {}): ManagedRedis {
  const shards = xmlList(group, 'NodeGroups');
  const endpoint = xmlText(group, 'ConfigurationEndpoint', 'Address') ? group.ConfigurationEndpoint : shards[0]?.PrimaryEndpoint;
  const members = xmlTexts(group, 'MemberClusters').length || shards.reduce((total, shard) => total + xmlList(shard, 'NodeGroupMembers').length, 0);
  return {
    provider: 'aws_elasticache',
    name: xmlText(group, 'ReplicationGroupId'),
    state: cacheState(xmlText(group, 'Status')),
    statusMessage: null,
    tier: xmlText(group, 'CacheNodeType') || null,
    memorySizeGb: null,
    version: extra.version ?? null,
    host: xmlText(endpoint, 'Address') || null,
    port: xmlNumber(endpoint, 'Port'),
    replicaCount: Math.max(0, members - Math.max(1, shards.length)),
    readReplicas: Boolean(xmlText(shards[0], 'ReaderEndpoint', 'Address')) && members > shards.length,
    authEnabled: switched(group, 'AuthTokenEnabled') === true || xmlTexts(group, 'UserGroupIds').length > 0,
    transitEncryption: switched(group, 'TransitEncryptionEnabled'),
    persistenceMode: (xmlNumber(group, 'SnapshotRetentionLimit') ?? 0) > 0 ? `SNAPSHOTS (${xmlNumber(group, 'SnapshotRetentionLimit')})` : 'DISABLED',
    policy: extra.policy ?? null,
    maintenance: null,
    window: extra.window ?? null,
    failover: xmlText(group, 'AutomaticFailover') ? xmlText(group, 'AutomaticFailover').startsWith('enabl') : null,
  };
}

export function cacheFromCluster(cluster: XmlElement, policy: string | null = null): ManagedRedis {
  const [node] = xmlList(cluster, 'CacheNodes');
  const kept = xmlNumber(cluster, 'SnapshotRetentionLimit') ?? 0;
  return {
    provider: 'aws_elasticache',
    name: xmlText(cluster, 'CacheClusterId'),
    state: cacheState(xmlText(cluster, 'CacheClusterStatus')),
    statusMessage: null,
    tier: xmlText(cluster, 'CacheNodeType') || null,
    memorySizeGb: null,
    version: xmlText(cluster, 'EngineVersion') || null,
    host: xmlText(node, 'Endpoint', 'Address') || null,
    port: xmlNumber(node, 'Endpoint', 'Port'),
    replicaCount: 0,
    readReplicas: false,
    authEnabled: switched(cluster, 'AuthTokenEnabled'),
    transitEncryption: switched(cluster, 'TransitEncryptionEnabled'),
    persistenceMode: kept > 0 ? `SNAPSHOTS (${kept})` : 'DISABLED',
    policy,
    maintenance: null,
    window: xmlText(cluster, 'PreferredMaintenanceWindow') || null,
    failover: false,
  };
}

export function cacheFromServerless(cache: XmlElement): ManagedRedis {
  const kept = xmlNumber(cache, 'SnapshotRetentionLimit') ?? 0;
  return {
    provider: 'aws_elasticache',
    name: xmlText(cache, 'ServerlessCacheName'),
    state: cacheState(xmlText(cache, 'Status')),
    statusMessage: null,
    tier: 'SERVERLESS',
    memorySizeGb: xmlNumber(cache, 'CacheUsageLimits', 'DataStorage', 'Maximum'),
    version: xmlText(cache, 'FullEngineVersion') || xmlText(cache, 'MajorEngineVersion') || null,
    host: xmlText(cache, 'Endpoint', 'Address') || null,
    port: xmlNumber(cache, 'Endpoint', 'Port'),
    replicaCount: null,
    readReplicas: Boolean(xmlText(cache, 'ReaderEndpoint', 'Address')),
    authEnabled: Boolean(xmlText(cache, 'UserGroupId')),
    transitEncryption: true,
    persistenceMode: kept > 0 ? `SNAPSHOTS (${kept})` : 'DISABLED',
    policy: null,
    maintenance: null,
    window: null,
    failover: true,
  };
}

/** What CloudWatch counts for each node, and how a minute of it is summed up. */
export const CACHE_METRICS = {
  memoryUsed: { name: 'BytesUsedForCache', stat: 'Average' },
  memoryPct: { name: 'DatabaseMemoryUsagePercentage', stat: 'Average' },
  clients: { name: 'CurrConnections', stat: 'Average' },
  hits: { name: 'CacheHits', stat: 'Sum' },
  misses: { name: 'CacheMisses', stat: 'Sum' },
  evicted: { name: 'Evictions', stat: 'Sum' },
  expired: { name: 'Reclaimed', stat: 'Sum' },
  cpu: { name: 'EngineCPUUtilization', stat: 'Average' },
  keys: { name: 'CurrItems', stat: 'Average' },
  keysWithTtl: { name: 'CurrVolatileItems', stat: 'Average' },
  reads: { name: 'GetTypeCmds', stat: 'Sum' },
  writes: { name: 'SetTypeCmds', stat: 'Sum' },
} as const;
export type CacheMetric = keyof typeof CACHE_METRICS;

export const SERVERLESS_METRICS = {
  memoryUsed: { name: 'BytesUsedForCache', stat: 'Average' },
  clients: { name: 'CurrConnections', stat: 'Average' },
  hits: { name: 'CacheHits', stat: 'Sum' },
  misses: { name: 'CacheMisses', stat: 'Sum' },
  evicted: { name: 'Evictions', stat: 'Sum' },
  rejected: { name: 'ThrottledCmds', stat: 'Sum' },
  keys: { name: 'CurrItems', stat: 'Average' },
  keysWithTtl: { name: 'CurrVolatileItems', stat: 'Average' },
  total: { name: 'TotalCmdsCount', stat: 'Sum' },
} as const;

type Reading = Partial<Record<CacheMetric | 'rejected' | 'total', number | null>>;

function sum(nodes: readonly Reading[], name: keyof Reading): number | null {
  const known = nodes.map((node) => node[name]).filter((value): value is number => typeof value === 'number');
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

const perSecond = (value: number | null): number | null => (value === null ? null : value / 60);

/** What the leading nodes counted in the newest minute, added up over the shards; the processor is that of the busiest one. */
export function cacheMetrics(at: number, nodes: readonly Reading[], lagSec: number | null): ProviderRedisMetrics {
  const limits = nodes.map((node) => (node.memoryUsed && node.memoryPct ? node.memoryUsed / (node.memoryPct / 100) : null));
  const reads = perSecond(sum(nodes, 'reads'));
  const writes = perSecond(sum(nodes, 'writes'));
  const counted = [reads, writes].filter((value): value is number => value !== null);
  const busiest = nodes.map((node) => node.cpu).filter((value): value is number => typeof value === 'number');
  return {
    ...NO_REDIS_METRICS,
    at,
    memoryUsed: sum(nodes, 'memoryUsed'),
    maxmemory: limits.length && limits.every((value) => value !== null) ? limits.reduce<number>((total, value) => total + (value ?? 0), 0) : null,
    clients: sum(nodes, 'clients'),
    opsRate: perSecond(sum(nodes, 'total')) ?? (counted.length ? counted.reduce((total, value) => total + value, 0) : null),
    hitsRate: perSecond(sum(nodes, 'hits')),
    missesRate: perSecond(sum(nodes, 'misses')),
    evictedRate: perSecond(sum(nodes, 'evicted')),
    expiredRate: perSecond(sum(nodes, 'expired')),
    rejectedRate: perSecond(sum(nodes, 'rejected')),
    cpuPct: busiest.length ? Math.max(...busiest) : null,
    keys: sum(nodes, 'keys'),
    keysWithTtl: sum(nodes, 'keysWithTtl'),
    replicaLagSec: lagSec,
    commands: [
      ['read', reads],
      ['write', writes],
    ].flatMap(([name, rate]) => (typeof rate === 'number' ? [{ name: String(name), rate, usecPerCall: null }] : [])),
  };
}

export function policyIn(parameters: readonly XmlElement[]): string | null {
  return xmlText(parameters.find((item) => xmlText(item, 'ParameterName') === 'maxmemory-policy'), 'ParameterValue') || null;
}

export const speaksRedis = (engine: string): boolean => engine === 'redis' || engine === 'valkey';
