'use client';

import { useState, useTransition } from 'react';
import { describeError } from '@/core/format/errors';

export interface PageOf<T> {
  items: T[];
  next: string | null;
}

/**
 * A server-rendered first page plus whatever the person asked to see after it. When the
 * first page is rendered again (new rows on top), the pages loaded after it stay, and a
 * row that moved from one into the other is shown once.
 */
export function usePaged<T extends { id: string }>(first: PageOf<T>, load: (cursor: string) => Promise<PageOf<T>>) {
  const [more, setMore] = useState<PageOf<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const seen = new Set(first.items.map((item) => item.id));
  const items = more ? [...first.items, ...more.items.filter((item) => !seen.has(item.id))] : first.items;
  const next = more ? more.next : first.next;
  const loadMore = () => {
    if (!next || pending) return;
    start(async () => {
      try {
        const page = await load(next);
        setError(null);
        setMore((previous) => ({ items: [...(previous?.items ?? []), ...page.items], next: page.next }));
      } catch (failure) {
        setError(describeError(failure));
      }
    });
  };
  const update = (change: (item: T) => T) => setMore((previous) => (previous ? { ...previous, items: previous.items.map(change) } : previous));
  return { items, next, loadMore, pending, error, update, reset: () => setMore(null) };
}
