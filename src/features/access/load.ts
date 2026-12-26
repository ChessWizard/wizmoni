import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { Area } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';

export const loadConsole = cache(async () => {
  const user = await requireUser();
  return { user, access: await accessFor(user, user.role) };
});

export async function loadConsoleArea(area: Area) {
  const own = await loadConsole();
  if (!permits(own.access, area, 'view')) notFound();
  return own;
}

export async function loadConsoleFeature(feature: Feature) {
  const own = await loadConsole();
  if (!allows(own.access, feature)) notFound();
  return own;
}
