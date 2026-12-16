'use server';

import { requireUser } from '@/services/auth/guard';
import { awaitDeferred } from '@/services/claude/deferred';

export async function awaitDeferredAction(key: string): Promise<unknown> {
  const user = await requireUser();
  if (typeof key !== 'string' || !key) return { error: 'claude.deferred.lost' };
  return awaitDeferred(user.id, key);
}
