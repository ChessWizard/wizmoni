import type { BotChannel } from '@prisma/client';
import type { WebSettings } from '@/core/webchat/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { channelSettings } from '@/services/bots/channels';
import type { BotRecord } from '@/services/bots/repo';
import { botRecord } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import { ShortCache } from './keys';

export interface Site {
  bot: BotRecord;
  channel: Pick<BotChannel, 'id' | 'enabled'>;
  settings: WebSettings;
}

const sites = new ShortCache<Site | null>();

export function forgetSites(): void {
  sites.drop();
}

/** The web chat of a bot, with a short memory: a busy site asks for it on every page view. */
export async function siteOf(botId: string): Promise<Site | null> {
  return sites.get(botId, async () => {
    const row = await prisma.botChannel.findFirst({ where: { botId, provider: 'web' }, include: { bot: true }, orderBy: { createdAt: 'asc' } });
    const settings = row ? channelSettings(row, webSettingsSchema) : null;
    return row && settings ? { bot: botRecord(row.bot), channel: { id: row.id, enabled: row.enabled }, settings } : null;
  });
}
