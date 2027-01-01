import type { BotConversation, BotMessage } from '@prisma/client';
import type { WhatsAppContent } from '@/core/api/contract';
import { ApiProblem } from '@/core/api/problems';
import type { OutMessage } from '@/core/botflow/message';
import { summaryOf, transcriptOf } from '@/core/botflow/message';
import { contactAllowed, numberKey } from '@/core/whatsapp/model';
import { contentProblem, outgoing, windowClosesAt } from '@/core/whatsapp/outgoing';
import { botChannels, markChannelLive, setChannelState } from '@/services/bots/channels';
import { lastHeard } from '@/services/bots/conversation-reads';
import { appendMessage, findConversation, openConversation } from '@/services/bots/conversations';
import type { BotRecord } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import type { WhatsAppLink } from '@/services/whatsapp/link';
import { whatsappLink } from '@/services/whatsapp/link';
import type { Locale } from '@/shared/i18n/config';
import { failureText } from '@/shared/i18n/flow-texts';
import { createTranslator } from '@/shared/i18n/translate';
import type { Pushed } from './flows';
import { brokenChannel, pushOut, sendFailure, sentMarks } from './flows';

export interface WhatsAppSend {
  to: string;
  name: string;
  message: WhatsAppContent;
  channelId?: string;
  ignoreWindow: boolean;
}

export interface WhatsAppSent {
  message: BotMessage;
  conversationId: string;
  providerId: string | null;
  windowClosesAt: Date | null;
}

async function linkOf(bot: BotRecord, channelId: string | undefined): Promise<{ id: string; link: WhatsAppLink }> {
  const rows = (await botChannels(bot.id)).filter((row) => row.provider === 'whatsapp' && row.enabled && (!channelId || row.id === channelId));
  const links = rows.flatMap((row) => {
    const link = whatsappLink(row);
    return link ? [{ id: row.id, link }] : [];
  });
  if (!links.length) throw new ApiProblem('channel_not_ready', channelId ? 'This bot has no WhatsApp number with that channelId, or it is switched off.' : 'This bot has no WhatsApp number. Add one on its Channels page in wizmoni.');
  if (links.length > 1) throw new ApiProblem('invalid_parameter', 'This bot has more than one WhatsApp number; say which one in channelId.', { param: 'channelId' });
  return links[0];
}

/** People may be known by their number or by the id WhatsApp gives instead of it; both lead to the one thread they already have. */
export async function threadOf(botId: string, number: string, phone: string): Promise<BotConversation | null> {
  const direct = await findConversation(botId, 'whatsapp', `${number}:${phone}`);
  return direct ?? prisma.botConversation.findFirst({ where: { botId, provider: 'whatsapp', testId: null, externalKey: { startsWith: `${number}:` }, meta: { path: ['phone'], equals: phone } }, orderBy: { lastMessageAt: 'desc' } });
}

export interface OutgoingSend extends Omit<WhatsAppSend, 'message'> {
  out: OutMessage;
  preview?: string;
  locale?: Locale;
  by: { role: 'bot' | 'agent'; author: string; meta: object };
}

export async function sendWhatsAppMessage(bot: BotRecord, { message, ...input }: WhatsAppSend, now = Date.now()): Promise<WhatsAppSent> {
  if (!bot.enabled) throw new ApiProblem('bot_paused', 'This bot is paused in wizmoni.');
  const problem = contentProblem(message, now);
  if (problem) throw new ApiProblem('invalid_parameter', problem, { param: 'message' });
  return sendOutgoing(bot, { ...input, out: outgoing(message), ...(message.type === 'template' && message.preview ? { preview: message.preview } : {}), by: { role: 'bot', author: bot.name, meta: { via: 'api' } } }, now);
}

export async function sendOutgoing(bot: BotRecord, input: OutgoingSend, now = Date.now()): Promise<WhatsAppSent> {
  const { id: channelId, link } = await linkOf(bot, input.channelId);
  if (!contactAllowed(link.settings, bot.audience, { from: input.to, waId: input.to, userId: null })) throw new ApiProblem('contact_not_allowed', 'This number is not on the list of people the bot may write to.', { param: 'to' });
  const known = await threadOf(bot.id, numberKey(link.settings), input.to);
  const last = known ? await lastHeard(known) : null;
  const closes = windowClosesAt(last?.at ?? null);
  if (input.out.type !== 'template' && !input.ignoreWindow && (!closes || closes.getTime() <= now)) {
    throw new ApiProblem('whatsapp_window_closed', last ? 'This person last wrote more than 24 hours ago, so WhatsApp only takes a template now.' : 'This person has not written to this number yet, so WhatsApp only takes a template. If they wrote somewhere wizmoni does not see, pass ignoreWindow.', { param: 'message' });
  }
  let pushed: Pushed;
  try {
    pushed = await pushOut(link.client, { to: input.to, userId: null }, input.out);
  } catch (error) {
    const detail = sendFailure(error);
    if (brokenChannel(error)) await setChannelState(channelId, { status: 'error', lastError: detail });
    throw new ApiProblem('channel_failed', 'WhatsApp did not take the message.', { detail: failureText(createTranslator(input.locale ?? 'en'), detail) });
  }
  await markChannelLive(channelId);
  const { out } = pushed;
  const providerId = pushed.id || null;
  const text = input.preview || transcriptOf(out);
  const conversation = await openConversation({
    botId: bot.id,
    channelId,
    provider: 'whatsapp',
    externalKey: known?.externalKey ?? `${numberKey(link.settings)}:${input.to}`,
    title: text,
    contactName: input.name,
    contactKey: known?.contactKey ?? input.to,
    userId: null,
    projectId: known?.projectId ?? link.settings.defaultProjectId,
    meta: { ...((known?.meta as object | null) ?? {}), phone: input.to },
  });
  const message = await appendMessage(conversation.id, { role: input.by.role, author: input.by.author, text, externalId: providerId, meta: { ...input.by.meta, out: summaryOf(out), ...sentMarks(pushed) } });
  if (!message) throw new ApiProblem('internal', 'The message was sent but could not be kept in the conversation.');
  return { message, conversationId: conversation.id, providerId, windowClosesAt: closes };
}
