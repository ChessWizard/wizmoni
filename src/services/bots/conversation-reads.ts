import type { BotConversation, BotMessage, Prisma } from '@prisma/client';
import { SHARED_DAYS, sharedFiles } from '@/core/bots/files';
import { DEFAULT_BOT_LIMITS } from '@/core/bots/limits';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { authoredTurn } from '@/core/bots/prompt';
import type { Mark, StoredMessage } from '@/core/bots/stores/model';
import { byMark, markText, mergedPage, readMark } from '@/core/bots/stores/model';
import { prisma } from '@/services/db/client';
import type { MessageRole } from './conversations';
import { MESSAGE_ROLES } from './conversations';
import type { RecentTurn } from './shared-files';
import type { MovedTalk, Unread } from './stores/read';
import { StoreUnreachable, olderMessages, quickOlder, searchElsewhere } from './stores/read';

const jsonOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export interface ConversationListItem {
  id: string;
  provider: string;
  title: string;
  contactName: string;
  contactKey: string;
  status: string;
  messageCount: number;
  lastMessageAt: number;
  createdAt: number;
}

export interface ConversationFilter {
  provider?: BotProvider | null;
  status?: ConversationStatus | null;
  tests?: boolean;
  query?: string | null;
  contacts?: readonly string[] | null;
  from?: number | null;
  to?: number | null;
  cursor?: string | null;
  take?: number;
  patient?: true;
}

const talkMark = (row: BotConversation): Mark => ({ at: row.lastMessageAt.getTime(), id: row.id });
export const messageMark = (row: BotMessage): Mark => ({ at: row.createdAt.getTime(), id: row.id });

function conversationWhere(botId: string, filter: ConversationFilter): Prisma.BotConversationWhereInput {
  return {
    botId,
    testId: filter.tests ? { not: null } : null,
    title: { not: '' },
    ...(filter.provider ? { provider: filter.provider } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.contacts?.length ? { contactKey: { in: [...filter.contacts] } } : {}),
    ...(filter.from ? { lastMessageAt: { gte: new Date(filter.from) } } : {}),
    ...(filter.to ? { createdAt: { lt: new Date(filter.to) } } : {}),
  };
}

const literally = (text: string) => text.replace(/[\\%_]/g, '\\$&');

const latestFirst = [{ lastMessageAt: 'desc' as const }, { id: 'desc' as const }];
const before = ({ at, id }: Mark): Prisma.BotConversationWhereInput => ({ OR: [{ lastMessageAt: { lt: new Date(at) } }, { lastMessageAt: new Date(at), id: { lt: id } }] });

async function marksOf(where: Prisma.BotConversationWhereInput, take: number, client: Pick<Prisma.TransactionClient, 'botConversation'> = prisma): Promise<Mark[]> {
  return (await client.botConversation.findMany({ where, orderBy: latestFirst, select: { id: true, lastMessageAt: true }, take })).map((row) => ({ at: row.lastMessageAt.getTime(), id: row.id }));
}

const INDEX_MS = 8_000;
const READ_MS = 5_000;
const LATEST = 2_000;
const ROUNDS = 25;

