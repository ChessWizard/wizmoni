import type { Feature } from '@/core/auth/features';

export const BOT_TABS = ['overview', 'identity', 'claude', 'flows', 'access', 'knowledge', 'sources', 'channels', 'conversations', 'meetings', 'storage'] as const;
export type BotTab = (typeof BOT_TABS)[number];

export const BOT_TAB_FEATURE: Partial<Record<BotTab, Feature>> = {
  identity: 'bots.manage',
  claude: 'bots.claude',
  flows: 'bots.flows',
  access: 'bots.manage',
  knowledge: 'bots.knowledge',
  sources: 'bots.sources',
  channels: 'bots.channels',
  conversations: 'bots.conversations',
  meetings: 'bots.meetings',
  storage: 'bots.storage',
};
