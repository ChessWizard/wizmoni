import type { ApiKey, BotMeeting, BotTicket } from '@prisma/client';
import { ApiProblem } from '@/core/api/problems';
import { sendWhatsAppMessage } from '@/features/bots/whatsapp/send';
import { changeTicket, commentOnTicket, openTicket, postNotice, updateNotice } from '@/features/bots/tickets';
import { leaveMeeting, meetProblem, sendToMeeting } from '@/features/bots/meet/run';
import { meetingDetailView, meetingView, messageView, ticketEntryView, ticketView } from '@/services/api/views';
import { audit } from '@/services/audit/log';
import { botChannels } from '@/services/bots/channels';
import { buildMeetingReport } from '@/services/bots/meeting-report';
import type { MeetingWithChannel } from '@/services/bots/meetings';
import { botMeeting, meetingItems, meetingRows, meetingUtterances, setActionItemDone } from '@/services/bots/meetings';
import type { BotRecord } from '@/services/bots/repo';
import { botGrants } from '@/services/bots/repo';
import { botTicket, ticketEntryRows, ticketRows } from '@/services/bots/tickets';
import type { Handlers } from '../context';
import { byKey, reachBot, reachConversation } from '../context';

const REPORT_WAIT_MS = 25_000;

async function reachTicket(key: ApiKey, botId: string, ticketId: string): Promise<{ bot: BotRecord; ticket: BotTicket }> {
  const bot = await reachBot(key, botId);
  const ticket = await botTicket(bot.id, ticketId);
  if (!ticket) throw new ApiProblem('ticket_not_found', 'There is no such ticket.');
  return { bot, ticket };
}

async function reachMeeting(key: ApiKey, botId: string, meetingId: string): Promise<{ bot: BotRecord; meeting: MeetingWithChannel }> {
  const bot = await reachBot(key, botId);
  const meeting = await botMeeting(bot.id, meetingId);
  if (!meeting) throw new ApiProblem('meeting_not_found', 'There is no such meeting.');
  return { bot, meeting };
}

async function detailOf(meeting: BotMeeting) {
  const [items, lines] = await Promise.all([meetingItems(meeting.id), meetingUtterances(meeting.id)]);
  return meetingDetailView(meeting, items, lines);
}

async function meetChannelId(bot: BotRecord, wanted: string | undefined): Promise<string> {
  if (wanted) return wanted;
  const rows = (await botChannels(bot.id)).filter((row) => row.provider === 'meet');
  const usable = rows.filter((row) => row.enabled);
  if (!usable.length) throw new ApiProblem('channel_not_ready', rows.length ? 'The meeting connection of this bot is switched off in wizmoni.' : 'This bot has no meeting connection. Add Google Meet on its Channels page in wizmoni.');
  if (usable.length > 1) throw new ApiProblem('invalid_parameter', 'This bot has more than one meeting connection; say which one in channelId.', { param: 'channelId' });
  return usable[0].id;
}

async function projectIdOf(bot: BotRecord, slug: string | undefined): Promise<string | null> {
  if (!slug) return null;
  const grant = (await botGrants(bot.id)).find((item) => item.slug === slug);
  if (!grant) throw meetProblem({ error: 'bots.error.channelProjects' });
  return grant.projectId;
}

type Names =
  | 'whatsapp.send'
  | 'slack.post'
  | 'slack.update'
  | 'tickets.list'
  | 'tickets.create'
  | 'tickets.get'
  | 'tickets.update'
  | 'tickets.entries'
  | 'tickets.comment'
  | 'meetings.list'
  | 'meetings.create'
  | 'meetings.get'
  | 'meetings.leave'
  | 'meetings.report'
  | 'meetings.item';

