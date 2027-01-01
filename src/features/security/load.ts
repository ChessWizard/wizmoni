import { prisma } from '@/services/db/client';
import { reachableTargets } from '@/services/hosts/access';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import { ownCheckOptions } from '@/services/security/own-checks';
import type { ScanOptions } from './components/scan-dialog';

export async function scanOptions(projectId: string): Promise<ScanOptions> {
  const [resources, own, channels] = await Promise.all([listResources(projectId), ownCheckOptions(projectId), prisma.notificationChannel.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, enabled: true } })]);
  return {
    resources: resources.map((resource) => ({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      clusterId: resource.clusterId,
      stackId: resource.stackId,
      enabled: resource.enabled,
      memberKind: (resource.config as { memberKind?: string } | null)?.memberKind ?? null,
    })),
    channels,
    own,
  };
}

export async function resourceScope(resource: ResourceRecord): Promise<string[]> {
  return [...new Set([resource.id, ...(await reachableTargets(resource)).map((target) => target.id)])];
}
