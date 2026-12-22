'use server';

import { revalidatePath } from 'next/cache';
import { appearanceInputSchema } from '@/core/appearance/looks';
import { audit } from '@/services/audit/log';
import { currentUser } from '@/services/auth/session';
import { saveAppearance, storedAppearance } from '@/services/panel/appearance';
import type { FormResult } from '@/features/settings/actions';

export async function saveAppearanceAction(input: unknown): Promise<FormResult> {
  const actor = await currentUser();
  if (!actor || actor.role !== 'OWNER') return { error: 'appearance.error.owner' };
  const parsed = appearanceInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const before = await storedAppearance();
  await saveAppearance(parsed.data, actor.name);
  await audit('settings.appearance', { look: parsed.data.look, mode: parsed.data.mode, from: before.look }, { userId: actor.id });
  revalidatePath('/', 'layout');
  return { ok: 'appearance.saved' };
}
