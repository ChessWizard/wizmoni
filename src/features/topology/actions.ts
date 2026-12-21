'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { callsConfigSchema, consumesConfigSchema, dependsConfigSchema, producesConfigSchema, usesConfigSchema } from '@/core/resources/kinds';
import { parsePositions } from '@/core/topology/layout';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { setTopologyLayout } from '@/services/projects/repo';
import { createRelation, deleteRelation } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';

const relationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('consumes'), fromId: z.string(), toId: z.string(), config: consumesConfigSchema }),
  z.object({ kind: z.literal('produces'), fromId: z.string(), toId: z.string(), config: producesConfigSchema }),
  z.object({ kind: z.literal('calls'), fromId: z.string(), toId: z.string(), config: callsConfigSchema }),
  z.object({ kind: z.literal('uses'), fromId: z.string(), toId: z.string(), config: usesConfigSchema }),
  z.object({ kind: z.literal('depends'), fromId: z.string(), toId: z.string(), config: dependsConfigSchema }),
]);

export async function createRelationAction(projectId: string, input: z.input<typeof relationSchema>): Promise<{ error: string } | undefined> {
  const user = await requireAccess('resources', 'configure', projectId);
  const parsed = relationSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    await createRelation(projectId, parsed.data);
    await audit('relation.created', { kind: parsed.data.kind, from: parsed.data.fromId, to: parsed.data.toId }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    return undefined;
  } catch (error) {
    const key = error instanceof Error && error.message.startsWith('relation.error.') ? error.message : 'form.error.save';
    return { error: key };
  }
}

export async function deleteRelationAction(projectId: string, id: string): Promise<void> {
  const user = await requireAccess('resources', 'configure', projectId, id ? { relation: id } : null);
  await deleteRelation(id);
  await audit('relation.deleted', { id }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

/** Keep where the boxes of the map were placed by hand; positions of resources outside the project are dropped. */
export async function saveTopologyLayoutAction(projectId: string, positions: Record<string, { x: number; y: number }>): Promise<{ ok: true } | { error: string }> {
  const user = await requireAccess('resources', 'configure', projectId);
  try {
    const known = new Set((await listResources(projectId)).map((resource) => resource.id));
    const clean = parsePositions({ positions }, known);
    await setTopologyLayout(projectId, clean);
    await audit('topology.layout.saved', { boxes: Object.keys(clean).length }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    return { ok: true };
  } catch {
    return { error: 'form.error.save' };
  }
}
