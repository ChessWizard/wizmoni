'use client';

import { useFormat } from '@/shared/lib/format';

export function useSpanDuration(): (ms: number | null) => string {
  const format = useFormat();
  return (ms) => {
    if (ms === null || !Number.isFinite(ms)) return '—';
    if (ms < 1) return `${format.number(ms * 1000, 0)} µs`;
    if (ms < 1000) return `${format.number(ms, ms < 10 ? 2 : ms < 100 ? 1 : 0)} ms`;
    return `${format.number(ms / 1000, 2)} s`;
  };
}
