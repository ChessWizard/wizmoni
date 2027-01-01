import type { ManagedRedis, ProviderRedisMetrics } from '../redis/managed';
import { NO_REDIS_METRICS } from '../redis/managed';

export interface AzureCache {
  name?: string;
  properties?: {
    provisioningState?: string;
    redisVersion?: string;
    hostName?: string;
    port?: number;
    sslPort?: number;
    enableNonSslPort?: boolean;
    minimumTlsVersion?: string;
    publicNetworkAccess?: string;
    shardCount?: number;
    replicasPerMaster?: number;
    replicasPerPrimary?: number;
    disableAccessKeyAuthentication?: boolean;
    sku?: { name?: string; family?: string; capacity?: number };
    redisConfiguration?: Record<string, string | undefined>;
  };
}

export interface ManagedCache {
  name?: string;
  sku?: { name?: string; capacity?: number };
  properties?: { hostName?: string; provisioningState?: string; resourceState?: string; redisVersion?: string; highAvailability?: string; redundancyMode?: string; minimumTlsVersion?: string };
}

export interface ManagedCacheDatabase {
  name?: string;
  properties?: { port?: number; clientProtocol?: string; evictionPolicy?: string; clusteringPolicy?: string; redisVersion?: string; accessKeysAuthentication?: string; persistence?: { aofEnabled?: boolean; rdbEnabled?: boolean } };
}

/** Sizes of the classic cache by family and number, in GB. */
const CACHE_GB: Record<string, readonly number[]> = { C: [0.25, 1, 2.5, 6, 13, 26, 53], P: [0, 6, 13, 26, 53, 120] };

const stateOf = (state: string | undefined): string | null => (!state ? null : state === 'Succeeded' || state === 'Running' ? 'READY' : state.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase());

/** `NoEviction` and `VolatileLRU` are `noeviction` and `volatile-lru` everywhere else. */
export function evictionName(policy: string | undefined): string | null {
  if (!policy) return null;
  const plain = policy.toLowerCase().replace(/-/g, '');
  if (plain === 'noeviction') return 'noeviction';
  return plain.replace(/^(allkeys|volatile)/, '$1-');
}

export function cacheFromAzure(cache: AzureCache): ManagedRedis {
  const properties = cache.properties ?? {};
  const { sku, redisConfiguration: settings = {} } = properties;
  const saved = [settings['rdb-backup-enabled'] === 'true' ? 'RDB' : '', settings['aof-backup-enabled'] === 'true' ? 'AOF' : ''].filter(Boolean).join(' + ');
  const secureOnly = properties.enableNonSslPort !== true;
  const replicas = sku?.name === 'Basic' ? 0 : (properties.replicasPerPrimary ?? properties.replicasPerMaster ?? 1);
  const gigabytes = CACHE_GB[sku?.family ?? '']?.[sku?.capacity ?? -1];
  return {
    provider: 'azure_redis',
    name: cache.name ?? '',
    state: stateOf(properties.provisioningState),
    statusMessage: null,
    tier: sku?.name === 'Basic' ? 'BASIC' : sku?.name ? `${sku.name} ${sku.family ?? ''}${sku.capacity ?? ''}` : null,
    memorySizeGb: gigabytes ? gigabytes * Math.max(1, properties.shardCount ?? 1) : null,
    version: properties.redisVersion ?? null,
    host: properties.hostName ?? null,
    port: (secureOnly ? properties.sslPort : properties.port) ?? (secureOnly ? 6380 : 6379),
    replicaCount: replicas,
    readReplicas: false,
    authEnabled: settings.authnotrequired === undefined ? true : settings.authnotrequired.toLowerCase() !== 'true',
    transitEncryption: secureOnly,
    persistenceMode: saved || 'DISABLED',
    policy: settings['maxmemory-policy'] ?? null,
    maintenance: null,
    window: null,
    failover: sku?.name === undefined ? null : sku.name !== 'Basic',
  };
}

export function cacheFromManaged(cache: ManagedCache, database: ManagedCacheDatabase | null): ManagedRedis {
  const properties = cache.properties ?? {};
  const own = database?.properties ?? {};
  const saved = [own.persistence?.rdbEnabled ? 'RDB' : '', own.persistence?.aofEnabled ? 'AOF' : ''].filter(Boolean).join(' + ');
  const available = properties.highAvailability === undefined ? null : properties.highAvailability === 'Enabled';
  return {
    provider: 'azure_redis',
    name: cache.name ?? '',
    state: stateOf(properties.resourceState ?? properties.provisioningState),
    statusMessage: null,
    tier: cache.sku?.name ?? null,
    memorySizeGb: null,
    version: own.redisVersion ?? properties.redisVersion ?? null,
    host: properties.hostName ?? null,
    port: own.port ?? 10000,
    replicaCount: available === null ? null : available ? 1 : 0,
    readReplicas: false,
    authEnabled: true,
    transitEncryption: own.clientProtocol === undefined ? null : own.clientProtocol === 'Encrypted',
    persistenceMode: saved || 'DISABLED',
    policy: evictionName(own.evictionPolicy),
    maintenance: null,
    window: null,
    failover: available,
  };
}

/** What Azure counts for a cache, by the names both of its Redis services use. */
export const AZURE_CACHE_METRICS = {
  memoryUsed: { name: 'usedmemory', stat: 'maximum' },
  memoryPct: { name: 'usedmemorypercentage', stat: 'maximum' },
  clients: { name: 'connectedclients', stat: 'maximum' },
  hits: { name: 'cachehits', stat: 'total' },
  misses: { name: 'cachemisses', stat: 'total' },
  evicted: { name: 'evictedkeys', stat: 'total' },
  expired: { name: 'expiredkeys', stat: 'total' },
  commands: { name: 'totalcommandsprocessed', stat: 'total' },
  load: { name: 'serverLoad', stat: 'maximum' },
  keys: { name: 'totalkeys', stat: 'maximum' },
} as const;
export type AzureCacheMetric = keyof typeof AZURE_CACHE_METRICS;

export function azureCacheMetrics(at: number, found: Partial<Record<AzureCacheMetric, number | null>>): ProviderRedisMetrics {
  const rate = (name: AzureCacheMetric): number | null => (typeof found[name] === 'number' ? found[name] / 60 : null);
  const used = found.memoryUsed ?? null;
  return {
    ...NO_REDIS_METRICS,
    at,
    memoryUsed: used,
    maxmemory: used !== null && found.memoryPct ? used / (found.memoryPct / 100) : null,
    clients: found.clients ?? null,
    opsRate: rate('commands'),
    hitsRate: rate('hits'),
    missesRate: rate('misses'),
    evictedRate: rate('evicted'),
    expiredRate: rate('expired'),
    cpuPct: found.load ?? null,
    keys: found.keys ?? null,
  };
}
