import type { ApiKey } from '@prisma/client';
import type { ApiScope, KeyKind } from '@/core/api/keys';
import { PUBLISHABLE_HEADER, bearerOf, keyHint, keyReaches, keyState, looksLike } from '@/core/api/keys';
import { originAllowed } from '@/core/api/origins';
import type { ProblemCode } from '@/core/api/problems';
import { ApiProblem } from '@/core/api/problems';
import type { Route } from '@/core/api/routes';
import { inNetworks } from '@/core/dashboards/share';
import type { Attributes } from '@/core/webchat/model';
import { isSignedContact } from '@/core/webchat/model';
import type { WebChat } from '@/features/bots/web/turn';
import { findApiKey, touchApiKey } from '@/services/api/keys';
import type { OpenSession } from '@/services/api/sessions';
import { findSession, touchSession } from '@/services/api/sessions';
import type { Site } from '@/services/api/sites';
import { siteOf } from '@/services/api/sites';
import type { ApiRequest } from './http';

export interface SecretCaller {
  kind: 'secret';
  key: ApiKey;
}

export interface PageCaller {
  kind: 'publishable';
  key: ApiKey;
  origin: string;
}

export interface ChatCaller {
  kind: 'session';
  session: OpenSession;
  chat: WebChat;
}

export type Caller = SecretCaller | PageCaller | ChatCaller;

const FROM_A_BROWSER = ['origin', 'sec-fetch-site', 'sec-fetch-dest'];

function usable(key: ApiKey | null, missing: string): ApiKey {
  if (!key) throw new ApiProblem('key_invalid', missing);
  const state = keyState(key);
  if (state === 'revoked') throw new ApiProblem('key_revoked', 'This key was revoked in wizmoni.');
  if (state === 'expired') throw new ApiProblem('key_expired', 'This key has expired. Create a new one in wizmoni.');
  return key;
}

async function keyOf(kind: KeyKind, value: string | null): Promise<ApiKey> {
  const [name, where] = kind === 'secret' ? ['secret key (wzsk_…)', 'Authorization: Bearer'] : ['publishable key (wzpk_…)', 'X-Wizmoni-Key'];
  if (!value) throw new ApiProblem('key_missing', `Send a ${name} as ${where}.`);
  if (looksLike(kind === 'secret' ? 'publishable' : 'secret', value)) throw new ApiProblem('key_invalid', `This address needs a ${name}; that is the other kind of key.`);
  if (looksLike('session', value)) throw new ApiProblem('key_invalid', `This address needs a ${name}, not the token of a chat session.`);
  return usable(looksLike(kind, value) ? await findApiKey(kind, value) : null, `wizmoni does not know this ${name}.`);
}

/** The site a browser request comes from. Requests to the same site carry no Origin header, so there the page that made them tells it. */
export function originOf(request: Pick<ApiRequest, 'header'>): string | null {
  const origin = request.header('origin');
  if (origin) return origin === 'null' ? null : origin;
  if (request.header('sec-fetch-site') !== 'same-origin') return null;
  try {
    return new URL(request.header('referer') ?? '').origin;
  } catch {
    return null;
  }
}

async function secretCaller(request: ApiRequest, scope: ApiScope | undefined): Promise<SecretCaller> {
  if (FROM_A_BROWSER.some((name) => request.header(name))) throw new ApiProblem('secret_key_in_browser', 'This address takes a secret key, which must stay on your server. Pages use a publishable key; if this key was in a page, revoke it.');
  const key = await keyOf('secret', bearerOf(request.header('authorization')));
  if (key.networks.length && !inNetworks(request.address, key.networks)) throw new ApiProblem('network_not_allowed', `This key does not work from ${request.address ?? 'this address'}. Behind a reverse proxy, set WIZMONI_API_TRUST_PROXY=on for the API server.`);
  if (scope && !key.scopes.includes(scope)) throw new ApiProblem('scope_missing', `This key lacks the permission ${scope}.`);
  void touchApiKey(key.id);
  return { kind: 'secret', key };
}

function allowedOrigin(key: ApiKey, origin: string | null): string {
  if (!origin) throw new ApiProblem('origin_not_allowed', 'A publishable key works only from a page on one of its sites.');
  if (!originAllowed(origin, key.origins)) throw new ApiProblem('origin_not_allowed', `This key does not allow ${origin}. Add the site to the key in wizmoni.`);
  return origin;
}

async function pageCaller(request: ApiRequest): Promise<PageCaller> {
  const key = await keyOf('publishable', request.header(PUBLISHABLE_HEADER));
  const origin = allowedOrigin(key, originOf(request));
  void touchApiKey(key.id);
  return { kind: 'publishable', key, origin };
}

function refuseSession(code: Extract<ProblemCode, 'session_invalid' | 'session_expired'>): never {
  throw new ApiProblem(code, code === 'session_expired' ? 'This chat session has ended. Open a new one.' : 'This chat session is not valid any more. Open a new one.');
}

function openSite(site: Site | null, channelId: string | null): Site {
  if (!site || (channelId && site.channel.id !== channelId)) throw new ApiProblem('channel_not_ready', 'This bot has no web chat. Add it on the Channels page of the bot in wizmoni.');
  if (!site.bot.enabled) throw new ApiProblem('bot_paused', 'This bot is paused in wizmoni.');
  if (!site.channel.enabled) throw new ApiProblem('channel_not_ready', 'The web chat of this bot is switched off in wizmoni.');
  return site;
}

export async function siteFor(key: ApiKey, botId: string): Promise<Site> {
  if (!keyReaches(key, botId)) throw new ApiProblem('bot_not_found', 'This key reaches no bot with that id.');
  return openSite(await siteOf(botId), null);
}

async function chatCaller(request: ApiRequest): Promise<ChatCaller> {
  const token = bearerOf(request.header('authorization'));
  if (!token) throw new ApiProblem('session_missing', 'Send the token of a chat session as Authorization: Bearer.');
  const session = looksLike('session', token) ? await findSession(token) : null;
  if (!session || session.revokedAt) refuseSession('session_invalid');
  if (session.expiresAt.getTime() <= Date.now()) refuseSession('session_expired');
  if (keyState(session.key) !== 'active' || !keyReaches(session.key, session.botId)) refuseSession('session_invalid');
  if (session.openedBy && (keyState(session.openedBy) !== 'active' || !keyReaches(session.openedBy, session.botId))) refuseSession('session_invalid');
  const signedIn = isSignedContact(session.contactKey);
  const from = originOf(request);
  const origin = from || !signedIn ? allowedOrigin(session.key, from) : '';
  if (session.origin && session.origin !== origin) refuseSession('session_invalid');
  const site = openSite(await siteOf(session.botId), session.channelId);
  if (!signedIn && site.settings.visitors === 'signed') throw new ApiProblem('sign_in_required', 'Only people the site has signed in may use this chat.');
  void touchSession(session.id);
  const person = { contactKey: session.contactKey, name: session.name, email: session.email, attributes: (session.attributes as Attributes | null) ?? {}, origin };
  return { kind: 'session', session, chat: { bot: site.bot, channelId: site.channel.id, settings: site.settings, person } };
}

export async function callerOf(request: ApiRequest, route: Pick<Route, 'auth' | 'scope'>): Promise<Caller> {
  if (route.auth === 'secret') return secretCaller(request, route.scope);
  return route.auth === 'publishable' ? pageCaller(request) : chatCaller(request);
}

export function hintOf(caller: Caller | null): string | null {
  if (!caller) return null;
  return caller.kind === 'session' ? `chat ${caller.session.id}` : keyHint(caller.key);
}
