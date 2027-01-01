import type { Prisma } from '@prisma/client';
import type { Amount } from '@/core/bots/amounts';
import { EXACT_TO, NOTHING, sumOf } from '@/core/bots/amounts';
import type { BotStorage, BotStorageInput } from '@/core/bots/storage';
import { storagePlan } from '@/core/bots/storage';
import type { Removal, StoreSize } from '@/core/bots/stores/model';
import { REPORT_STALE_MS } from '@/core/meet/model';
import { recordEvents } from '@/services/api/events';
import { prisma } from '@/services/db/client';
import { messageAmount, messagesIn, oldestHere, talkAmount } from './amounts';
import { storageOf } from './repo';
import type { Unread } from './stores/read';
import { StoreUnreachable, storedSize } from './stores/read';
import type { StoreView } from './stores/repo';
import { AGAIN_KIND, StoreProblem, checkStore, listStores, writeAgain } from './stores/repo';

const PART = 500;
const LINES = 2_000;
const BUDGET_MS = 25_000;

const jsonOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

async function storesOf(botId: string): Promise<string[]> {
  const away = { by: ['movedTo' as const], where: { botId, movedTo: { not: null } }, _count: { _all: true as const } };
  const [bot, talks, meetings] = await Promise.all([prisma.bot.findUnique({ where: { id: botId }, select: { storeId: true } }), prisma.botConversation.groupBy(away), prisma.botMeeting.groupBy(away)]);
  return [...new Set([bot?.storeId, ...talks.map((group) => group.movedTo), ...meetings.map((group) => group.movedTo)].filter((id): id is string => Boolean(id)))];
}

const removeThere = (stores: readonly string[], botId: string, removal: Removal) => stores.map((storeId) => prisma.botStoreTask.create({ data: { storeId, botId, removal: removal as Prisma.InputJsonObject } }));

/** A question in Slack that led to proposed changes is also the title of their session. The changes stay in the history, the words do not. */
async function untitle(botId: string, ids: string[]) {
  const sessions = (await prisma.botSession.findMany({ where: { conversationId: { in: ids } }, select: { sessionId: true } })).map((row) => row.sessionId);
  if (!sessions.length) return [];
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true } });
  return [
    prisma.chatSession.deleteMany({ where: { id: { in: sessions }, actions: { none: {} }, messages: { none: {} } } }),
    prisma.chatSession.updateMany({ where: { id: { in: sessions } }, data: { title: `Slack · ${bot?.name ?? ''}`.slice(0, 120) } }),
  ];
}

const removeHere = async (botId: string, ids: string[]) => [...(await untitle(botId, ids)), prisma.botSourceUse.deleteMany({ where: { botId, conversationId: { in: ids } } }), prisma.botConversation.deleteMany({ where: { botId, id: { in: ids } } })];

const deletedEvents = (botId: string, rows: readonly { id: string; provider: string; testId: string | null }[]) => recordEvents(rows.filter((row) => !row.testId).map((row) => ({ type: 'conversation.deleted' as const, botId, channel: row.provider, subjectId: row.id })));

/** Deletes conversations here at once; the copies in the bot's own database follow as soon as it answers. */
export async function deleteConversations(botId: string, ids: readonly string[]): Promise<number> {
  const rows = await prisma.botConversation.findMany({ where: { botId, id: { in: [...ids] } }, select: { id: true, provider: true, testId: true } });
  if (!rows.length) return 0;
  const stores = await storesOf(botId);
  for (let at = 0; at < rows.length; at += PART) {
    const part = rows.slice(at, at + PART);
    const gone = part.map((row) => row.id);
    await prisma.$transaction([...removeThere(stores, botId, { kind: 'conversations', ids: gone }), ...(await removeHere(botId, gone))]);
    await deletedEvents(botId, part);
  }
  return rows.length;
}

export async function deleteMeeting(botId: string, id: string): Promise<boolean> {
  const stores = await storesOf(botId);
  const found = await prisma.botMeeting.findFirst({ where: { id, botId }, select: { id: true } });
  if (!found) return false;
  await prisma.$transaction([...removeThere(stores, botId, { kind: 'conversations', ids: [id] }), prisma.botMeeting.deleteMany({ where: { id, botId } })]);
  return true;
}

