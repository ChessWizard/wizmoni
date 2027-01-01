import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import type { AzureCache, ManagedCache, ManagedCacheDatabase } from '@/core/azure/redis';
import { AZURE_CACHE_METRICS, azureCacheMetrics, cacheFromAzure, cacheFromManaged } from '@/core/azure/redis';
import type { ManagedRedis, ProviderRedisMetrics } from '@/core/redis/managed';
import { cachedFor } from '@/services/platforms/cached';
import { AzureError, azurePages, azureResource } from './client';
import { AZURE_METRICS_TTL_MS, azureLatest } from './metrics';

const INSTANCE_TTL_MS = 5 * 60_000;

export interface AzureCacheReading {
  id: string;
  kind: 'redis' | 'managedRedis';
  managed: ManagedRedis;
}

async function find(credentialId: string | null, target: AzureTarget): Promise<AzureCacheReading> {
  try {
    const cache = await azureResource<AzureCache>(credentialId, 'redis', target, { version: AZURE_API.redis });
    return { id: azureId('redis', target), kind: 'redis', managed: cacheFromAzure(cache) };
  } catch (error) {
    if (!(error instanceof AzureError) || error.status !== 404) throw error;
  }
  const id = azureId('managedRedis', target);
  const cache = await azureResource<ManagedCache>(credentialId, 'managedRedis', target, { version: AZURE_API.managedRedis });
  const databases = await azurePages<ManagedCacheDatabase>(credentialId, `${id}/databases`, { version: AZURE_API.managedRedis }).catch(() => []);
  return { id, kind: 'managedRedis', managed: cacheFromManaged(cache, databases[0] ?? null) };
}

/** An Azure Cache for Redis or an Azure Managed Redis, whichever has the name. */
export function azureRedisInstance(credentialId: string | null, target: AzureTarget): Promise<AzureCacheReading> {
  return cachedFor(`azure:cache:${credentialId}:${target.subscription}:${target.group}:${target.name}`, INSTANCE_TTL_MS, () => find(credentialId, target));
}

export async function azureRedisMetrics(credentialId: string | null, target: AzureTarget): Promise<ProviderRedisMetrics> {
  const { id } = await azureRedisInstance(credentialId, target);
  return cachedFor(`azure:usage:${credentialId}:${id}`, AZURE_METRICS_TTL_MS, async () => azureCacheMetrics(Date.now(), await azureLatest(credentialId, id, AZURE_CACHE_METRICS)));
}
