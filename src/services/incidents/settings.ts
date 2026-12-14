import type { IncidentSettings } from '@/core/incidents/settings';
import { incidentSettingsSchema, readIncidentSettings } from '@/core/incidents/settings';
import { prisma } from '@/services/db/client';

const cache = new Map<string, { at: number; value: IncidentSettings }>();
const TTL_MS = 15_000;

export async function incidentSettings(projectId: string): Promise<IncidentSettings> {
  const hit = cache.get(projectId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const row = await prisma.project.findUnique({ where: { id: projectId }, select: { incidentSettings: true } });
  const value = readIncidentSettings(row?.incidentSettings);
  cache.set(projectId, { at: Date.now(), value });
  return value;
}

export async function saveIncidentSettings(projectId: string, input: unknown): Promise<IncidentSettings> {
  const value = incidentSettingsSchema.parse(input);
  await prisma.project.update({ where: { id: projectId }, data: { incidentSettings: value } });
  cache.delete(projectId);
  return value;
}