export interface PersonDeleted {
  conversations: number;
  tickets: number;
}

/** Every id one person is known by: on WhatsApp a number and the id WhatsApp gives instead of it belong to the same person. */
export async function personKeys(botId: string, contacts: readonly string[]): Promise<string[]> {
  const keys = [...new Set(contacts.filter(Boolean))];
  if (!keys.length) return [];
  const rows = await prisma.botConversation.findMany({ where: { botId, provider: 'whatsapp', testId: null, OR: [{ contactKey: { in: keys } }, ...keys.map((key) => ({ meta: { path: ['phone'], equals: key } }))] }, select: { contactKey: true, meta: true } });
  return [...new Set([...keys, ...rows.flatMap((row) => [row.contactKey, jsonOf(row.meta).phone])].filter((key): key is string => typeof key === 'string' && key !== ''))];
}

const COUNTED = ['', 'flow:', 'whatsapp:', 'slack:'];

/** Everything a bot knows about one person: conversations with their files, what they answered in flows, open chat sessions and, when asked, the tickets opened for them. */
export async function deletePerson(botId: string, contacts: readonly string[], { tickets }: { tickets: boolean }): Promise<PersonDeleted> {
  const keys = await personKeys(botId, contacts);
  if (!keys.length) return { conversations: 0, tickets: 0 };
  const talks = await prisma.botConversation.findMany({ where: { botId, contactKey: { in: keys } }, select: { id: true } });
  const ids = talks.map((talk) => talk.id);
  const removed = tickets && ids.length ? await prisma.botTicket.deleteMany({ where: { botId, conversationId: { in: ids } } }) : { count: 0 };
  const conversations = await deleteConversations(botId, ids);
  await prisma.$transaction([
    ...removeThere(await storesOf(botId), botId, { kind: 'contacts', ids: keys, before: Date.now() }),
    prisma.apiSession.deleteMany({ where: { botId, contactKey: { in: keys } } }),
    prisma.botUsage.deleteMany({ where: { botId, key: { in: keys.flatMap((key) => COUNTED.map((prefix) => `${prefix}${key}`)) } } }),
  ]);
  return { conversations, tickets: removed.count };
}

/** Before a bot goes: its copies in other databases are deleted too, or stay there when the team wants to keep them. */
export async function leaveStores(botId: string, copies: 'delete' | 'leave'): Promise<void> {
  if (copies === 'delete') await prisma.$transaction(removeThere(await storesOf(botId), botId, { kind: 'bot' }));
}

export async function saveBotStorage(botId: string, input: BotStorageInput): Promise<void> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { storeId: true } });
  if (!bot) throw new StoreProblem('bots.error.missing');
  const { storage } = input;
  const storeId = storage.keep === 'needed' ? null : input.storeId;
  if (storeId && !(await prisma.botStore.findUnique({ where: { id: storeId }, select: { id: true } }))) throw new StoreProblem('bots.stores.error.missing');
  if (storeId && storeId !== bot.storeId && (await prisma.botStore.findFirst({ where: { id: storeId, status: 'new' }, select: { id: true } }))) {
    const problem = await checkStore(storeId);
    if (problem) throw new StoreProblem('bots.stores.error.notReady', { reason: problem });
  }
  const left = bot.storeId && bot.storeId !== storeId ? bot.storeId : null;
  const entered = storeId && storeId !== bot.storeId ? storeId : null;
  const leaving = storage.keep === 'needed' && input.leaving === 'bring' ? 'delete' : input.leaving;
  const away = left ? { where: { botId, movedTo: left }, data: { movedTo: null, movedAt: null } } : null;
  await prisma.$transaction([
    prisma.bot.update({ where: { id: botId }, data: { storage, storeId } }),
    ...(away && (leaving === 'leave' || storage.keep === 'needed') ? [prisma.botConversation.updateMany(away), prisma.botMeeting.updateMany(away)] : []),
    ...(left && leaving === 'delete' ? removeThere([left], botId, { kind: 'bot' }) : []),
    ...(entered ? [prisma.botStoreTask.deleteMany({ where: { storeId: entered, botId, removal: { path: ['kind'], equals: 'bot' } } })] : []),
    prisma.botStore.updateMany({ where: { id: { in: [storeId, left].filter((id): id is string => Boolean(id)) } }, data: { tidiedAt: null, retryAt: null } }),
  ]);
  if (entered) await writeAgain(entered, [botId]);
}

