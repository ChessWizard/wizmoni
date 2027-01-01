'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { SHIPPED_SDK } from '@/core/sdk/bundled';
import type { SdkChoice } from '@/core/sdk/versions';
import { choiceOf, choicesOf } from '@/core/sdk/versions';
import type { OpenedSdk } from './load';
import { LoadProblem, forgetSdk, openSdk, publishedVersions } from './load';

const CALM = { revalidateOnFocus: false, revalidateIfStale: false, dedupingInterval: 600_000 } as const;

export interface SdkVersions {
  choices: SdkChoice[];
  /** npm did not answer; the list is what the console brings with it. */
  isOffline: boolean;
  /** Something is on npm. */
  isPublished: boolean;
  isLoading: boolean;
  refresh: () => Promise<void>;
}

export function useSdkVersions(): SdkVersions {
  const { data: list, mutate } = useSWR('sdk-versions', publishedVersions, CALM);
  const choices = useMemo(() => choicesOf(list ?? [], SHIPPED_SDK.version), [list]);
  const refresh = useCallback(async () => void (await mutate()), [mutate]);
  return { choices, isOffline: list === null, isPublished: Boolean(list?.length), isLoading: list === undefined, refresh };
}

export type SdkOpening = { state: 'loading' } | { state: 'open'; sdk: OpenedSdk } | { state: 'failed'; problem: LoadProblem };

/** Opens a version: its manifest first, the scripts only where something is shown. */
export function useOpenedSdk(choice: SdkChoice | null): SdkOpening & { again: () => void } {
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; opening: SdkOpening }>({ key: '', opening: { state: 'loading' } });
  const key = choice ? `${choice.key} ${round}` : '';
  useEffect(() => {
    if (!choice) return;
    let isGone = false;
    openSdk(choice).then(
      (sdk) => !isGone && setAnswer({ key, opening: { state: 'open', sdk } }),
      (error: unknown) => !isGone && setAnswer({ key, opening: { state: 'failed', problem: error instanceof LoadProblem ? error : new LoadProblem('unreadable', String(error)) } }),
    );
    return () => {
      isGone = true;
    };
  }, [choice, key]);
  const again = useCallback(() => {
    if (choice) forgetSdk(choice.key);
    setRound((count) => count + 1);
  }, [choice]);
  return { ...(answer.key === key ? answer.opening : { state: 'loading' }), again };
}

export function useChosenSdk(versions: SdkVersions, wanted: string | null) {
  const choice = useMemo(() => (versions.isLoading ? null : choiceOf(versions.choices, wanted, SHIPPED_SDK.version)), [versions.isLoading, versions.choices, wanted]);
  return { choice, isWanted: !wanted || choice?.key === wanted, ...useOpenedSdk(choice) };
}
