import { z } from 'zod';
import { TICKET_STATUSES } from '../slack/tickets';
import { MEETING_STATUSES } from '../meet/model';
import * as c from './contract';
import type { ApiScope } from './keys';

export type RouteAuth = 'secret' | 'publishable' | 'session';

export interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  tag: 'Key' | 'Bots' | 'Sessions' | 'Conversations' | 'Storage' | 'WhatsApp' | 'Slack' | 'Tickets' | 'Meetings' | 'Events' | 'Chat';
  summary: string;
  auth: RouteAuth;
  scope?: ApiScope;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  files?: boolean;
  long?: boolean;
  response: z.ZodType;
  stream?: z.ZodType;
  streams?: 'always' | 'asked';
  /** Takes an Idempotency-Key, so a request that is sent again after a lost connection is carried out once. */
  once?: boolean;
}

const key = z.string().min(1).max(64);
const botId = z.object({ botId: key });
const inConversation = z.object({ botId: key, conversationId: key });
const inTicket = z.object({ botId: key, ticketId: key });
const inMeeting = z.object({ botId: key, meetingId: key });
const chatConversation = z.object({ conversationId: key });

/** Every address of the API: what it takes, what it answers and who may call it. The server, the OpenAPI file and the SDK types all come from this table. */
export const ROUTES = {
  'key.get': { method: 'GET', path: '/v1/key', tag: 'Key', summary: 'See what this key may do', auth: 'secret', response: c.keyInfo },

  'bots.list': { method: 'GET', path: '/v1/bots', tag: 'Bots', summary: 'List the bots', auth: 'secret', scope: 'bots:read', response: c.botList },
  'bots.get': { method: 'GET', path: '/v1/bots/{botId}', tag: 'Bots', summary: 'Get a bot and what it can do', auth: 'secret', scope: 'bots:read', params: botId, response: c.bot },
  'bots.ask': { method: 'POST', path: '/v1/bots/{botId}/ask', tag: 'Bots', summary: 'Ask a bot a question', auth: 'secret', scope: 'bots:ask', params: botId, body: c.askInput, long: true, response: c.answer, stream: c.askEvent, streams: 'asked', once: true },

  'sessions.create': { method: 'POST', path: '/v1/bots/{botId}/sessions', tag: 'Sessions', summary: 'Open a chat session for a signed-in person', auth: 'secret', scope: 'sessions:write', params: botId, body: c.sessionInput, response: c.session },
  'sessions.revoke': { method: 'DELETE', path: '/v1/bots/{botId}/sessions/{sessionId}', tag: 'Sessions', summary: 'Close a chat session', auth: 'secret', scope: 'sessions:write', params: z.object({ botId: key, sessionId: key }), response: c.done },
  'sessions.revokeUser': { method: 'DELETE', path: '/v1/bots/{botId}/users/{userId}/sessions', tag: 'Sessions', summary: 'Close every chat session of a person', auth: 'secret', scope: 'sessions:write', params: z.object({ botId: key, userId: z.string().min(1).max(128) }), response: c.sessionsRevoked },

  'conversations.list': { method: 'GET', path: '/v1/bots/{botId}/conversations', tag: 'Conversations', summary: 'List conversations', auth: 'secret', scope: 'conversations:read', params: botId, query: c.conversationQuery, response: c.conversationPage },
  'conversations.export': { method: 'GET', path: '/v1/bots/{botId}/conversations/export', tag: 'Conversations', summary: 'Read whole conversations, one after the other', auth: 'secret', scope: 'conversations:read', params: botId, query: c.conversationFilter, response: c.exportEvent, stream: c.exportEvent, streams: 'always' },
  'conversations.get': { method: 'GET', path: '/v1/bots/{botId}/conversations/{conversationId}', tag: 'Conversations', summary: 'Get a conversation', auth: 'secret', scope: 'conversations:read', params: inConversation, response: c.conversation },
  'conversations.update': { method: 'PATCH', path: '/v1/bots/{botId}/conversations/{conversationId}', tag: 'Conversations', summary: 'Hand a conversation over, reopen or close it', auth: 'secret', scope: 'conversations:write', params: inConversation, body: c.conversationUpdate, response: c.conversation },
  'conversations.delete': { method: 'DELETE', path: '/v1/bots/{botId}/conversations/{conversationId}', tag: 'Conversations', summary: 'Delete a conversation for good', auth: 'secret', scope: 'conversations:delete', params: inConversation, response: c.done },
  'conversations.messages': { method: 'GET', path: '/v1/bots/{botId}/conversations/{conversationId}/messages', tag: 'Conversations', summary: 'List the messages of a conversation', auth: 'secret', scope: 'conversations:read', params: inConversation, query: c.conversationMessageQuery, response: c.messagePage },
  'conversations.reply': { method: 'POST', path: '/v1/bots/{botId}/conversations/{conversationId}/messages', tag: 'Conversations', summary: 'Answer as a person of the team', auth: 'secret', scope: 'conversations:write', params: inConversation, body: c.replyInput, response: c.message, once: true },
  'conversations.listen': { method: 'GET', path: '/v1/bots/{botId}/conversations/{conversationId}/events', tag: 'Conversations', summary: 'Follow a conversation as it happens', auth: 'secret', scope: 'conversations:read', params: inConversation, query: z.object({ after: z.string().max(64).optional() }), response: c.conversationEvent, stream: c.conversationEvent, streams: 'always' },
  'contacts.delete': { method: 'DELETE', path: '/v1/bots/{botId}/contacts/{contactId}', tag: 'Conversations', summary: 'Delete everything a bot knows about a person', auth: 'secret', scope: 'conversations:delete', params: z.object({ botId: key, contactId: z.string().trim().min(1).max(200) }), query: c.contactDeletion, response: c.contactDeleted },

  'storage.get': { method: 'GET', path: '/v1/bots/{botId}/storage', tag: 'Storage', summary: 'See how conversations are kept', auth: 'secret', scope: 'storage:read', params: botId, response: c.botStorage },
  'storage.update': { method: 'PATCH', path: '/v1/bots/{botId}/storage', tag: 'Storage', summary: 'Change how conversations are kept', auth: 'secret', scope: 'storage:write', params: botId, body: c.botStorageUpdate, response: c.botStorage },

  'whatsapp.send': { method: 'POST', path: '/v1/bots/{botId}/whatsapp/messages', tag: 'WhatsApp', summary: 'Send a WhatsApp message', auth: 'secret', scope: 'whatsapp:send', params: botId, body: c.whatsappInput, response: c.whatsappSent, once: true },

  'slack.post': { method: 'POST', path: '/v1/bots/{botId}/slack/messages', tag: 'Slack', summary: 'Post a message in Slack', auth: 'secret', scope: 'slack:send', params: botId, body: c.noticeInput, response: c.notice, once: true },
  'slack.update': { method: 'PATCH', path: '/v1/bots/{botId}/slack/messages/{noticeId}', tag: 'Slack', summary: 'Change a message posted in Slack', auth: 'secret', scope: 'slack:send', params: z.object({ botId: key, noticeId: z.string().min(1).max(80) }), body: c.noticeUpdate, response: c.notice },

  'tickets.list': { method: 'GET', path: '/v1/bots/{botId}/tickets', tag: 'Tickets', summary: 'List tickets', auth: 'secret', scope: 'tickets:read', params: botId, query: c.pageQuery.extend({ status: z.enum(TICKET_STATUSES).optional(), reference: z.string().trim().max(200).optional() }), response: c.ticketPage },
  'tickets.create': { method: 'POST', path: '/v1/bots/{botId}/tickets', tag: 'Tickets', summary: 'Open a ticket in Slack', auth: 'secret', scope: 'tickets:write', params: botId, body: c.ticketInput, response: c.ticket, once: true },
  'tickets.get': { method: 'GET', path: '/v1/bots/{botId}/tickets/{ticketId}', tag: 'Tickets', summary: 'Get a ticket', auth: 'secret', scope: 'tickets:read', params: inTicket, response: c.ticket },
  'tickets.update': { method: 'PATCH', path: '/v1/bots/{botId}/tickets/{ticketId}', tag: 'Tickets', summary: 'Change a ticket', auth: 'secret', scope: 'tickets:write', params: inTicket, body: c.ticketUpdate, response: c.ticket },
  'tickets.entries': { method: 'GET', path: '/v1/bots/{botId}/tickets/{ticketId}/entries', tag: 'Tickets', summary: 'List the comments and changes of a ticket', auth: 'secret', scope: 'tickets:read', params: inTicket, query: c.messageQuery, response: c.ticketEntryPage },
  'tickets.comment': { method: 'POST', path: '/v1/bots/{botId}/tickets/{ticketId}/entries', tag: 'Tickets', summary: 'Comment on a ticket', auth: 'secret', scope: 'tickets:write', params: inTicket, body: c.ticketCommentInput, response: c.ticketEntry, once: true },

  'meetings.list': { method: 'GET', path: '/v1/bots/{botId}/meetings', tag: 'Meetings', summary: 'List meetings', auth: 'secret', scope: 'meetings:read', params: botId, query: c.pageQuery.extend({ status: z.enum(MEETING_STATUSES).optional() }), response: c.meetingPage },
  'meetings.create': { method: 'POST', path: '/v1/bots/{botId}/meetings', tag: 'Meetings', summary: 'Send the bot to a meeting', auth: 'secret', scope: 'meetings:write', params: botId, body: c.meetingInput, response: c.meeting, once: true },
  'meetings.get': { method: 'GET', path: '/v1/bots/{botId}/meetings/{meetingId}', tag: 'Meetings', summary: 'Get a meeting with its transcript and notes', auth: 'secret', scope: 'meetings:read', params: inMeeting, response: c.meetingDetail },
  'meetings.leave': { method: 'POST', path: '/v1/bots/{botId}/meetings/{meetingId}/leave', tag: 'Meetings', summary: 'Leave a meeting, or call off a planned one', auth: 'secret', scope: 'meetings:write', params: inMeeting, response: c.meeting },
  'meetings.report': { method: 'POST', path: '/v1/bots/{botId}/meetings/{meetingId}/report', tag: 'Meetings', summary: 'Write the notes of a meeting, or write them again', auth: 'secret', scope: 'meetings:write', params: inMeeting, response: c.meetingDetail, once: true },
  'meetings.item': { method: 'PATCH', path: '/v1/bots/{botId}/meetings/{meetingId}/items/{itemId}', tag: 'Meetings', summary: 'Tick an action item', auth: 'secret', scope: 'meetings:write', params: z.object({ botId: key, meetingId: key, itemId: key }), body: c.actionItemUpdate, response: c.done },

  'events.list': { method: 'GET', path: '/v1/events', tag: 'Events', summary: 'Read what happened', auth: 'secret', scope: 'events:read', query: c.eventQuery, response: c.eventPage },
  'events.listen': { method: 'GET', path: '/v1/events/stream', tag: 'Events', summary: 'Follow what happens', auth: 'secret', scope: 'events:read', query: c.eventStreamQuery, response: c.botEvent, stream: c.botEvent, streams: 'always' },

  'chat.config': { method: 'GET', path: '/v1/chat/{botId}/config', tag: 'Chat', summary: 'Get what a page needs to show the chat', auth: 'publishable', params: botId, response: c.chatConfig },
  'chat.start': { method: 'POST', path: '/v1/chat/{botId}/sessions', tag: 'Chat', summary: 'Open a chat for an anonymous visitor', auth: 'publishable', params: botId, body: c.chatStart, response: c.chatSession },
  'chat.session': { method: 'GET', path: '/v1/chat/session', tag: 'Chat', summary: 'Check a chat session', auth: 'session', response: c.chatSession.omit({ token: true }).register(c.contract, { id: 'ChatSessionInfo', description: 'A chat session without its token.' }) },
  'chat.renew': { method: 'POST', path: '/v1/chat/session/renew', tag: 'Chat', summary: "Get a new token for an anonymous visitor's chat", auth: 'session', response: c.chatSession },
  'chat.end': { method: 'DELETE', path: '/v1/chat/session', tag: 'Chat', summary: 'Close this chat session', auth: 'session', response: c.done },
  'chat.conversations': { method: 'GET', path: '/v1/chat/conversations', tag: 'Chat', summary: "List this person's conversations", auth: 'session', query: c.chatConversationQuery, response: c.chatConversationPage },
  'chat.messages': { method: 'GET', path: '/v1/chat/conversations/{conversationId}/messages', tag: 'Chat', summary: 'List the messages of a conversation', auth: 'session', params: chatConversation, query: c.conversationMessageQuery, response: c.messagePage },
  'chat.send': { method: 'POST', path: '/v1/chat/messages', tag: 'Chat', summary: 'Send a message and get the answer as it is written', auth: 'session', body: c.chatSend, files: true, long: true, response: c.chatEvent, stream: c.chatEvent, streams: 'always' },
  'chat.listen': { method: 'GET', path: '/v1/chat/conversations/{conversationId}/events', tag: 'Chat', summary: 'Follow a conversation as it happens', auth: 'session', params: chatConversation, query: z.object({ after: z.string().max(64).optional() }), response: c.chatEvent, stream: c.chatEvent, streams: 'always' },
  'chat.person': { method: 'POST', path: '/v1/chat/conversations/{conversationId}/person', tag: 'Chat', summary: 'Ask for a person', auth: 'session', params: chatConversation, response: c.chatConversation },
  'chat.close': { method: 'POST', path: '/v1/chat/conversations/{conversationId}/close', tag: 'Chat', summary: 'Finish a conversation', auth: 'session', params: chatConversation, response: c.chatConversation },
  'chat.rate': { method: 'POST', path: '/v1/chat/messages/{messageId}/rating', tag: 'Chat', summary: 'Rate an answer', auth: 'session', params: z.object({ messageId: key }), body: c.chatRating, response: c.message },
  'chat.file': { method: 'GET', path: '/v1/chat/files/{fileId}', tag: 'Chat', summary: 'Get a file sent in the chat', auth: 'session', params: z.object({ fileId: key }), response: z.any() },
} as const satisfies Record<string, Route>;

