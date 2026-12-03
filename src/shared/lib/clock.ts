'use client';

import { useContext, useSyncExternalStore } from 'react';
import { RenderedAtContext } from '@/shared/i18n/provider';

/**
 * Time on screens. "4 min ago" and dates in the viewer's time zone would differ between
 * the server render and the browser's hydration a moment later; React then throws the
 * page away. So during hydration both read what the server used (its render time, UTC),
 * and right after hydration the browser's own clock and zone take over.
 */
const TICK_MS = 10_000;
let current = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    timer = setInterval(() => {
      current = Date.now();
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Stable within a second, so React sees the same snapshot on consecutive reads. */
function snapshot(): number {
  const now = Date.now();
  if (now - current >= 1000) current = now;
  return current;
}

/** The current time, ticking every ten seconds. */
export function useNow(): number {
  const renderedAt = useContext(RenderedAtContext);
  return useSyncExternalStore(subscribe, snapshot, () => renderedAt);
}

const SERVER_ZONE = 'UTC';

function zone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || SERVER_ZONE;
}

function never(): () => void {
  return () => undefined;
}

/** The viewer's time zone once hydrated; UTC on the server and during hydration. */
export function useTimeZone(): string {
  return useSyncExternalStore(never, zone, () => SERVER_ZONE);
}
