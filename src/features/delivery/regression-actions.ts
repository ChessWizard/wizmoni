'use server';

import { revalidatePath } from 'next/cache';
import type { WatchConfig } from '@/core/delivery/regression';
import { watchConfig, watchConfigSchema } from '@/core/delivery/regression';
import { allows } from '@/core/auth/claims';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { projectWatchConfig, saveWatchConfig } from '@/services/delivery/regression';

export async function regressionSettingsAction(projectId: string): Promise<{ config: WatchConfig; canConfigure: boolean }> {
  const user = await requireFeature('delivery.regression', projectId);
  return { config: await projectWatchConfig(projectId), canConfigure: allows(user.access, 'delivery.regression.manage') };
}

export async function saveRegressionSettingsAction(projectId: string, input: unknown): Promise<{ ok: true; config: WatchConfig } | { error: string }> {
  const user = await requireFeature('delivery.regression.manage', projectId);
  const parsed = watchConfigSchema.safeParse(input);
  if (!parsed.success) return { error: 'delivery.watch.settings.invalid' };
  const config = watchConfig(parsed.data);
  await saveWatchConfig(projectId, config);
  await audit('delivery.watch.settings', { ...config, rules: Object.keys(config.rules).length }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: true, config };
}
