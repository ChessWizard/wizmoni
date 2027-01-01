import type { BotConversation, BotTicket, BotTicketEntry } from '@prisma/client';
import { ApiProblem } from '@/core/api/problems';
import type { Notice, TicketCard, TicketLabels, TicketSource } from '@/core/slack/tickets';
import { isTicketPriority, isTicketStatus, noticeBlocks, ticketBlocks } from '@/core/slack/tickets';
import { toMrkdwn } from '@/core/slack/format';
import { botChannels, markChannelLive, setChannelState } from '@/services/bots/channels';
import { appendMessage, setConversationStatus } from '@/services/bots/conversations';
import type { BotRecord } from '@/services/bots/repo';
import type { TicketChange, TicketDraft } from '@/services/bots/tickets';
import { ReferenceTaken, addTicketEntry, createTicket, dropTicket, openTicketOf, placeTicket, updateTicket } from '@/services/bots/tickets';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { SlackError } from '@/services/slack/api';
import type { SlackLink } from '@/services/slack/link';
import { slackLink } from '@/services/slack/link';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

const HINTS: Record<string, string> = {
  not_in_channel: 'The bot is not in that Slack channel yet. Invite it with /invite in the channel.',
  channel_not_found: 'Slack does not know that channel, or it is private and the bot is not in it.',
  is_archived: 'That Slack channel is archived.',
  ratelimited: 'Slack asked us to slow down. Try again in a moment.',
  missing_scope: 'The Slack app of this bot is missing a permission. Install it again from the bot’s Channels page in wizmoni.',
};

function slackProblem(error: unknown): ApiProblem {
  const code = error instanceof SlackError ? error.code : '';
  return new ApiProblem('channel_failed', HINTS[code] ?? 'Slack did not take the message.', code ? { detail: code } : {});
}

export function localeOfBot(bot: BotRecord): Locale {
  return bot.config.language === 'tr' ? 'tr' : 'en';
}

export interface SlackPlace {
  link: SlackLink;
  room: string;
}

async function slackLinks(botId: string, channelId: string | null): Promise<SlackLink[]> {
  const rows = (await botChannels(botId)).filter((row) => row.provider === 'slack' && row.enabled && (!channelId || row.id === channelId));
  return rows.flatMap((row) => slackLink(row) ?? []);
}

/** Which Slack channel a message goes to: the one that was named, or the ticket channel of the bot. A list of allowed channels always holds. */
export async function slackPlace(bot: BotRecord, wanted: { channelId?: string; room?: string }): Promise<SlackPlace> {
  if (!bot.enabled) throw new ApiProblem('bot_paused', 'This bot is paused in wizmoni.');
  const links = await slackLinks(bot.id, wanted.channelId ?? null);
  if (!links.length) throw new ApiProblem('channel_not_ready', wanted.channelId ? 'This bot has no Slack channel with that channelId, or it is switched off.' : 'This bot is not connected to Slack. Add Slack on its Channels page in wizmoni.');
  const link = links.length === 1 ? links[0] : (links.find((item) => !wanted.room && item.settings.ticketRoom) ?? links.find((item) => wanted.room && item.settings.channels.includes(wanted.room)));
  if (!link) throw new ApiProblem('invalid_parameter', 'This bot is in more than one Slack workspace; say which one in channelId.', { param: 'channelId' });
  const room = wanted.room ?? link.settings.ticketRoom;
  if (!room) throw new ApiProblem('invalid_parameter', 'Name a Slack channel in room, or set the ticket channel of this bot in wizmoni.', { param: 'room' });
  const { channels, ticketRoom } = link.settings;
  if (channels.length && room !== ticketRoom && !channels.includes(room)) throw new ApiProblem('room_not_allowed', 'This bot may not post in that Slack channel. Add it to the channel list of the bot in wizmoni.', { param: 'room' });
  return { link, room };
}

async function overSlack<T>(link: SlackLink, work: () => Promise<T>): Promise<T> {
  try {
    const result = await work();
    await markChannelLive(link.channelId);
    return result;
  } catch (error) {
    if (error instanceof SlackError && ['invalid_auth', 'account_inactive', 'token_revoked', 'not_authed'].includes(error.code)) await setChannelState(link.channelId, { status: 'error', lastError: error.code });
    throw slackProblem(error);
  }
}

