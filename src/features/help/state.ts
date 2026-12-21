import type { HelpTextStatus } from '@/core/help/status';
import type { MessageKey } from '@/shared/i18n/translate';

export function pageState(page: { live: boolean; changed: boolean }): { tone: 'ok' | 'warn' | 'muted'; key: MessageKey } {
  if (page.live && page.changed) return { tone: 'warn', key: 'help.state.changed' };
  if (page.live) return { tone: 'ok', key: 'help.state.live' };
  return { tone: 'muted', key: 'help.state.draft' };
}

export const STATUS_KEY: Record<HelpTextStatus, MessageKey> = {
  missing: 'help.status.missing',
  draft: 'help.status.draft',
  published: 'help.status.published',
  outdated: 'help.status.outdated',
};

export const STATUS_TONE: Record<HelpTextStatus, 'ok' | 'warn' | 'muted' | 'info'> = { missing: 'muted', draft: 'info', published: 'ok', outdated: 'warn' };

export function statusOf(page: { translations: { language: string; status: HelpTextStatus }[] }, language: string): HelpTextStatus {
  return page.translations.find((item) => item.language === language)?.status ?? 'missing';
}
