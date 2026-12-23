import type { WhatsAppDelivery } from '@/core/whatsapp/events';

const KEEP = 500;

interface Pace {
  waiters: Map<string, Set<() => void>>;
  settled: Map<string, WhatsAppDelivery>;
}

const holder = globalThis as unknown as { __wizmoniArrivals?: Pace };
const pace = (holder.__wizmoniArrivals ??= { waiters: new Map<string, Set<() => void>>(), settled: new Map<string, WhatsAppDelivery>() });

export const tempo = { scale: 1 };

export function pause(ms: number): Promise<void> {
  const length = Math.round(ms * tempo.scale);
  return length > 0 ? new Promise((resolve) => setTimeout(resolve, length)) : Promise.resolve();
}

export function arrived(update: WhatsAppDelivery): void {
  const { id } = update;
  pace.settled.set(id, update);
  if (pace.settled.size > KEEP) for (const old of [...pace.settled.keys()].slice(0, pace.settled.size - KEEP)) pace.settled.delete(old);
  for (const wake of pace.waiters.get(id) ?? []) wake();
  pace.waiters.delete(id);
}

export function arrivalOf(id: string): WhatsAppDelivery | null {
  return pace.settled.get(id) ?? null;
}

export async function arrival(id: string, ms: number): Promise<void> {
  const length = Math.round(ms * tempo.scale);
  if (!id || length <= 0 || pace.settled.has(id)) return;
  await new Promise<void>((resolve) => {
    const waiting = pace.waiters.get(id) ?? new Set<() => void>();
    const done = () => {
      clearTimeout(timer);
      waiting.delete(done);
      if (!waiting.size) pace.waiters.delete(id);
      resolve();
    };
    const timer = setTimeout(done, length);
    waiting.add(done);
    pace.waiters.set(id, waiting);
  });
}
