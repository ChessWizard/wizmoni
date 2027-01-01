import { keyHint, keyReaches, keyState } from '@/core/api/keys';
import type { Access, Area } from '@/core/auth/claims';
import { permits } from '@/core/auth/claims';
import type { SdkReadiness, SdkSubject, SubjectKind, SubjectReadiness } from '@/core/sdk/setup';
import { chatConfigOf } from '@/core/webchat/config';
import type { WebSettings } from '@/core/webchat/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { apiUrl } from '@/services/api/address';
import { publishableKeysFor } from '@/services/api/keys';
import { liveApiServers } from '@/services/api/servers';
import { channelSettings } from '@/services/bots/channels';
import { botRecord } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';

/** Every bot the way a page would show it. One without a web chat gets the settings a new one starts with. */
export async function sdkBots(): Promise<SdkSubject[]> {
  const rows = await prisma.bot.findMany({ orderBy: { name: 'asc' }, include: { channels: { where: { provider: 'web' }, orderBy: { createdAt: 'asc' }, take: 1 } } });
  return rows.map((row) => {
    const bot = botRecord(row);
    const channel = row.channels[0];
    const stored = channel ? channelSettings(channel, webSettingsSchema) : null;
    const web: WebSettings = stored ?? webSettingsSchema.parse({ visitors: bot.audience === 'external' ? 'anyone' : 'signed' });
    return { kind: 'bot', id: bot.id, name: bot.name, about: bot.description, isOn: bot.enabled, channelId: stored && channel ? channel.id : null, isWebOn: Boolean(stored && channel?.enabled), config: chatConfigOf({ bot, settings: web }), web };
  });
}

const SOURCES: Partial<Record<SubjectKind, { area: Area; list: () => Promise<SdkSubject[]> }>> = {
  bot: { area: 'bots', list: sdkBots },
};

export async function sdkSubjects(access: Access): Promise<SdkSubject[]> {
  const open = Object.values(SOURCES).filter(({ area }) => permits(access, area, 'view'));
  return (await Promise.all(open.map(({ list }) => list()))).flat();
}

export async function sdkReadiness(): Promise<SdkReadiness> {
  const { count, strangers, versions } = await liveApiServers();
  return { apiUrl: apiUrl(), servers: count, strangers, versions };
}

/** The keys that reach a bot, and whether a site has shown its chat yet. */
export async function botReadiness(botId: string, may: { keys: boolean }, now = Date.now()): Promise<SubjectReadiness> {
  const visit = (order: 'asc' | 'desc') => prisma.apiSession.findFirst({ where: { botId, key: { trial: false } }, orderBy: { createdAt: order }, select: { createdAt: true, origin: true } });
  const [pageKeys, secret, first, last] = await Promise.all([
    publishableKeysFor(botId),
    may.keys ? prisma.apiKey.findMany({ where: { kind: 'secret', trial: false, revokedAt: null }, orderBy: { createdAt: 'desc' }, take: 250 }) : [],
    visit('asc'),
    visit('desc'),
  ]);
  return {
    pageKeys,
    serverKeys: secret.filter((row) => keyState(row, now) === 'active' && keyReaches(row, botId)).map((row) => ({ id: row.id, name: row.name, hint: keyHint(row), scopes: row.scopes })),
    visits: first && last ? { first: first.createdAt.getTime(), last: last.createdAt.getTime(), origin: last.origin } : null,
  };
}
