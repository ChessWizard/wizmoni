'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { inPool } from '@/core/async/pool';
import { FOUND_FIELDS } from '@/core/discovery/model';
import { describeError } from '@/core/format/errors';
import { RESOURCE_KINDS } from '@/core/resources/kinds';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { collectResource } from '@/services/collectors/collect';
import type { AddedThings, DiscoveryView } from '@/services/discovery';
import { addFound, discover } from '@/services/discovery';

const source = z.object({ projectId: z.string().min(1).max(60), credentialId: z.string().min(1).max(60), place: z.string().trim().max(200) });
const things = z
  .array(
    z.object({
      key: z.string().min(1).max(600),
      kind: z.enum(RESOURCE_KINDS),
      name: z.string().trim().max(80).optional(),
      fields: z.partialRecord(z.enum(FOUND_FIELDS), z.string().max(1000)).optional(),
    }),
  )
  .min(1)
  .max(200);

const COLLECTS_AT_ONCE = 4;

const failure = (error: unknown): { error: string; detail?: string } => {
  const message = describeError(error);
  return /^(?:discover|resource)\.error\./.test(message) ? { error: message } : { error: 'discover.error.look', detail: message };
};

export async function discoverAction(projectId: string, credentialId: string, place: string, fresh: boolean): Promise<DiscoveryView | { error: string; detail?: string }> {
  await requireFeature('resources.manage', projectId);
  const parsed = source.safeParse({ projectId, credentialId, place });
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    return await discover(projectId, parsed.data.credentialId, parsed.data.place, fresh);
  } catch (error) {
    return failure(error);
  }
}

export async function addFoundAction(projectId: string, credentialId: string, place: string, wanted: z.input<typeof things>): Promise<AddedThings | { error: string; detail?: string }> {
  const user = await requireFeature('resources.manage', projectId);
  const parsed = source.safeParse({ projectId, credentialId, place });
  const list = things.safeParse(wanted);
  if (!parsed.success || !list.success) return { error: 'form.error.invalid' };
  try {
    const outcome = await addFound(projectId, parsed.data.credentialId, parsed.data.place, list.data);
    for (const { name, kind } of outcome.added) await audit('resource.created', { name, kind, through: 'discovery' }, { projectId, userId: user.id });
    if (outcome.added.length) revalidatePath('/p', 'layout');
    void inPool(outcome.added, COLLECTS_AT_ONCE, ({ id }) => collectResource(id).catch(() => undefined));
    return outcome;
  } catch (error) {
    return failure(error);
  }
}
