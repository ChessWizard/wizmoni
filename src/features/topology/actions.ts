'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { callsConfigSchema, consumesConfigSchema, producesConfigSchema, usesConfigSchema } from '@/core/resources/kinds';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { createRelation, deleteRelation } from '@/services/relations/repo';

const relationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('consumes'), fromId: z.string(), toId: z.string(), config: consumesConfigSchema }),
  z.object({ kind: z.literal('produces'), fromId: z.string(), toId: z.string(), config: producesConfigSchema }),
  z.object({ kind: z.literal('calls'), fromId: z.string(), toId: z.string(), config: callsConfigSchema }),
  z.object({ kind: z.literal('uses'), fromId: z.string(), toId: z.string(), config: usesConfigSchema }),
]);

export async function createRelationAction(projectId: string, input: z.input<typeof relationSchema>): Promise<{ error: string } | undefined> {
  const user = await requirePermission('configure');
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
  const user = await requirePermission('configure');
  await deleteRelation(id);
  await audit('relation.deleted', { id }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}
