import { randomBytes } from 'node:crypto';
import { openApi } from '@/core/api/openapi';
import { PUBLISHABLE_HEADER } from '@/core/api/keys';
import { ApiProblem } from '@/core/api/problems';
import type { Route, RouteName } from '@/core/api/routes';
import { matchRoute, route } from '@/core/api/routes';
import { apiDigest } from '@/services/api/keys';
import type { RateLimiter } from '@/services/api/rates';
import { claimRequest, dropRequest, finishRequest } from '@/services/api/requests';
import type { WebUpload } from '@/services/bots/web-files';
import { prisma } from '@/services/db/client';
import type { Caller } from './auth';
import { callerOf, hintOf } from './auth';
import { bodyLimits, parsed, queryOf, readBody } from './body';
import type { ApiState, Context, Handler } from './context';
import { OpenWork } from './context';
import { HANDLERS } from './handlers';
import type { ApiRequest, ApiResponse } from './http';
import { BASE_HEADERS, FileReply, StreamReply, fileResponse, jsonResponse } from './http';
import { rulesFor, spend } from './limits';
import { PictureShelf, isPicturePath, pictureResponse } from './pictures';
import { toldProblem } from './refusals';
import { serverSent } from './stream';
import { ConversationHub } from './watch';

export interface LogLine {
  at: string;
  requestId: string;
  method: string;
  route: string;
  status: number;
  ms: number;
  caller: string | null;
  code: string | null;
}

export interface ApiOptions {
  version: string;
  limiter: RateLimiter;
  hub?: ConversationHub;
  pingMs?: number;
  log?: (line: LogLine) => void;
  report?: (error: unknown, requestId: string) => void;
}

export interface Api {
  handle(request: ApiRequest): Promise<ApiResponse>;
  stop(withinMs: number): Promise<boolean>;
  readonly state: ApiState;
}

const EXPOSED = 'x-request-id, retry-after, ratelimit-limit, ratelimit-remaining, ratelimit-reset';
const ALLOWED_HEADERS = `authorization, content-type, ${PUBLISHABLE_HEADER}, last-event-id`;
const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

function requestIdOf(request: ApiRequest): string {
  const given = request.header('x-request-id');
  return given && REQUEST_ID.test(given) ? given : `req_${randomBytes(12).toString('base64url')}`;
}

/** Which site asked is echoed back only so a page can read the answer; the key itself decides whether the site may ask at all. */
function browserHeaders(request: ApiRequest): Record<string, string> {
  const origin = request.header('origin');
  return { vary: 'Origin', 'cross-origin-resource-policy': 'cross-origin', ...(origin && origin !== 'null' ? { 'access-control-allow-origin': origin, 'access-control-expose-headers': EXPOSED } : {}) };
}

function preflight(request: ApiRequest): ApiResponse {
  const wanted = request.header('access-control-request-method') ?? '';
  const match = matchRoute(wanted, request.path);
  const open = match && 'name' in match && route(match.name).auth !== 'secret';
  if (!open) return { status: 204, headers: { ...BASE_HEADERS, vary: 'Origin' }, body: null };
  return { status: 204, headers: { ...BASE_HEADERS, ...browserHeaders(request), 'access-control-allow-methods': wanted, 'access-control-allow-headers': ALLOWED_HEADERS, 'access-control-max-age': '600' }, body: null };
}

async function readiness(state: ApiState): Promise<ApiResponse> {
  if (state.closing.aborted) return jsonResponse(503, { ok: false, reason: 'stopping' });
  try {
    await prisma.apiKey.count({ take: 1 });
    return jsonResponse(200, { ok: true, version: state.version });
  } catch {
    return jsonResponse(503, { ok: false, reason: 'database' });
  }
}

type Reply = { status: number; body: unknown } | StreamReply<unknown> | FileReply;

interface Call {
  name: RouteName;
  def: Route;
  caller: Caller;
  params: unknown;
  query: unknown;
  body: unknown;
  files: WebUpload[];
  request: ApiRequest;
}

async function perform(call: Call, api: ApiState): Promise<Reply> {
  const handler = HANDLERS[call.name] as unknown as Handler<RouteName>;
  const result = await handler({ caller: call.caller, params: call.params, query: call.query, body: call.body, files: call.files, request: call.request, api } as unknown as Context<RouteName>);
  if (result instanceof StreamReply || result instanceof FileReply) return result as StreamReply<unknown> | FileReply;
  return { status: 200, body: call.def.response.parse(result) };
}

const AGAIN = /^[\x21-\x7e]{1,200}$/;

