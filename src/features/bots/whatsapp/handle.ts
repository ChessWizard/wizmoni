import { offerOf } from '@/core/botflow/claude';
import { formFields, readKey } from '@/core/botflow/engine';
import type { FlowView } from '@/core/botflow/model';
import { formOf, stepById } from '@/core/botflow/model';
import { clip } from '@/core/botflow/text';
import type { SharedFile } from '@/core/bots/files';
import { FILE_WITHOUT_WORDS, spokenFiles } from '@/core/bots/files';
import { summaryOf } from '@/core/botflow/message';
import { sharedLimits, sharedSizes } from '@/core/bots/limits';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import { inOrder } from '@/core/bots/queue';
import { describeError } from '@/core/format/errors';
import { pickProject, readCommand } from '@/core/slack/events';
import type { WhatsAppIncoming } from '@/core/whatsapp/events';
import { contactKeyOf, contactLabel } from '@/core/whatsapp/events';
import { toWhatsApp } from '@/core/whatsapp/format';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { contactAllowed, contactLocale, numberKey } from '@/core/whatsapp/model';
import type { AnsweredField, Say } from '@/core/whatsapp/said';
import { aboutLines, saidText } from '@/core/whatsapp/said';
import type { AnswerResult } from '@/services/bots/answer';
import { answerAsBot } from '@/services/bots/answer';
import { markChannelLive, setChannelState } from '@/services/bots/channels';
import { recentTurns } from '@/services/bots/conversation-reads';
import { appendAnswer, appendMessage, countFlowTurn, countUsage, findConversation, messageByExternalId, messageSeen, openConversation, setConversationProject, setConversationStatus, toldToday } from '@/services/bots/conversations';
import { liveFlows } from '@/services/bots/flows';
import type { BotRecord } from '@/services/bots/repo';
import { botById, botGrants, botKnowledge } from '@/services/bots/repo';
import type { SharedRead } from '@/services/bots/shared-files';
import { readShared, withSharedFiles } from '@/services/bots/shared-files';
import type { TestSeat } from '@/services/bots/tests';
import { seatFor, setTarget, testConversationKey, testFlows, testKey, testSeat } from '@/services/bots/tests';
import type { WhatsAppClient } from '@/services/whatsapp/api';
import { translateDynamic } from '@/shared/i18n/translate';
import type { FlowStage, FlowTurn } from './flows';
import { beginFlow, brokenChannel, fileSource, flowTurn, lastingTrouble, offered, personOf, pushText, sendFailure, sendWithOffers, startPart } from './flows';

export const FLOW_DAILY_TURNS = 500;
const QUOTE_MAX = 300;

export interface WhatsAppBotContext {
  channelId: string;
  botId: string;
  settings: WhatsAppStored;
  client: WhatsAppClient;
  receivedAt?: number;
  testsOnly?: boolean;
  panel?: boolean;
}

async function send(ctx: WhatsAppBotContext, message: WhatsAppIncoming, text: string): Promise<string | null> {
  try {
    const first = await pushText(ctx.client, { to: message.from, userId: message.userId }, text);
    await markChannelLive(ctx.channelId);
    return first;
  } catch (error) {
    if (brokenChannel(error)) await setChannelState(ctx.channelId, { status: 'error', lastError: sendFailure(error) });
    throw error;
  }
}

async function undeliveredNote(conversationId: string, author: string, failure: string): Promise<void> {
  await appendMessage(conversationId, { role: 'note', author, text: failure, meta: { event: 'undelivered' } });
}

async function tell(ctx: WhatsAppBotContext, bot: BotRecord, message: WhatsAppIncoming, conversationId: string, text: string, event: string): Promise<'sent' | 'failed' | 'broken'> {
  let sent: string | null = null;
  let failure: string | null = null;
  let broken = false;
  try {
    sent = await send(ctx, message, text);
  } catch (error) {
    failure = sendFailure(error);
    broken = lastingTrouble(error);
  }
  await appendMessage(conversationId, { role: 'bot', author: bot.name, text, externalId: sent, meta: { event } });
  if (failure === null) return 'sent';
  await undeliveredNote(conversationId, bot.name, failure);
  return broken ? 'broken' : 'failed';
}

