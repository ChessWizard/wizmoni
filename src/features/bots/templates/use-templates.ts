'use client';

import { useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import type { TemplateAccount } from '@/core/whatsapp/accounts';
import type { TemplateDefinition } from '@/core/whatsapp/templates';
import { fetchJson } from '@/shared/lib/fetcher';

interface Answer {
  accounts: TemplateAccount[];
  flows: TemplateDefinition[];
}

const NONE: readonly TemplateDefinition[] = [];

export interface TemplateLists {
  accounts: readonly TemplateAccount[] | null;
  flows: readonly TemplateDefinition[];
  busy: boolean;
  failed: boolean;
  refresh: () => void;
}

export function useTemplateLists(botId: string, on: boolean): TemplateLists {
  const [reading, setReading] = useState(false);
  const { data, error, isLoading, mutate } = useSWR<Answer>(on ? `/api/bots/templates/${botId}` : null, fetchJson, { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, dedupingInterval: 60_000 });
  const refresh = useCallback(() => {
    setReading(true);
    void mutate(fetchJson<Answer>(`/api/bots/templates/${botId}?fresh=1`), { revalidate: false })
      .catch(() => undefined)
      .finally(() => setReading(false));
  }, [botId, mutate]);
  const accounts = data?.accounts ?? null;
  const flows = data?.flows ?? NONE;
  const busy = isLoading || reading;
  const failed = Boolean(error);
  return useMemo(() => ({ accounts, flows, busy, failed, refresh }), [accounts, flows, busy, failed, refresh]);
}
