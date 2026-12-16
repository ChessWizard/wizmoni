import { randomUUID } from 'node:crypto';
import { describeError } from '@/core/format/errors';

export const DEFER_WAIT_MS = 20_000;
const KEEP_MS = 15 * 60_000;

export interface Pending {
  pending: string;
}

export type Deferred<T> = T | Pending;

interface Entry {
  owner: string;
  promise: Promise<unknown>;
  done: boolean;
  value: unknown;
}

const store = globalThis as typeof globalThis & { __wizmoniDeferred?: Map<string, Entry> };
const entries = (store.__wizmoniDeferred ??= new Map<string, Entry>());

export function isPending(value: unknown): value is Pending {
  return typeof value === 'object' && value !== null && typeof (value as { pending?: unknown }).pending === 'string' && Object.keys(value).length === 1;
}

function settledWithin(entry: Entry, waitMs: number): Promise<boolean> {
  if (entry.done) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), Math.max(0, waitMs));
    void entry.promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export async function settleOrDefer<T>(owner: string, work: () => Promise<T>, waitMs = DEFER_WAIT_MS): Promise<Deferred<T | { error: string }>> {
  const key = randomUUID();
  const entry: Entry = { owner, promise: Promise.resolve(), done: false, value: undefined };
  entry.promise = Promise.resolve()
    .then(work)
    .catch((error: unknown) => ({ error: describeError(error) }))
    .then((value) => {
      entry.value = value;
      entry.done = true;
      setTimeout(() => entries.delete(key), KEEP_MS).unref?.();
    });
  entries.set(key, entry);
  if (await settledWithin(entry, waitMs)) {
    entries.delete(key);
    return entry.value as T | { error: string };
  }
  return { pending: key };
}

export async function awaitDeferred(owner: string, key: string, waitMs = DEFER_WAIT_MS): Promise<unknown> {
  const entry = entries.get(key);
  if (!entry || entry.owner !== owner) return { error: 'claude.deferred.lost' };
  if (!(await settledWithin(entry, waitMs))) return { pending: key };
  entries.delete(key);
  return entry.value;
}

export function deferredCount(): number {
  return entries.size;
}
