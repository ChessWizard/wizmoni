import { AsyncLocalStorage } from 'node:async_hooks';
import type { SignedInUser } from './session';

const store = new AsyncLocalStorage<SignedInUser>();

export function actingUser(): SignedInUser | null {
  return store.getStore() ?? null;
}

export function actAs<T>(user: SignedInUser, work: () => Promise<T>): Promise<T> {
  return store.run(user, work);
}
