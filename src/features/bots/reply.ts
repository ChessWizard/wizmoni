import type { BotConversation, BotMessage } from '@prisma/client';
import { ApiProblem } from '@/core/api/problems';
import type { OutTemplate } from '@/core/botflow/message';
import { summaryOf, transcriptOf } from '@/core/botflow/message';
import { toWhatsApp } from '@/core/whatsapp/format';
import { recipientOf } from '@/core/whatsapp/model';
import { windowClosesAt } from '@/core/whatsapp/outgoing';
import { audit } from '@/services/audit/log';
import { channelById, markChannelLive, setChannelState } from '@/services/bots/channels';
import { lastHeard } from '@/services/bots/conversation-reads';
import { appendMessage, setConversationStatus } from '@/services/bots/conversations';
import { seatOfConversation } from '@/services/bots/tests';
import type { WhatsAppRecipient } from '@/services/whatsapp/api';
import type { WhatsAppLink } from '@/services/whatsapp/link';
import { whatsappLink } from '@/services/whatsapp/link';
import { failureText } from '@/shared/i18n/flow-texts';
import { createTranslator } from '@/shared/i18n/translate';
import { brokenChannel, pushOut, pushText, sendFailure, sentMarks } from './whatsapp/flows';

export const REPLY_MAX = 4000;

export interface TeamReply {
  conversation: BotConversation;
  text: string;
  author: string;
  userId: string | null;
  via: 'console' | 'api' | 'slack';
  key?: string | null;
}

export interface TeamTemplate extends Omit<TeamReply, 'text'> {
  out: OutTemplate;
  botAnswers: boolean;
}

export type ReplyOutcome = { message: BotMessage } | { error: string; detail?: string };

interface Line {
  channelId: string;
  link: WhatsAppLink;
  recipient: WhatsAppRecipient;
  closesAt: Date | null;
}

async function lineOf(conversation: BotConversation): Promise<Line | null> {
  const channel = conversation.channelId ? await channelById(conversation.channelId) : null;
  const link = channel && channel.botId === conversation.botId ? whatsappLink(channel) : null;
  if (!channel || !link) return null;
  const last = await lastHeard(conversation);
  const seat = conversation.testId ? await seatOfConversation(conversation.id) : null;
  const { phone } = (conversation.meta ?? {}) as { phone?: unknown };
  const known = seat ? { phone: seat.target.phone, contactKey: seat.target.userId ?? '' } : { phone: typeof phone === 'string' ? phone : '', contactKey: conversation.contactKey };
  return { channelId: channel.id, link, recipient: recipientOf(known, last), closesAt: windowClosesAt(last?.at ?? null) };
}

async function overLine<T>(line: Line, send: () => Promise<T>): Promise<T | { error: string; detail: string }> {
  try {
    const sent = await send();
    await markChannelLive(line.channelId);
    return sent;
  } catch (error) {
    const detail = sendFailure(error);
    if (brokenChannel(error)) await setChannelState(line.channelId, { status: 'error', lastError: detail });
    return { error: 'bots.reply.failed', detail };
  }
}

async function sendOverWhatsApp(conversation: BotConversation, text: string): Promise<{ id: string | null } | { error: string; detail?: string }> {
  const line = await lineOf(conversation);
  if (!line) return { error: 'bots.error.channelMissing' };
  if (!line.closesAt || line.closesAt.getTime() <= Date.now()) return { error: line.closesAt ? 'bots.reply.window' : 'bots.reply.unheard' };
  return overLine(line, async () => ({ id: await pushText(line.link.client, line.recipient, toWhatsApp(text, null)) }));
}

export async function moveConversation(conversation: BotConversation, author: string, to: 'handoff' | 'open'): Promise<void> {
  if (conversation.status === to) return;
  await setConversationStatus(conversation.id, to);
  await appendMessage(conversation.id, { role: 'note', author, text: to, meta: { event: 'status', to } });
}

/** An answer from a person of the team, whoever wrote it and wherever: it reaches the other side, and the bot stays quiet from then on. */
export async function deliverTeamReply(reply: TeamReply): Promise<ReplyOutcome> {
  const { conversation, text, author } = reply;
  if (conversation.provider !== 'whatsapp' && conversation.provider !== 'web') return { error: 'bots.reply.unsupported' };
  const sent = conversation.provider === 'whatsapp' ? await sendOverWhatsApp(conversation, text) : { id: null };
  if ('error' in sent) return sent;
  const message = await appendMessage(conversation.id, { role: 'agent', author, text, externalId: sent.id, meta: { ...(reply.userId ? { userId: reply.userId } : {}), ...(reply.via === 'console' ? {} : { via: reply.via }) } });
  if (!message) return { error: 'bots.reply.failed' };
  await moveConversation(conversation, author, 'handoff');
  await audit('bots.conversation.replied', { botId: conversation.botId, conversation: conversation.id, provider: conversation.provider, via: reply.via, characters: text.length, ...(reply.key ? { key: reply.key } : {}) }, { userId: reply.userId });
  return { message };
}

export async function deliverTeamTemplate({ conversation, out, botAnswers, author, userId, via, key }: TeamTemplate): Promise<ReplyOutcome> {
  if (conversation.provider !== 'whatsapp') return { error: 'bots.reply.unsupported' };
  const line = await lineOf(conversation);
  if (!line) return { error: 'bots.error.channelMissing' };
  const sent = await overLine(line, () => pushOut(line.link.client, line.recipient, out));
  if ('error' in sent) return sent;
  const message = await appendMessage(conversation.id, { role: 'agent', author, text: transcriptOf(sent.out), externalId: sent.id || null, meta: { ...(userId ? { userId } : {}), ...(via === 'console' ? {} : { via }), out: summaryOf(sent.out), ...sentMarks(sent) } });
  if (!message) return { error: 'bots.reply.failed' };
  await moveConversation(conversation, author, botAnswers ? 'open' : 'handoff');
  await audit('bots.conversation.templateSent', { botId: conversation.botId, conversation: conversation.id, template: out.name, language: out.language, via, ...(key ? { key } : {}) }, { userId });
  return { message };
}

export function replyProblem(outcome: { error: string; detail?: string }): ApiProblem {
  if (outcome.error === 'bots.reply.unsupported') return new ApiProblem('channel_not_ready', 'Only WhatsApp and web conversations can be answered from here. In Slack, answer in the thread.');
  if (outcome.error === 'bots.error.channelMissing') return new ApiProblem('channel_not_ready', 'The number this conversation came through is no longer set up in wizmoni.');
  if (outcome.error === 'bots.reply.window') return new ApiProblem('whatsapp_window_closed', 'This person last wrote more than 24 hours ago, so WhatsApp only takes a template now. Send one with POST /v1/bots/{botId}/whatsapp/messages.');
  if (outcome.error === 'bots.reply.unheard') return new ApiProblem('whatsapp_window_closed', 'This person has not written to this number yet, so WhatsApp only takes a template. Send one with POST /v1/bots/{botId}/whatsapp/messages.');
  return new ApiProblem('channel_failed', 'WhatsApp did not take the message.', outcome.detail ? { detail: failureText(createTranslator('en'), outcome.detail) } : {});
}