function answeredFields(message: WhatsAppIncoming, flows: ReadonlyMap<string, FlowView>): AnsweredField[] {
  const key = message.reply?.type === 'form' ? readKey(message.reply.token) : null;
  const definition = key ? flows.get(key.flow)?.definition : undefined;
  const step = key && definition ? stepById(definition, key.step) : null;
  const form = definition && step ? formOf(definition, step) : null;
  return form ? formFields(form) : [];
}

export async function handleWhatsAppMessage(ctx: WhatsAppBotContext, message: WhatsAppIncoming): Promise<void> {
  const bot = await botById(ctx.botId);
  if (!bot || message.group) return;
  const contactKey = contactKeyOf(message);
  if (!contactKey) return;
  const seat = await seatFor(ctx.channelId, message);
  if (seat) return testTurn(ctx, bot, seat.target.id, message);
  if (ctx.testsOnly || !bot.enabled || !contactAllowed(ctx.settings, bot.audience, message)) return;
  await converse(ctx, bot, message, { contactKey, externalKey: await threadKeyOf(ctx, bot.id, message, contactKey), seat: null });
}

async function threadKeyOf(ctx: WhatsAppBotContext, botId: string, message: WhatsAppIncoming, contactKey: string): Promise<string> {
  const number = numberKey(ctx.settings);
  const own = `${number}:${contactKey}`;
  const phone = message.from ?? message.waId;
  if (!phone || phone === contactKey || (await findConversation(botId, 'whatsapp', own))) return own;
  return (await findConversation(botId, 'whatsapp', `${number}:${phone}`))?.externalKey ?? own;
}

export async function testTurn(ctx: WhatsAppBotContext, bot: BotRecord, targetId: string, message: WhatsAppIncoming): Promise<void> {
  await inOrder(`${ctx.channelId}:${testKey(targetId)}`, async () => {
    const seat = await testSeat(targetId);
    if (!seat?.test.active) return;
    if (!ctx.panel) await setTarget(targetId, { heardAt: new Date(message.at), ...(message.userId ? { userId: message.userId } : {}) });
    await converse(ctx, bot, message, { contactKey: testKey(targetId), externalKey: testConversationKey(seat.test.id, seat.target.phone), seat });
  });
}

const USUAL_TYPE: Record<string, string> = { image: 'image/jpeg', sticker: 'image/webp', audio: 'audio/ogg', video: 'video/mp4' };

function filesOf(message: WhatsAppIncoming): SharedFile[] {
  const { reply } = message;
  return reply?.type === 'media' && reply.id ? [{ id: reply.id, name: reply.name.slice(0, 300), mediaType: reply.mediaType || (USUAL_TYPE[reply.media] ?? ''), size: null, number: message.number }] : [];
}

interface Talk {
  contactKey: string;
  externalKey: string;
  seat: TestSeat | null;
}