function limited<T>(ms: number, bitmaps: boolean, work: (client: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (client) => {
      await client.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true), set_config('enable_bitmapscan', ${bitmaps ? 'on' : 'off'}, true)`;
      return work(client);
    },
    { timeout: ms * 2, maxWait: 5_000 },
  );
}

const tookTooLong = (error: unknown) => error instanceof Error && /statement timeout/.test(error.message);
const holding = (query: string) => ({ contains: literally(query), mode: 'insensitive' as const });

async function marksInIndex(query: string, where: Prisma.BotConversationWhereInput, after: Mark, take: number, patient: boolean): Promise<Mark[]> {
  const contains = holding(query);
  const find = (wanted: Prisma.BotConversationWhereInput) => {
    const asked = { AND: [where, before(after), wanted] };
    return patient ? marksOf(asked, take) : limited(INDEX_MS, true, (client) => marksOf(asked, take, client));
  };
  const lists = await Promise.all([find({ OR: [{ title: contains }, { contactName: contains }] }), find({ messages: { some: { text: contains } } })]);
  return mergedPage(lists, (mark) => mark, 'desc', take).rows;
}

async function marksByReading(query: string, where: Prisma.BotConversationWhereInput, after: Mark | null, take: number, rounds: number, until = Infinity): Promise<{ marks: Mark[]; reached: Mark | null }> {
  const contains = holding(query);
  const marks: Mark[] = [];
  let reached = after;
  for (let round = 0; round < rounds && Date.now() < until; round += 1) {
    const talks = await marksOf({ AND: [where, ...(reached ? [before(reached)] : [])] }, LATEST);
    const ids = talks.map((mark) => mark.id);
    const hits = await limited(READ_MS * 6, false, async (client) => {
      const named = await client.botConversation.findMany({ where: { id: { in: ids }, OR: [{ title: contains }, { contactName: contains }] }, select: { id: true } });
      const said = await client.botMessage.findMany({ where: { conversationId: { in: ids }, text: contains }, select: { conversationId: true }, distinct: ['conversationId'] });
      return new Set([...named.map((row) => row.id), ...said.map((row) => row.conversationId)]);
    });
    marks.push(...talks.filter((mark) => hits.has(mark.id)));
    if (talks.length < LATEST) return { marks: marks.slice(0, take), reached: null };
    reached = talks[talks.length - 1];
    if (marks.length >= take) break;
  }
  return { marks: marks.slice(0, take), reached };
}

async function searchHere(query: string, where: Prisma.BotConversationWhereInput, after: Mark | null, take: number, patient: boolean): Promise<{ marks: Mark[]; cut: boolean }> {
  const { marks: near, reached } = await marksByReading(query, where, after, take, 1);
  if (!reached || near.length >= take) return { marks: near, cut: false };
  const left = take - near.length;
  try {
    return { marks: [...near, ...(await marksInIndex(query, where, reached, left, patient))], cut: false };
  } catch (error) {
    if (!tookTooLong(error)) throw error;
    const more = await marksByReading(query, where, reached, left, ROUNDS, Date.now() + READ_MS);
    return { marks: [...near, ...more.marks], cut: more.reached !== null && more.marks.length < left };
  }
}

const LOOKS = 5;

/** The list lives here. Words of messages that have moved to the bot's own database are looked for there as well. */
export async function conversationRows(botId: string, filter: ConversationFilter): Promise<{ rows: BotConversation[]; next: string | null; unread: Unread | null; cut: boolean }> {
  const take = Math.min(100, Math.max(1, filter.take ?? 30));
  const query = filter.query?.trim();
  const after = readMark(filter.cursor);
  const where = conversationWhere(botId, filter);
  const inOrder = (wanted: Prisma.BotConversationWhereInput) => prisma.botConversation.findMany({ where: wanted, orderBy: latestFirst, take: take + 1 });
  let cut = false;
  const here = query
    ? searchHere(query, where, after, take + 1, Boolean(filter.patient)).then((searched) => {
        cut = searched.cut;
        return searched.marks;
      }).then((marks) => (marks.length ? inOrder({ id: { in: marks.map((mark) => mark.id) } }) : [])) : inOrder({ AND: [where, ...(after ? [before(after)] : [])] });
  const found: BotConversation[] = [];
  let reached: Mark | null = null;
  const look = async (search: (mark: Mark | null, count: number) => Promise<Mark[]>) => {
    let mark = after;
    let count = 0;
    for (let round = 0; round < LOOKS && count <= take; round += 1) {
      const marks = await search(mark, take + 1);
      const rows = marks.length ? await prisma.botConversation.findMany({ where: { AND: [where, { id: { in: marks.map((item) => item.id) } }] } }) : [];
      const fresh = rows.filter((row) => !after || byMark(talkMark(row), after) < 0);
      found.push(...fresh);
      count += fresh.length;
      if (marks.length <= take) return;
      mark = marks[marks.length - 1];
    }
    if (mark && (!reached || byMark(mark, reached) > 0)) reached = mark;
  };
  const elsewhere = query && !filter.tests ? searchElsewhere(botId, look, { query, channel: filter.provider, contacts: filter.contacts, from: filter.from, to: filter.to }) : Promise.resolve(null);
  const [rows, unread] = await Promise.all([here, elsewhere]);
  const page = mergedPage([rows, found], talkMark, 'desc', take);
  const end = reached as Mark | null;
  if (!end) return { ...page, unread, cut };
  const sure = page.rows.filter((row) => byMark(talkMark(row), end) >= 0);
  return sure.length === page.rows.length && page.next ? { ...page, unread, cut } : { rows: sure, next: markText(end), unread, cut };
}

/** The ids of everything a filter shows, latest first: a list that stays the same while conversations go on. */
export async function conversationIds(botId: string, filter: ConversationFilter): Promise<string[]> {
  if (!filter.query?.trim()) return (await prisma.botConversation.findMany({ where: conversationWhere(botId, filter), orderBy: latestFirst, select: { id: true } })).map((row) => row.id);
  const ids = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof conversationRows>> = await conversationRows(botId, { ...filter, cursor, take: 100, patient: true });
    if (page.unread) throw new StoreUnreachable(page.unread.store, page.unread.reason);
    page.rows.forEach((row) => ids.add(row.id));
    cursor = page.next;
  } while (cursor);
  return [...ids];
}

export async function listConversations(botId: string, filter: ConversationFilter): Promise<{ items: ConversationListItem[]; next: string | null; unread: Unread | null; cut: boolean }> {
  const { rows, next, unread, cut } = await conversationRows(botId, filter);
  const items = rows.map((row) => ({
    id: row.id,
    provider: row.provider,
    title: row.title,
    contactName: row.contactName,
    contactKey: row.contactKey,
    status: row.status,
    messageCount: row.messageCount,
    lastMessageAt: row.lastMessageAt.getTime(),
    createdAt: row.createdAt.getTime(),
  }));
  return { items, next, unread, cut };
}

export interface MessagesAsked {
  cursor?: string | null;
  order: 'asc' | 'desc';
  take: number;
  roles?: readonly MessageRole[];
}

export const messageRow = (row: StoredMessage): BotMessage => ({ id: row.id, conversationId: row.conversationId, role: row.role, author: row.author, text: row.text, externalId: row.externalId, meta: row.meta as Prisma.JsonObject | null, unstored: 0, createdAt: new Date(row.createdAt) });

/** Whether a page can hold messages that are only in the bot's own database: recent ones are read here without asking it. */
function reachesBack(talk: MovedTalk, order: 'asc' | 'desc', after: Mark | null, rows: readonly BotMessage[], take: number): boolean {
  if (!talk.movedTo || !talk.movedAt) return false;
  const moved = talk.movedAt.getTime();
  if (order === 'asc') return !after || after.at < moved;
  const last = rows.at(-1);
  return rows.length <= take || !last || last.createdAt.getTime() < moved;
}

export async function messageRows(talk: MovedTalk, { cursor, order, take, roles }: MessagesAsked): Promise<{ rows: BotMessage[]; next: string | null }> {
  const after = readMark(cursor);
  const way = order === 'asc' ? 'gt' : 'lt';
  const past: Prisma.BotMessageWhereInput = after ? { OR: [{ createdAt: { [way]: new Date(after.at) } }, { createdAt: new Date(after.at), id: { [way]: after.id } }] } : {};
  const rows = await prisma.botMessage.findMany({ where: { conversationId: talk.id, ...(roles ? { role: { in: [...roles] } } : {}), ...past }, orderBy: [{ createdAt: order }, { id: order }], take: take + 1 });
  const older = reachesBack(talk, order, after, rows, take) ? await olderMessages(talk, { after, order, take: take + 1, roles }) : [];
  return mergedPage([rows, older.map(messageRow)], messageMark, order, take);
}

/** The newest messages that are here, oldest first; what listeners of a live conversation need. */
export async function latestMessages(conversationId: string, take: number): Promise<BotMessage[]> {
  return (await prisma.botMessage.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take })).reverse();
}

export interface MessageView {
  id: string;
  role: MessageRole;
  author: string;
  text: string;
  meta: Record<string, unknown> | null;
  createdAt: number;
}

export function shownMessage(row: BotMessage): MessageView {
  return {
    id: row.id,
    role: (MESSAGE_ROLES as readonly string[]).includes(row.role) ? (row.role as MessageRole) : 'note',
    author: row.author,
    text: row.text,
    meta: row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : null,
    createdAt: row.createdAt.getTime(),
  };
}

export interface MessagesShown {
  messages: MessageView[];
  older: string | null;
  unread: Unread | null;
}

/** One screen of a conversation, newest messages last. `older` asks for the ones before them. */
export async function conversationMessages(talk: MovedTalk, { before = null, take = 100 }: { before?: string | null; take?: number } = {}): Promise<MessagesShown> {
  try {
    const { rows, next } = await messageRows(talk, { cursor: before, order: 'desc', take });
    return { messages: rows.reverse().map(shownMessage), older: next, unread: null };
  } catch (error) {
    if (!(error instanceof StoreUnreachable)) throw error;
    const { rows, next } = await messageRows({ ...talk, movedTo: null }, { cursor: before, order: 'desc', take });
    return { messages: rows.reverse().map(shownMessage), older: next, unread: { store: error.store, reason: error.reason } };
  }
}

export async function conversationDetail(botId: string, id: string, take = 100): Promise<({ conversation: BotConversation } & MessagesShown) | null> {
  const conversation = await prisma.botConversation.findFirst({ where: { id, botId } });
  return conversation ? { conversation, ...(await conversationMessages(conversation, { take })) } : null;
}

const SPOKEN = ['user', 'bot', 'agent'] as const;

export async function recentTurns(talk: MovedTalk, limit = DEFAULT_BOT_LIMITS.turns, now = Date.now()): Promise<RecentTurn[]> {
  if (!limit) return [];
  const rows = await prisma.botMessage.findMany({ where: { conversationId: talk.id, role: { in: [...SPOKEN] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit });
  const older = rows.length < limit ? await quickOlder(talk, { after: null, order: 'desc', take: limit, roles: SPOKEN }, undefined, now) : [];
  const last = mergedPage([rows, older.map(messageRow)], messageMark, 'desc', limit).rows.reverse();
  const turns: RecentTurn[] = last.filter((row) => !jsonOf(row.meta).revoked).map((row) => {
    if (row.role !== 'user') return { role: 'assistant' as const, content: row.text };
    const shared = now - row.createdAt.getTime() < SHARED_DAYS * 86_400_000 ? sharedFiles(row.meta) : [];
    return { role: 'user' as const, content: authoredTurn(row.author, row.text), ...(shared.length ? { shared } : {}) };
  });
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns;
}

export interface LastHeard {
  at: Date;
  from: string | null;
  userId: string | null;
}

export async function lastHeard(talk: MovedTalk): Promise<LastHeard | null> {
  const here = await prisma.botMessage.findFirst({ where: { conversationId: talk.id, role: 'user' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, meta: true } });
  const [older] = here ? [] : await quickOlder(talk, { after: null, order: 'desc', take: 1, roles: ['user'] });
  const row = here ?? (older ? { createdAt: new Date(older.createdAt), meta: older.meta } : null);
  if (!row) return null;
  const { from, userId } = jsonOf(row.meta);
  return { at: row.createdAt, from: typeof from === 'string' && from ? from : null, userId: typeof userId === 'string' && userId ? userId : null };
}
