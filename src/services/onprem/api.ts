import { clientIp } from '@/core/dashboards/share';
import { tokenFromHeaders } from '@/core/ingest/tokens';
import { audit } from '@/services/audit/log';
import { readCapped } from '@/services/ingest/body';
import { describeError } from '@/core/format/errors';
import { translateDynamic } from '@/shared/i18n/translate';
import { DEFAULT_LOCALE, isLocale } from '@/shared/i18n/config';
import { OnpremError } from './errors';
import type { ConnectedServer } from './installations';
import { serverForToken } from './installations';
import type { ToolFile } from './tool';

export const API_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } as const;
export const REPORT_MAX = 128 * 1024;

const REPEAT_MS = 10 * 60_000;
const told = new Map<string, number>();

export function firstInWindow(key: string, now = Date.now()): boolean {
  if (now - (told.get(key) ?? 0) < REPEAT_MS) return false;
  if (told.size > 500) told.clear();
  told.set(key, now);
  return true;
}

export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: API_HEADERS });
}

export function refuse(error: string, status: number, code = ''): Response {
  return reply(code ? { error, code } : { error }, status);
}

export function toolResponse(tool: ToolFile | null): Response {
  if (!tool) return refuse('There is no such file.', 404, 'file');
  return new Response(tool.data, { headers: { ...API_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'content-length': String(tool.data.byteLength), 'content-disposition': `attachment; filename="${tool.name}"`, 'x-file-sha256': tool.sha256 } });
}

export function addressOf(request: Request): string | null {
  return clientIp(request.headers);
}

export function bearerOf(request: Request): string | null {
  return tokenFromHeaders((name) => request.headers.get(name));
}

export async function serverOfRequest(request: Request): Promise<ConnectedServer | Response> {
  const server = await serverForToken(bearerOf(request));
  if (server) return server;
  const address = addressOf(request);
  if (firstInWindow(`server:${address}`)) await audit('onprem.server.refused', { address });
  return refuse('The connection of this server is no longer valid. Ask your vendor for a new code and connect it again.', 401, 'token');
}

export async function jsonBody(request: Request, limit = REPORT_MAX): Promise<unknown | Response> {
  const body = await readCapped(request, limit);
  if (!body) return refuse('The request is too large.', 413, 'size');
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return refuse('The request must be JSON.', 400, 'json');
  }
}

export function failure(error: unknown, language: string | null = null): Response {
  if (error instanceof OnpremError) {
    const locale = isLocale(language) ? language : DEFAULT_LOCALE;
    const text = translateDynamic(locale, error.key, error.detail ? { detail: error.detail } : {}, error.key);
    return reply({ error: error.detail && !text.includes(error.detail) ? `${text} (${error.detail})` : text, code: error.key.split('.').pop() ?? '', detail: error.detail }, 409);
  }
  console.error(`[wizmoni] on-premises API: ${describeError(error)}`);
  return refuse('This request could not be answered. Try again later.', 500, 'server');
}
