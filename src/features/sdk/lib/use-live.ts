'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { LiveChat, Person } from '@/core/sdk/protocol';
import { describeError } from '@/core/format/errors';
import { liveChatAction } from '../actions';

const AGAIN_MS = 45 * 60_000;

/** The person who is signed in on the made-up page. */
export const SAMPLE_PERSON: Person = { id: 'user-42', name: 'Wizard' };

export interface LiveSwitch {
  isOn: boolean;
  live: LiveChat | null;
  error: string | null;
  set: (isOn: boolean) => void;
}

/** The real bot in the simulator. It goes off by itself when another bot is chosen. */
export function useLive(botId: string | null, person: Person | null): LiveSwitch {
  const [onFor, setOnFor] = useState<string | null>(null);
  const isOn = botId !== null && onFor === botId;
  const { data, error } = useSWR(isOn ? ['sdk-live', botId, person?.id ?? '', person?.name ?? ''] : null, () => liveChatAction(botId as string, person), { revalidateOnFocus: false, revalidateIfStale: false, revalidateOnReconnect: false, refreshInterval: AGAIN_MS, dedupingInterval: 60_000, shouldRetryOnError: false });
  const problem = error ? describeError(error) : data && 'error' in data ? data.error : null;
  return { isOn, live: isOn && data && 'live' in data ? data.live : null, error: isOn ? problem : null, set: (next) => setOnFor(next ? botId : null) };
}
