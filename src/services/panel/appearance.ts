import { cookies } from 'next/headers';
import { cache } from 'react';
import type { AppearanceInput, ShownAppearance, StoredAppearance } from '@/core/appearance/looks';
import { LOOK_COOKIE, isColorMode, parseAppearance, previewLook } from '@/core/appearance/looks';
import { currentUser } from '@/services/auth/session';
import { prisma } from '@/services/db/client';

const KEY = 'appearance';

export const storedAppearance = cache(async (): Promise<StoredAppearance> => {
  const row = await prisma.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  return parseAppearance(row?.value);
});

export async function saveAppearance(input: AppearanceInput, changedBy: string): Promise<void> {
  const value: StoredAppearance = { look: input.look, mode: input.mode, changedAt: Date.now(), changedBy };
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

export async function shownAppearance(): Promise<ShownAppearance> {
  const [stored, jar, user] = await Promise.all([storedAppearance(), cookies(), currentUser().catch(() => null)]);
  return {
    saved: stored.look,
    mode: stored.mode,
    preview: previewLook(jar.get(LOOK_COOKIE)?.value, stored.look, user?.role ?? null),
    ownMode: isColorMode(jar.get('wizmoni_theme')?.value),
  };
}
