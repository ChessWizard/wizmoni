import { Prisma } from '@prisma/client';
import type { BotConversation, BotMessage } from '@prisma/client';
import { sharedFiles, spokenFiles } from '@/core/bots/files';
import { maskMeta, maskPersonal } from '@/core/bots/mask';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import type { ContactMove, MarketingChoice, MessageChange, WhatsAppDelivery } from '@/core/whatsapp/events';
import { deliveryAdvances } from '@/core/whatsapp/events';
import { CONVERSATION_STATUSES, dayKey } from '@/core/bots/model';
import { recordEvent } from '@/services/api/events';
import { prisma } from '@/services/db/client';
import { masksPersonal } from './repo';
import { recordSourceUses, sourcesOf } from './source-log';

export const MESSAGE_ROLES = ['user', 'bot', 'agent', 'note'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

const jsonOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

const ONE = { increment: 1 };

async function storedTitle(botId: string, title: string): Promise<string> {
  const masked = maskPersonal(title);
  return masked !== title && (await masksPersonal({ id: botId })) ? masked : title;
}

async function storedWords<T extends object>(conversationId: string, words: { text: string; meta: T | null }): Promise<{ text: string; meta: T | null }> {
  const masked = { text: maskPersonal(words.text), meta: words.meta ? maskMeta(words.meta) : null };
  const differs = masked.text !== words.text || JSON.stringify(masked.meta) !== JSON.stringify(words.meta);
  return differs && (await masksPersonal({ conversations: { some: { id: conversationId } } })) ? masked : words;
}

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
  meta?: object | null;
}

export async function openConversation({ meta, ...input }: ConversationOpen): Promise<BotConversation> {
  const where = { botId_provider_externalKey: { botId: input.botId, provider: input.provider, externalKey: input.externalKey } };
  const before = meta && input.provider === 'whatsapp' ? await prisma.botConversation.findUnique({ where, select: { meta: true } }) : null;
  const known = meta ? { meta: { ...jsonOf(before?.meta), ...meta } as Prisma.InputJsonObject } : {};
  const title = await storedTitle(input.botId, input.title.slice(0, 400));
  const row = await prisma.botConversation.upsert({
    where,
    create: { ...input, ...known, title: title.slice(0, 160) || input.contactName || input.externalKey },
    update: { unstored: ONE, channelId: input.channelId, ...known, ...(input.contactName ? { contactName: input.contactName } : {}), ...(input.userId ? { userId: input.userId } : {}) },
  });
  return row.title ? row : prisma.botConversation.update({ where: { id: row.id }, data: { title: title.slice(0, 160) || input.contactName || input.externalKey } });
}

export async function findConversation(botId: string, provider: BotProvider, externalKey: string): Promise<BotConversation | null> {
  return prisma.botConversation.findUnique({ where: { botId_provider_externalKey: { botId, provider, externalKey } } });
}

