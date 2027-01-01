import type { BotConversation, BotMeeting, BotMessage, BotStore, BotUtterance, Prisma } from '@prisma/client';
import { inPool } from '@/core/async/pool';
import type { Meta, StoreKind, StoredConversation, StoredMessage } from '@/core/bots/stores/model';
import { removalSchema, writesOf } from '@/core/bots/stores/model';
import { storagePlan } from '@/core/bots/storage';
import { describeError } from '@/core/format/errors';
import { REPORT_STALE_MS } from '@/core/meet/model';
import { prisma } from '@/services/db/client';
import { storageOf } from '../repo';
import type { StoreSession } from './driver';
import { eachPage } from './read';
import { AGAIN_KIND, StoreProblem, checkStore, keepInstalled, storeDriver } from './repo';

interface Batch {
  talks: number;
  rows: number;
  known: number;
}

const BATCH: Record<StoreKind, Batch> = { postgres: { talks: 500, rows: 1_000, known: 1_000 }, clickhouse: { talks: 2_000, rows: 20_000, known: 10_000 } };
const MOVED_TALKS = 500;
const AGAIN_TALKS = 10_000;
const BACK_AT_ONCE = 8;
const BUDGET_MS = 20_000;
const LEASE_MS = 180_000;
const WORK_MS = 60_000;
const DAY_MS = 86_400_000;

export interface StoreRun {
  written: number;
  removed: number;
  moved: number;
  returned: number;
  more: boolean;
  error: string | null;
}

const metaOf = (value: unknown): Meta | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Meta) : null);
const dayStart = (at: number) => Math.floor(at / DAY_MS) * DAY_MS;

function talkOf(row: BotConversation & { bot: { name: string } }): StoredConversation {
  return { id: row.id, botId: row.botId, bot: row.bot.name, channel: row.provider, externalKey: row.externalKey, title: row.title, contactName: row.contactName, contactKey: row.contactKey, status: row.status, messageCount: row.messageCount, meta: metaOf(row.meta), createdAt: row.createdAt.getTime(), lastMessageAt: row.lastMessageAt.getTime() };
}

const messageOf = (row: BotMessage, botId: string): StoredMessage => ({ id: row.id, conversationId: row.conversationId, botId, role: row.role, author: row.author, text: row.text, externalId: row.externalId, meta: metaOf(row.meta), createdAt: row.createdAt.getTime() });

async function settle(rows: readonly { id: string; unstored: number }[], mark: (ids: string[], unstored: number) => Promise<unknown>): Promise<void> {
  const groups = new Map<number, string[]>();
  for (const row of rows) groups.set(row.unstored, [...(groups.get(row.unstored) ?? []), row.id]);
  for (const [unstored, ids] of groups) await mark(ids, unstored);
}

type Talk = BotConversation & { bot: { name: string } };

async function writePart(session: StoreSession, kind: StoreKind, talks: readonly Talk[], messages: readonly BotMessage[], run: StoreRun, again = false): Promise<void> {
  const owner = new Map(talks.map((talk) => [talk.id, talk.botId]));
  for (const part of writesOf({ conversations: again ? [] : talks.map(talkOf), messages: messages.map((row) => messageOf(row, owner.get(row.conversationId) ?? '')), at: Date.now() }, kind)) await session.write(part);
  run.written += messages.length;
}

const written = (talks: readonly Talk[]) =>
  settle(
    talks.filter((talk) => talk.unstored > 0),
    (ids, unstored) => prisma.botConversation.updateMany({ where: { id: { in: ids }, unstored }, data: { unstored: 0 } }),
  );

function inParts<T extends { messageCount: number }>(talks: readonly T[], rows: number): T[][] {
  const parts: T[][] = [];
  let size = rows;
  for (const talk of talks) {
    size += talk.messageCount;
    if (size > rows || !parts.length) {
      parts.push([]);
      size = talk.messageCount;
    }
    parts[parts.length - 1].push(talk);
  }
  return parts;
}

