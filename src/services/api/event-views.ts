import type { ApiEvent } from '@prisma/client';
import type { ApiEventBody } from '@/core/api/contract';
import { prisma } from '@/services/db/client';
import { providerOf } from '@/services/bots/channels';
import { conversationView, meetingView, messageView, ticketEntryView, ticketView } from './views';

function byId<T extends { id: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.id, row]));
}

/** Events with the current state of what they are about. An event whose subject is gone is left out. */
export async function eventViews(rows: readonly ApiEvent[]): Promise<ApiEventBody[]> {
  const subjects = (kind: string) => [...new Set(rows.filter((row) => row.type.startsWith(kind)).map((row) => row.subjectId))];
  const parts = (kind: string) => [...new Set(rows.flatMap((row) => (row.type.startsWith(kind) && row.partId ? [row.partId] : [])))];
  const talks = [...subjects('message.'), ...subjects('conversation.updated')];
  const meets = subjects('meeting.');
  const [conversations, messages, tickets, entries, meetings, open] = await Promise.all([
    talks.length ? prisma.botConversation.findMany({ where: { id: { in: talks } } }).then(byId) : byId([]),
    parts('message.').length ? prisma.botMessage.findMany({ where: { id: { in: parts('message.') } } }).then(byId) : byId([]),
    subjects('ticket.').length ? prisma.botTicket.findMany({ where: { id: { in: subjects('ticket.') } } }).then(byId) : byId([]),
    parts('ticket.').length ? prisma.botTicketEntry.findMany({ where: { id: { in: parts('ticket.') } } }).then(byId) : byId([]),
    meets.length ? prisma.botMeeting.findMany({ where: { id: { in: meets } } }).then(byId) : byId([]),
    meets.length ? prisma.botActionItem.groupBy({ by: ['meetingId'], where: { meetingId: { in: meets }, done: false }, _count: { _all: true } }) : [],
  ]);
  return rows.flatMap((row): ApiEventBody[] => {
    const base = { id: String(row.id), botId: row.botId, createdAt: row.createdAt.toISOString() };
    if (row.type === 'message.created' || row.type === 'message.updated') {
      const conversation = conversations.get(row.subjectId);
      const message = row.partId ? messages.get(row.partId) : undefined;
      return conversation && message ? [{ ...base, type: row.type, conversation: conversationView(conversation), message: messageView(message) }] : [];
    }
    if (row.type === 'conversation.updated') {
      const conversation = conversations.get(row.subjectId);
      return conversation ? [{ ...base, type: row.type, conversation: conversationView(conversation) }] : [];
    }
    if (row.type === 'conversation.deleted') return [{ ...base, type: row.type, conversationId: row.subjectId, channel: providerOf({ provider: row.channel }) ?? 'web' }];
    if (row.type === 'ticket.created' || row.type === 'ticket.updated') {
      const ticket = tickets.get(row.subjectId);
      return ticket ? [{ ...base, type: row.type, ticket: ticketView(ticket) }] : [];
    }
    if (row.type === 'ticket.commented') {
      const ticket = tickets.get(row.subjectId);
      const entry = row.partId ? entries.get(row.partId) : undefined;
      return ticket && entry ? [{ ...base, type: row.type, ticket: ticketView(ticket), entry: ticketEntryView(entry) }] : [];
    }
    if (row.type === 'meeting.updated') {
      const meeting = meetings.get(row.subjectId);
      return meeting ? [{ ...base, type: row.type, meeting: meetingView(meeting, open.find((item) => item.meetingId === meeting.id)?._count._all ?? 0) }] : [];
    }
    return [];
  });
}
