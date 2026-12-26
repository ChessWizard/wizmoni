import { readState, remoteKeysIn } from '@/core/remote/model';
import { ownersOf } from '@/core/stacks/members';
import { prisma } from '@/services/db/client';

export async function foreignAddress(projectId: string, value: unknown): Promise<boolean> {
  const keys = remoteKeysIn(value);
  if (!keys.length) return false;
  const own = await prisma.remoteLink.count({ where: { key: { in: keys }, server: { installation: { projectId } } } });
  return own !== keys.length;
}

export async function hiddenFromAssistant(projectId: string): Promise<Set<string>> {
  const links = await prisma.remoteLink.findMany({ where: { server: { installation: { projectId } } }, select: { key: true, state: true } });
  const closed = new Set(links.filter((link) => !readState(link.state).allow.includes('assistant')).map((link) => link.key));
  if (!closed.size) return new Set();
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, clusterId: true, stackId: true, config: true } });
  const hidden = resources.filter((resource) => remoteKeysIn(resource.config).some((key) => closed.has(key)));
  return new Set(hidden.flatMap((resource) => [resource.id, ...ownersOf(resource.id, resources)]));
}
