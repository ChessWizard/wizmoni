'use client';

import type { ReactNode } from 'react';
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import useSWR from 'swr';
import type { AppearanceInput, ColorMode, Look, LookLayout, ShownAppearance } from '@/core/appearance/looks';
import { DEFAULT_LOOK, LOOK_COOKIE, LOOK_LAYOUT, isColorMode, isLook } from '@/core/appearance/looks';
import { fetchJson } from '@/shared/lib/fetcher';
import { hasOwnTheme, showTheme } from '@/shared/lib/preferences';

const CHANNEL = 'wizmoni-appearance';
const REFRESH_MS = 5000;

export interface AppearanceState {
  look: Look;
  layout: LookLayout;
  saved: Look;
  mode: ColorMode;
  preview: Look | null;
  tryLook: (look: Look | null) => void;
  published: (next: AppearanceInput) => void;
}

const AppearanceContext = createContext<AppearanceState>({
  look: DEFAULT_LOOK,
  layout: LOOK_LAYOUT[DEFAULT_LOOK],
  saved: DEFAULT_LOOK,
  mode: 'dark',
  preview: null,
  tryLook: () => undefined,
  published: () => undefined,
});

export function useAppearance(): AppearanceState {
  return use(AppearanceContext);
}

function rememberPreview(look: Look | null): void {
  document.cookie = look ? `${LOOK_COOKIE}=${look}; path=/; samesite=lax` : `${LOOK_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function crossfade(apply: () => void): void {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || document.hidden || typeof document.startViewTransition !== 'function') {
    apply();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(apply));
  for (const step of [transition.ready, transition.finished, transition.updateCallbackDone]) step.catch(() => undefined);
}

export function AppearanceProvider({ initial, children }: { initial: ShownAppearance; children: ReactNode }) {
  const { data, mutate } = useSWR<AppearanceInput>('/api/appearance', fetchJson, {
    fallbackData: { look: initial.saved, mode: initial.mode },
    refreshInterval: REFRESH_MS,
    dedupingInterval: 1000,
    revalidateOnFocus: true,
    shouldRetryOnError: false,
  });
  const saved = isLook(data?.look) ? data.look : initial.saved;
  const mode = isColorMode(data?.mode) ? data.mode : initial.mode;
  const [preview, setPreview] = useState<Look | null>(initial.preview);
  const wanted = preview ?? saved;
  const [look, setLook] = useState<Look>(wanted);

  useEffect(() => {
    if (look !== wanted) crossfade(() => setLook(wanted));
  }, [look, wanted]);

  useLayoutEffect(() => {
    document.documentElement.dataset.look = look;
  }, [look]);

  useEffect(() => {
    if (!hasOwnTheme() && document.documentElement.dataset.themeChoice !== mode) showTheme(mode);
  }, [mode]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => void mutate();
    return () => channel.close();
  }, [mutate]);

  const tryLook = useCallback(
    (next: Look | null) => {
      const shown = next === saved ? null : next;
      rememberPreview(shown);
      setPreview(shown);
    },
    [saved],
  );

  const published = useCallback(
    (next: AppearanceInput) => {
      rememberPreview(null);
      setPreview(null);
      void mutate(next, { revalidate: false });
      if (typeof BroadcastChannel === 'undefined') return;
      const channel = new BroadcastChannel(CHANNEL);
      channel.postMessage('changed');
      channel.close();
    },
    [mutate],
  );

  const state = useMemo<AppearanceState>(() => ({ look, layout: LOOK_LAYOUT[look], saved, mode, preview, tryLook, published }), [look, saved, mode, preview, tryLook, published]);
  return <AppearanceContext value={state}>{children}</AppearanceContext>;
}
