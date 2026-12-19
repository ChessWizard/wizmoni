import type { MessageKey } from '@/shared/i18n/translate';

export function pageState(page: { live: boolean; changed: boolean }): { tone: 'ok' | 'warn' | 'muted'; key: MessageKey } {
  if (page.live && page.changed) return { tone: 'warn', key: 'help.state.changed' };
  if (page.live) return { tone: 'ok', key: 'help.state.live' };
  return { tone: 'muted', key: 'help.state.draft' };
}
