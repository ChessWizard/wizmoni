'use client';

import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import type { Checking } from '@/core/sdk/checking';
import { checkingAfter, missedOf, newChecking, ownerOf } from '@/core/sdk/checking';
import { useLocale } from '@/shared/i18n/provider';
import type { OpenedSdk } from './load';
import type { LabSession } from './session';

export const PACES = { slow: 0.5, normal: 1, fast: 2 } as const;
export type Pace = keyof typeof PACES;

export interface CheckControls {
  state: Checking;
  pace: Pace;
  setPace: (pace: Pace) => void;
  toggle: () => void;
  skip: () => void;
  watch: (indexes: readonly number[]) => void;
  finish: () => void;
}

export function useChecking(sdk: OpenedSdk, session: LabSession, isReady: boolean): CheckControls {
  const locale = useLocale();
  const [state, tell] = useReducer(checkingAfter, PACES.normal, newChecking);
  const [pace, setPace] = useState<Pace>('normal');
  const speed = useRef<number | null>(PACES.normal);
  const running = useRef<string | null>(null);
  const isGone = useRef(false);

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const go = (next: number | null) => {
    speed.current = next;
    if (running.current) session.pace(running.current, next);
  };

  const run = async (some: readonly number[] | null) => {
    const wanted = some?.map((index) => ownerOf(state, index));
    tell({ type: 'begin', at: Date.now(), ...(some ? { only: some } : {}) });
    for (const [product, promised] of sdk.manifest.products.entries()) {
      const only = wanted?.filter((one) => one.product === product).map(({ index }) => index);
      if (isGone.current) return;
      if (only && !only.length) continue;
      const { id, done } = session.check(
        promised,
        {
          begun: (count, chapters) => tell({ type: 'told', at: Date.now(), product, count, chapters }),
          trying: (index) => tell({ type: 'trying', at: Date.now(), product, index }),
          checked: (check, index) => tell({ type: 'checked', at: Date.now(), product, index, check }),
        },
        { language: locale, ...(speed.current === null ? {} : { speed: speed.current }), ...(only ? { only } : {}) },
      );
      running.current = id;
      await done;
      running.current = null;
    }
    if (!isGone.current) tell({ type: 'end', at: Date.now() });
  };

  const begin = useEffectEvent(() => void run(null));
  const begun = useRef(false);
  useEffect(() => {
    if (!isReady || begun.current) return;
    begun.current = true;
    begin();
  }, [isReady]);

  const watch = (indexes: readonly number[]) => {
    if (state.isRunning || !indexes.length) return;
    tell({ type: 'pace', at: Date.now(), speed: PACES[pace] });
    speed.current = PACES[pace];
    void run(indexes);
  };

  return {
    state,
    pace,
    setPace: (next) => {
      setPace(next);
      tell({ type: 'pace', at: Date.now(), speed: PACES[next] });
      if (!state.isPaused) go(PACES[next]);
    },
    toggle: () => {
      tell({ type: 'pause', at: Date.now(), isPaused: !state.isPaused });
      go(state.isPaused ? PACES[pace] : 0);
    },
    skip: () => {
      tell({ type: 'pace', at: Date.now(), speed: null });
      go(null);
    },
    watch,
    finish: () => watch(missedOf(state)),
  };
}
