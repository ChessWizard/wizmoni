import { Prisma } from '@prisma/client';
import type { BotConversation, BotMessage } from '@prisma/client';
import { SHARED_LIMITS, sharedFiles } from '@/core/bots/files';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import type { WhatsAppDelivery } from '@/core/whatsapp/events';
import { deliveryAdvances } from '@/core/whatsapp/events';
import { CONVERSATION_STATUSES, HISTORY_TURNS, dayKey } from '@/core/bots/model';
import { authoredTurn } from '@/core/bots/prompt';
import { prisma } from '@/services/db/client';
import type { RecentTurn } from './shared-files';
import { recordSourceUses, sourcesOf } from './source-log';

export const MESSAGE_ROLES = ['user', 'bot', 'agent', 'note'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export interface ConversationOpen {
  botId: string;
  channelId: string | null;
  provider: BotProvider;
  externalKey: string;
  title: string;
  contactName: string;
  contactKey: string;
  userId: string | null;
  projectId: string | null;
  testId?: string | null;
}

export async function openConversation(input: ConversationOpen): Promise<BotConversation> {
  return prisma.botConversation.upsert({
    where: { botId_provider_externalKey: { botId: input.botId, provider: input.provider, externalKey: input.externalKey } },
    create: { ...input, title: input.title.slice(0, 160) || input.contactName || input.externalKey },
    update: { channelId: input.channelId, ...(input.contactName ? { contactName: input.contactName } : {}), ...(input.userId ? { userId: input.userId } : {}) },
  });
}

export async function findConversation(botId: string, provider: BotProvider, externalKey: string): Promise<BotConversation | null> {
  return prisma.botConversation.findUnique({ where: { botId_provider_externalKey: { botId, provider, externalKey } } });
}

export async function appendMessage(conversationId: string, input: { role: MessageRole; author: string; text: string; externalId?: string | null; meta?: object | null; at?: Date }): Promise<BotMessage | null> {
  const at = input.at ?? new Date();
  try {
    const [message] = await prisma.$transaction([
      prisma.botMessage.create({ data: { conversationId, role: input.role, author: input.author.slice(0, 200), text: input.text, externalId: input.externalId ?? null, ...(input.meta ? { meta: input.meta } : {}), createdAt: at } }),
      prisma.botConversation.update({ where: { id: conversationId }, data: { messageCount: { increment: 1 }, lastMessageAt: at } }),
    ]);
    return message;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
    throw error;
  }
}

export async function appendAnswer(botId: string, conversationId: string, input: { author: string; text: string; externalId?: string | null; meta: object }): Promise<BotMessage | null> {
  const message = await appendMessage(conversationId, { role: 'bot', author: input.author, text: input.text, externalId: input.externalId ?? null, meta: input.meta });
  if (message) await recordSourceUses({ botId, conversationId, messageId: message.id, sources: sourcesOf(input.meta), at: message.createdAt });
  return message;
}

export async function recordDelivery(channelId: string, update: WhatsAppDelivery): Promise<boolean> {
  const row = await prisma.botMessage.findFirst({ where: { externalId: update.id, role: { in: ['bot', 'agent'] }, conversation: { channelId } }, select: { id: true, meta: true } });
  if (!row) return false;
  const meta = row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {};
  if (!deliveryAdvances(meta.delivery, update.state)) return false;
  await prisma.botMessage.update({ where: { id: row.id }, data: { meta: { ...meta, delivery: update.state, deliveryAt: update.at, ...(update.error ? { deliveryError: update.error } : {}) } as Prisma.InputJsonObject } });
  return true;
}

export async function messageSeen(conversationId: string, externalId: string): Promise<boolean> {
  return Boolean(await prisma.botMessage.findUnique({ where: { conversationId_externalId: { conversationId, externalId } }, select: { id: true } }));
}

export async function recentTurns(conversationId: string, limit = HISTORY_TURNS, now = Date.now()): Promise<RecentTurn[]> {
  const rows = await prisma.botMessage.findMany({ where: { conversationId, role: { in: ['user', 'bot', 'agent'] } }, orderBy: { createdAt: 'desc' }, take: limit, select: { role: true, author: true, text: true, meta: true, createdAt: true } });
  const turns: RecentTurn[] = rows.reverse().map((row) => {
    if (row.role !== 'user') return { role: 'assistant' as const, content: row.text };
    const shared = now - row.createdAt.getTime() < SHARED_LIMITS.days * 86_400_000 ? sharedFiles(row.meta) : [];
    return { role: 'user' as const, content: authoredTurn(row.author, row.text), ...(shared.length ? { shared } : {}) };
  });
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns;
}

export async function setConversationStatus(id: string, status: ConversationStatus): Promise<void> {
  await prisma.botConversation.update({ where: { id }, data: { status } });
}

export async function setConversationProject(id: string, projectId: string | null): Promise<void> {
  await prisma.botConversation.update({ where: { id }, data: { projectId } });
}

export function isConversationStatus(value: string): value is ConversationStatus {
  return (CONVERSATION_STATUSES as readonly string[]).includes(value);
}

export async function countUsage(botId: string, key: string, now = Date.now()): Promise<{ bot: number; contact: number }> {
  const day = dayKey(now);
  const bump = (item: string) =>
    prisma.botUsage.upsert({
      where: { botId_day_key: { botId, day, key: item } },
      create: { botId, day, key: item, messages: 1 },
      update: { messages: { increment: 1 } },
    });
  const [bot, contact] = await prisma.$transaction([bump(''), bump(key)]);
  return { bot: bot.messages, contact: contact.messages };
}

export async function countFlowTurn(botId: string, contactKey: string, now = Date.now()): Promise<number> {
  const day = dayKey(now);
  const key = `flow:${contactKey}`;
  const row = await prisma.botUsage.upsert({ where: { botId_day_key: { botId, day, key } }, create: { botId, day, key, messages: 1 }, update: { messages: { increment: 1 } } });
  return row.messages;
}

export async function usedToday(botIds: readonly string[], now = Date.now()): Promise<Map<string, number>> {
  const rows = await prisma.botUsage.findMany({ where: { botId: { in: [...botIds] }, day: dayKey(now), key: '' } });
  return new Map(rows.map((row) => [row.botId, row.messages]));
}

export async function pruneBotUsage(keepDays = 35, now = Date.now()): Promise<void> {
  await prisma.botUsage.deleteMany({ where: { day: { lt: dayKey(now - keepDays * 86_400_000) } } });
}

export async function sessionFor(conversationId: string, project: { id: string; name: string }, userId: string, title: string): Promise<string> {
  const existing = await prisma.botSession.findUnique({ where: { conversationId_projectId: { conversationId, projectId: project.id } }, select: { sessionId: true } });
  if (existing) return existing.sessionId;
  const session = await prisma.chatSession.create({ data: { projectId: project.id, title: title.slice(0, 120), engine: 'api', createdById: userId } });
  try {
    await prisma.botSession.create({ data: { conversationId, projectId: project.id, sessionId: session.id } });
    return session.id;
  } catch (error) {
    await prisma.chatSession.delete({ where: { id: session.id } }).catch(() => undefined);
    const raced = await prisma.botSession.findUnique({ where: { conversationId_projectId: { conversationId, projectId: project.id } }, select: { sessionId: true } });
    if (raced) return raced.sessionId;
    throw error;
  }
}

export async function conversationOfSession(botId: string, sessionId: string): Promise<BotConversation | null> {
  const row = await prisma.botSession.findUnique({ where: { sessionId }, include: { conversation: true } });
  return row && row.conversation.botId === botId ? row.conversation : null;
}

export interface ConversationListItem {
  id: string;
  provider: string;
  title: string;
  contactName: string;
  status: string;
  messageCount: number;
  lastMessageAt: number;
  createdAt: number;
}

export async function listConversations(botId: string, filter: { provider?: BotProvider | null; status?: ConversationStatus | null; tests?: boolean; query?: string | null; cursor?: string | null; take?: number }): Promise<{ items: ConversationListItem[]; next: string | null }> {
  const take = Math.min(100, Math.max(1, filter.take ?? 30));
  const query = filter.query?.trim();
  const rows = await prisma.botConversation.findMany({
    where: {
      botId,
      testId: filter.tests ? { not: null } : null,
      ...(filter.provider ? { provider: filter.provider } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(query ? { OR: [{ title: { contains: query, mode: 'insensitive' } }, { contactName: { contains: query, mode: 'insensitive' } }, { messages: { some: { text: { contains: query, mode: 'insensitive' } } } }] } : {}),
    },
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
  });
  const items = rows.slice(0, take).map((row) => ({
    id: row.id,
    provider: row.provider,
    title: row.title,
    contactName: row.contactName,
    status: row.status,
    messageCount: row.messageCount,
    lastMessageAt: row.lastMessageAt.getTime(),
    createdAt: row.createdAt.getTime(),
  }));
  return { items, next: rows.length > take ? (items.at(-1)?.id ?? null) : null };
}

export interface MessageView {
  id: string;
  role: MessageRole;
  author: string;
  text: string;
  meta: Record<string, unknown> | null;
  createdAt: number;
}

export async function conversationDetail(botId: string, id: string): Promise<{ conversation: BotConversation; messages: MessageView[] } | null> {
  const conversation = await prisma.botConversation.findFirst({ where: { id, botId } });
  if (!conversation) return null;
  const rows = await prisma.botMessage.findMany({ where: { conversationId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 2000 });
  return {
    conversation,
    messages: rows.map((row) => ({
      id: row.id,
      role: (MESSAGE_ROLES as readonly string[]).includes(row.role) ? (row.role as MessageRole) : 'note',
      author: row.author,
      text: row.text,
      meta: row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : null,
      createdAt: row.createdAt.getTime(),
    })),
  };
}

export async function deleteConversation(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botConversation.deleteMany({ where: { id, botId } });
  return count > 0;
}
