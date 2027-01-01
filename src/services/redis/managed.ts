import type { ManagedRedis, ProviderRedisMetrics } from '@/core/redis/managed';
import type { RedisConfig } from '@/core/resources/kinds';
import { assertNever, AWS_TARGET_DEFAULT, AZURE_TARGET_DEFAULT } from '@/core/resources/kinds';
import { elasticacheInstance, elasticacheMetrics } from '@/services/aws/elasticache';
import { azureRedisInstance, azureRedisMetrics } from '@/services/azure/redis';
import { memorystoreInstance, memorystoreMetrics } from '@/services/gcp/memorystore';

type Managed = Pick<RedisConfig, 'platform' | 'memorystore' | 'aws' | 'azure'>;

const NOT_MANAGED = 'This Redis is not one a cloud manages.';

/** What the cloud says about a Redis it manages. `serverCa` is given where the cloud signs the server's certificate with one of its own. */
export async function managedRedisInstance(config: Managed, credentialId: string | null, cacheKey: string): Promise<{ managed: ManagedRedis; serverCa: string | null }> {
  switch (config.platform) {
    case 'gcp_memorystore':
      return memorystoreInstance(credentialId, config.memorystore, cacheKey);
    case 'aws_elasticache':
      return { managed: (await elasticacheInstance(credentialId, { ...AWS_TARGET_DEFAULT, ...config.aws })).managed, serverCa: null };
    case 'azure_redis':
      return { managed: (await azureRedisInstance(credentialId, { ...AZURE_TARGET_DEFAULT, ...config.azure })).managed, serverCa: null };
    case 'self_managed':
      throw new Error(NOT_MANAGED);
    default:
      return assertNever(config.platform);
  }
}

/** The cloud's own measurements. With `full` false, only what INFO does not tell is asked for where the cloud can be asked for less. */
export async function managedRedisMetrics(config: Managed, credentialId: string | null, cacheKey: string, full: boolean): Promise<ProviderRedisMetrics> {
  switch (config.platform) {
    case 'gcp_memorystore':
      return memorystoreMetrics(credentialId, config.memorystore, cacheKey, full);
    case 'aws_elasticache':
      return elasticacheMetrics(credentialId, { ...AWS_TARGET_DEFAULT, ...config.aws });
    case 'azure_redis':
      return azureRedisMetrics(credentialId, { ...AZURE_TARGET_DEFAULT, ...config.azure });
    case 'self_managed':
      throw new Error(NOT_MANAGED);
    default:
      return assertNever(config.platform);
  }
}
