import { offerOf } from '@/core/botflow/claude';
import type { FlowView } from '@/core/botflow/model';
import { summaryOf } from '@/core/botflow/message';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import { pickProject, readCommand } from '@/core/slack/events';
import type { WhatsAppIncoming } from '@/core/whatsapp/events';
import { contactKeyOf, contactLabel } from '@/core/whatsapp/events';
import { toWhatsApp, whatsappParts } from '@/core/whatsapp/format';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { contactAllowed, contactLocale, numberKey } from '@/core/whatsapp/model';
import type { AnswerResult } from '@/services/bots/answer';
import { answerAsBot } from '@/services/bots/answer';
import { markChannelLive, setChannelState } from '@/services/bots/channels';
import { appendAnswer, appendMessage, countFlowTurn, countUsage, findConversation, messageSeen, openConversation, recentTurns, setConversationProject, setConversationStatus } from '@/services/bots/conversations';
import { liveFlows } from '@/services/bots/flows';
import { botById, botGrants, botKnowledge } from '@/services/bots/repo';
import type { WhatsAppClient } from '@/services/whatsapp/api';
import { WhatsAppError } from '@/services/whatsapp/api';
import { translateDynamic } from '@/shared/i18n/translate';
import type { FlowStage, FlowTurn } from './flows';
import { beginFlow, flowTurn, offered, personOf, sendWithOffers } from './flows';

export const FLOW_DAILY_TURNS = 500;

export interface WhatsAppBotContext {
  channelId: string;
  botId: string;
  settings: WhatsAppStored;
  client: WhatsAppClient;
  receivedAt?: number;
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

  const open = async (title: string, projectId: string | null) => {
    const conversation = await openConversation({ botId: bot.id, channelId: ctx.channelId, provider: 'whatsapp', externalKey, title, contactName: author, contactKey, userId: null, projectId });
    if (conversation.status === 'closed') await setConversationStatus(conversation.id, 'open');
    const history = await recentTurns(conversation.id);
    const stored = await appendMessage(conversation.id, { role: 'user', author, text: said, externalId: message.id, meta, at: new Date(message.at) });
    return stored ? { conversation, history, first: conversation.messageCount === 0 } : null;
  };
  const flows = await liveFlows(bot.id);
  let opened: Awaited<ReturnType<typeof open>> = null;
  let stage: FlowStage | null = null;
  let turn: FlowTurn = { state: 'none' };
  if (flows.size || bot.config.outside === 'flows') {
    opened = await open(said, existing?.projectId ?? null);
    if (!opened) return;
    const turns = await countFlowTurn(bot.id, contactKey);
    if (turns > FLOW_DAILY_TURNS) {
      if (turns === FLOW_DAILY_TURNS + 1) await send(ctx, message, translateDynamic(locale, 'whatsapp.reply.limit'));
      return;
    }
    stage = { channelId: ctx.channelId, settings: ctx.settings, client: ctx.client, bot, conversationId: opened.conversation.id, contactKey, person: personOf(message, locale), flows };
    await ctx.client.markRead(message.id, true).catch(() => undefined);
    if (flows.size) turn = await flowTurn(stage, message, ctx.receivedAt ?? Date.now());
    if (turn.state === 'handled') return;
    if (bot.config.outside === 'flows') {
      if (turn.state === 'aside') await turn.again();
      else await replyFromFlows(stage, opened.first);
      return;
    }
  }
  const again = async () => {
    if (turn.state === 'aside') await turn.again();
  };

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

  opened ??= await open(command.question || said, focus?.projectId ?? null);
  if (!opened) return;
  const { conversation, history, first } = opened;
  if (focus && conversation.projectId !== focus.projectId) await setConversationProject(conversation.id, focus.projectId);

