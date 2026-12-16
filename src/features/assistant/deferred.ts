import type { Deferred } from '@/services/claude/deferred';
import { awaitDeferredAction } from './deferred-actions';

function pendingKey(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 1) return null;
  const key = (value as { pending?: unknown }).pending;
  return typeof key === 'string' ? key : null;
}

export async function settled<T>(first: Deferred<T>, wait: (key: string) => Promise<unknown> = awaitDeferredAction): Promise<T | { error: string }> {
  let outcome: unknown = first;
  let misses = 0;
  for (let key = pendingKey(outcome); key; key = pendingKey(outcome)) {
    try {
      outcome = await wait(key);
      misses = 0;
    } catch {
      misses += 1;
      if (misses >= 5) return { error: 'claude.deferred.lost' };
      await new Promise((resolve) => setTimeout(resolve, 2000 * misses));
    }
  }
  return outcome as T | { error: string };
}