async function converse(ctx: WhatsAppBotContext, bot: BotRecord, message: WhatsAppIncoming, { contactKey, externalKey, seat }: Talk): Promise<void> {
  const existing = await findConversation(bot.id, 'whatsapp', externalKey);
  if (existing && (await messageSeen(existing.id, message.id))) return;
  const locale = contactLocale(bot.config.language, message);
  const author = contactLabel(message);
  const shared = filesOf(message);
  const caption = message.reply?.type === 'media' ? message.reply.caption : '';
  const live = await liveFlows(bot.id);
  const say: Say = (key, params) => translateDynamic(locale, `whatsapp.said.${key}`, params);
  const readable = message.kind === 'text' ? null : saidText(message, say, answeredFields(message, live));
  const said = message.kind === 'text' ? message.text : shared.length ? spokenFiles(shared, caption) : (readable ?? (message.type === 'unsupported' ? say('unsupported') : [`[${message.type}]`, caption].filter(Boolean).join(' ')));
  const meta = { from: message.from, userId: message.userId, username: message.username, type: message.type, ...(shared.length ? { files: shared } : {}), ...(message.ad ? { ad: message.ad } : {}), ...(message.product ? { product: message.product } : {}), ...(ctx.panel ? { via: 'panel' } : {}) };
  const phone = message.from ?? message.waId;
  const flowsOnly = bot.config.outside === 'flows' || (seat !== null && !contactAllowed(ctx.settings, bot.audience, message));

  const store = async (conversationId: string) => {
    const quoted = message.quoted ? await messageByExternalId(conversationId, message.quoted) : null;
    const quote = quoted && message.reply?.type !== 'choice' ? { quote: { role: quoted.role, text: clip(quoted.text, QUOTE_MAX) } } : {};
    return { stored: await appendMessage(conversationId, { role: 'user', author, text: said, externalId: message.id, meta: { ...meta, ...quote }, at: new Date(message.at) }), quoted };
  };

  if (existing?.status === 'handoff') {
    await store(existing.id);
    return;
  }

  const open = async (title: string, projectId: string | null) => {
    const conversation = await openConversation({ botId: bot.id, channelId: ctx.channelId, provider: 'whatsapp', externalKey, title, contactName: seat?.target.name || author, contactKey, userId: null, projectId, testId: seat?.test.id ?? null, ...(phone ? { meta: { phone } } : {}) });
    if (seat && seat.target.conversationId !== conversation.id) await setTarget(seat.target.id, { conversationId: conversation.id });
    if (conversation.status === 'closed') await setConversationStatus(conversation.id, 'open');
    const history = await recentTurns(conversation, bot.config.limits.turns);
    const { stored, quoted } = await store(conversation.id);
    return stored ? { conversation, history, first: conversation.messageCount === 0, quoted } : null;
  };
  const flows = seat ? testFlows(seat.test, seat.target.part, live) : live;
  const openFlows = [...flows.values()].filter((flow) => !flow.closed);
  let opened: Awaited<ReturnType<typeof open>> = null;
  let stage: FlowStage | null = null;
  let turn: FlowTurn = { state: 'none' };
  if (flows.size || flowsOnly) {
    opened = await open(caption || said, existing?.projectId ?? null);
    if (!opened) return;
    const turns = await countFlowTurn(bot.id, contactKey);
    if (turns > FLOW_DAILY_TURNS) {
      if (turns === FLOW_DAILY_TURNS + 1) await tell(ctx, bot, message, opened.conversation.id, translateDynamic(locale, 'whatsapp.reply.limit'), 'limit');
      return;
    }
    stage = { channelId: ctx.channelId, settings: ctx.settings, client: ctx.client, bot, conversationId: opened.conversation.id, contactKey, person: personOf(message, locale), flows, test: seat ? { plan: seat.test, target: seat.target.id, part: seat.target.part } : null };
    if (!ctx.panel) await ctx.client.markRead(message.id, true).catch(() => undefined);
    if (seat && seat.target.state === 'waiting') {
      await startPart(stage, 0, { vars: seat.test.values });
      return;
    }
    if (flows.size) turn = await flowTurn(stage, message, ctx.receivedAt ?? Date.now());
    if (turn.state === 'handled') return;
    if (flowsOnly) {
      if (turn.state === 'aside') await turn.again();
      else await replyFromFlows(stage, opened.first);
      return;
    }
  }
  const again = async () => {
    if (turn.state === 'aside') await turn.again();
  };

  const grants = await botGrants(bot.id);
  const access = effectiveAccess({ audience: bot.audience, actions: bot.config.actions, grants, member: null, membersOnly: false });
  const command = message.kind === 'text' ? readCommand(message.text) : { project: null, question: '' };
  const requested = command.project ? (access.find((item) => item.slug.toLowerCase() === command.project) ?? null) : null;
  const focusId = pickProject({ allowed: access.map((item) => item.projectId), settings: { defaultProjectId: ctx.settings.defaultProjectId, channelProjects: {} }, channel: '', current: existing?.projectId ?? null, requested: requested?.projectId ?? null });
  const focus = access.find((item) => item.projectId === focusId) ?? null;

  opened ??= await open(command.question || caption || said, focus?.projectId ?? null);
  if (!opened) return;
  const { conversation, history, first, quoted } = opened;
  const used = await countUsage(bot.id, `whatsapp:${contactKey}`);
  if (used.bot > bot.config.dailyMessages || used.contact > bot.config.contactDailyMessages) {
    if (!(await toldToday(conversation.id, 'limit'))) await tell(ctx, bot, message, conversation.id, translateDynamic(locale, 'whatsapp.reply.limit'), 'limit');
    return;
  }
  if (command.project && !requested) {
    await tell(ctx, bot, message, conversation.id, translateDynamic(locale, 'whatsapp.reply.unknownProject', { project: command.project, projects: access.map((item) => item.slug).join(', ') || '—' }), 'unknownProject');
    return;
  }
  if (focus && conversation.projectId !== focus.projectId) await setConversationProject(conversation.id, focus.projectId);

  const source = bot.config.files ? fileSource(ctx) : null;
  const limits = sharedLimits(bot.config.limits);
  const read: SharedRead = source && shared.length ? await readShared(shared, source, limits) : { files: [], refused: [] };
  if (message.kind === 'media' && !readable && !read.files.length) {
    const [refusal] = read.refused;
    const reply = translateDynamic(locale, refusal ? `bots.reply.file.${refusal.problem}` : bot.config.files ? 'bots.reply.file.type' : 'whatsapp.reply.textOnly', sharedSizes(bot.config.limits));
    await tell(ctx, bot, message, conversation.id, reply, 'textOnly');
    if (refusal && refusal.problem !== 'type') await appendMessage(conversation.id, { role: 'note', author: bot.name, text: refusal.detail, meta: { event: 'fileRefused', name: refusal.name, problem: refusal.problem } });
    await again();
    return;
  }
  const question = message.kind === 'media' ? (readable ?? (caption || FILE_WITHOUT_WORDS)) : command.question;
  if (!question) {
    if (requested) await tell(ctx, bot, message, conversation.id, translateDynamic(locale, 'whatsapp.reply.switched', { project: requested.name }), 'switched');
    return;
  }

  if (!stage && !ctx.panel) await ctx.client.markRead(message.id, true).catch(() => undefined);
  const greeting = first && bot.config.greeting ? bot.config.greeting : null;
  const translated = bot.config.language === 'auto';
  const greeted = greeting && !translated ? await tell(ctx, bot, message, conversation.id, greeting, 'greeting') : null;
  if (greeted === 'broken') return;

  const knowledge = await botKnowledge(bot.id, true);
  const result = await answerAsBot({ bot, knowledge, access, provider: 'whatsapp', mode: 'chat', asker: { name: author, userId: null }, focus, history: await withSharedFiles(history, source, limits), question, files: read.files, greeted: greeted === 'sent' ? greeting : null, about: aboutLines(message, quoted), openWith: translated ? greeting : null, ...(openFlows.length ? { flows: openFlows.map((flow) => offerOf(flow, flow.description)), within: turn.state === 'aside' ? turn.flow : null } : {}) }).catch((error: unknown): AnswerResult => ({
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
      undelivered = sendFailure(error);
    }
  }
  if (body || !chosen) await appendAnswer(bot.id, conversation.id, { author: bot.name, text: body, externalId: sent, meta: { ...result.meta, ...extra } });
  if (undelivered) await undeliveredNote(conversation.id, bot.name, undelivered);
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
  if (outcome.error) await undeliveredNote(stage.conversationId, bot.name, outcome.error);
}