export async function appendMessage(conversationId: string, input: { role: MessageRole; author: string; text: string; externalId?: string | null; meta?: object | null; at?: Date }): Promise<BotMessage | null> {
  const at = input.at ?? new Date();
  const { text, meta } = await storedWords(conversationId, { text: input.text, meta: input.meta ?? null });
  try {
    const [message, conversation] = await prisma.$transaction([
      prisma.botMessage.create({ data: { conversationId, role: input.role, author: input.author.slice(0, 200), text, externalId: input.externalId ?? null, ...(meta ? { meta } : {}), createdAt: at } }),
      prisma.botConversation.update({ where: { id: conversationId }, data: { messageCount: ONE, unstored: ONE, lastMessageAt: at } }),
    ]);
    if (conversation && !conversation.testId) await recordEvent({ type: 'message.created', botId: conversation.botId, channel: conversation.provider, subjectId: conversationId, partId: message.id });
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

/** Changes a stored message and leaves the mark that sends it to the bot's own database again. */
export async function changeMessage(id: string, conversationId: string, change: { text?: string; meta: Record<string, unknown> }): Promise<BotMessage> {
  const words = await storedWords(conversationId, { text: change.text ?? '', meta: change.meta });
  const [message] = await prisma.$transaction([
    prisma.botMessage.update({ where: { id }, data: { ...(change.text === undefined ? {} : { text: words.text }), meta: words.meta as Prisma.InputJsonObject, unstored: ONE } }),
    prisma.botConversation.update({ where: { id: conversationId }, data: { unstored: ONE } }),
  ]);
  return message;
}

type MessagePatch = (message: { text: string; meta: Record<string, unknown> }) => { text?: string; meta: Record<string, unknown> } | null;

async function changeSent(channelId: string, externalId: string, roles: readonly MessageRole[], patch: MessagePatch): Promise<boolean> {
  const row = await prisma.botMessage.findFirst({ where: { externalId, role: { in: [...roles] }, conversation: { channelId } }, select: { id: true, text: true, meta: true, conversationId: true, conversation: { select: { botId: true, provider: true, testId: true } } } });
  const change = row ? patch({ text: row.text, meta: jsonOf(row.meta) }) : null;
  if (!row || !change) return false;
  await changeMessage(row.id, row.conversationId, change);
  if (row.conversation && !row.conversation.testId) await recordEvent({ type: 'message.updated', botId: row.conversation.botId, channel: row.conversation.provider, subjectId: row.conversationId, partId: row.id });
  return true;
}

export async function recordDelivery(channelId: string, update: WhatsAppDelivery): Promise<boolean> {
  return changeSent(channelId, update.id, ['bot', 'agent'], ({ meta }) => (deliveryAdvances(meta.delivery, update.state) ? { meta: { ...meta, delivery: update.state, deliveryAt: update.at, ...(update.error ? { deliveryError: update.error } : {}) } } : null));
}

function leaving(meta: Record<string, unknown>, name: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(meta).filter(([key]) => key !== name));
}

export async function recordReaction(channelId: string, id: string, emoji: string): Promise<boolean> {
  return changeSent(channelId, id, ['user', 'bot', 'agent'], ({ meta }) => ({ meta: { ...leaving(meta, 'reaction'), ...(emoji ? { reaction: emoji.slice(0, 16) } : {}) } }));
}

export async function recordChange(channelId: string, { id, text }: MessageChange): Promise<boolean> {
  return changeSent(channelId, id, ['user'], ({ meta }) => {
    if (meta.revoked) return null;
    if (text === null) return { text: '', meta: { ...leaving(meta, 'files'), revoked: true } };
    const files = sharedFiles(meta);
    return { text: files.length ? spokenFiles(files, text) : text, meta: { ...meta, edited: true } };
  });
}

async function threadsOf(channelId: string, number: string, keys: readonly string[]): Promise<BotConversation[]> {
  const known = keys.filter(Boolean);
  if (!known.length) return [];
  return prisma.botConversation.findMany({ where: { channelId, provider: 'whatsapp', testId: null, OR: [{ externalKey: { in: known.map((key) => `${number}:${key}`) } }, ...known.map((key) => ({ externalKey: { startsWith: `${number}:` }, meta: { path: ['phone'], equals: key } }))] }, orderBy: { lastMessageAt: 'desc' }, take: 5 });
}

export async function moveContact(channelId: string, number: string, move: ContactMove): Promise<string | null> {
  const [thread] = await threadsOf(channelId, number, move.from);
  const key = move.userId ?? move.phone;
  if (!thread || !key) return null;
  const externalKey = `${number}:${key}`;
  const free = externalKey === thread.externalKey || !(await findConversation(thread.botId, 'whatsapp', externalKey));
  if (!free) return null;
  await prisma.botConversation.update({ where: { id: thread.id }, data: { unstored: ONE, externalKey, contactKey: key, meta: { ...jsonOf(thread.meta), ...(move.phone ? { phone: move.phone } : {}) } as Prisma.InputJsonObject } });
  return thread.id;
}

export async function recordMarketing(channelId: string, number: string, choice: MarketingChoice): Promise<string | null> {
  const [thread] = await threadsOf(channelId, number, choice.keys);
  if (!thread) return null;
  await prisma.botConversation.update({ where: { id: thread.id }, data: { unstored: ONE, meta: { ...jsonOf(thread.meta), marketing: choice.stopped ? 'stopped' : 'allowed' } as Prisma.InputJsonObject } });
  return thread.id;
}

export async function messageByExternalId(conversationId: string, externalId: string): Promise<{ role: string; text: string } | null> {
  return prisma.botMessage.findUnique({ where: { conversationId_externalId: { conversationId, externalId } }, select: { role: true, text: true } });
}

export async function toldToday(conversationId: string, event: string, now = Date.now()): Promise<boolean> {
  return Boolean(await prisma.botMessage.findFirst({ where: { conversationId, role: 'bot', createdAt: { gte: new Date(`${dayKey(now)}T00:00:00.000Z`) }, meta: { path: ['event'], equals: event } }, select: { id: true } }));
}

export async function messageSeen(conversationId: string, externalId: string): Promise<boolean> {
  return Boolean(await prisma.botMessage.findUnique({ where: { conversationId_externalId: { conversationId, externalId } }, select: { id: true } }));
}

export async function setConversationStatus(id: string, status: ConversationStatus): Promise<void> {
  const row = await prisma.botConversation.update({ where: { id }, data: { status, unstored: ONE } });
  if (row && !row.testId) await recordEvent({ type: 'conversation.updated', botId: row.botId, channel: row.provider, subjectId: id });
}

export const ANSWER_LEASE_MS = 120_000;

/** One answer at a time per conversation, whichever server took the message. Null when another one is being written; otherwise call the result when the answer is stored. */
export async function holdAnswer(id: string, now = Date.now()): Promise<(() => Promise<void>) | null> {
  const free = { OR: [{ busyUntil: null }, { busyUntil: { lt: new Date(now) } }] };
  const { count } = await prisma.botConversation.updateMany({ where: { id, ...free }, data: { busyUntil: new Date(now + ANSWER_LEASE_MS) } });
  if (!count) return null;
  let beating: Promise<unknown> = Promise.resolve();
  const beat = setInterval(() => {
    beating = prisma.botConversation.updateMany({ where: { id }, data: { busyUntil: new Date(Date.now() + ANSWER_LEASE_MS) } }).catch(() => undefined);
  }, ANSWER_LEASE_MS / 3);
  beat.unref?.();
  return async () => {
    clearInterval(beat);
    await beating;
    await prisma.botConversation.updateMany({ where: { id }, data: { busyUntil: null } });
  };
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
