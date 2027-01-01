import type { BotConversation, BotMessage } from '@prisma/client';
import type { ApiChatEvent } from '@/core/api/contract';
import { ApiProblem } from '@/core/api/problems';
import type { SharedFile } from '@/core/bots/files';
import { FILE_WITHOUT_WORDS, sharedFiles, spokenFiles, wordsBeside } from '@/core/bots/files';
import type { SharedLimits } from '@/core/bots/limits';
import { sharedLimits } from '@/core/bots/limits';
import type { ConversationStatus } from '@/core/bots/model';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import { greetingOf } from '@/core/webchat/config';
import type { Attributes, WebSettings } from '@/core/webchat/model';
import { isSignedContact, pageAddress, visitLines } from '@/core/webchat/model';
import { recordEvent } from '@/services/api/events';
import { chatConversationView, chatMessageView } from '@/services/api/views';
import { answerAsBot } from '@/services/bots/answer';
import { markChannelLive, touchChannel } from '@/services/bots/channels';
import { recentTurns } from '@/services/bots/conversation-reads';
import { appendAnswer, appendMessage, changeMessage, findConversation, holdAnswer, openConversation, setConversationStatus } from '@/services/bots/conversations';
import type { BotRecord } from '@/services/bots/repo';
import { botGrants, botKnowledge } from '@/services/bots/repo';
import { readShared, withSharedFiles } from '@/services/bots/shared-files';
import type { WebUpload } from '@/services/bots/web-files';
import { attachWebFiles, dropWebFiles, storeWebFiles, webFileSource } from '@/services/bots/web-files';
import { prisma } from '@/services/db/client';
import { FileRefused } from '@/services/files/store';
import { asAssistant } from '@/services/remote/context';
import { TOO_MUCH, isTooMuch, spendAnswer } from '../ask';
import { openHandoffTicket, tellTicket } from '../tickets';

export interface WebPerson {
  contactKey: string;
  name: string;
  email: string;
  attributes: Attributes;
  origin: string;
}

export interface WebChat {
  bot: BotRecord;
  channelId: string;
  settings: WebSettings;
  person: WebPerson;
}

export interface WebMessage {
  id: string;
  text: string;
  conversationId: string | null;
  page: { url: string; title: string } | null;
  locale: string;
  files: readonly WebUpload[];
}

export type Emit = (event: ApiChatEvent) => void;

export interface WebTurn {
  conversationId: string;
  events: ApiChatEvent[];
  answer: ((emit: Emit) => Promise<void>) | null;
}

const NOT_YET = 'The assistant could not answer this time. Send the message again.';

export async function ownConversation(chat: Pick<WebChat, 'bot' | 'person'>, id: string): Promise<BotConversation> {
  const row = await prisma.botConversation.findFirst({ where: { id, botId: chat.bot.id, provider: 'web', contactKey: chat.person.contactKey } });
  if (!row) throw new ApiProblem('conversation_not_found', 'There is no such conversation.');
  return row;
}

function told(row: BotMessage | null): ApiChatEvent[] {
  const message = row ? chatMessageView(row) : null;
  return message ? [{ type: 'message', message }] : [];
}

async function stateOf(id: string): Promise<ApiChatEvent[]> {
  const row = await prisma.botConversation.findUnique({ where: { id } });
  return row ? [{ type: 'conversation', conversation: chatConversationView(row) }] : [];
}

async function keepFiles(uploads: readonly WebUpload[], limits: SharedLimits): Promise<SharedFile[]> {
  try {
    return uploads.length ? await storeWebFiles(uploads, limits) : [];
  } catch (error) {
    if (error instanceof FileRefused) throw new ApiProblem('invalid_file', fileReason(error), { param: 'files', detail: error.key.replace('files.error.', '') });
    throw error;
  }
}

