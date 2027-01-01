'use client';

import { useSyncExternalStore } from 'react';

export type ShownTheme = 'light' | 'dark';

const read = (): ShownTheme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function subscribe(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

export function useShownTheme(): ShownTheme {
  return useSyncExternalStore(subscribe, read, () => 'dark');
}
