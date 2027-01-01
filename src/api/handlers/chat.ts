import type { ApiSession, BotMessage } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { ApiChatEvent, ApiMessage } from '@/core/api/contract';
import { keyReaches, keyState, looksLike } from '@/core/api/keys';
import { ApiProblem } from '@/core/api/problems';
import { chatConfigOf, withPictureAddresses } from '@/core/webchat/config';
import type { Attributes } from '@/core/webchat/model';
import { isSignedContact, signedContact, visitorContact } from '@/core/webchat/model';
import { askForPerson, moveConversation, ownConversation, rateAnswer, receiveWebMessage } from '@/features/bots/web/turn';
import { apiUrl } from '@/services/api/address';
import { findApiKey } from '@/services/api/keys';
import { VISITOR_TTL_MS, openSession, renewSession, revokeSessions } from '@/services/api/sessions';
import { chatConversationView, chatMessageView } from '@/services/api/views';
import { conversationRows, messageRows } from '@/services/bots/conversation-reads';
import { webFileOf } from '@/services/bots/web-files';
import { siteFor } from '../auth';
import type { Handlers } from '../context';
import type { ApiRequest } from '../http';
import { FileReply, StreamReply } from '../http';
import { EventQueue } from '../stream';

const LISTENERS_PER_PERSON = 6;

function passOf(session: Pick<ApiSession, 'expiresAt' | 'contactKey' | 'name'>) {
  return { expiresAt: session.expiresAt.toISOString(), signedIn: isSignedContact(session.contactKey), name: session.name };
}

const reachedAt = (request: ApiRequest) => `${request.header('x-forwarded-proto')?.split(',')[0].trim() === 'https' ? 'https' : 'http'}://${request.header('host') ?? 'localhost'}`;

function told(row: BotMessage): ApiMessage {
  const view = chatMessageView(row);
  if (!view) throw new ApiProblem('message_not_found', 'There is no such message.');
  return view;
}

type SessionNames = 'sessions.create' | 'sessions.revoke' | 'sessions.revokeUser';

export const sessionHandlers: Handlers<SessionNames> = {
  'sessions.create': async ({ caller, params, body }) => {
    const site = await siteFor(caller.key, params.botId);
    const page = looksLike('publishable', body.publishableKey) ? await findApiKey('publishable', body.publishableKey) : null;
    if (!page || keyState(page) !== 'active' || !keyReaches(page, site.bot.id)) throw new ApiProblem('invalid_parameter', 'This is not a publishable key (wzpk_…) that works for this bot.', { param: 'publishableKey' });
    const { user } = body;
    const { token, row } = await openSession({ botId: site.bot.id, channelId: site.channel.id, keyId: page.id, openedById: caller.key.id, contactKey: signedContact(user.id), name: user.name, email: user.email, attributes: (body.attributes as Attributes | undefined) ?? null, origin: '', ttlMs: body.ttlSeconds * 1000 });
    return { id: row.id, token, expiresAt: row.expiresAt.toISOString(), botId: site.bot.id, userId: user.id };
  },

  'sessions.revoke': async ({ caller, params }) => {
    const count = keyReaches(caller.key, params.botId) ? await revokeSessions({ botId: params.botId, id: params.sessionId }) : 0;
    if (!count) throw new ApiProblem('session_not_found', 'There is no open session with that id.');
    return { ok: true };
  },

  'sessions.revokeUser': async ({ caller, params }) => {
    if (!keyReaches(caller.key, params.botId)) throw new ApiProblem('bot_not_found', 'This key reaches no bot with that id.');
    return { revoked: await revokeSessions({ botId: params.botId, contactKey: signedContact(params.userId) }) };
  },
};

type ChatNames = 'chat.config' | 'chat.start' | 'chat.session' | 'chat.renew' | 'chat.end' | 'chat.conversations' | 'chat.messages' | 'chat.send' | 'chat.listen' | 'chat.person' | 'chat.close' | 'chat.rate' | 'chat.file';