function fileReason(error: FileRefused): string {
  const name = error.params.name ? `${error.params.name}: ` : '';
  if (error.key === 'files.error.size') return `${name}the file is larger than ${error.params.limit} MB.`;
  if (error.key === 'files.error.count') return `At most ${error.params.limit} files can be sent with one message.`;
  if (error.key === 'files.error.empty' || error.key === 'files.error.noText') return `${name}the file is empty.`;
  return `${name}this kind of file cannot be read. Send a photo, a PDF or a document.`;
}

/** Everything that happened after a message that was already taken: what a page gets when it sends the same message again after losing its connection. */
async function since(conversationId: string, message: BotMessage): Promise<BotMessage[]> {
  const rows = await prisma.botMessage.findMany({ where: { conversationId, createdAt: { gte: message.createdAt }, id: { not: message.id } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50 });
  return rows.filter((row) => row.role !== 'user' && !(row.role === 'bot' && (row.meta as { event?: string } | null)?.event === 'greeting'));
}

export async function receiveWebMessage(chat: WebChat, input: WebMessage, now = Date.now()): Promise<WebTurn> {
  const { bot, settings, person } = chat;
  if (!input.text && !input.files.length) throw new ApiProblem('invalid_parameter', 'Write something or send a file.', { param: 'text' });
  if (input.text.length > settings.messageMax) throw new ApiProblem('too_large', `text: at most ${settings.messageMax.toLocaleString('en-US')} characters.`, { param: 'text' });
  if (input.files.length && !(settings.files && bot.config.files)) throw new ApiProblem('feature_off', 'This chat does not take files.', { param: 'files' });
  const externalKey = `${person.contactKey}:${input.id}`;
  const externalId = `web:${input.id}`;
  const known = input.conversationId ? await ownConversation(chat, input.conversationId) : await findConversation(bot.id, 'web', externalKey);
  const earlier = known ? await prisma.botMessage.findUnique({ where: { conversationId_externalId: { conversationId: known.id, externalId } } }) : null;
  if (known && earlier) {
    const after = await since(known.id, earlier);
    const start = [...(await stateOf(known.id)), ...told(earlier)];
    if (known.status === 'handoff' || after.some((row) => row.role === 'bot' || row.role === 'agent')) return { conversationId: known.id, events: [...start, ...after.flatMap(told), { type: 'done' }], answer: null };
    return { conversationId: known.id, events: start, answer: await prepare(chat, known, earlier, { page: input.page, greeted: null }, now) };
  }

  const waitsForPerson = known?.status === 'handoff';
  if (!waitsForPerson) await spendAnswer(bot, person.contactKey, now);
  const files = await keepFiles(input.files, sharedLimits(bot.config.limits));
  const said = files.length ? spokenFiles(files, input.text) : input.text;
  const page = input.page ? { url: pageAddress(input.page.url), title: input.page.title.trim().slice(0, 200) } : null;
  const meta = { signedIn: isSignedContact(person.contactKey), email: person.email, attributes: person.attributes, origin: person.origin, page, locale: input.locale };
  const conversation = await openConversation({ botId: bot.id, channelId: chat.channelId, provider: 'web', externalKey: known?.externalKey ?? externalKey, title: input.text || said, contactName: person.name, contactKey: person.contactKey, userId: null, projectId: known?.projectId ?? settings.defaultProjectId, meta });
  await touchChannel(chat.channelId, new Date(now));

  if (waitsForPerson) {
    const stored = await store(conversation.id, person.name, said, externalId, files);
    if (stored) await tellTicket(conversation.id, person.name, said).catch(() => undefined);
    return { conversationId: conversation.id, events: [...(await stateOf(conversation.id)), ...told(stored), { type: 'done' }], answer: null };
  }

  const release = await holdAnswer(conversation.id);
  if (!release) {
    await dropWebFiles(files);
    throw new ApiProblem('conversation_busy', 'The assistant is still answering the message before this one.', { retryAfter: 3 });
  }
  try {
    if (conversation.status === 'closed') await setConversationStatus(conversation.id, 'open');
    const greeting = conversation.messageCount === 0 ? greetingOf(chat) : '';
    if (greeting) await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: greeting, externalId: 'web:greeting', meta: { event: 'greeting' }, at: new Date(now - 1) });
    const stored = await store(conversation.id, person.name, said, externalId, files);
    if (!stored) throw new ApiProblem('conversation_busy', 'This message is already being answered.', { retryAfter: 3 });
    return { conversationId: conversation.id, events: [...(await stateOf(conversation.id)), ...told(stored)], answer: (emit) => writeAnswer(chat, conversation, stored, { page, greeted: greeting || null }, emit, release) };
  } catch (error) {
    await release();
    throw error;
  }
}