async function eachMessage(talks: readonly Talk[], rows: number, onPage: (messages: BotMessage[], again: boolean) => Promise<void>): Promise<void> {
  if (talks.length > 1) return onPage(await prisma.botMessage.findMany({ where: { conversationId: { in: talks.map((talk) => talk.id) } } }), false);
  const [{ id: conversationId }] = talks;
  let last: BotMessage | undefined;
  for (;;) {
    const past: Prisma.BotMessageWhereInput = last ? { OR: [{ createdAt: { gt: last.createdAt } }, { createdAt: last.createdAt, id: { gt: last.id } }] } : {};
    const messages: BotMessage[] = await prisma.botMessage.findMany({ where: { conversationId, ...past }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: rows });
    await onPage(messages, Boolean(last));
    if (messages.length < rows) return;
    last = messages[messages.length - 1];
  }
}

async function writeAll(session: StoreSession, kind: StoreKind, storeId: string, botIds: string[], run: StoreRun, until: number): Promise<void> {
  const { talks: TALKS, rows: ROWS } = BATCH[kind];
  for (const task of await prisma.botStoreTask.findMany({ where: { storeId, removal: { path: ['kind'], equals: AGAIN_KIND } }, orderBy: { createdAt: 'asc' } })) {
    let after = String(metaOf(task.removal)?.after ?? '');
    while (botIds.includes(task.botId)) {
      if (Date.now() > until) {
        run.more = true;
        return;
      }
      const talks = await prisma.botConversation.findMany({ where: { botId: task.botId, testId: null, id: { gt: after } }, include: { bot: { select: { name: true } } }, orderBy: { id: 'asc' }, take: TALKS });
      if (!talks.length) break;
      for (const group of inParts(talks, ROWS)) await eachMessage(group, ROWS, (messages, again) => writePart(session, kind, group, messages, run, again));
      await written(talks);
      after = talks[talks.length - 1].id;
      await prisma.botStoreTask.updateMany({ where: { id: task.id }, data: { removal: { kind: AGAIN_KIND, after } } });
    }
    await prisma.botStoreTask.deleteMany({ where: { id: task.id } });
  }
}

