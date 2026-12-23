'use client';

import { useMemo, useSyncExternalStore } from 'react';
import type { FlowForm } from '@/core/botflow/model';
import { flowFormSchema } from '@/core/botflow/model';

export interface LocalDraft {
  revision: number;
  at: number;
  form: FlowForm;
}

const keyOf = (flowId: string) => `wizmoni.flow-draft.${flowId}`;

function readRaw(flowId: string): string | null {
  try {
    return window.localStorage.getItem(keyOf(flowId));
  } catch {
    return null;
  }
}

export function parseDraft(raw: string | null): LocalDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { revision?: unknown; at?: unknown; form?: unknown };
    const form = flowFormSchema.safeParse(value.form);
    return form.success && typeof value.revision === 'number' && typeof value.at === 'number' ? { revision: value.revision, at: value.at, form: form.data } : null;
  } catch {
    return null;
  }
}

export function writeDraft(flowId: string, draft: LocalDraft): void {
  try {
    window.localStorage.setItem(keyOf(flowId), JSON.stringify(draft));
  } catch {
    return;
  }
}

export function dropDraft(flowId: string): void {
  try {
    window.localStorage.removeItem(keyOf(flowId));
  } catch {
    return;
  }
}

const never = () => () => undefined;

export function useFoundDraft(flowId: string, looking: boolean): LocalDraft | null {
  const raw = useSyncExternalStore(
    never,
    () => (looking ? readRaw(flowId) : null),
    () => null,
  );
  return useMemo(() => parseDraft(raw), [raw]);
}

export function useNarrow(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
