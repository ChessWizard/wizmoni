'use client';

import type { MouseEvent } from 'react';
import { Icon } from '@/shared/ui/icons';

export const HELP_MODE_KEY = 'wizmoni.hc-mode';

export function HelpModeToggle({ label }: { label: string }) {
  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const root = event.currentTarget.closest('.hc-root');
    if (!root) return;
    const shown = root.getAttribute('data-hc-mode') ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = shown === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-hc-mode', next);
    if (root.hasAttribute('data-hc-preview')) return;
    try {
      window.localStorage.setItem(HELP_MODE_KEY, next);
    } catch (error) {
      void error;
    }
    document.documentElement.dataset.theme = next;
  };
  return (
    <button type="button" className="hc-mode-toggle" onClick={toggle} aria-label={label} title={label}>
      <Icon name="moon" size={15} className="hc-mode-moon" aria-hidden="true" />
      <Icon name="sun" size={15} className="hc-mode-sun" aria-hidden="true" />
    </button>
  );
}
