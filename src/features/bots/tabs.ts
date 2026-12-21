export const BOT_TABS = ['overview', 'identity', 'claude', 'access', 'knowledge', 'sources', 'channels', 'conversations', 'meetings'] as const;
export type BotTab = (typeof BOT_TABS)[number];

export function botTab(value: string | undefined): BotTab {
  return (BOT_TABS as readonly string[]).includes(value ?? '') ? (value as BotTab) : 'overview';
}