async function writeTalks(session: StoreSession, kind: StoreKind, botIds: string[], run: StoreRun, until: number): Promise<void> {
  const { talks: TALKS, rows: ROWS } = BATCH[kind];
  while (botIds.length && !run.more) {
    const talks = await prisma.botConversation.findMany({ where: { botId: { in: botIds }, testId: null, unstored: { gt: 0 } }, include: { bot: { select: { name: true } } }, take: TALKS });
    if (!talks.length) return;
    if (Date.now() > until) {
      run.more = true;
      return;
    }
    const messages = await prisma.botMessage.findMany({ where: { conversationId: { in: talks.map((talk) => talk.id) }, unstored: { gt: 0 } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: ROWS });
    await writePart(session, kind, talks, messages, run);
    await settle(messages, (ids, unstored) => prisma.botMessage.updateMany({ where: { id: { in: ids }, unstored }, data: { unstored: 0 } }));
    if (messages.length < ROWS) await written(talks);
  }
}

const ROLE_OF: Record<string, string> = { speech: 'user', chat: 'user', bot: 'bot', event: 'note' };

type Meeting = BotMeeting & { bot: { name: string }; actionItems: { text: string; owner: string; due: string; done: boolean }[] };

function meetingTalk(row: Meeting, lines: number, last: number | null): StoredConversation {
  const meta: Meta = { url: row.meetingUrl, mode: row.mode, startedAt: row.startedAt?.toISOString() ?? null, endedAt: row.endedAt?.toISOString() ?? null, answers: row.answers, report: metaOf(row.report), items: row.actionItems };
  return { id: row.id, botId: row.botId, bot: row.bot.name, channel: 'meet', externalKey: row.meetingUrl, title: row.title, contactName: '', contactKey: '', status: 'closed', messageCount: lines, meta, createdAt: row.createdAt.getTime(), lastMessageAt: row.endedAt?.getTime() ?? last ?? row.createdAt.getTime() };
}

const lineOf = (row: BotUtterance, botId: string): StoredMessage => ({ id: row.id, conversationId: row.meetingId, botId, role: ROLE_OF[row.kind] ?? 'note', author: row.speaker, text: row.text, externalId: row.externalId, meta: { ...metaOf(row.meta), kind: row.kind }, createdAt: row.at.getTime() });

const waiting = (botIds: string[]) => ({ botId: { in: botIds }, storedAt: null, status: { in: ['ended', 'failed'] }, startedAt: { not: null }, OR: [{ reportStatus: { not: 'pending' } }, { updatedAt: { lt: new Date(Date.now() - REPORT_STALE_MS) } }] });

async function writeMeetings(session: StoreSession, kind: StoreKind, botIds: string[], run: StoreRun, until: number): Promise<void> {
  if (!botIds.length) return;
  const rows: Meeting[] = await prisma.botMeeting.findMany({
    where: waiting(botIds),
    include: { bot: { select: { name: true } }, actionItems: { orderBy: { position: 'asc' }, select: { text: true, owner: true, due: true, done: true } } },
    take: 50,
  });
  for (const row of rows) {
    if (Date.now() > until) {
      run.more = true;
      return;
    }
    const lines = await prisma.botUtterance.findMany({ where: { meetingId: row.id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
    const here = new Set(lines.map((line) => line.id));
    const there = new Set<string>();
    await eachPage(session, row, (known) => known.forEach((line) => there.add(line.id)));
    if (!row.movedTo && [...there].some((line) => !here.has(line))) await session.remove(row.botId, { kind: 'conversations', ids: [row.id] });
    const count = row.movedTo ? new Set([...there, ...here]).size : lines.length;
    for (const part of writesOf({ conversations: [meetingTalk(row, count, lines.at(-1)?.at.getTime() ?? null)], messages: lines.map((line) => lineOf(line, row.botId)), at: Date.now() }, kind)) await session.write(part);
    const same = (await prisma.botUtterance.count({ where: { meetingId: row.id } })) === lines.length;
    if (same) await prisma.botMeeting.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { storedAt: new Date() } });
    run.written += lines.length;
  }
}

async function holdsAlone(storeId: string, botId: string): Promise<boolean> {
  const mine = { where: { botId, movedTo: storeId }, select: { id: true } };
  const [conversation, meeting] = await Promise.all([prisma.botConversation.findFirst(mine), prisma.botMeeting.findFirst(mine)]);
  return Boolean(conversation ?? meeting);
}

async function runRemovals(session: StoreSession, storeId: string, run: StoreRun, until: number): Promise<void> {
  const now = new Date();
  const tasks = await prisma.botStoreTask.findMany({ where: { storeId, removal: { path: ['kind'], not: AGAIN_KIND }, OR: [{ retryAt: null }, { retryAt: { lte: now } }] }, orderBy: { createdAt: 'asc' }, take: 200 });
  for (const task of tasks) {
    if (Date.now() > until) {
      run.more = true;
      return;
    }
    const removal = removalSchema.safeParse(task.removal);
    if (removal.success && removal.data.kind === 'bot' && (await holdsAlone(storeId, task.botId))) continue;
    try {
      if (removal.success) await session.remove(task.botId, removal.data);
      await prisma.botStoreTask.deleteMany({ where: { id: task.id } });
      run.removed += 1;
    } catch (error) {
      const reason = describeError(error);
      run.error ??= reason;
      await prisma.botStoreTask.updateMany({ where: { id: task.id }, data: { attempts: { increment: 1 }, error: reason, retryAt: new Date(Date.now() + pause(task.attempts + 1)) } });
    }
  }
}

function pause(failures: number): number {
  return Math.min(15 * 60_000, 15_000 * 2 ** Math.min(failures - 1, 6));
}

const json = (meta: Meta | null) => (meta ? { meta: meta as Prisma.InputJsonObject } : {});

async function strangers(botIds: readonly string[]): Promise<string[]> {
  return (await prisma.bot.findMany({ where: { id: { notIn: [...botIds] } }, select: { id: true } })).map((bot) => bot.id);
}

async function bringBack(session: StoreSession, storeId: string, botIds: string[], run: StoreRun, until: number): Promise<void> {
  const others = await strangers(botIds);
  if (!others.length) return;
  const away = { movedTo: storeId, botId: { in: others } };
  for (;;) {
    const talks = await prisma.botConversation.findMany({ where: away, select: { id: true, botId: true }, take: 400 });
    if (!talks.length) break;
    await inPool(talks, BACK_AT_ONCE, async (talk) => {
      if (Date.now() > until) {
        run.more = true;
        return;
      }
      await eachPage(session, talk, (rows) => prisma.botMessage.createMany({ data: rows.map((row) => ({ id: row.id, conversationId: talk.id, role: row.role, author: row.author, text: row.text, externalId: row.externalId, ...json(row.meta), createdAt: new Date(row.createdAt) })), skipDuplicates: true }));
      await prisma.botConversation.updateMany({ where: { id: talk.id }, data: { movedAt: null, movedTo: null, unstored: { increment: 1 } } });
      run.returned += 1;
    });
    if (run.more) return;
  }
  for (const meeting of await prisma.botMeeting.findMany({ where: away, select: { id: true, botId: true }, take: 50 })) {
    if (Date.now() > until) {
      run.more = true;
      return;
    }
    await eachPage(session, meeting, (rows) =>
      prisma.botUtterance.createMany({
        data: rows.map((row) => {
          const { kind, ...meta } = row.meta ?? {};
          return { id: row.id, meetingId: meeting.id, kind: typeof kind === 'string' ? kind : 'speech', speaker: row.author, text: row.text, externalId: row.externalId, ...json(meta), at: new Date(row.createdAt) };
        }),
        skipDuplicates: true,
      }),
    );
    await prisma.botMeeting.updateMany({ where: { id: meeting.id }, data: { movedAt: null, movedTo: null, storedAt: null } });
    run.returned += 1;
  }
}

type OldTalk = Pick<BotConversation, 'id' | 'messageCount'>;
type OldRow = Pick<BotMessage, 'id' | 'conversationId' | 'unstored' | 'createdAt'>;

async function oldRows(talks: readonly OldTalk[], cutoff: Date, take: number): Promise<OldRow[]> {
  const found: OldRow[] = [];
  const old: Prisma.BotMessageWhereInput = { conversationId: { in: talks.map((talk) => talk.id) }, createdAt: { lt: cutoff }, files: { none: {} }, conversation: { unstored: 0 } };
  for (;;) {
    const last = found[found.length - 1];
    const past: Prisma.BotMessageWhereInput = last ? { OR: [{ createdAt: { gt: last.createdAt } }, { createdAt: last.createdAt, id: { gt: last.id } }] } : {};
    const rows = await prisma.botMessage.findMany({ where: { ...old, ...past }, select: { id: true, conversationId: true, unstored: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take });
    found.push(...rows);
    if (rows.length < take) return found;
  }
}

function chunks<T>(rows: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => rows.slice(index * size, (index + 1) * size));
}

async function moveTalks(session: StoreSession, storeId: string, botId: string, talks: readonly OldTalk[], cutoff: Date, size: number, run: StoreRun): Promise<void> {
  const rows = await oldRows(talks, cutoff, size);
  const lost: OldRow[] = [];
  for (const part of chunks(rows, size)) {
    const known = await session.known(botId, [...new Set(part.map((row) => row.conversationId))], part.map((row) => row.id));
    lost.push(...part.filter((row) => !known.has(row.id)));
  }
  const incomplete = new Set(lost.map((row) => row.conversationId));
  const there = rows.filter((row) => !incomplete.has(row.conversationId));
  const moved = [...new Set(there.map((row) => row.conversationId))];
  if (moved.length) {
    await prisma.$transaction([
      prisma.botConversation.updateMany({ where: { id: { in: moved } }, data: { movedTo: storeId, movedAt: cutoff } }),
      ...[...new Set(there.map((row) => row.unstored))].flatMap((unstored) => chunks(there.filter((row) => row.unstored === unstored), size).map((part) => prisma.botMessage.deleteMany({ where: { id: { in: part.map((row) => row.id) }, unstored } }))),
    ]);
    run.moved += there.length;
  }
  for (const part of chunks(lost, size)) await prisma.botMessage.updateMany({ where: { id: { in: part.map((row) => row.id) } }, data: { unstored: 1 } });
  if (incomplete.size) await prisma.botConversation.updateMany({ where: { id: { in: [...incomplete] } }, data: { unstored: { increment: 1 } } });
  const empty = talks.map((talk) => talk.id).filter((id) => !incomplete.has(id) && !moved.includes(id));
  if (empty.length) await prisma.botConversation.updateMany({ where: { id: { in: empty }, unstored: 0 }, data: { movedAt: cutoff } });
}

async function moveMessages(session: StoreSession, kind: StoreKind, storeId: string, botId: string, cutoff: Date, run: StoreRun, until: number): Promise<boolean> {
  const seen = new Set<string>();
  const fresh = async (where: Prisma.BotConversationWhereInput, orderBy: Prisma.BotConversationOrderByWithRelationInput | undefined, take: number) =>
    (await prisma.botConversation.findMany({ where: { botId, testId: null, unstored: 0, ...where }, select: { id: true, messageCount: true }, orderBy, take })).filter((talk) => !seen.has(talk.id) && Boolean(seen.add(talk.id)));
  const waves = [() => fresh({ movedAt: null, createdAt: { lt: cutoff } }, { createdAt: 'asc' }, MOVED_TALKS), () => fresh({ movedAt: { lt: cutoff }, lastMessageAt: { gte: prisma.botConversation.fields.movedAt } }, undefined, AGAIN_TALKS)];
  for (const wave of waves) {
    for (let talks = await wave(); talks.length; talks = await wave()) {
      for (const group of inParts(talks, BATCH[kind].known)) {
        if (Date.now() > until) return false;
        await moveTalks(session, storeId, botId, group, cutoff, BATCH[kind].known, run);
      }
    }
  }
  return true;
}

async function moveMeetings(session: StoreSession, kind: StoreKind, storeId: string, botId: string, cutoff: Date, run: StoreRun, until: number): Promise<boolean> {
  const rows = await prisma.botMeeting.findMany({ where: { botId, movedTo: null, storedAt: { not: null }, endedAt: { lt: cutoff } }, select: { id: true }, take: 100 });
  for (const { id } of rows) {
    if (Date.now() > until) return false;
    const lines = await prisma.botUtterance.findMany({ where: { meetingId: id }, select: { id: true } });
    if (!lines.length) continue;
    const known = new Set<string>();
    for (let at = 0; at < lines.length; at += BATCH[kind].known) for (const line of await session.known(botId, [id], lines.slice(at, at + BATCH[kind].known).map((row) => row.id))) known.add(line);
    if (known.size < lines.length) {
      await prisma.botMeeting.updateMany({ where: { id }, data: { storedAt: null } });
      continue;
    }
    await prisma.$transaction([prisma.botMeeting.updateMany({ where: { id }, data: { movedTo: storeId, movedAt: cutoff } }), prisma.botUtterance.deleteMany({ where: { meetingId: id } })]);
    run.moved += lines.length;
  }
  return true;
}

async function tidy(session: StoreSession, kind: StoreKind, row: BotStore, bots: readonly { id: string; storage: unknown }[], run: StoreRun, until: number, now: number): Promise<boolean> {
  for (const bot of bots) {
    const plan = storagePlan(storageOf(bot.storage), true, now);
    if (plan.moveOut) {
      const cutoff = new Date(dayStart(plan.moveOut));
      if (!(await moveMessages(session, kind, row.id, bot.id, cutoff, run, until)) || !(await moveMeetings(session, kind, row.id, bot.id, cutoff, run, until))) return false;
    }
    if (plan.forgetOlder) await session.remove(bot.id, { kind: 'older', before: dayStart(plan.forgetOlder) });
  }
  return true;
}

async function hasWork(row: BotStore, botIds: string[], now: number): Promise<boolean> {
  if (botIds.length && (!row.tidiedAt || dayStart(row.tidiedAt.getTime()) < dayStart(now))) return true;
  const mine = { botId: { in: botIds } };
  const others = { movedTo: row.id, botId: { in: await strangers(botIds) } };
  const found = await Promise.all([
    prisma.botStoreTask.findFirst({ where: { storeId: row.id, OR: [{ retryAt: null }, { retryAt: { lte: new Date(now) } }] }, select: { id: true } }),
    botIds.length ? prisma.botConversation.findFirst({ where: { ...mine, testId: null, unstored: { gt: 0 } }, select: { id: true } }) : null,
    botIds.length ? prisma.botMeeting.findFirst({ where: waiting(botIds), select: { id: true } }) : null,
    prisma.botConversation.findFirst({ where: others, select: { id: true } }),
    prisma.botMeeting.findFirst({ where: others, select: { id: true } }),
  ]);
  return found.some(Boolean);
}

async function claim(id: string, now: number): Promise<boolean> {
  const { count } = await prisma.botStore.updateMany({ where: { id, OR: [{ busyUntil: null }, { busyUntil: { lt: new Date(now) } }] }, data: { busyUntil: new Date(now + LEASE_MS) } });
  return count > 0;
}

/** One round of work for one database: new and changed messages go there, removals follow, old messages leave wizmoni once they are known to be there. */
export async function syncStore(id: string, now = Date.now(), budgetMs = BUDGET_MS): Promise<StoreRun | null> {
  const row = await prisma.botStore.findUnique({ where: { id }, include: { bots: { select: { id: true, storage: true } } } });
  if (!row) return null;
  const botIds = row.bots.map((bot) => bot.id);
  if (!(await hasWork(row, botIds, now)) || !(await claim(id, now))) return null;
  const run: StoreRun = { written: 0, removed: 0, moved: 0, returned: 0, more: false, error: null };
  const until = Date.now() + budgetMs;
  try {
    const driver = storeDriver(row);
    const tidied = await driver.open(async (session) => {
      const whole = new Set((await prisma.botStoreTask.findMany({ where: { storeId: id, removal: { path: ['kind'], equals: AGAIN_KIND } }, select: { botId: true } })).map((task) => task.botId));
      await writeTalks(session, driver.kind, botIds.filter((botId) => !whole.has(botId)), run, until);
      await writeMeetings(session, driver.kind, botIds, run, until);
      await runRemovals(session, id, run, until);
      await bringBack(session, id, botIds, run, until);
      await writeAll(session, driver.kind, id, botIds, run, until);
      const due = !run.more && (!row.tidiedAt || dayStart(row.tidiedAt.getTime()) < dayStart(now));
      return due ? tidy(session, driver.kind, row, row.bots, run, until, now) : null;
    }, WORK_MS);
    if (tidied === false) run.more = true;
    const at = new Date();
    await prisma.botStore.updateMany({ where: { id }, data: { busyUntil: null, status: run.error ? 'error' : 'ready', error: run.error, failures: 0, retryAt: null, checkedAt: at, ...(run.written ? { writtenAt: at } : {}), ...(tidied ? { tidiedAt: at } : {}) } });
  } catch (error) {
    run.error = error instanceof StoreProblem ? error.message : describeError(error);
    const failures = row.failures + 1;
    await prisma.botStore.updateMany({ where: { id }, data: { busyUntil: null, status: 'error', error: run.error, failures, retryAt: new Date(Date.now() + pause(failures)), checkedAt: new Date() } });
  }
  return run;
}

export async function storeTick(now = Date.now()): Promise<void> {
  await keepInstalled();
  for (const fresh of await prisma.botStore.findMany({ where: { status: 'new' }, select: { id: true } })) await checkStore(fresh.id);
  const rows = await prisma.botStore.findMany({ where: { OR: [{ retryAt: null }, { retryAt: { lte: new Date(now) } }] }, select: { id: true } });
  await Promise.all(rows.map((row) => syncStore(row.id, now)));
}
