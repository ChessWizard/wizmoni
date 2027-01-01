import type { z } from 'zod';
import { ApiProblem } from '@/core/api/problems';
import type { Route } from '@/core/api/routes';
import { sharedLimits } from '@/core/bots/limits';
import { CLAUDE_TEXT_MAX } from '@/core/claude/limits';
import type { WebUpload } from '@/services/bots/web-files';
import type { Caller } from './auth';
import type { ApiRequest } from './http';
import { BodyTooLarge } from './http';

export const JSON_LIMIT = 512_000;
const BYTES_PER_CHARACTER = 4;
const ARRIVING_MAX = 300_000_000;

export interface BodyLimits {
  json: number;
  files: number | null;
}

export function bodyLimits(route: Pick<Route, 'files' | 'long'>, caller: Caller): BodyLimits {
  const chat = caller.kind === 'session' ? caller.chat : null;
  const longest = chat ? chat.settings.messageMax : CLAUDE_TEXT_MAX;
  const json = JSON_LIMIT + (route.long ? longest * BYTES_PER_CHARACTER : 0);
  return { json, files: route.files && chat ? json + sharedLimits(chat.bot.config.limits).total : null };
}

export interface ReadBody {
  value: unknown;
  files: WebUpload[];
  raw: Buffer;
}

async function read(request: ApiRequest, limit: number): Promise<Buffer> {
  try {
    return await request.raw(limit);
  } catch (error) {
    if (error instanceof BodyTooLarge) throw new ApiProblem('too_large', `The request is larger than ${Math.round(limit / 1000).toLocaleString('en-US')} kB.`);
    throw error;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiProblem('invalid_json', 'The body is not valid JSON.');
  }
}

async function readForm(raw: Buffer, type: string): Promise<ReadBody> {
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } }).formData();
  } catch {
    throw new ApiProblem('invalid_json', 'The form could not be read. Send the message as JSON in the field "message" and each file in "files".');
  }
  const message = form.get('message');
  const text = typeof message === 'string' ? message : message ? await message.text() : '';
  const files = await Promise.all(form.getAll('files').flatMap((item) => (typeof item === 'string' ? [] : [item.arrayBuffer().then((data) => ({ name: item.name, mediaType: item.type, data: Buffer.from(data) }))])));
  return { value: parseJson(text || '{}'), files, raw };
}

let arriving = 0;

/** Bodies are held in memory while they are checked, so only so many bytes may be on their way at once. */
async function readLarge(request: ApiRequest, limit: number): Promise<Buffer> {
  const told = Number(request.header('content-length'));
  const size = Number.isFinite(told) && told > 0 ? Math.min(told, limit) : limit;
  if (size <= JSON_LIMIT) return read(request, limit);
  if (arriving + size > ARRIVING_MAX) throw new ApiProblem('unavailable', 'Too many large requests are arriving at once. Try again in a moment.', { retryAfter: 5 });
  arriving += size;
  try {
    return await read(request, limit);
  } finally {
    arriving -= size;
  }
}

export async function readBody(request: ApiRequest, limits: BodyLimits): Promise<ReadBody> {
  const type = request.header('content-type') ?? '';
  const kind = type.split(';')[0].trim().toLowerCase();
  if (kind === 'multipart/form-data' && limits.files !== null) return readForm(await readLarge(request, limits.files), type);
  if (kind && kind !== 'application/json' && !kind.endsWith('+json')) throw new ApiProblem('unsupported_media_type', `Send the body as application/json${limits.files === null ? '' : ' or multipart/form-data'}.`);
  const raw = await readLarge(request, limits.json);
  return { value: raw.length ? parseJson(raw.toString('utf8')) : {}, files: [], raw };
}

export function parsed<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const param = issue.path.join('.');
  throw new ApiProblem('invalid_parameter', param ? `${param}: ${issue.message}` : issue.message, param ? { param } : {});
}

export function queryOf(query: URLSearchParams): Record<string, string> {
  return Object.fromEntries([...query].filter(([, value]) => value !== ''));
}