export type RouteName = keyof typeof ROUTES;
export const ROUTE_NAMES = Object.keys(ROUTES) as RouteName[];

type Def<N extends RouteName> = (typeof ROUTES)[N];
type Parsed<D, K extends string> = D extends Record<K, infer S extends z.ZodType> ? z.output<S> : undefined;

export type RouteParams<N extends RouteName> = Parsed<Def<N>, 'params'>;
export type RouteQuery<N extends RouteName> = Parsed<Def<N>, 'query'>;
export type RouteBody<N extends RouteName> = Parsed<Def<N>, 'body'>;
export type RouteResponse<N extends RouteName> = Def<N> extends { response: infer S extends z.ZodType } ? z.input<S> : never;
export type RouteStream<N extends RouteName> = Def<N> extends { stream: infer S extends z.ZodType } ? z.input<S> : never;

export function route(name: RouteName): Route {
  return ROUTES[name];
}

const patterns = new Map<RouteName, RegExp>(ROUTE_NAMES.map((name) => [name, new RegExp(`^${ROUTES[name].path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`)]));

export function matchRoute(method: string, path: string): { name: RouteName; params: Record<string, string> } | { allowed: string[] } | null {
  const allowed = new Set<string>();
  for (const name of ROUTE_NAMES) {
    const match = patterns.get(name)?.exec(path);
    if (!match) continue;
    if (ROUTES[name].method !== method) {
      allowed.add(ROUTES[name].method);
      continue;
    }
    try {
      return { name, params: Object.fromEntries(Object.entries(match.groups ?? {}).map(([field, value]) => [field, decodeURIComponent(value)])) };
    } catch {
      return null;
    }
  }
  return allowed.size ? { allowed: [...allowed] } : null;
}