export interface PlacedNotice {
  id: string;
  room: string;
  ts: string;
}

const NOTICE_ID = /^([CGD][A-Z0-9]{2,29}):(\d{1,16}\.\d{1,10})$/;

function readNotice(id: string, param: string): { room: string; ts: string } {
  const match = NOTICE_ID.exec(id);
  if (!match) throw new ApiProblem('invalid_parameter', 'That is not the id of a Slack message sent through the API.', { param });
  return { room: match[1], ts: match[2] };
}

export async function postNotice(bot: BotRecord, notice: Notice, to: { channelId?: string; room?: string; replyTo?: string }): Promise<PlacedNotice> {
  const under = to.replyTo ? readNotice(to.replyTo, 'replyTo') : null;
  const { link, room } = await slackPlace(bot, { channelId: to.channelId, room: under?.room ?? to.room });
  const { ts } = await overSlack(link, () => link.client.postMessage({ channel: room, threadTs: under?.ts ?? null, ...noticeBlocks(notice) }));
  return { id: `${room}:${ts}`, room, ts };
}

export async function updateNotice(bot: BotRecord, id: string, notice: Notice, channelId?: string): Promise<PlacedNotice> {
  const { room, ts } = readNotice(id, 'noticeId');
  const { link } = await slackPlace(bot, { channelId, room });
  await overSlack(link, () => link.client.updateMessage({ channel: room, ts, ...noticeBlocks(notice) }));
  return { id, room, ts };
}

function cardOf(ticket: BotTicket): TicketCard {
  const requester = (ticket.requester ?? {}) as { id?: string; name?: string; email?: string };
  const link = ticket.conversationId ? publicUrl(`/bots/${ticket.botId}/conversations/${ticket.conversationId}`) : null;
  return {
    id: ticket.id,
    number: ticket.number,
    title: ticket.title,
    body: ticket.body,
    status: isTicketStatus(ticket.status) ? ticket.status : 'open',
    priority: isTicketPriority(ticket.priority) ? ticket.priority : 'normal',
    assignee: ticket.assignee,
    requester: [requester.name, requester.email].filter(Boolean).join(' · ') || requester.id || '',
    fields: Array.isArray(ticket.fields) ? (ticket.fields as unknown as TicketCard['fields']) : [],
    labels: ticket.labels,
    link: link?.startsWith('https://') ? link : null,
  };
}

function labelsOf(locale: Locale, card: TicketCard, linked: boolean): TicketLabels {
  const t = (key: string) => translateDynamic(locale, key);
  return {
    status: { label: t('slack.ticket.status'), value: t(`slack.ticket.status.${card.status}`) },
    priority: { label: t('slack.ticket.priority'), value: t(`slack.ticket.priority.${card.priority}`) },
    requester: t('slack.ticket.requester'),
    assignee: t('slack.ticket.assignee'),
    take: t('slack.ticket.take'),
    resolve: t('slack.ticket.resolve'),
    reopen: t('slack.ticket.reopen'),
    open: t('slack.ticket.open'),
    hint: card.status === 'resolved' ? '' : t(linked ? 'slack.ticket.hintLinked' : 'slack.ticket.hint'),
  };
}

export function ticketMessage(bot: BotRecord, ticket: BotTicket): ReturnType<typeof ticketBlocks> {
  const card = cardOf(ticket);
  return ticketBlocks(card, labelsOf(localeOfBot(bot), card, Boolean(ticket.conversationId)));
}

export type NewTicket = Omit<TicketDraft, 'botId' | 'channelId' | 'room'> & { channelId?: string; room?: string };

export async function openTicket(bot: BotRecord, input: NewTicket): Promise<BotTicket> {
  const { channelId, room: wanted, ...draft } = input;
  const { link, room } = await slackPlace(bot, { channelId, room: wanted });
  let ticket: BotTicket;
  try {
    ticket = await createTicket({ ...draft, botId: bot.id, channelId: link.channelId, room });
  } catch (error) {
    if (error instanceof ReferenceTaken) throw new ApiProblem('reference_taken', error.message, { param: 'reference' });
    throw error;
  }
  try {
    const { ts } = await overSlack(link, () => link.client.postMessage({ channel: room, ...ticketMessage(bot, ticket) }));
    return await placeTicket(ticket.id, ts);
  } catch (error) {
    await dropTicket(ticket.id);
    throw error;
  }
}

