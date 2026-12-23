'use client';

import { useCallback, useMemo, useReducer } from 'react';
import type { FlowDefinition, FlowForm } from '@/core/botflow/model';

const MAX_PAST = 80;
const MERGE_MS = 1_500;

export interface History {
  past: FlowForm[];
  now: FlowForm;
  future: FlowForm[];
  tag: string | null;
  at: number;
}

export type Edit = { type: 'edit'; form: FlowForm; tag: string | null; at: number } | { type: 'undo' } | { type: 'redo' } | { type: 'reset'; form: FlowForm };

export function reduceHistory(history: History, edit: Edit): History {
  switch (edit.type) {
    case 'edit': {
      if (edit.form === history.now) return history;
      const merge = edit.tag !== null && edit.tag === history.tag && edit.at - history.at < MERGE_MS;
      return { past: merge ? history.past : [...history.past, history.now].slice(-MAX_PAST), now: edit.form, future: [], tag: edit.tag, at: edit.at };
    }
    case 'undo': {
      const previous = history.past.at(-1);
      return previous ? { past: history.past.slice(0, -1), now: previous, future: [history.now, ...history.future], tag: null, at: 0 } : history;
    }
    case 'redo': {
      const [next, ...rest] = history.future;
      return next ? { past: [...history.past, history.now], now: next, future: rest, tag: null, at: 0 } : history;
    }
    default:
      return { past: [], now: edit.form, future: [], tag: null, at: 0 };
  }
}

export interface FlowHistory {
  form: FlowForm;
  canUndo: boolean;
  canRedo: boolean;
  edit(change: (form: FlowForm) => FlowForm, tag?: string | null): void;
  define(change: (definition: FlowDefinition) => FlowDefinition, tag?: string | null): void;
  undo(): void;
  redo(): void;
  reset(form: FlowForm): void;
}

type Change = { change: (form: FlowForm) => FlowForm; tag: string | null; at: number } | Exclude<Edit, { type: 'edit' }>;

function step(history: History, action: Change): History {
  if ('change' in action) return reduceHistory(history, { type: 'edit', form: action.change(history.now), tag: action.tag, at: action.at });
  return reduceHistory(history, action);
}

export function useFlowHistory(initial: FlowForm): FlowHistory {
  const [history, dispatch] = useReducer(step, initial, (form): History => ({ past: [], now: form, future: [], tag: null, at: 0 }));
  const edit = useCallback((change: (form: FlowForm) => FlowForm, tag: string | null = null) => dispatch({ change, tag, at: Date.now() }), []);
  const define = useCallback(
    (change: (definition: FlowDefinition) => FlowDefinition, tag: string | null = null) =>
      edit((form) => {
        const definition = change(form.definition);
        return definition === form.definition ? form : { ...form, definition };
      }, tag),
    [edit],
  );
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  const redo = useCallback(() => dispatch({ type: 'redo' }), []);
  const reset = useCallback((form: FlowForm) => dispatch({ type: 'reset', form }), []);
  return useMemo(() => ({ form: history.now, canUndo: history.past.length > 0, canRedo: history.future.length > 0, edit, define, undo, redo, reset }), [history, edit, define, undo, redo, reset]);
}

export function sameForm(a: FlowForm, b: FlowForm): boolean {
  return a === b || JSON.stringify([a.name, a.description, a.definition]) === JSON.stringify([b.name, b.description, b.definition]);
}