async function store(conversationId: string, author: string, text: string, externalId: string, files: readonly SharedFile[]): Promise<BotMessage | null> {
  const row = await appendMessage(conversationId, { role: 'user', author, text, externalId, meta: files.length ? { files } : null });
  if (row) await attachWebFiles(files, row.id);
  else await dropWebFiles(files);
  return row;
}

interface Asked {
  page: { url: string; title: string } | null;
  greeted: string | null;
}

async function prepare(chat: WebChat, conversation: BotConversation, message: BotMessage, asked: Asked, now: number): Promise<(emit: Emit) => Promise<void>> {
  const release = await holdAnswer(conversation.id);
  if (!release) throw new ApiProblem('conversation_busy', 'The assistant is still answering this message.', { retryAfter: 3 });
  try {
    await spendAnswer(chat.bot, chat.person.contactKey, now);
  } catch (error) {
    await release();
    throw error;
  }
  return (emit) => writeAnswer(chat, conversation, message, asked, emit, release);
}

async function writeAnswer(chat: WebChat, conversation: BotConversation, message: BotMessage, asked: Asked, emit: Emit, release: () => Promise<void>): Promise<void> {
  const { bot, settings, person } = chat;
  try {
    emit({ type: 'activity', activity: 'thinking' });
    const files = sharedFiles(message.meta);
    const source = bot.config.files ? webFileSource(conversation.id) : null;
    const limits = sharedLimits(bot.config.limits);
    const [grants, knowledge, turns, read] = await Promise.all([botGrants(bot.id), botKnowledge(bot.id, true), recentTurns(conversation, bot.config.limits.turns + 1), source && files.length ? readShared(files, source, limits) : { files: [], refused: [] }]);
    const at = turns.map((turn) => turn.role).lastIndexOf('user');
    const access = effectiveAccess({ audience: bot.audience, actions: 'none', grants, member: null, membersOnly: false });
    const focusId = conversation.projectId ?? settings.defaultProjectId ?? (access.length === 1 ? access[0].projectId : null);
    const history = await withSharedFiles(turns.slice(0, Math.max(0, at)), source, limits);
    const result = await asAssistant(null, () =>
      answerAsBot({
        bot,
        knowledge,
        access,
        provider: 'web',
        mode: 'chat',
        asker: person.name ? { name: person.name, userId: null } : null,
        focus: access.find((item) => item.projectId === focusId) ?? null,
        history,
        question: wordsBeside(message.text, files) || FILE_WITHOUT_WORDS,
        files: read.files,
        greeted: asked.greeted,
        visitor: visitLines({ signedIn: isSignedContact(person.contactKey), email: person.email, attributes: person.attributes, origin: person.origin, page: asked.page, locale: '' }),
        on: { delta: (text) => emit({ type: 'delta', text }), reading: () => emit({ type: 'activity', activity: 'reading' }) },
      }),
    );
    const text = finalReply(bot.config, result);
    if (result.error || !text) {
      await appendMessage(conversation.id, { role: 'note', author: bot.name, text: result.error ?? 'empty', meta: { event: 'failed' } });
      const problem = result.error === 'bots.error.noKey' ? new ApiProblem('assistant_not_ready', 'The assistant is not set up yet.') : isTooMuch(result.error, message.text) ? new ApiProblem('too_large', TOO_MUCH) : new ApiProblem('answer_failed', NOT_YET);
      emit({ type: 'error', error: { type: problem.type, code: problem.code, message: problem.message } });
      return;
    }
    const answer = await appendAnswer(bot.id, conversation.id, { author: bot.name, text, meta: result.meta });
    await markChannelLive(chat.channelId);
    told(answer).forEach(emit);
    if (result.handedOff) (await handOver(chat, conversation, result.handedOff, asked.page?.url ?? '')).forEach(emit);
    await release();
    (await stateOf(conversation.id)).forEach(emit);
    emit({ type: 'done' });
  } catch (error) {
    await appendMessage(conversation.id, { role: 'note', author: bot.name, text: describeError(error), meta: { event: 'failed' } }).catch(() => undefined);
    emit({ type: 'error', error: { type: 'server', code: 'answer_failed', message: NOT_YET } });
  } finally {
    await release().catch(() => undefined);
  }
}

