import type { BotChannel } from '@prisma/client';
import type { Amount } from '@/core/bots/amounts';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS, dayKey } from '@/core/bots/model';
import type { MeetSettings } from '@/core/meet/model';
import { meetSecretSchema, meetSettingsSchema } from '@/core/meet/model';
import type { SlackSettings } from '@/core/slack/model';
import { slackSecretSchema, slackSettingsSchema, slackStoredSchema } from '@/core/slack/model';
import type { WebSettings } from '@/core/webchat/model';
import { webSettingsSchema } from '@/core/webchat/model';
import type { WhatsAppSettings } from '@/core/whatsapp/model';
import { gatewaySecretSchema, numberLabel, webhookAddress, whatsappSecretSchema, whatsappSettingsSchema, whatsappStoredSchema } from '@/core/whatsapp/model';
import { apiUrl } from '@/services/api/address';
import { publishableKeysFor } from '@/services/api/keys';
import { liveApiServers } from '@/services/api/servers';
import { maskSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { publicUrl } from '@/services/paths';
import { anthropicKey } from '@/services/settings/settings';
import { messageAmount, talkAmount } from './amounts';
import { channelSecret, channelSettings } from './channels';
import type { ConversationListItem } from './conversation-reads';
import { listConversations } from './conversation-reads';
import { meetingCounts } from './meetings';
import { sourceCount } from './sources';
import type { BotRecord, BotSummary, GrantView, KnowledgeView } from './repo';
import { botById, botGrants, botKnowledge, listBotSummaries } from './repo';

export interface SlackChannelView {
  settings: SlackSettings;
  teamName: string;
  botTokenHint: string | null;
  appTokenHint: string | null;
}

export interface WhatsAppChannelView {
  settings: WhatsAppSettings;
  displayPhone: string;
  verifiedName: string;
  accessTokenHint: string | null;
  appSecretHint: string | null;
  verifyToken: string | null;
  apiKeyHint: string | null;
  templateTokenHint: string | null;
  webhookSecret: string | null;
  webhookUrl: string | null;
  defaultWebhookUrl: string | null;
}

export interface MeetChannelView {
  settings: MeetSettings;
  apiKeyHint: string | null;
  webhookSecretHint: string | null;
  statusSecretHint: string | null;
  webhookUrl: string | null;
}

export interface WebChannelView {
  settings: WebSettings;
}

export interface SiteView {
  keys: { id: string; name: string; value: string; origins: string[] }[];
  apiUrl: string | null;
  servers: number;
}

export interface ChannelView {
  id: string;
  provider: BotProvider;
  enabled: boolean;
  status: string;
  needsKeys: boolean;
  lastError: string | null;
  connectedAt: number | null;
  lastEventAt: number | null;
  slack: SlackChannelView | null;
  whatsapp: WhatsAppChannelView | null;
  meet: MeetChannelView | null;
  web: WebChannelView | null;
}

export interface BotStats {
  usedToday: number;
  conversations7d: Amount;
  messages7d: Amount;
  handoffs: Amount;
  total: Amount;
  meetings: number;
  liveMeetings: number;
  openItems: number;
}

export interface ProjectOption {
  id: string;
  slug: string;
  name: string;
  resources: { id: string; name: string; kind: string }[];
}

export interface BotDetail {
  bot: BotRecord;
  grants: GrantView[];
  knowledge: KnowledgeView[];
  channels: ChannelView[];
  stats: BotStats;
  recent: ConversationListItem[];
  projects: ProjectOption[];
  users: { id: string; name: string; email: string }[];
  gcpCredentials: { id: string; name: string; project: string }[];
  keyReady: boolean;
  jobsOn: boolean;
  webhookBase: string | null;
  site: SiteView | null;
  sourceCount: number;
  flowCount: number;
  store: string | null;
}

export function jobsOn(): boolean {
  return (process.env.WIZMONI_JOBS ?? 'on').toLowerCase() !== 'off';
}

function providerOf(value: string): BotProvider {
  return (BOT_PROVIDERS as readonly string[]).includes(value) ? (value as BotProvider) : 'slack';
}

export function channelView(row: BotChannel): ChannelView {
  let slack: SlackChannelView | null = null;
  if (row.provider === 'slack') {
    const stored = channelSettings(row, slackStoredSchema) ?? slackStoredSchema.parse({});
    const secret = channelSecret(row, slackSecretSchema);
    slack = { settings: slackSettingsSchema.parse(stored), teamName: stored.teamName, botTokenHint: secret ? maskSecret(secret.botToken) : null, appTokenHint: secret ? maskSecret(secret.appToken) : null };
  }
  let whatsapp: WhatsAppChannelView | null = null;
  const number = row.provider === 'whatsapp' ? channelSettings(row, whatsappStoredSchema) : null;
  if (number) {
    const meta = number.via === 'meta' ? channelSecret(row, whatsappSecretSchema) : null;
    const gateway = number.via === 'gateway' ? channelSecret(row, gatewaySecretSchema) : null;
    whatsapp = {
      settings: whatsappSettingsSchema.parse(number),
      displayPhone: numberLabel(number),
      verifiedName: number.verifiedName,
      accessTokenHint: meta ? maskSecret(meta.accessToken) : null,
      appSecretHint: meta ? maskSecret(meta.appSecret) : null,
      verifyToken: meta?.verifyToken ?? null,
      apiKeyHint: gateway ? maskSecret(gateway.apiKey) : null,
      templateTokenHint: gateway?.templateToken ? maskSecret(gateway.templateToken) : null,
      webhookSecret: gateway?.webhookSecret ?? null,
      webhookUrl: webhookAddress(number.webhookBase, `/api/bots/whatsapp/${row.id}`) ?? publicUrl(`/api/bots/whatsapp/${row.id}`) ?? null,
      defaultWebhookUrl: publicUrl(`/api/bots/whatsapp/${row.id}`) ?? null,
    };
  }
  let meet: MeetChannelView | null = null;
  const room = row.provider === 'meet' ? channelSettings(row, meetSettingsSchema) : null;
  if (room) {
    const secret = channelSecret(row, meetSecretSchema);
    meet = {
      settings: room,
      apiKeyHint: secret ? maskSecret(secret.apiKey) : null,
      webhookSecretHint: secret ? maskSecret(secret.webhookSecret) : null,
      statusSecretHint: secret?.statusSecret ? maskSecret(secret.statusSecret) : null,
      webhookUrl: publicUrl(`/api/bots/meet/${row.id}`) ?? null,
    };
  }
  const site = row.provider === 'web' ? channelSettings(row, webSettingsSchema) : null;
  return {
    id: row.id,
    provider: providerOf(row.provider),
    enabled: row.enabled,
    status: row.status,
    needsKeys: !row.secret,
    lastError: row.lastError,
    connectedAt: row.connectedAt?.getTime() ?? null,
    lastEventAt: row.lastEventAt?.getTime() ?? null,
    slack,
    whatsapp,
    meet,
    web: site ? { settings: site } : null,
  };
}

async function siteView(botId: string): Promise<SiteView> {
  const [keys, servers] = await Promise.all([publishableKeysFor(botId), liveApiServers()]);
  return { keys, apiUrl: apiUrl(), servers: servers.count };
}

/** The page of a bot carries more than every role may see. What belongs to a closed tab is left out before it reaches the browser. */
export function visibleDetail(data: BotDetail, may: { manage: boolean; channels: boolean; knowledge: boolean }): BotDetail {
  return {
    ...data,
    projects: may.manage ? data.projects : [],
    knowledge: may.knowledge ? data.knowledge : data.knowledge.map((entry) => ({ ...entry, title: '', content: '' })),
    ...(may.channels
      ? {}
      : {
          users: [],
          gcpCredentials: [],
          webhookBase: null,
          site: null,
          channels: data.channels.map((channel) => ({
            ...channel,
            slack: channel.slack ? { ...channel.slack, botTokenHint: null, appTokenHint: null } : null,
            whatsapp: channel.whatsapp ? { ...channel.whatsapp, accessTokenHint: null, appSecretHint: null, verifyToken: null, apiKeyHint: null, templateTokenHint: null, webhookSecret: null, webhookUrl: null, defaultWebhookUrl: null, settings: { ...channel.whatsapp.settings, allowList: [] } } : null,
            meet: channel.meet ? { ...channel.meet, apiKeyHint: null, webhookSecretHint: null, statusSecretHint: null, webhookUrl: null } : null,
          })),
        }),
  };
}

export async function botsOverview(now = Date.now()): Promise<{ bots: BotSummary[]; usedToday: Record<string, number>; keyReady: boolean; jobsOn: boolean }> {
  const [bots, usage, key] = await Promise.all([listBotSummaries(now), prisma.botUsage.findMany({ where: { day: dayKey(now), key: '' } }), anthropicKey()]);
  return { bots, usedToday: Object.fromEntries(usage.map((row) => [row.botId, row.messages])), keyReady: Boolean(key.key), jobsOn: jobsOn() };
}

async function botStats(botId: string, now: number): Promise<BotStats> {
  const since = new Date(now - 7 * 86_400_000);
  const [usage, conversations7d, messages7d, handoffs, total, meetings] = await Promise.all([
    prisma.botUsage.findUnique({ where: { botId_day_key: { botId, day: dayKey(now), key: '' } } }),
    talkAmount(botId, { since }),
    messageAmount(botId, { since, role: 'user' }),
    talkAmount(botId, { status: 'handoff' }),
    talkAmount(botId),
    meetingCounts(botId),
  ]);
  return { usedToday: usage?.messages ?? 0, conversations7d, messages7d, handoffs, total, meetings: meetings.total, liveMeetings: meetings.live, openItems: meetings.openItems };
}

export async function botDetail(id: string, now = Date.now()): Promise<BotDetail | null> {
  const bot = await botById(id);
  if (!bot) return null;
  const [grants, knowledge, channels, stats, recent, projects, users, key, credentials, sources, flows, store] = await Promise.all([
    botGrants(id),
    botKnowledge(id),
    prisma.botChannel.findMany({ where: { botId: id }, orderBy: { createdAt: 'asc' } }),
    botStats(id, now),
    listConversations(id, { take: 6 }),
    prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true, resources: { select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } } } }),
    prisma.user.findMany({ where: { disabled: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, email: true } }),
    anthropicKey(),
    prisma.credential.findMany({ where: { kind: { in: [...GCP_CREDENTIAL_KINDS] } }, orderBy: { name: 'asc' }, select: { id: true, name: true, project: { select: { name: true } } } }),
    sourceCount(id),
    prisma.botFlow.count({ where: { botId: id } }),
    bot.storeId ? prisma.botStore.findUnique({ where: { id: bot.storeId }, select: { name: true } }) : null,
  ]);
  const site = channels.some((channel) => channel.provider === 'web') ? await siteView(id) : null;
  return {
    bot,
    grants,
    knowledge,
    channels: channels.map(channelView),
    stats,
    recent: recent.items,
    projects,
    users,
    gcpCredentials: credentials.map((credential) => ({ id: credential.id, name: credential.name, project: credential.project.name })),
    keyReady: Boolean(key.key),
    jobsOn: jobsOn(),
    webhookBase: publicUrl('') ?? null,
    site,
    sourceCount: sources,
    flowCount: flows,
    store: store?.name ?? null,
  };
}