/** A request that carries an Idempotency-Key runs once. When it fails, the key is free again, so a retry really retries. */
async function performOnce(call: Call, raw: Buffer, api: ApiState): Promise<{ reply: Reply; replayed: boolean }> {
  const again = call.request.header('idempotency-key');
  if (!again || !call.def.once || call.caller.kind !== 'secret' || (call.body as { stream?: boolean } | undefined)?.stream) return { reply: await perform(call, api), replayed: false };
  if (!AGAIN.test(again)) throw new ApiProblem('invalid_parameter', 'An Idempotency-Key has up to 200 characters and no spaces.', { param: 'Idempotency-Key' });
  const { key } = call.caller;
  const claim = await claimRequest(key.id, again, apiDigest(`${call.request.method} ${call.request.path}\n${raw.toString('utf8')}`));
  if (claim.state === 'replay') return { reply: { status: claim.status, body: claim.body }, replayed: true };
  if (claim.state === 'running') throw new ApiProblem('request_in_progress', 'A request with this Idempotency-Key is still running.', { retryAfter: 2 });
  if (claim.state === 'mismatch') throw new ApiProblem('idempotency_mismatch', 'This Idempotency-Key was used for a different request. Use a new one for every request.');
  try {
    const reply = await perform(call, api);
    if ('status' in reply) await finishRequest(key.id, again, reply.status, reply.body);
    return { reply, replayed: false };
  } catch (error) {
    await dropRequest(key.id, again).catch(() => undefined);
    throw error;
  }
}

function streamResponse(reply: StreamReply<unknown>, def: Route, signal: AbortSignal, pingMs?: number): ApiResponse {
  const { idOf } = reply;
  const write = (event: unknown) => ({ ...(idOf ? { id: idOf(event) } : {}), data: def.stream ? def.stream.parse(event) : event });
  return { status: 200, headers: { ...BASE_HEADERS, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' }, body: serverSent(reply.events, { write, signal, pingMs }) };
}

function asProblem(error: unknown, requestId: string, report: ApiOptions['report']): ApiProblem {
  const told = toldProblem(error);
  if (told) return told;
  report?.(error, requestId);
  return new ApiProblem('internal', 'Something went wrong in wizmoni. The request id leads to it in the server’s log.');
}

export function createApi(options: ApiOptions): Api {
  const closing = new AbortController();
  const state: ApiState = { version: options.version, hub: options.hub ?? new ConversationHub(), limiter: options.limiter, work: new OpenWork(), closing: closing.signal };
  const shelf = new PictureShelf();
  let spec: string | null = null;

  async function answer(request: ApiRequest, seen: { route: string; caller: Caller | null; browser: boolean }): Promise<ApiResponse> {
    const match = matchRoute(request.method, request.path);
    if (!match) throw new ApiProblem('route_not_found', `There is nothing at ${request.path.slice(0, 200)}.`);
    if ('allowed' in match) throw new ApiProblem('method_not_allowed', `This address takes ${match.allowed.join(' and ')}.`);
    const def = route(match.name);
    seen.route = def.path;
    seen.browser = def.auth !== 'secret';
    if (state.closing.aborted) throw new ApiProblem('unavailable', 'This server is about to stop. Try again.', { retryAfter: 1 });
    seen.caller = await callerOf(request, def);
    const limits = await spend(state.limiter, rulesFor(match.name, seen.caller, request));
    const params = def.params ? parsed(def.params, match.params) : undefined;
    const query = def.query ? parsed(def.query, queryOf(request.query)) : undefined;
    const read = def.body ? await readBody(request, bodyLimits(def, seen.caller)) : { value: undefined, files: [], raw: Buffer.alloc(0) };
    const body = def.body ? parsed(def.body, read.value) : undefined;
    const { reply, replayed } = await performOnce({ name: match.name, def, caller: seen.caller, params, query, body, files: read.files, request }, read.raw, state);
    const response = reply instanceof StreamReply ? streamResponse(reply, def, request.signal, options.pingMs) : reply instanceof FileReply ? fileResponse(reply) : jsonResponse(reply.status, reply.body, replayed ? { 'idempotent-replayed': 'true' } : {});
    return { ...response, headers: { ...response.headers, ...limits } };
  }

  async function open(request: ApiRequest): Promise<ApiResponse | null> {
    if (request.method === 'OPTIONS') return preflight(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return null;
    if (request.path === '/health') return jsonResponse(200, { ok: true, version: state.version });
    if (request.path === '/ready') return readiness(state);
    if (isPicturePath(request.path)) return pictureResponse(request, shelf);
    if (request.path === '/v1/openapi.json') return { ...jsonResponse(200, null, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' }), body: (spec ??= JSON.stringify(openApi(state.version))) };
    return null;
  }

  return {
    state,
    async handle(request) {
      const plain = await open(request);
      if (plain) return plain;
      const started = Date.now();
      const requestId = requestIdOf(request);
      const seen: { route: string; caller: Caller | null; browser: boolean } = { route: '', caller: null, browser: request.path.startsWith('/v1/chat/') };
      let response: ApiResponse;
      let code: string | null = null;
      try {
        response = await answer(request, seen);
      } catch (error) {
        const problem = asProblem(error, requestId, options.report);
        code = problem.code;
        const { retryAfter } = problem.extra;
        response = jsonResponse(problem.status, problem.body(requestId), { ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}), ...(problem.code === 'too_large' ? { connection: 'close' } : {}) });
      }
      options.log?.({ at: new Date(started).toISOString(), requestId, method: request.method, route: seen.route || 'unknown', status: response.status, ms: Date.now() - started, caller: hintOf(seen.caller), code });
      return { ...response, headers: { ...response.headers, 'x-request-id': requestId, ...(seen.browser ? browserHeaders(request) : {}) } };
    },
    async stop(withinMs) {
      closing.abort();
      state.hub.stop();
      return state.work.finish(withinMs);
    },
  };
}
