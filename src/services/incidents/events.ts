import type { Prisma } from '@prisma/client';
import type { IncidentEventKind } from '@/core/incidents/settings';
import { prisma } from '@/services/db/client';

export async function addEvent(incidentId: string, kind: IncidentEventKind, detail: Record<string, unknown> = {}, options: { userId?: string | null; public?: boolean; at?: Date } = {}): Promise<void> {
  await prisma.incidentEvent.create({
    data: {
      incidentId,
      kind,
      detail: detail as Prisma.InputJsonValue,
      userId: options.userId ?? null,
      public: options.public ?? false,
      ...(options.at ? { at: options.at } : {}),
    },
  });
}
