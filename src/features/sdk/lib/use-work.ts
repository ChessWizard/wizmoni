'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { commit, historyOf, redo, undo } from '@/core/format/history';
import type { OwnDesign, SetupContent } from '@/core/sdk/setup';
import { EMPTY_CONTENT, isSameContent, readContent } from '@/core/sdk/setup';
import type { Settings } from '@/core/sdk/settings';

const STORED = 'wizmoni-sdk:';
const LATER_MS = 400;

/** What was being worked on in this tab, so that a look at another part does not lose it. */
export function storedWork(place: string): SetupContent | null {
  try {
    const text = sessionStorage.getItem(STORED + place);
    return text ? readContent(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

function storeWork(place: string, content: SetupContent | null): void {
  try {
    if (content) sessionStorage.setItem(STORED + place, JSON.stringify(content));
    else sessionStorage.removeItem(STORED + place);
  } catch {
    return;
  }
}

export const forgetWork = (place: string): void => storeWork(place, null);

interface Undoable {
  settings: Settings;
  design: OwnDesign | null;
}

type Rest = Omit<SetupContent, keyof Undoable>;

const restOf = ({ values, operation, stage, target }: SetupContent): Rest => ({ values, operation, stage, target });

export interface Work {
  content: SetupContent;
  /** Changes the settings; a mark joins steps of the same kind into one that can be undone. */
  setSettings: (settings: Settings, mark?: string | null) => void;
  setDesign: (design: OwnDesign | null, mark?: string | null) => void;
  change: (rest: Partial<Rest>) => void;
  /** Something differs from what is saved. */
  isChanged: boolean;
  /** Goes back to what is saved. */
  revert: () => void;
  undo: (() => void) | null;
  redo: (() => void) | null;
}

/** The setup somebody is working on: settings and code with undo, and everything around them. What differs from the saved one stays in this tab. */
export function useWork(place: string, saved: SetupContent = EMPTY_CONTENT, begin: (content: SetupContent) => SetupContent = (content) => content): Work {
  const [begun] = useState(() => begin(storedWork(place) ?? saved));
  const [history, setHistory] = useState(() => historyOf<Undoable>({ settings: begun.settings, design: begun.design }));
  const [rest, setRest] = useState<Rest>(() => restOf(begun));
  const content = useMemo<SetupContent>(() => ({ ...rest, ...history.present }), [rest, history.present]);
  const isChanged = useMemo(() => !isSameContent(content, saved), [content, saved]);
  useEffect(() => {
    const timer = setTimeout(() => storeWork(place, isChanged ? content : null), LATER_MS);
    return () => clearTimeout(timer);
  }, [place, content, isChanged]);
  const setSettings = useCallback((settings: Settings, mark: string | null = null) => setHistory((before) => commit(before, { ...before.present, settings }, mark)), []);
  const setDesign = useCallback((design: OwnDesign | null, mark: string | null = null) => setHistory((before) => commit(before, { ...before.present, design }, mark)), []);
  const change = useCallback((next: Partial<Rest>) => setRest((before) => ({ ...before, ...next })), []);
  const revert = useCallback(() => {
    setHistory((before) => commit(before, { settings: saved.settings, design: saved.design }, null));
    setRest(restOf(saved));
  }, [saved]);
  return { content, setSettings, setDesign, change, isChanged, revert, undo: history.past.length ? () => setHistory(undo) : null, redo: history.future.length ? () => setHistory(redo) : null };
}