  if (message.kind === 'media') {
    const reply = translateDynamic(locale, 'whatsapp.reply.textOnly');
    const sent = await send(ctx, message, reply);
    await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: reply, externalId: sent, meta: { event: 'textOnly' } });
    await again();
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

  if (!stage) await ctx.client.markRead(message.id, true).catch(() => undefined);
  const greeting = first && bot.config.greeting ? bot.config.greeting : null;
  const translated = bot.config.language === 'auto';
  if (greeting && !translated) {
    const sent = await send(ctx, message, greeting);
    await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: greeting, externalId: sent, meta: { event: 'greeting' } });
  }

  const knowledge = await botKnowledge(bot.id, true);
  const result = await answerAsBot({ bot, knowledge, access, provider: 'whatsapp', mode: 'chat', asker: { name: author, userId: null }, focus, history, question: command.question, greeted: translated ? null : greeting, openWith: translated ? greeting : null, ...(flows.size ? { flows: [...flows.values()].map((flow) => offerOf(flow, flow.description)), within: turn.state === 'aside' ? turn.flow : null } : {}) }).catch((error: unknown): AnswerResult => ({
    text: '',
    actions: [],
    handedOff: null,
    error: describeError(error),
    meta: { model: null, inputTokens: 0, outputTokens: 0, tools: [], sources: [], ms: 0, error: describeError(error) },
  }));
  const chosen = result.flow?.start && !result.handedOff ? (flows.get(result.flow.start) ?? null) : null;
  const answer = finalReply(bot.config, result);
  const body = answer || (chosen ? '' : translateDynamic(locale, 'whatsapp.reply.failed'));
  const offers: FlowView[] = chosen || result.handedOff || turn.state === 'aside' ? [] : result.flow?.offer.length ? result.flow.offer.flatMap((id) => flows.get(id) ?? []) : first ? offered(flows) : [];
  let sent: string | null = null;
  let undelivered: string | null = null;
  let extra: object = {};
  if (stage && offers.length && !result.error) {
    const outcome = await sendWithOffers(stage, toWhatsApp(body, null), offers, first ? bot.config.flowIntro : '');
    sent = outcome.id;
    undelivered = outcome.error;
    if (outcome.out) extra = { out: summaryOf(outcome.out) };
  } else if (body) {
    try {
      sent = await send(ctx, message, toWhatsApp(body, null));
    } catch (error) {
      undelivered = failureDetail(error);
    }
  }
  if (body || !chosen) await appendAnswer(bot.id, conversation.id, { author: bot.name, text: body, externalId: sent, meta: { ...result.meta, ...extra } });
  if (undelivered) await appendMessage(conversation.id, { role: 'note', author: bot.name, text: undelivered, meta: { event: 'undelivered' } });
  if (result.handedOff) {
    await setConversationStatus(conversation.id, 'handoff');
    await appendMessage(conversation.id, { role: 'note', author: bot.name, text: result.handedOff, meta: { event: 'handoff' } });
    return;
  }
  if (chosen && stage) await beginFlow(stage, chosen, 'claude');
  else await again();
}

async function replyFromFlows(stage: FlowStage, first: boolean): Promise<void> {
  const { bot, person, flows } = stage;
  const list = offered(flows);
  const greeting = first ? bot.config.greeting : '';
  const intro = bot.config.flowIntro || translateDynamic(person.locale, list.length ? 'botflow.reply.offer' : 'botflow.reply.nothing');
  const outcome = await sendWithOffers(stage, list.length ? greeting : [greeting, intro].filter(Boolean).join('\n\n'), list, list.length ? intro : '');
  const text = [greeting, intro].filter(Boolean).join('\n\n');
  await appendMessage(stage.conversationId, { role: 'bot', author: bot.name, text, externalId: outcome.id, meta: { event: 'offer', ...(outcome.out ? { out: summaryOf(outcome.out) } : {}) } });
  if (outcome.error) await appendMessage(stage.conversationId, { role: 'note', author: bot.name, text: outcome.error, meta: { event: 'undelivered' } });
}
