'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { collectResource } from '@/services/collectors/collect';
import { runsOnPlatform } from '@/core/resources/kinds';
import { scaleWorker } from '@/services/platforms/workers';
import { getResource } from '@/services/resources/repo';

/** Set a worker's or an API's instance count by hand, on whatever platform runs it. */
export async function scaleWorkerAction(workerId: string, instances: number): Promise<{ detail: string }> {
  const user = await requireFeature('resources.scale', { resource: workerId });
  const count = z.number().int().min(0).max(1000).parse(instances);
  const worker = await getResource(workerId);
  if (!worker || !runsOnPlatform(worker.kind)) throw new Error('not found');
  const detail = await scaleWorker(workerId, count);
  await audit('worker.scaled', { worker: worker.name, instances: count, ...detail }, { projectId: worker.projectId, userId: user.id });
  void collectResource(workerId).catch(() => undefined);
  revalidatePath('/p', 'layout');
  return { detail: JSON.stringify(detail) };
}
