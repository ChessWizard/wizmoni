import { Prisma } from '@prisma/client';
import type { BotTicket, BotTicketEntry } from '@prisma/client';
import type { LabelledValue, TicketEntryKind, TicketPriority, TicketSource, TicketStatus } from '@/core/slack/tickets';
import { recordEvent } from '@/services/api/events';
import { prisma } from '@/services/db/client';

const NUMBER_TRIES = 5;

export class ReferenceTaken extends Error {
  constructor(reference: string) {
    super(`A ticket with the reference ${reference} already exists.`);
    this.name = 'ReferenceTaken';
  }
}

export interface TicketDraft {
  botId: string;
  channelId: string;
  conversationId: string | null;
  title: string;
  body: string;
  priority: TicketPriority;
  requester: { id: string; name: string; email: string } | null;
  fields: readonly LabelledValue[];
  labels: readonly string[];
  reference: string | null;
  room: string;
}

function clash(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

const json = (value: object | null) => (value ? (value as Prisma.InputJsonValue) : Prisma.JsonNull);

export async function createTicket(draft: TicketDraft): Promise<BotTicket> {
  for (let attempt = 1; ; attempt += 1) {
    const last = await prisma.botTicket.aggregate({ where: { botId: draft.botId }, _max: { number: true } });
    try {
      return await prisma.botTicket.create({ data: { ...draft, number: (last._max.number ?? 0) + 1, requester: json(draft.requester), fields: json([...draft.fields]), labels: [...draft.labels] } });
    } catch (error) {
      if (!clash(error)) throw error;
      if (draft.reference && (await prisma.botTicket.findUnique({ where: { botId_reference: { botId: draft.botId, reference: draft.reference } }, select: { id: true } }))) throw new ReferenceTaken(draft.reference);
      if (attempt >= NUMBER_TRIES) throw error;
    }
  }
}

export async function placeTicket(id: string, messageTs: string): Promise<BotTicket> {
  const row = await prisma.botTicket.update({ where: { id }, data: { messageTs } });
  await recordEvent({ type: 'ticket.created', botId: row.botId, channel: 'slack', subjectId: row.id });
  return row;
}

export async function dropTicket(id: string): Promise<void> {
  await prisma.botTicket.deleteMany({ where: { id, messageTs: null } });
}

export async function botTicket(botId: string, id: string): Promise<BotTicket | null> {
  return prisma.botTicket.findFirst({ where: { id, botId } });
}

export async function ticketOfThread(botId: string, room: string, messageTs: string): Promise<BotTicket | null> {
  return prisma.botTicket.findFirst({ where: { botId, room, messageTs } });
}

export async function openTicketOf(conversationId: string): Promise<BotTicket | null> {
  return prisma.botTicket.findFirst({ where: { conversationId, status: { not: 'resolved' }, messageTs: { not: null } }, orderBy: { createdAt: 'desc' } });
}

export async function ticketRows(botId: string, filter: { status?: TicketStatus | null; reference?: string | null; cursor?: string | null; take: number }): Promise<{ rows: BotTicket[]; next: string | null }> {
  const rows = await prisma.botTicket.findMany({
    where: { botId, ...(filter.status ? { status: filter.status } : {}), ...(filter.reference ? { reference: filter.reference } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: filter.take + 1,
    ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, filter.take);
  return { rows: page, next: rows.length > filter.take ? (page.at(-1)?.id ?? null) : null };
}

export interface TicketChange {
  title?: string;
  body?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assignee?: string;
  labels?: readonly string[];
}

export async function updateTicket(ticket: BotTicket, change: TicketChange, by: { source: TicketSource; author: string }, now = new Date()): Promise<BotTicket> {
  const { labels, status, ...rest } = change;
  const moved = status !== undefined && status !== ticket.status;
  const [row] = await prisma.$transaction([
    prisma.botTicket.update({ where: { id: ticket.id }, data: { ...rest, ...(labels ? { labels: [...labels] } : {}), ...(status ? { status, resolvedAt: status === 'resolved' ? (ticket.resolvedAt ?? now) : null } : {}) } }),
    ...(moved ? [prisma.botTicketEntry.create({ data: { ticketId: ticket.id, kind: 'status', source: by.source, author: by.author.slice(0, 200), text: status, createdAt: now } })] : []),
  ]);
  await recordEvent({ type: 'ticket.updated', botId: ticket.botId, channel: 'slack', subjectId: ticket.id });
  return row as BotTicket;
}

export async function addTicketEntry(ticket: BotTicket, entry: { kind: TicketEntryKind; source: TicketSource; author: string; text: string; externalId?: string | null }): Promise<BotTicketEntry | null> {
  try {
    const row = await prisma.botTicketEntry.create({ data: { ticketId: ticket.id, kind: entry.kind, source: entry.source, author: entry.author.slice(0, 200), text: entry.text, externalId: entry.externalId ?? null } });
    await recordEvent({ type: 'ticket.commented', botId: ticket.botId, channel: 'slack', subjectId: ticket.id, partId: row.id });
    return row;
  } catch (error) {
    if (clash(error)) return null;
    throw error;
  }
}

export async function ticketEntryRows(ticketId: string, page: { cursor?: string | null; order: 'asc' | 'desc'; take: number }): Promise<{ rows: BotTicketEntry[]; next: string | null }> {
  const rows = await prisma.botTicketEntry.findMany({ where: { ticketId }, orderBy: [{ createdAt: page.order }, { id: page.order }], take: page.take + 1, ...(page.cursor ? { cursor: { id: page.cursor }, skip: 1 } : {}) });
  const items = rows.slice(0, page.take);
  return { rows: items, next: rows.length > page.take ? (items.at(-1)?.id ?? null) : null };
}