async function handOver(chat: WebChat, conversation: BotConversation, reason: string, page: string): Promise<ApiChatEvent[]> {
  const { bot, settings, person } = chat;
  await setConversationStatus(conversation.id, 'handoff');
  const note = await appendMessage(conversation.id, { role: 'note', author: bot.name, text: reason, meta: { event: 'handoff' } });
  if (settings.tickets) {
    const requester = { id: person.contactKey.replace(/^web:(?:user|visitor):/, ''), name: person.name, email: person.email };
    await openHandoffTicket(bot, conversation, { reason, requester, page }).catch((error: unknown) => appendMessage(conversation.id, { role: 'note', author: bot.name, text: describeError(error), meta: { event: 'ticketFailed' } }));
  }
  return told(note);
}

function lastPage(conversation: BotConversation): string {
  const { page } = (conversation.meta ?? {}) as { page?: { url?: string } | null };
  return page?.url ?? '';
}

export async function askForPerson(chat: WebChat, conversationId: string): Promise<BotConversation> {
  const { bot, settings } = chat;
  if (!settings.person) throw new ApiProblem('feature_off', 'This chat does not hand over to a person.');
  const conversation = await ownConversation(chat, conversationId);
  if (conversation.status !== 'handoff') {
    if (bot.config.handoffMessage) await appendMessage(conversation.id, { role: 'bot', author: bot.name, text: bot.config.handoffMessage, meta: { event: 'handoffMessage' } });
    await handOver(chat, conversation, '', lastPage(conversation));
  }
  return ownConversation(chat, conversationId);
}

export async function moveConversation(conversation: BotConversation, status: ConversationStatus, by: { author: string; via: 'visitor' | 'api' }): Promise<void> {
  if (conversation.status === status) return;
  await setConversationStatus(conversation.id, status);
  await appendMessage(conversation.id, { role: 'note', author: by.author, text: status, meta: { event: 'status', from: conversation.status, to: status, via: by.via } });
}

export async function rateAnswer(chat: Pick<WebChat, 'bot' | 'settings' | 'person'>, messageId: string, rating: 'up' | 'down' | null, comment: string): Promise<BotMessage> {
  if (!chat.settings.rating) throw new ApiProblem('feature_off', 'Answers cannot be rated in this chat.');
  const row = await prisma.botMessage.findFirst({ where: { id: messageId, role: 'bot', conversation: { botId: chat.bot.id, provider: 'web', contactKey: chat.person.contactKey } } });
  if (!row) throw new ApiProblem('message_not_found', 'There is no such answer.');
  const kept = Object.fromEntries(Object.entries((row.meta ?? {}) as Record<string, unknown>).filter(([name]) => !['rating', 'ratingComment', 'ratedAt'].includes(name)));
  const next = await changeMessage(row.id, row.conversationId, { meta: { ...kept, ...(rating ? { rating, ratedAt: new Date().toISOString(), ...(comment ? { ratingComment: comment } : {}) } : {}) } });
  await recordEvent({ type: 'message.updated', botId: chat.bot.id, channel: 'web', subjectId: row.conversationId, partId: row.id });
  return next;
}
