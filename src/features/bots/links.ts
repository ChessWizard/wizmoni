import type { AdvicePlace } from '@/core/bots/advice';
import type { BotTab } from './tabs';

const TAB: Partial<Record<AdvicePlace, BotTab>> = {
  identity: 'identity',
  access: 'access',
  knowledge: 'knowledge',
  sources: 'sources',
  channels: 'channels',
  flows: 'flows',
  conversations: 'conversations',
  meetings: 'meetings',
};

export function placeHref(place: AdvicePlace, botId: string | null, flowId: string | null = null): string | null {
  if (place === 'settings') return '/settings?tab=assistant';
  if (!botId) return null;
  if (flowId) return `/bots/${botId}/flows/${flowId}`;
  const tab = TAB[place];
  return tab ? `/bots/${botId}?tab=${tab}` : null;
}
