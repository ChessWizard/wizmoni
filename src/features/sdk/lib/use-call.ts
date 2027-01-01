'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SdkOperation } from '@/core/sdk/manifest';
import type { LabCall, LabFailure, ToldRequest } from '@/core/sdk/protocol';
import type { Settings } from '@/core/sdk/settings';
import { argumentsOf } from '@/core/sdk/settings';
import { readAnswer, sendReally } from './real-call';
import type { LabSession } from './session';

const MOST_ITEMS = 500;

export interface Answer {
  isReal: boolean;
  isRunning: boolean;
  /** The value, or the pieces so far when there are several. */
  value: unknown;
  isList: boolean;
  error: LabFailure | null;
  status: number | null;
  requestId: string | null;
  ms: number | null;
}

export const callOf = (operation: SdkOperation, values: Settings): LabCall => ({ on: operation.on, path: operation.call, args: argumentsOf(operation, values), gives: operation.gives });

const begun = (isReal: boolean, isList: boolean): Answer => ({ isReal, isRunning: true, value: isList ? [] : undefined, isList, error: null, status: null, requestId: null, ms: null });

/** Makes the calls of a server part, on the simulated desk or for real, one at a time. */
export function useCall(session: LabSession) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const leave = useRef<(() => void) | null>(null);
  useEffect(() => () => leave.current?.(), []);
  const stop = useCallback(() => {
    leave.current?.();
    leave.current = null;
  }, []);
  const clear = useCallback(() => {
    stop();
    setAnswer(null);
  }, [stop]);

  const run = useCallback(
    async (operation: SdkOperation, values: Settings) => {
      stop();
      const from = performance.now();
      const isList = operation.gives === 'answer' || operation.gives === 'events';
      const items: unknown[] = [];
      let isGone = false;
      setAnswer(begun(false, isList));
      const { id, outcome } = session.call(callOf(operation, values), (item) => {
        items.push(item);
        if (!isGone) setAnswer((before) => (before ? { ...before, value: items.slice(-MOST_ITEMS) } : before));
      });
      leave.current = () => session.stop(id);
      const done = await outcome;
      const ms = performance.now() - from;
      isGone = true;
      setAnswer((before) => (before && !before.isReal ? { ...before, isRunning: false, ms, ...(done.kind === 'value' ? { value: done.value } : done.kind === 'failed' ? { error: done.error, status: done.error.status ?? null } : {}) } : before));
    },
    [session, stop],
  );

  const runReally = useCallback(
    async (bot: string, request: ToldRequest) => {
      stop();
      const from = performance.now();
      const control = new AbortController();
      leave.current = () => control.abort();
      let text = '';
      let status = 0;
      setAnswer(begun(true, false));
      const set = (change: Partial<Answer>) => setAnswer((before) => (before ? { ...before, ...change } : before));
      try {
        const refused = await sendReally({
          bot,
          request,
          signal: control.signal,
          onAnswer: (told) => {
            status = told.status;
            set(told);
          },
          onText: (piece) => {
            text += piece;
            set({ value: readAnswer(text) });
          },
        });
        const told = (readAnswer(text) as { error?: { message?: string; code?: string } } | null)?.error;
        set({ isRunning: false, ms: performance.now() - from, error: refused ? { message: refused.refused } : status >= 400 ? { message: told?.message ?? String(status), code: told?.code, status } : null });
      } catch (error) {
        set({ isRunning: false, ms: performance.now() - from, error: control.signal.aborted ? null : { message: error instanceof Error ? error.message : String(error) } });
      }
    },
    [stop],
  );

  return { answer, run, runReally, stop, clear };
}
