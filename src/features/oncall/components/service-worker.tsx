'use client';

import { useEffect } from 'react';
import { withBasePath } from '@/shared/lib/base-path';

export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register(withBasePath('/sw.js'), { scope: withBasePath('/') }).catch(() => undefined);
  }, []);
  return null;
}
