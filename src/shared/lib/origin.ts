'use client';

import { useSyncExternalStore } from 'react';
import { BASE_PATH } from './base-path';

export function useConsoleOrigin(configured: string | null): string {
  const browser = useSyncExternalStore(
    () => () => undefined,
    () => `${window.location.origin}${BASE_PATH}`,
    () => '',
  );
  return configured ?? browser;
}
