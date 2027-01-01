import { spokenFiles } from '@/core/bots/files';
import type { SlackAction, SlackMessage } from '@/core/slack/events';
import type { TicketStatus } from '@/core/slack/tickets';
import { TICKET_REOPEN, TICKET_RESOLVE, TICKET_TAKE } from '@/core/slack/tickets';
import { describeError } from '@/core/format/errors';
import { touchChannel } from '@/services/bots/channels';
import type { BotRecord } from '@/services/bots/repo';
import { botTicket, ticketOfThread } from '@/services/bots/tickets';
import { prisma } from '@/services/db/client';
import type { SlackClient } from '@/services/slack/api';
import { translateDynamic } from '@/shared/i18n/translate';
import { deliverTeamReply } from '../reply';
import { changeTicket, commentOnTicket, localeOfBot } from '../tickets';

interface Place {
  channelId: string;
  client: SlackClient;
}

/** What the team writes under a ticket belongs to the ticket. When the ticket came from a conversation, the person reads it there. True when the message was one of those. */
export async function answerInTicket(ctx: Place, bot: BotRecord, message: SlackMessage, nameOf: () => Promise<string>): Promise<boolean> {
  const ticket = message.threadTs ? await ticketOfThread(bot.id, message.channel, message.threadTs) : null;
  if (!ticket) return false;
  await touchChannel(ctx.channelId);
  const author = await nameOf();
  const text = spokenFiles(message.files ?? [], message.text);
  const entry = await commentOnTicket(ticket, { source: 'slack', author, text, externalId: message.ts });
  if (!entry || !message.text || !ticket.conversationId) return true;
  const conversation = await prisma.botConversation.findUnique({ where: { id: ticket.conversationId } });
  if (!conversation || conversation.provider === 'slack') return true;
  const outcome = await deliverTeamReply({ conversation, text: message.text, author, userId: null, via: 'slack' }).catch((error: unknown) => ({ error: 'bots.reply.failed', detail: describeError(error) }));
  if ('error' in outcome) {
    const locale = localeOfBot(bot);
    const reason = translateDynamic(locale, outcome.error, undefined, outcome.error);
    await ctx.client.postEphemeral({ channel: message.channel, user: message.user, threadTs: message.threadTs, text: translateDynamic(locale, 'slack.ticket.undelivered', { error: [reason, outcome.detail].filter(Boolean).join(': ') }) }).catch(() => undefined);
  }
  return true;
}

const PRESSED: Record<string, TicketStatus> = { [TICKET_TAKE]: 'in_progress', [TICKET_RESOLVE]: 'resolved', [TICKET_REOPEN]: 'open' };

export async function pressTicketButton(ctx: Place, bot: BotRecord, action: SlackAction, nameOf: () => Promise<string>): Promise<void> {
  const ticket = await botTicket(bot.id, action.value);
  const status = PRESSED[action.actionId];
  if (!ticket || !status || ticket.room !== action.channel) {
    await ctx.client.postEphemeral({ channel: action.channel, user: action.user, text: translateDynamic(localeOfBot(bot), 'slack.ticket.gone') });
    return;
  }
  const author = await nameOf();
  await touchChannel(ctx.channelId);
  if (ticket.status === status) return;
  await changeTicket(bot, ticket, { status, ...(status === 'in_progress' ? { assignee: author } : {}) }, { source: 'slack', author });
}
