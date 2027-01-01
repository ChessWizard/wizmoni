'use client';

import useSWR from 'swr';
import type { Readiness } from '@/core/sdk/ready';
import { readinessAction } from '../actions';

const EVERY_MS = 8_000;

/** What is there for the real thing, looked at again and again while somebody is setting it up. */
export function useReady(botId: string | null): { ready: Readiness | null; refresh: () => void } {
  const { data, mutate } = useSWR(['sdk-ready', botId ?? ''], () => readinessAction(botId), { refreshInterval: EVERY_MS });
  return { ready: data ?? null, refresh: () => void mutate() };
}
