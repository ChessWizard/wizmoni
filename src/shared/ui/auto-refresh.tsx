'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Re-render the server page on an interval while something is in progress. */
export function AutoRefresh({ when, everyMs = 4000 }: { when: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!when) return;
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [when, everyMs, router]);
  return null;
}
