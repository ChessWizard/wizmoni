import type { AwsConnection, AzureConnection } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import { hostCloud, hostOf, hostReady, isAwsHost, isAzureHost } from '@/core/hosts/target';
import type { AwsTarget, AzureTarget, ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';

interface CloudPlaces {
  aws?: Partial<AwsTarget>;
  azure?: Partial<AzureTarget>;
}

/**
 * A resource of AWS or Azure with the region or the subscription of its connection filled in
 * where the form left it empty, so the resource says by itself where it is; and a refusal when
 * nothing can reach it. Resources that run anywhere else pass unchanged.
 */
export async function completePlace(kind: ResourceKind, config: unknown, credentialId: string | null | undefined, projectId: string): Promise<unknown> {
  const host = hostOf(kind, config);
  if (!isAwsHost(host) && !isAzureHost(host)) return config;
  if (!credentialId) throw new Error('resource.error.noConnection');
  const row = await prisma.credential.findUnique({ where: { id: credentialId }, select: { kind: true, projectId: true, meta: true } });
  if (!row || row.projectId !== projectId || cloudOfConnection(row.kind) !== hostCloud(host)) throw new Error('resource.error.noConnection');
  const meta = (row.meta ?? {}) as { aws?: AwsConnection; azure?: AzureConnection };
  const own = config as CloudPlaces;
  const whole = isAwsHost(host) ? { ...own, aws: { ...own.aws, region: host.region || (meta.aws?.region ?? '') } } : { ...own, azure: { ...own.azure, subscription: host.subscription || (meta.azure?.subscription ?? '') } };
  if (!hostReady(hostOf(kind, whole))) throw new Error(isAwsHost(host) ? 'resource.error.awsPlace' : 'resource.error.azurePlace');
  return whole;
}