export const channelHandlers: Handlers<Names> = {
  'whatsapp.send': async ({ caller, params, body }) => {
    const bot = await reachBot(caller.key, params.botId);
    const sent = await sendWhatsAppMessage(bot, body);
    await audit('bots.whatsapp.sent', { botId: bot.id, bot: bot.name, conversationId: sent.conversationId, type: body.message.type, via: 'api', key: caller.key.name });
    return { message: messageView(sent.message), conversationId: sent.conversationId, providerId: sent.providerId, windowClosesAt: sent.windowClosesAt?.toISOString() ?? null };
  },

  'slack.post': async ({ caller, params, body }) => {
    const { room, replyTo, channelId, ...notice } = body;
    return postNotice(await reachBot(caller.key, params.botId), notice, { room, replyTo, channelId });
  },

  'slack.update': async ({ caller, params, body }) => {
    const { channelId, ...notice } = body;
    return updateNotice(await reachBot(caller.key, params.botId), params.noticeId, notice, channelId);
  },

  'tickets.list': async ({ caller, params, query }) => {
    const bot = await reachBot(caller.key, params.botId);
    const { rows, next } = await ticketRows(bot.id, { status: query.status, reference: query.reference, cursor: query.cursor, take: query.limit });
    return { items: rows.map(ticketView), next };
  },

  'tickets.create': async ({ caller, params, body }) => {
    const bot = await reachBot(caller.key, params.botId);
    const conversation = body.conversationId ? await reachConversation(caller.key, bot.id, body.conversationId) : null;
    const ticket = await openTicket(bot, { ...body, requester: body.requester ?? null, reference: body.reference ?? null, conversationId: conversation?.id ?? null });
    await audit('bots.ticket.opened', { botId: bot.id, bot: bot.name, ticket: ticket.id, number: ticket.number, via: 'api', key: caller.key.name });
    return ticketView(ticket);
  },

  'tickets.get': async ({ caller, params }) => ticketView((await reachTicket(caller.key, params.botId, params.ticketId)).ticket),

  'tickets.update': async ({ caller, params, body }) => {
    const { bot, ticket } = await reachTicket(caller.key, params.botId, params.ticketId);
    return ticketView(await changeTicket(bot, ticket, body, { source: 'api', author: caller.key.name }));
  },

  'tickets.entries': async ({ caller, params, query }) => {
    const { ticket } = await reachTicket(caller.key, params.botId, params.ticketId);
    const { rows, next } = await ticketEntryRows(ticket.id, { cursor: query.cursor, order: query.order, take: query.limit });
    return { items: rows.map(ticketEntryView), next };
  },

  'tickets.comment': async ({ caller, params, body }) => {
    const { ticket } = await reachTicket(caller.key, params.botId, params.ticketId);
    const entry = await commentOnTicket(ticket, { source: 'api', author: body.author || caller.key.name, text: body.text });
    if (!entry) throw new ApiProblem('internal', 'The comment could not be kept.');
    return ticketEntryView(entry);
  },

  'meetings.list': async ({ caller, params, query }) => {
    const bot = await reachBot(caller.key, params.botId);
    const { rows, open, next } = await meetingRows(bot.id, { status: query.status, cursor: query.cursor, take: query.limit });
    return { items: rows.map((row) => meetingView(row, open.get(row.id) ?? 0)), next };
  },

  'meetings.create': async ({ caller, params, body }) => {
    const bot = await reachBot(caller.key, params.botId);
    const [channelId, projectId] = await Promise.all([meetChannelId(bot, body.channelId), projectIdOf(bot, body.project)]);
    const outcome = await sendToMeeting(bot, { channelId, url: body.url, title: body.title, mode: body.mode, projectId, joinAt: body.joinAt ? Date.parse(body.joinAt) : null }, byKey(caller.key));
    if ('error' in outcome) throw meetProblem(outcome);
    return meetingView(outcome.meeting, 0);
  },

  'meetings.get': async ({ caller, params }) => detailOf((await reachMeeting(caller.key, params.botId, params.meetingId)).meeting),

  'meetings.leave': async ({ caller, params }) => {
    const { bot, meeting } = await reachMeeting(caller.key, params.botId, params.meetingId);
    const outcome = await leaveMeeting(meeting, byKey(caller.key));
    if ('error' in outcome) throw meetProblem(outcome);
    const [items, after] = await Promise.all([meetingItems(meeting.id), botMeeting(bot.id, meeting.id)]);
    return meetingView(after ?? meeting, items.filter((item) => !item.done).length);
  },

  'meetings.report': async ({ caller, params, api }) => {
    const { bot, meeting } = await reachMeeting(caller.key, params.botId, params.meetingId);
    const work = buildMeetingReport(meeting.id);
    api.work.run(work);
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([work, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), REPORT_WAIT_MS)))]).finally(() => clearTimeout(timer));
    if (outcome && 'error' in outcome) throw meetProblem(outcome);
    return detailOf((await botMeeting(bot.id, meeting.id)) ?? meeting);
  },

  'meetings.item': async ({ caller, params, body }) => {
    const { bot, meeting } = await reachMeeting(caller.key, params.botId, params.meetingId);
    const items = await meetingItems(meeting.id);
    if (!items.some((item) => item.id === params.itemId) || !(await setActionItemDone(bot.id, params.itemId, body.done))) throw new ApiProblem('action_item_not_found', 'There is no such action item.');
    return { ok: true };
  },
};
