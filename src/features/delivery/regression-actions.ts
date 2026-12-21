'use server';

import { revalidatePath } from 'next/cache';
import type { WatchConfig } from '@/core/delivery/regression';
import { watchConfig, watchConfigSchema } from '@/core/delivery/regression';
import { audit } from '@/services/audit/log';
import { Forbidden, requireAccess } from '@/services/auth/guard';
import { projectWatchConfig, saveWatchConfig } from '@/services/delivery/regression';

export async function regressionSettingsAction(projectId: string): Promise<{ config: WatchConfig; canConfigure: boolean }> {
  await requireAccess('delivery', 'view', projectId);
  const config = await projectWatchConfig(projectId);
  const canConfigure = await requireAccess('delivery', 'configure', projectId).then(
    () => true,
    (error) => {
      if (error instanceof Forbidden) return false;
      throw error;
    },
  );
  return { config, canConfigure };
}

export async function saveRegressionSettingsAction(projectId: string, input: unknown): Promise<{ ok: true; config: WatchConfig } | { error: string }> {
  const user = await requireAccess('delivery', 'configure', projectId);
  const parsed = watchConfigSchema.safeParse(input);
  if (!parsed.success) return { error: 'delivery.watch.settings.invalid' };
  const config = watchConfig(parsed.data);
  await saveWatchConfig(projectId, config);
  await audit('delivery.watch.settings', { ...config, rules: Object.keys(config.rules).length }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: true, config };
}
