import type { TraceSettings } from '@/core/traces/model';
import { readTraceSettings, traceSettingsSchema } from '@/core/traces/model';
import { prisma } from '@/services/db/client';

const cache = new Map<string, { at: number; value: TraceSettings }>();
const TTL_MS = 15_000;

export async function traceSettings(projectId: string): Promise<TraceSettings> {
  const hit = cache.get(projectId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const row = await prisma.project.findUnique({ where: { id: projectId }, select: { traceSettings: true } });
  const value = readTraceSettings(row?.traceSettings);
  cache.set(projectId, { at: Date.now(), value });
  return value;
}

export async function saveTraceSettings(projectId: string, input: unknown): Promise<TraceSettings> {
  const value = traceSettingsSchema.parse(input);
  const resources = await prisma.resource.findMany({ where: { projectId, id: { in: Object.values(value.services) } }, select: { id: true } });
  const known = new Set(resources.map((resource) => resource.id));
  const services = Object.fromEntries(Object.entries(value.services).filter(([name, id]) => name.trim() && known.has(id)));
  const saved = { ...value, services };
  await prisma.project.update({ where: { id: projectId }, data: { traceSettings: saved } });
  cache.delete(projectId);
  return saved;
}
