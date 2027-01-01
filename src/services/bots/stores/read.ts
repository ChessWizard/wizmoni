import type { BotConversation, BotStore } from '@prisma/client';
import type { Mark, MessagePage, StoreSize, StoredMessage, TalkSearch } from '@/core/bots/stores/model';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import type { StoreSession } from './driver';
import { storeDriver } from './repo';

const READ_MS = 10_000;

export class StoreUnreachable extends Error {
  constructor(
    readonly store: string,
    readonly reason: string,
  ) {
    super(`${store}: ${reason}`);
    this.name = 'StoreUnreachable';
  }
}

export type MovedTalk = Pick<BotConversation, 'id' | 'botId' | 'movedAt' | 'movedTo'>;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} seconds`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function ask<T>(row: BotStore, work: (session: StoreSession) => Promise<T>, ms: number): Promise<T> {
  try {
    return await within(storeDriver(row).open(work, ms), ms);
  } catch (error) {
    throw new StoreUnreachable(row.name, describeError(error));
  }
}

async function holder(talk: MovedTalk): Promise<BotStore | null> {
  return talk.movedTo && talk.movedAt ? prisma.botStore.findUnique({ where: { id: talk.movedTo } }) : null;
}

export async function olderMessages(talk: MovedTalk, page: Omit<MessagePage, 'before'>, ms = READ_MS): Promise<StoredMessage[]> {
  const row = await holder(talk);
  return row ? ask(row, (session) => session.messages(talk.botId, talk.id, { ...page, before: talk.movedAt?.getTime() ?? null }), ms) : [];
}

/** For an answer that is being written: what the other database gives quickly, and nothing when it is slow or known to be away. */
export async function quickOlder(talk: MovedTalk, page: Omit<MessagePage, 'before'>, ms = 1_500, now = Date.now()): Promise<StoredMessage[]> {
  const row = await holder(talk);
  if (!row || (row.status === 'error' && row.retryAt && row.retryAt.getTime() > now)) return [];
  return ask(row, (session) => session.messages(talk.botId, talk.id, { ...page, before: talk.movedAt?.getTime() ?? null }), ms).catch(() => []);
}

const PAGE = 500;

export async function eachPage(session: StoreSession, talk: { id: string; botId: string }, keep: (rows: StoredMessage[]) => Promise<unknown> | unknown): Promise<void> {
  let after: Mark | null = null;
  for (;;) {
    const rows: StoredMessage[] = await session.messages(talk.botId, talk.id, { after, before: null, order: 'asc', take: PAGE });
    if (rows.length) await keep(rows);
    const last = rows.at(-1);
    if (!last || rows.length < PAGE) return;
    after = { at: last.createdAt, id: last.id };
  }
}

/** Everything the other database has of one conversation or meeting, oldest first. */
export async function wholeTalk(talk: MovedTalk, ms = 3 * READ_MS): Promise<StoredMessage[]> {
  const row = await holder(talk);
  const all: StoredMessage[] = [];
  if (row) await ask(row, (session) => eachPage(session, talk, (rows) => all.push(...rows)), ms);
  return all;
}

/** What several conversations have in other databases, with one connection for each database. */
export async function olderOf(talks: readonly MovedTalk[], ms = 3 * READ_MS): Promise<Map<string, StoredMessage[]>> {
  const moved = talks.filter((talk) => talk.movedTo && talk.movedAt);
  const found = new Map<string, StoredMessage[]>();
  if (!moved.length) return found;
  for (const row of await prisma.botStore.findMany({ where: { id: { in: [...new Set(moved.map((talk) => talk.movedTo ?? ''))] } } })) {
    await ask(
      row,
      async (session) => {
        for (const talk of moved.filter((item) => item.movedTo === row.id)) {
          const all: StoredMessage[] = [];
          await eachPage(session, talk, (rows) => all.push(...rows));
          found.set(talk.id, all);
        }
      },
      ms,
    );
  }
  return found;
}

async function holdersOf(botId: string): Promise<BotStore[]> {
  const groups = await prisma.botConversation.groupBy({ by: ['movedTo'], where: { botId, movedTo: { not: null } }, _count: { _all: true } });
  return groups.length ? prisma.botStore.findMany({ where: { id: { in: groups.flatMap((group) => group.movedTo ?? []) } } }) : [];
}

/** Asks every database that alone holds messages of this bot for a sign of life, before something is started that needs them all. */
export async function reachStores(botId: string): Promise<void> {
  await Promise.all((await holdersOf(botId)).map((row) => ask(row, (session) => session.version(), READ_MS)));
}

export interface Unread {
  store: string;
  reason: string;
}

export async function searchElsewhere(botId: string, look: (search: (after: Mark | null, take: number) => Promise<Mark[]>) => Promise<void>, search: TalkSearch): Promise<Unread | null> {
  let unread: Unread | null = null;
  for (const row of await holdersOf(botId)) {
    try {
      await ask(row, (session) => look((after, take) => session.search(botId, search, after, take)), READ_MS);
    } catch (error) {
      if (!(error instanceof StoreUnreachable)) throw error;
      unread = { store: error.store, reason: error.reason };
    }
  }
  return unread;
}

export async function storedSize(row: BotStore, botId: string): Promise<StoreSize> {
  return ask(row, (session) => session.size(botId), READ_MS);
}
