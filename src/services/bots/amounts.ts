import { Prisma } from '@prisma/client';
import type { Amount } from '@/core/bots/amounts';
import { EXACT_TO, aboutAmount, plannedRows, sumOf } from '@/core/bots/amounts';
import { prisma } from '@/services/db/client';

const expectedRows = async (query: Prisma.Sql) => plannedRows(await prisma.$queryRaw(Prisma.sql`EXPLAIN (FORMAT JSON) ${query}`));

export interface TalksAsked {
  since?: Date;
  before?: Date;
  begunBefore?: Date;
  status?: string;
  unstored?: true;
  named?: true;
  moved?: true;
  still?: true;
  after?: string;
}

function talksWhere(botId: string, { since, before, begunBefore, status, unstored, named, moved, still, after }: TalksAsked): Prisma.BotConversationWhereInput {
  return {
    botId,
    ...(moved ? { movedTo: { not: null }, movedAt: { not: null } } : { testId: null }),
    ...(still ? { movedAt: null } : {}),
    ...(since || before ? { lastMessageAt: { gte: since, lt: before } } : {}),
    ...(begunBefore ? { createdAt: { lt: begunBefore } } : {}),
    ...(status ? { status } : {}),
    ...(unstored ? { unstored: { gt: 0 } } : {}),
    ...(named ? { title: { not: '' } } : {}),
    ...(after ? { id: { gt: after } } : {}),
  };
}

function talksOrder({ since, unstored, moved, still, after }: TalksAsked): Prisma.BotConversationOrderByWithRelationInput {
  if (unstored) return { unstored: 'asc' };
  if (moved && !since) return { movedAt: 'desc' };
  if (still) return { createdAt: 'desc' };
  return after ? { id: 'asc' } : { lastMessageAt: 'desc' };
}

function talksSql(botId: string, { since, before, begunBefore, status, unstored, moved, still, after }: TalksAsked): Prisma.Sql {
  const terms = [
    Prisma.sql`"botId" = ${botId}`,
    moved ? Prisma.sql`"movedTo" IS NOT NULL` : Prisma.sql`"testId" IS NULL`,
    ...(still ? [Prisma.sql`"movedAt" IS NULL`] : []),
    ...(since ? [Prisma.sql`"lastMessageAt" >= ${since}`] : []),
    ...(before ? [Prisma.sql`"lastMessageAt" < ${before}`] : []),
    ...(begunBefore ? [Prisma.sql`"createdAt" < ${begunBefore}`] : []),
    ...(status ? [Prisma.sql`"status" = ${status}`] : []),
    ...(unstored ? [Prisma.sql`"unstored" > 0`] : []),
    ...(after ? [Prisma.sql`"id" > ${after}`] : []),
  ];
  return Prisma.sql`SELECT 1 FROM "BotConversation" WHERE ${Prisma.join(terms, ' AND ')}`;
}

export async function talkAmount(botId: string, asked: TalksAsked = {}): Promise<Amount> {
  const where = talksWhere(botId, asked);
  const expected = await expectedRows(talksSql(botId, asked));
  if (expected <= EXACT_TO) return { count: await prisma.botConversation.count({ where }), about: false };
  const count = await prisma.botConversation.count({ where, orderBy: talksOrder(asked), take: EXACT_TO + 1 });
  return count <= EXACT_TO ? { count, about: false } : aboutAmount(expected);
}

const LOOKED_INTO = 10_000;
const SAMPLE = 1_000;
const AT_ONCE = 5_000;

export async function messagesIn(botId: string, asked: TalksAsked, messages: Prisma.BotMessageWhereInput = {}, only: Prisma.BotConversationWhereInput = {}): Promise<Amount> {
  const talks = await prisma.botConversation.findMany({ where: { AND: [talksWhere(botId, asked), only] }, orderBy: talksOrder(asked), select: { id: true }, take: LOOKED_INTO + 1 });
  const within = (from: number, to: number) => prisma.botMessage.count({ where: { ...messages, conversationId: { in: talks.slice(from, to).map((talk) => talk.id) } } });
  if (talks.length <= LOOKED_INTO) {
    const parts = await Promise.all(Array.from({ length: Math.ceil(talks.length / AT_ONCE) }, (_, index) => within(index * AT_ONCE, (index + 1) * AT_ONCE)));
    return { count: parts.reduce((sum, count) => sum + count, 0), about: false };
  }
  const [all, held] = await Promise.all([talkAmount(botId, asked), within(0, SAMPLE)]);
  return aboutAmount((held / SAMPLE) * all.count, held);
}

const lastMove = async (botId: string) => (await prisma.botConversation.findFirst({ where: { botId, movedAt: { not: null } }, orderBy: { movedAt: 'desc' }, select: { movedAt: true } }))?.movedAt ?? null;

export async function messageAmount(botId: string, { since, role }: { since?: Date; role?: string } = {}): Promise<Amount> {
  const messages = { ...(since ? { createdAt: { gte: since } } : {}), ...(role ? { role } : {}) };
  if (since) return messagesIn(botId, { since }, messages);
  const moved = await lastMove(botId);
  return sumOf(await Promise.all([messagesIn(botId, { still: true }, messages), ...(moved ? [messagesIn(botId, { moved: true, since: moved }, messages)] : [])]));
}

export async function oldestHere(botId: string): Promise<number | null> {
  const mine = { botId, testId: null, messages: { some: {} } };
  const [stayed, moved] = await Promise.all([prisma.botConversation.findFirst({ where: { ...mine, movedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } }), lastMove(botId)]);
  const reached = moved ? await prisma.botConversation.findFirst({ where: { ...mine, movedAt: { not: null }, lastMessageAt: { gte: moved } }, orderBy: { lastMessageAt: 'asc' }, select: { id: true } }) : null;
  const ids = [stayed?.id, reached?.id].filter((id): id is string => Boolean(id));
  const first = await Promise.all(ids.map((conversationId) => prisma.botMessage.findFirst({ where: { conversationId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })));
  const times = first.flatMap((row) => (row ? [row.createdAt.getTime()] : []));
  return times.length ? Math.min(...times) : null;
}