type Talk = { id: string; provider: string; testId: string | null; meta: unknown };

/** Someone who stopped campaigns must not get them again, so that answer outlives the conversation; the words and the name do not. */
async function forget(botId: string, rows: readonly Talk[]): Promise<number> {
  const stopped = rows.filter((row) => jsonOf(row.meta).marketing === 'stopped');
  const gone = rows.filter((row) => !stopped.includes(row)).map((row) => row.id);
  if (gone.length) await prisma.$transaction(await removeHere(botId, gone));
  for (const { id, meta } of stopped) {
    const { phone, marketing } = jsonOf(meta);
    await prisma.$transaction([
      prisma.botMessage.deleteMany({ where: { conversationId: id } }),
      prisma.botFlowRun.deleteMany({ where: { conversationId: id } }),
      prisma.botSourceUse.deleteMany({ where: { botId, conversationId: id } }),
      prisma.botConversation.updateMany({ where: { id }, data: { title: '', contactName: '', messageCount: 0, unstored: 0, movedAt: null, movedTo: null, meta: { ...(typeof phone === 'string' ? { phone } : {}), marketing } as Prisma.InputJsonObject } }),
    ]);
  }
  await deletedEvents(botId, rows);
  return rows.length;
}

const idle = (now: number): Prisma.BotConversationWhereInput => ({ title: { not: '' }, testId: null, OR: [{ busyUntil: null }, { busyUntil: { lt: new Date(now) } }] });

const quietTalks = (botId: string, before: number, now: number): Prisma.BotConversationWhereInput => ({
  botId,
  ...idle(now),
  lastMessageAt: { lt: new Date(before) },
  status: { not: 'handoff' },
  tickets: { none: { status: { not: 'resolved' } } },
  flowRuns: { none: { status: 'active', wakeAt: { gt: new Date(now) } } },
});

const oldTalks = (botId: string, before: number, now: number): Prisma.BotConversationWhereInput => ({ botId, ...idle(now), lastMessageAt: { lt: new Date(before) } });

const oldLines = (botId: string, before: number, now: number): Prisma.BotUtteranceWhereInput => ({
  at: { lt: new Date(before) },
  meeting: { botId, status: { in: ['ended', 'failed'] }, OR: [{ endedAt: null }, { endedAt: { lt: new Date(before) } }], AND: [{ OR: [{ reportStatus: { not: 'pending' } }, { updatedAt: { lt: new Date(now - REPORT_STALE_MS) } }] }] },
});

async function forgetTalks(botId: string, where: Prisma.BotConversationWhereInput, until: number): Promise<number> {
  let count = 0;
  while (Date.now() < until) {
    const rows = await prisma.botConversation.findMany({ where, select: { id: true, provider: true, testId: true, meta: true }, take: PART });
    if (!rows.length) break;
    count += await forget(botId, rows);
  }
  return count;
}

async function forgetLines(botId: string, before: number, now: number, until: number): Promise<void> {
  while (Date.now() < until) {
    const rows = await prisma.botUtterance.findMany({ where: oldLines(botId, before, now), select: { id: true }, take: LINES });
    if (!rows.length) return;
    await prisma.botUtterance.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  }
}

async function forgetMessages(botId: string, before: number, until: number): Promise<void> {
  const time = new Date(before);
  let last: { lastMessageAt: Date; id: string } | null = null;
  for (;;) {
    const past: Prisma.BotConversationWhereInput = last ? { OR: [{ lastMessageAt: { gt: last.lastMessageAt } }, { lastMessageAt: last.lastMessageAt, id: { gt: last.id } }] } : {};
    const talks: { lastMessageAt: Date; id: string }[] = await prisma.botConversation.findMany({ where: { botId, testId: null, lastMessageAt: { gte: time }, createdAt: { lt: time }, ...past }, orderBy: [{ lastMessageAt: 'asc' }, { id: 'asc' }], select: { id: true, lastMessageAt: true }, take: PART });
    if (!talks.length || Date.now() > until) return;
    await prisma.botMessage.deleteMany({ where: { conversationId: { in: talks.map((talk) => talk.id) }, createdAt: { lt: time } } });
    last = talks[talks.length - 1];
  }
}

