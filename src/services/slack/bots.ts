import type { SlackBot } from '@prisma/client';
import type { SlackConfig, SlackSecret } from '@/core/slack/model';
import { dayKey, slackConfigSchema, slackSecretSchema } from '@/core/slack/model';
import { decryptJson, encryptJson, maskSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';

export interface BotRecord {
  id: string;
  name: string;
  enabled: boolean;
  config: SlackConfig;
  teamId: string | null;
  teamName: string | null;
  botUserId: string | null;
  status: string;
  lastError: string | null;
  connectedAt: number | null;
  updatedAt: number;
}

export interface BotView extends BotRecord {
  botTokenHint: string | null;
  appTokenHint: string | null;
  usedToday: number;
}

export function botRecord(row: SlackBot): BotRecord {
  const parsed = slackConfigSchema.safeParse(row.config);
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    config: parsed.success ? parsed.data : slackConfigSchema.parse({ projectIds: ['-'] }),
    teamId: row.teamId,
    teamName: row.teamName,
    botUserId: row.botUserId,
    status: row.status,
    lastError: row.lastError,
    connectedAt: row.connectedAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
  };
}

export function botSecret(row: Pick<SlackBot, 'secret'>): SlackSecret | null {
  const parsed = slackSecretSchema.safeParse(decryptJson(row.secret));
  return parsed.success ? parsed.data : null;
}

export async function listBotViews(now = Date.now()): Promise<BotView[]> {
  const [rows, usage] = await Promise.all([prisma.slackBot.findMany({ orderBy: { name: 'asc' } }), prisma.slackUsage.findMany({ where: { day: dayKey(now), userKey: '' } })]);
  return rows.map((row) => {
    const secret = botSecret(row);
    return {
      ...botRecord(row),
      botTokenHint: secret ? maskSecret(secret.botToken) : null,
      appTokenHint: secret ? maskSecret(secret.appToken) : null,
      usedToday: usage.find((item) => item.botId === row.id)?.messages ?? 0,
    };
  });
}

export async function enabledBots(): Promise<SlackBot[]> {
  return prisma.slackBot.findMany({ where: { enabled: true } });
}

export async function saveBot(input: { id: string | null; name: string; enabled: boolean; config: SlackConfig; botToken: string; appToken: string; identity: { teamId: string; teamName: string; botUserId: string } | null; actorId: string }): Promise<BotRecord> {
  const stored = input.id ? await prisma.slackBot.findUnique({ where: { id: input.id } }) : null;
  if (input.id && !stored) throw new Error('slack.error.missing');
  const previous = stored ? botSecret(stored) : null;
  const secret = slackSecretSchema.parse({ botToken: input.botToken || previous?.botToken || '', appToken: input.appToken || previous?.appToken || '' });
  const data = {
    name: input.name,
    enabled: input.enabled,
    config: input.config as object,
    secret: encryptJson(secret),
    ...(input.identity ? { teamId: input.identity.teamId, teamName: input.identity.teamName, botUserId: input.identity.botUserId } : {}),
    status: 'idle',
    lastError: null,
  };
  const row = stored ? await prisma.slackBot.update({ where: { id: stored.id }, data }) : await prisma.slackBot.create({ data: { ...data, createdById: input.actorId } });
  return botRecord(row);
}

export async function botUsingApp(identity: { teamId: string; botUserId: string }, exceptId: string | null): Promise<string | null> {
  const other = await prisma.slackBot.findFirst({ where: { teamId: identity.teamId, botUserId: identity.botUserId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
  return other?.name ?? null;
}

export async function tokensFor(id: string | null, input: { botToken: string; appToken: string }): Promise<{ botToken: string; appToken: string } | null> {
  const stored = id ? await prisma.slackBot.findUnique({ where: { id } }) : null;
  const previous = stored ? botSecret(stored) : null;
  const botToken = input.botToken || previous?.botToken || '';
  const appToken = input.appToken || previous?.appToken || '';
  return botToken && appToken ? { botToken, appToken } : null;
}

export async function setBotState(id: string, state: { status: string; lastError?: string | null; connectedAt?: Date | null }): Promise<void> {
  await prisma.slackBot.updateMany({ where: { id }, data: { status: state.status, ...(state.lastError !== undefined ? { lastError: state.lastError } : {}), ...(state.connectedAt !== undefined ? { connectedAt: state.connectedAt } : {}) } });
}

export async function countMessage(botId: string, userKey: string, now = Date.now()): Promise<{ bot: number; user: number }> {
  const day = dayKey(now);
  const bump = (key: string) =>
    prisma.slackUsage.upsert({
      where: { botId_day_userKey: { botId, day, userKey: key } },
      create: { botId, day, userKey: key, messages: 1 },
      update: { messages: { increment: 1 } },
    });
  const [bot, user] = await prisma.$transaction([bump(''), bump(userKey)]);
  return { bot: bot.messages, user: user.messages };
}

export async function pruneUsage(keepDays = 35, now = Date.now()): Promise<void> {
  await prisma.slackUsage.deleteMany({ where: { day: { lt: dayKey(now - keepDays * 86_400_000) } } });
}
