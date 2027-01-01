import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import type { FirewallRule, FlexibleServer, FlexibleUsage } from '@/core/azure/postgres';
import { flexibleDatabase, flexibleInstance } from '@/core/azure/postgres';
import { databasePlatform } from '@/core/postgres/managed';
import type { PlatformInfo } from '@/core/workers/derive';
import { cachedFor } from '@/services/platforms/cached';
import { azureCall, azurePages, azureResource } from './client';
import { AZURE_METRICS_TTL_MS, azureLatest } from './metrics';
import { vmSize } from './vm';

const version = AZURE_API.postgres;
const SLOW_MS = 15 * 60_000;

export const flexibleServer = (credentialId: string | null, target: AzureTarget): Promise<FlexibleServer> => azureResource<FlexibleServer>(credentialId, 'postgres', target, { version });

const share = (value: number | null): number | null => (value === null ? null : value / 100);

export async function azurePostgresInfo(credentialId: string | null, target: AzureTarget): Promise<PlatformInfo> {
  const id = azureId('postgres', target);
  const server = await flexibleServer(credentialId, target);
  const [size, usage, rules, requiresTls] = await Promise.all([
    server.location && server.sku?.name ? vmSize(credentialId, target.subscription, server.location, server.sku.name).catch(() => null) : null,
    cachedFor(`azure:usage:${credentialId}:${id}`, AZURE_METRICS_TTL_MS, async (): Promise<FlexibleUsage> => {
      const found = await azureLatest(credentialId, id, { cpu: { name: 'cpu_percent', stat: 'average' }, memory: { name: 'memory_percent', stat: 'average' }, storage: { name: 'storage_used', stat: 'average' } });
      return { cpu: share(found.cpu), memory: share(found.memory), storageUsed: found.storage };
    }).catch(() => null),
    server.properties?.network?.publicNetworkAccess === 'Enabled' ? cachedFor(`azure:pgrules:${credentialId}:${id}`, SLOW_MS, () => azurePages<FirewallRule>(credentialId, `${id}/firewallRules`, { version })).catch(() => null) : null,
    cachedFor(`azure:pgtls:${credentialId}:${id}`, SLOW_MS, async () => (await azureCall<{ properties?: { value?: string } }>(credentialId, `${id}/configurations/require_secure_transport`, { version })).properties?.value?.toLowerCase() === 'on').catch(() => null),
  ]);
  const cores = size?.numberOfCores ?? null;
  const memory = size?.memoryInMB ? size.memoryInMB * 1024 ** 2 : null;
  return databasePlatform(flexibleDatabase({ server, usage, rules, requiresTls }), [flexibleInstance(server, { cores, memory }, usage)]);
}