/** Deletes what each bot's own setting no longer keeps. */
export async function storageTick(now = Date.now(), budgetMs = BUDGET_MS): Promise<number> {
  const until = Date.now() + budgetMs;
  let count = 0;
  for (const bot of await prisma.bot.findMany({ select: { id: true, storage: true, storeId: true } })) {
    const plan = storagePlan(storageOf(bot.storage), Boolean(bot.storeId), now);
    if (plan.forgetQuiet) {
      count += await forgetTalks(bot.id, quietTalks(bot.id, plan.forgetQuiet, now), until);
      await forgetLines(bot.id, plan.forgetQuiet, now, until);
    }
    if (plan.forgetOlder) {
      count += await forgetTalks(bot.id, oldTalks(bot.id, plan.forgetOlder, now), until);
      await forgetMessages(bot.id, plan.forgetOlder, until);
      await forgetLines(bot.id, plan.forgetOlder, now, until);
    }
  }
  return count;
}

export interface ForgetPreview {
  conversations: Amount;
  messages: Amount;
}

/** What a setting would delete right away, for the question that is asked before it is saved. */
export async function forgetPreview(botId: string, storage: BotStorage, now = Date.now()): Promise<ForgetPreview> {
  const plan = storagePlan(storage, false, now);
  const time = plan.forgetQuiet || plan.forgetOlder;
  if (!time) return { conversations: NOTHING, messages: NOTHING };
  const before = new Date(time);
  const where = plan.forgetQuiet ? quietTalks(botId, time, now) : oldTalks(botId, time, now);
  const [counted, messages] = await Promise.all([prisma.botConversation.count({ where, orderBy: { lastMessageAt: 'asc' }, take: EXACT_TO + 1 }), plan.forgetOlder ? messagesIn(botId, { begunBefore: before }, { createdAt: { lt: before } }) : messagesIn(botId, { before }, {}, where)]);
  return { conversations: counted <= EXACT_TO ? { count: counted, about: false } : await talkAmount(botId, { before }), messages };
}

export interface BotStorageView {
  storage: BotStorage;
  storeId: string | null;
  stores: StoreView[];
  here: { conversations: Amount; messages: Amount; oldest: number | null };
  waiting: Amount;
  away: Amount;
  size: StoreSize | null;
  unread: Unread | null;
}

async function waitingFor(botId: string, storeId: string): Promise<Amount> {
  const all = await prisma.botStoreTask.findFirst({ where: { storeId, botId, removal: { path: ['kind'], equals: AGAIN_KIND } }, select: { removal: true } });
  if (!all) return talkAmount(botId, { unstored: true });
  const { after } = jsonOf(all.removal);
  return talkAmount(botId, typeof after === 'string' && after ? { after } : {});
}

export async function botStorageView(botId: string, { size = false }: { size?: boolean } = {}): Promise<BotStorageView | null> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, include: { store: true } });
  if (!bot) return null;
  const [stores, conversations, messages, oldest, waiting, talks, meetings] = await Promise.all([
    listStores(),
    talkAmount(botId, { named: true }),
    messageAmount(botId),
    oldestHere(botId),
    bot.storeId ? waitingFor(botId, bot.storeId) : NOTHING,
    talkAmount(botId, { moved: true }),
    prisma.botMeeting.count({ where: { botId, movedTo: { not: null } } }),
  ]);
  const view: BotStorageView = { storage: storageOf(bot.storage), storeId: bot.storeId, stores, here: { conversations, messages, oldest }, waiting, away: sumOf([talks, { count: meetings, about: false }]), size: null, unread: null };
  if (!size || !bot.store) return view;
  try {
    return { ...view, size: await storedSize(bot.store, botId) };
  } catch (error) {
    if (!(error instanceof StoreUnreachable)) throw error;
    return { ...view, unread: { store: error.store, reason: error.reason } };
  }
}
