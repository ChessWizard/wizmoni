import type { Prisma } from '@prisma/client';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';

export const NOT_ALLOWED = 'The customer has not allowed the AI assistant to read this server, so nothing about it is sent to Claude.';

export async function visibleResources(projectId: string): Promise<ResourceRecord[]> {
  const [resources, hidden] = await Promise.all([listResources(projectId), hiddenFromAssistant(projectId)]);
  return hidden.size ? resources.filter((resource) => !hidden.has(resource.id)) : resources;
}

export async function visibleFindings(projectId: string): Promise<Prisma.FindingWhereInput> {
  const hidden = await hiddenFromAssistant(projectId);
  return hidden.size ? { OR: [{ resourceId: null }, { resourceId: { notIn: [...hidden] } }] } : {};
}
