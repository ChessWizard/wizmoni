import { prisma } from '@/services/db/client';
import { reachableTargets } from '@/services/hosts/access';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import type { ChannelOption, ScanResourceOption } from './components/scan-dialog';

export async function scanOptions(projectId: string): Promise<{ resources: ScanResourceOption[]; channels: ChannelOption[] }> {
  const [resources, channels] = await Promise.all([listResources(projectId), prisma.notificationChannel.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, enabled: true } })]);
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
  };
}

export async function resourceScope(resource: ResourceRecord): Promise<string[]> {
  return [...new Set([resource.id, ...(await reachableTargets(resource)).map((target) => target.id)])];
}
