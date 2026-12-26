import type { BotChannel } from '@prisma/client';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS, dayKey } from '@/core/bots/model';
import type { MeetSettings } from '@/core/meet/model';
import { meetSecretSchema, meetSettingsSchema } from '@/core/meet/model';
import type { SlackSettings } from '@/core/slack/model';
import { slackSecretSchema, slackSettingsSchema, slackStoredSchema } from '@/core/slack/model';
import type { WhatsAppSettings } from '@/core/whatsapp/model';
import { gatewaySecretSchema, numberLabel, webhookAddress, whatsappSecretSchema, whatsappSettingsSchema, whatsappStoredSchema } from '@/core/whatsapp/model';
import { maskSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { publicUrl } from '@/services/paths';
import { anthropicKey } from '@/services/settings/settings';
import { channelSecret, channelSettings } from './channels';
import type { ConversationListItem } from './conversations';
import { listConversations } from './conversations';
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
}

export interface BotStats {
  usedToday: number;
  conversations7d: number;
  messages7d: number;
  handoffs: number;
  total: number;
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
  sourceCount: number;
  flowCount: number;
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
    prisma.botConversation.count({ where: { botId, testId: null, lastMessageAt: { gte: since } } }),
    prisma.botMessage.count({ where: { conversation: { botId, testId: null }, role: 'user', createdAt: { gte: since } } }),
    prisma.botConversation.count({ where: { botId, testId: null, status: 'handoff' } }),
    prisma.botConversation.count({ where: { botId, testId: null } }),
    meetingCounts(botId),
  ]);
  return { usedToday: usage?.messages ?? 0, conversations7d, messages7d, handoffs, total, meetings: meetings.total, liveMeetings: meetings.live, openItems: meetings.openItems };
}

export async function botDetail(id: string, now = Date.now()): Promise<BotDetail | null> {
  const bot = await botById(id);
  if (!bot) return null;
  const [grants, knowledge, channels, stats, recent, projects, users, key, credentials, sources, flows] = await Promise.all([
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
  ]);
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
    sourceCount: sources,
    flowCount: flows,
  };
}
