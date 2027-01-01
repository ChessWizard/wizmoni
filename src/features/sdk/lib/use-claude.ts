'use client';

import { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react';
import { describeError } from '@/core/format/errors';
import type { Attachments } from '@/features/claude-files/use-attachments';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { takenOver } from './handed-on';

export interface Plan {
  summary: string;
  questions: string[];
}

export interface Asking {
  prompt: string;
  reference: string;
  files: string[];
  /** What was asked before, the oldest first. */
  earlier: string[];
}

export interface Turn<P extends Plan> {
  id: number;
  prompt: string;
  plan: P;
  model: string;
  /** What it changed here, in words. */
  changes: string[];
  /** What the open version has no place for. */
  unknown: string[];
}

export type Applied = Pick<Turn<Plan>, 'changes'> & Partial<Pick<Turn<Plan>, 'unknown'>>;

export interface Claude<P extends Plan> {
  turns: Turn<P>[];
  prompt: string;
  setPrompt: (prompt: string) => void;
  reference: string;
  setReference: (reference: string) => void;
  attachments: Attachments;
  isBusy: boolean;
  error: string | null;
  canSend: boolean;
  send: () => void;
  clear: () => void;
}

/** A conversation about what is being built. Every answer is applied at once and can be undone like any other step. A request that was handed on is sent by itself. */
export function useClaude<P extends Plan>(ask: (asking: Asking) => Promise<{ plan: P; model: string } | { error: string }>, apply: (plan: P) => Applied, first: string | null = null): Claude<P> {
  const [turns, setTurns] = useState<Turn<P>[]>([]);
  const [prompt, setPrompt] = useState(first ?? '');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, start] = useTransition();
  const attachments = useAttachments('sdk', null);
  const latest = useRef(apply);
  useEffect(() => {
    latest.current = apply;
  }, [apply]);
  const canSend = !isBusy && !attachments.busy && Boolean(prompt.trim() || reference.trim() || attachments.ids.length);
  const send = () => {
    if (!canSend) return;
    start(async () => {
      setError(null);
      try {
        const answer = await ask({ prompt: prompt.trim(), reference, files: attachments.ids, earlier: turns.map((turn) => turn.prompt).filter(Boolean) });
        if ('error' in answer) return setError(answer.error);
        const { changes, unknown = [] } = latest.current(answer.plan);
        setTurns((before) => [...before, { id: before.length + 1, prompt: prompt.trim(), plan: answer.plan, model: answer.model, changes, unknown }]);
        setPrompt('');
        setReference('');
        attachments.clear();
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  };
  const sendFirst = useEffectEvent(send);
  const isBegun = useRef(false);
  useEffect(() => {
    if (!first || isBegun.current) return;
    isBegun.current = true;
    takenOver();
    sendFirst();
  }, [first]);
  return { turns, prompt, setPrompt, reference, setReference, attachments, isBusy, error, canSend, send, clear: () => setTurns([]) };
}