async function ticketLink(ticket: BotTicket): Promise<SlackLink | null> {
  const row = ticket.channelId ? await prisma.botChannel.findUnique({ where: { id: ticket.channelId } }) : null;
  return row?.enabled ? slackLink(row) : null;
}

async function redraw(bot: BotRecord, ticket: BotTicket): Promise<void> {
  const link = await ticketLink(ticket);
  if (!link || !ticket.messageTs) return;
  const { messageTs, room } = ticket;
  await overSlack(link, () => link.client.updateMessage({ channel: room, ts: messageTs, ...ticketMessage(bot, ticket) })).catch(() => undefined);
}

/** When the work behind a hand-off is done, the conversation is done too; the next message opens it again with the bot. */
async function settleConversation(ticket: BotTicket, author: string): Promise<void> {
  if (!ticket.conversationId) return;
  const conversation = await prisma.botConversation.findUnique({ where: { id: ticket.conversationId }, select: { status: true } });
  if (conversation?.status !== 'handoff') return;
  await setConversationStatus(ticket.conversationId, 'closed');
  await appendMessage(ticket.conversationId, { role: 'note', author, text: 'closed', meta: { event: 'status', from: 'handoff', to: 'closed' } });
}

export async function changeTicket(bot: BotRecord, ticket: BotTicket, change: TicketChange, by: { source: TicketSource; author: string }): Promise<BotTicket> {
  const next = await updateTicket(ticket, change, by);
  if (change.status === 'resolved' && ticket.status !== 'resolved') await settleConversation(next, by.author);
  await redraw(bot, next);
  return next;
}

async function sayInThread(ticket: BotTicket, author: string, text: string): Promise<void> {
  const link = await ticketLink(ticket);
  if (!link || !ticket.messageTs) return;
  const { messageTs, room } = ticket;
  const name = author.replace(/[*_~`<>]/g, '');
  await overSlack(link, () => link.client.postMessage({ channel: room, threadTs: messageTs, text: `${name ? `*${name}*\n` : ''}${toMrkdwn(text, null)}`.slice(0, 3900) }));
}

export async function commentOnTicket(ticket: BotTicket, comment: { source: TicketSource; author: string; text: string; externalId?: string | null }): Promise<BotTicketEntry | null> {
  if (comment.source !== 'slack') await sayInThread(ticket, comment.author, comment.text);
  return addTicketEntry(ticket, { kind: 'comment', ...comment });
}

/** A hand-off on the site lands in the team's Slack: what the person wrote last, who they are, and a thread that answers them. */
export async function openHandoffTicket(bot: BotRecord, conversation: BotConversation, handoff: { reason: string; requester: { id: string; name: string; email: string }; page: string }): Promise<BotTicket | null> {
  if (await openTicketOf(conversation.id)) return null;
  const locale = localeOfBot(bot);
  const last = await prisma.botMessage.findMany({ where: { conversationId: conversation.id, role: { in: ['user', 'bot'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 4, select: { role: true, author: true, text: true } });
  const lines = last.reverse().map((row) => `> *${row.role === 'user' ? row.author || translateDynamic(locale, 'web.visitor') : bot.name}:* ${row.text.replace(/\s+/g, ' ').slice(0, 400)}`);
  return openTicket(bot, {
    conversationId: conversation.id,
    title: conversation.title.slice(0, 200),
    body: [handoff.reason, lines.join('\n')].filter(Boolean).join('\n\n'),
    priority: 'normal',
    requester: handoff.requester,
    fields: handoff.page ? [{ label: translateDynamic(locale, 'slack.ticket.page'), value: handoff.page }] : [],
    labels: ['web'],
    reference: null,
  });
}

export async function tellTicket(conversationId: string, author: string, text: string): Promise<void> {
  const ticket = await openTicketOf(conversationId);
  if (ticket) await commentOnTicket(ticket, { source: 'visitor', author, text });
}