export const chatHandlers: Handlers<ChatNames> = {
  'chat.config': async ({ caller, params, request }) => withPictureAddresses(chatConfigOf(await siteFor(caller.key, params.botId)), apiUrl() ?? reachedAt(request)),

  'chat.start': async ({ caller, params, body }) => {
    const site = await siteFor(caller.key, params.botId);
    if (site.settings.visitors === 'signed') throw new ApiProblem('sign_in_required', 'Only people the site has signed in may use this chat. Open a session from your server and pass its token.');
    const { token, row } = await openSession({ botId: site.bot.id, channelId: site.channel.id, keyId: caller.key.id, openedById: null, contactKey: visitorContact(randomUUID()), name: body.name, email: '', attributes: null, origin: caller.origin, ttlMs: VISITOR_TTL_MS });
    return { token, ...passOf(row) };
  },

  'chat.session': async ({ caller }) => passOf(caller.session),

  'chat.renew': async ({ caller }) => {
    if (isSignedContact(caller.session.contactKey)) throw new ApiProblem('sign_in_required', 'The server of the site opens the sessions of signed-in people; ask it for a new token.');
    const { token, row } = await renewSession(caller.session);
    return { token, ...passOf(row) };
  },

  'chat.end': async ({ caller }) => {
    await revokeSessions({ botId: caller.session.botId, id: caller.session.id });
    return { ok: true };
  },

  'chat.conversations': async ({ caller: { chat }, query }) => {
    if (!chat.settings.history) return { items: [], next: null };
    const { rows, next } = await conversationRows(chat.bot.id, { provider: 'web', contacts: [chat.person.contactKey], cursor: query.cursor, take: query.limit });
    return { items: rows.map((row) => chatConversationView(row)), next };
  },

  'chat.messages': async ({ caller: { chat }, params, query }) => {
    const conversation = await ownConversation(chat, params.conversationId);
    const { rows, next } = await messageRows(conversation, { cursor: query.cursor, order: query.order, take: query.limit });
    return { items: rows.flatMap((row) => chatMessageView(row) ?? []), next };
  },

  'chat.send': async ({ caller: { chat }, body, files, api }) => {
    const turn = await receiveWebMessage(chat, { id: body.id, text: body.text, conversationId: body.conversationId ?? null, page: body.page ?? null, locale: body.locale, files });
    const events = new EventQueue<ApiChatEvent>();
    turn.events.forEach((event) => events.push(event));
    if (turn.answer) api.work.run(turn.answer((event) => events.push(event)).finally(() => events.end()));
    else events.end();
    return new StreamReply(events);
  },

  'chat.listen': async ({ caller: { chat, session }, params, query, api }) => {
    const conversation = await ownConversation(chat, params.conversationId);
    if (api.closing.aborted) throw new ApiProblem('unavailable', 'This server is about to stop. Connect again.', { retryAfter: 1 });
    const free = api.work.take(`chat:${session.botId}:${session.contactKey}`, LISTENERS_PER_PERSON);
    let stop = () => {};
    const events = new EventQueue<ApiChatEvent>(() => {
      stop();
      free();
    });
    stop = await api.hub.watch(conversation, query.after ?? null, (change) => {
      if (!change) return events.end();
      events.push({ type: 'conversation', conversation: chatConversationView(change.conversation) });
      for (const row of change.messages) {
        const message = chatMessageView(row);
        if (message) events.push({ type: 'message', message });
      }
    });
    return new StreamReply(events);
  },

  'chat.person': async ({ caller: { chat }, params }) => chatConversationView(await askForPerson(chat, params.conversationId)),

  'chat.close': async ({ caller: { chat }, params }) => {
    await moveConversation(await ownConversation(chat, params.conversationId), 'closed', { author: chat.person.name, via: 'visitor' });
    return chatConversationView(await ownConversation(chat, params.conversationId));
  },

  'chat.rate': async ({ caller: { chat }, params, body }) => told(await rateAnswer(chat, params.messageId, body.rating, body.comment)),

  'chat.file': async ({ caller: { chat }, params }) => {
    const file = await webFileOf(params.fileId, { botId: chat.bot.id, contactKey: chat.person.contactKey });
    if (!file) throw new ApiProblem('file_not_found', 'There is no such file.');
    return new FileReply(file);
  },
};
