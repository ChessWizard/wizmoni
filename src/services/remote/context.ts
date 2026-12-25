import { AsyncLocalStorage } from 'node:async_hooks';
import { actingUser } from '@/services/auth/acting';

export type RemotePurpose = 'read' | 'export';

export interface RemoteCaller {
  kind: 'person' | 'assistant' | 'automatic';
  name: string;
}

interface Context {
  by: RemoteCaller;
  purpose: RemotePurpose;
  projectId: string | null;
}

interface Named {
  name: string;
  email: string;
}

const AUTOMATIC: RemoteCaller = { kind: 'automatic', name: '' };
const store = new AsyncLocalStorage<Context>();

function nameOf(user: Named): string {
  return user.name.trim() || user.email;
}

export function remoteContext(): Context {
  const context = store.getStore();
  const acting = context && context.by.kind !== 'automatic' ? null : actingUser();
  const by: RemoteCaller = acting ? { kind: 'person', name: nameOf(acting) } : (context?.by ?? AUTOMATIC);
  return { by, purpose: context?.purpose ?? 'read', projectId: context?.projectId ?? null };
}

function within<T>(change: Partial<Context>, work: () => Promise<T>): Promise<T> {
  return store.run({ ...remoteContext(), ...change }, work);
}

export function asAssistant<T>(user: Named | null, work: () => Promise<T>): Promise<T> {
  return within({ by: { kind: 'assistant', name: user ? nameOf(user) : '' } }, work);
}

export function forExport<T>(work: () => Promise<T>): Promise<T> {
  return within({ purpose: 'export' }, work);
}

export function inProject<T>(projectId: string, work: () => Promise<T>): Promise<T> {
  return within({ projectId }, work);
}

export async function callerOf(by: RemoteCaller): Promise<RemoteCaller> {
  if (by.kind !== 'automatic') return by;
  try {
    const { currentUser } = await import('@/services/auth/session');
    const user = await currentUser();
    return user ? { kind: 'person', name: nameOf(user) } : by;
  } catch {
    return by;
  }
}
