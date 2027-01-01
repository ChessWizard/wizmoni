import type { RouteQuery, RouteStream } from '@/core/api/routes';
import { ApiProblem } from '@/core/api/problems';
import { signedContact } from '@/core/webchat/model';
import { deliverTeamReply, replyProblem } from '@/features/bots/reply';
import { moveConversation } from '@/features/bots/web/turn';
import { conversationView, messageView } from '@/services/api/views';
import { audit } from '@/services/audit/log';
import type { TalkPiece } from '@/services/bots/conversation-export';
import { talkPieces } from '@/services/bots/conversation-export';
import type { ConversationFilter } from '@/services/bots/conversation-reads';
import { conversationRows, messageRows } from '@/services/bots/conversation-reads';
import { deleteConversations, deletePerson, personKeys } from '@/services/bots/storage';
import { StoreUnreachable, reachStores } from '@/services/bots/stores/read';
import type { Handlers } from '../context';
import { reachBot, reachConversation } from '../context';
import { StreamReply } from '../http';
import { errorEvent, toldProblem } from '../refusals';
import { EventQueue, PulledEvents } from '../stream';

const STREAMS_PER_KEY = 200;
const EXPORTS_PER_KEY = 3;
const MESSAGES_AT_ONCE = 100;

/** People are listed under the id their channel knows them by; on the web that id carries where it comes from. */
function contactsOf(contact: string): string[] {
  const digits = /^\+?[\d\s().-]{7,25}$/.test(contact) ? contact.replace(/\D/g, '') : '';
  return [contact, signedContact(contact), ...(contact.startsWith('visitor:') ? [`web:${contact}`] : []), ...(digits && digits !== contact ? [digits] : [])];
}

async function filterOf(botId: string, query: RouteQuery<'conversations.export'>): Promise<ConversationFilter> {
  return {
    provider: query.channel,
    status: query.status,
    query: query.search,
    contacts: query.contact ? await personKeys(botId, contactsOf(query.contact)) : null,
    from: query.from ? Date.parse(query.from) : null,
    to: query.to ? Date.parse(query.to) : null,
  };
}

type ExportEvent = RouteStream<'conversations.export'>;

async function* exportEvents(pieces: AsyncIterable<TalkPiece>, closing: AbortSignal): AsyncGenerator<ExportEvent, void, undefined> {
  let conversations = 0;
  let messages = 0;
  try {
    for await (const piece of pieces) {
      if (closing.aborted) throw new ApiProblem('unavailable', 'This server is about to stop. Start the export again.', { retryAfter: 1 });
      if ('talk' in piece) {
        conversations += 1;
        yield { type: 'conversation', conversation: conversationView(piece.talk) };
        continue;
      }
      for (let at = 0; at < piece.messages.length; at += MESSAGES_AT_ONCE) {
        const part = piece.messages.slice(at, at + MESSAGES_AT_ONCE);
        messages += part.length;
        yield { type: 'messages', messages: part.map(messageView) };
      }
    }
    yield { type: 'done', conversations, messages };
  } catch (error) {
    const told = toldProblem(error);
    if (!told) console.error('[wizmoni-api] export:', error);
    yield errorEvent(told ?? new ApiProblem('internal', 'Something went wrong in wizmoni.'));
  }
}

type Names = 'conversations.list' | 'conversations.export' | 'contacts.delete' | 'conversations.get' | 'conversations.update' | 'conversations.delete' | 'conversations.messages' | 'conversations.reply' | 'conversations.listen';

export const conversationHandlers: Handlers<Names> = {
  'conversations.list': async ({ caller, params, query }) => {
    const bot = await reachBot(caller.key, params.botId);
    const { rows, next, unread, cut } = await conversationRows(bot.id, { ...(await filterOf(bot.id, query)), cursor: query.cursor, take: query.limit });
    if (unread) throw new StoreUnreachable(unread.store, unread.reason);
    if (cut) throw new ApiProblem('invalid_parameter', 'This search takes too long over so many conversations. Use a longer word, or `from` and `to`.', { param: 'search' });
    return { items: rows.map(conversationView), next };
  },

  'conversations.export': async ({ caller, params, query, api }) => {
    const bot = await reachBot(caller.key, params.botId);
    await reachStores(bot.id);
    const filter = await filterOf(bot.id, query);
    const free = api.work.take(`export:${caller.key.id}`, EXPORTS_PER_KEY);
    return new StreamReply(new PulledEvents(exportEvents(talkPieces(bot.id, filter), api.closing), free));
  },

  'conversations.get': async ({ caller, params }) => conversationView(await reachConversation(caller.key, params.botId, params.conversationId)),

  'conversations.update': async ({ caller, params, body }) => {
    const conversation = await reachConversation(caller.key, params.botId, params.conversationId);
    if (conversation.status !== body.status) {
      await moveConversation(conversation, body.status, { author: caller.key.name, via: 'api' });
      await audit('bots.conversation.status', { botId: params.botId, conversationId: conversation.id, from: conversation.status, to: body.status, via: 'api', key: caller.key.name });
    }
    return conversationView(await reachConversation(caller.key, params.botId, params.conversationId));
  },

  'conversations.delete': async ({ caller, params }) => {
    const conversation = await reachConversation(caller.key, params.botId, params.conversationId);
    await deleteConversations(params.botId, [conversation.id]);
    await audit('bots.conversation.deleted', { botId: params.botId, conversationId: conversation.id, via: 'api', key: caller.key.name });
    return { ok: true };
  },

  'contacts.delete': async ({ caller, params, query }) => {
    const bot = await reachBot(caller.key, params.botId);
    if (query.tickets && !caller.key.scopes.includes('tickets:write')) throw new ApiProblem('scope_missing', 'To delete the tickets as well this key also needs the permission tickets:write.');
    const removed = await deletePerson(bot.id, contactsOf(params.contactId), { tickets: query.tickets });
    await audit('bots.person.deleted', { botId: bot.id, ...removed, via: 'api', key: caller.key.name });
    return { ok: true, ...removed };
  },

  'conversations.messages': async ({ caller, params, query }) => {
    const conversation = await reachConversation(caller.key, params.botId, params.conversationId);
    const { rows, next } = await messageRows(conversation, { cursor: query.cursor, order: query.order, take: query.limit });
    return { items: rows.map(messageView), next };
  },

  'conversations.reply': async ({ caller, params, body }) => {
    const conversation = await reachConversation(caller.key, params.botId, params.conversationId);
    const outcome = await deliverTeamReply({ conversation, text: body.text, author: body.author || caller.key.name, userId: null, via: 'api', key: caller.key.name });
    if ('error' in outcome) throw replyProblem(outcome);
    return messageView(outcome.message);
  },

  'conversations.listen': async ({ caller, params, query, api }) => {
    const conversation = await reachConversation(caller.key, params.botId, params.conversationId);
    if (api.closing.aborted) throw new ApiProblem('unavailable', 'This server is about to stop. Connect again.', { retryAfter: 1 });
    const free = api.work.take(`listen:${caller.key.id}`, STREAMS_PER_KEY);
    let stop = () => {};
    const events = new EventQueue<RouteStream<'conversations.listen'>>(() => {
      stop();
      free();
    });
    stop = await api.hub.watch(conversation, query.after ?? null, (change) => {
      if (!change) return events.end();
      events.push({ type: 'conversation', conversation: conversationView(change.conversation) });
      for (const row of change.messages) events.push({ type: 'message', message: messageView(row) });
    });
    return new StreamReply(events);
  },
};
