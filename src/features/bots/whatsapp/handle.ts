import { effectiveAccess, finalReply } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import { pickProject, readCommand } from '@/core/slack/events';
import type { WhatsAppIncoming } from '@/core/whatsapp/events';
import { contactKeyOf, contactLabel } from '@/core/whatsapp/events';
import { toWhatsApp, whatsappParts } from '@/core/whatsapp/format';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { contactAllowed, contactLocale, numberKey } from '@/core/whatsapp/model';
import { answerAsBot } from '@/services/bots/answer';
import { markChannelLive, setChannelState } from '@/services/bots/channels';
import { appendAnswer, appendMessage, countUsage, findConversation, messageSeen, openConversation, recentTurns, setConversationProject, setConversationStatus } from '@/services/bots/conversations';
import { botById, botGrants, botKnowledge } from '@/services/bots/repo';
import type { WhatsAppClient } from '@/services/whatsapp/api';
import { WhatsAppError } from '@/services/whatsapp/api';
import { translateDynamic } from '@/shared/i18n/translate';

export interface WhatsAppBotContext {
  channelId: string;
  botId: string;
  settings: WhatsAppStored;
  client: WhatsAppClient;
}

function failureDetail(error: unknown): string {
  return error instanceof WhatsAppError ? error.detail : describeError(error);
}

async function send(ctx: WhatsAppBotContext, message: WhatsAppIncoming, text: string): Promise<string | null> {
  let first: string | null = null;
  try {
    for (const part of whatsappParts(text)) {
      const id = await ctx.client.sendText({ to: message.from, userId: message.userId, text: part });
      first ??= id || null;
    }
  } catch (error) {
    await setChannelState(ctx.channelId, { status: 'error', lastError: failureDetail(error) });
    throw error;
  }
  await markChannelLive(ctx.channelId);
  return first;
}

export async function handleWhatsAppMessage(ctx: WhatsAppBotContext, message: WhatsAppIncoming): Promise<void> {
  const bot = await botById(ctx.botId);
  if (!bot?.enabled || message.group) return;
  const contactKey = contactKeyOf(message);
  if (!contactKey || !contactAllowed(ctx.settings, bot.audience, message)) return;
  const externalKey = `${numberKey(ctx.settings)}:${contactKey}`;
  const existing = await findConversation(bot.id, 'whatsapp', externalKey);
  if (existing && (await messageSeen(existing.id, message.id))) return;
  const locale = contactLocale(bot.config.language, message);
  const author = contactLabel(message);
  const said = message.kind === 'text' ? message.text : `[${message.type}]`;
  const meta = { from: message.from, userId: message.userId, username: message.username, type: message.type };

  if (existing?.status === 'handoff') {
    await appendMessage(existing.id, { role: 'user', author, text: said, externalId: message.id, meta, at: new Date(message.at) });
    return;
  }

  const used = await countUsage(bot.id, `whatsapp:${contactKey}`);
  if (used.bot > bot.config.dailyMessages || used.contact > bot.config.contactDailyMessages) {
    await send(ctx, message, translateDynamic(locale, 'whatsapp.reply.limit'));
    return;
  }

  const grants = await botGrants(bot.id);
  const access = effectiveAccess({ audience: bot.audience, actions: bot.config.actions, grants, member: null, membersOnly: false });
  const command = message.kind === 'text' ? readCommand(message.text) : { project: null, question: '' };
  const requested = command.project ? (access.find((item) => item.slug.toLowerCase() === command.project) ?? null) : null;
  if (command.project && !requested) {
    await send(ctx, message, translateDynamic(locale, 'whatsapp.reply.unknownProject', { project: command.project, projects: access.map((item) => item.slug).join(', ') || '—' }));
    return;
  }
  const focusId = pickProject({ allowed: access.map((item) => item.projectId), settings: { defaultProjectId: ctx.settings.defaultProjectId, channelProjects: {} }, channel: '', current: existing?.projectId ?? null, requested: requested?.projectId ?? null });
  const focus = access.find((item) => item.projectId === focusId) ?? null;

  const conversation = await openConversation({ botId: bot.id, channelId: ctx.channelId, provider: 'whatsapp', externalKey, title: command.question || said, contactName: author, contactKey, userId: null, projectId: focus?.projectId ?? null });
  if (focus && conversation.projectId !== focus.projectId) await setConversationProject(conversation.id, focus.projectId);
  if (conversation.status === 'closed') await setConversationStatus(conversation.id, 'open');
  const first = conversation.messageCount === 0;
  const history = await recentTurns(conversation.id);
  const stored = await appendMessage(conversation.id, { role: 'user', author, text: said, externalId: message.id, meta, at: new Date(message.at) });
  if (!stored) return;

  if (message.kind === 'media') {
    const reply = translateDynamic(locale, 'whatsapp.reply.textOnly');
    const sent = await send(ctx, message, reply);
    await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: reply, externalId: sent, meta: { event: 'textOnly' } });
    return;
  }
  if (!command.question) {
    if (requested) {
      const reply = translateDynamic(locale, 'whatsapp.reply.switched', { project: requested.name });
      const sent = await send(ctx, message, reply);
      await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: reply, externalId: sent, meta: { event: 'switched' } });
    }
    return;
  }

  await ctx.client.markRead(message.id, true).catch(() => undefined);
  const greeting = first && bot.config.greeting ? bot.config.greeting : null;
  const translated = bot.config.language === 'auto';
  if (greeting && !translated) {
    const sent = await send(ctx, message, greeting);
    await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: greeting, externalId: sent, meta: { event: 'greeting' } });
  }

  const knowledge = await botKnowledge(bot.id, true);
  const result = await answerAsBot({ bot, knowledge, access, provider: 'whatsapp', mode: 'chat', asker: { name: author, userId: null }, focus, history, question: command.question, greeted: translated ? null : greeting, openWith: translated ? greeting : null }).catch((error: unknown) => ({
    text: '',
    actions: [],
    handedOff: null,
    error: describeError(error),
    meta: { model: null, inputTokens: 0, outputTokens: 0, tools: [], sources: [], ms: 0, error: describeError(error) },
  }));
  const answer = finalReply(bot.config, result);
  const body = answer || translateDynamic(locale, 'whatsapp.reply.failed');
  let sent: string | null = null;
  let undelivered: string | null = null;
  try {
    sent = await send(ctx, message, toWhatsApp(body, null));
  } catch (error) {
    undelivered = failureDetail(error);
  }
  await appendAnswer(bot.id, conversation.id, { author: bot.name, text: body, externalId: sent, meta: result.meta });
  if (undelivered) await appendMessage(conversation.id, { role: 'note', author: bot.name, text: undelivered, meta: { event: 'undelivered' } });
  if (result.handedOff) {
    await setConversationStatus(conversation.id, 'handoff');
    await appendMessage(conversation.id, { role: 'note', author: bot.name, text: result.handedOff, meta: { event: 'handoff' } });
  }
}
