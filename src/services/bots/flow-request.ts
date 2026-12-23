import type { EffectResult, FlowRequest } from '@/core/botflow/engine';
import { SECRET_NAME } from '@/core/botflow/model';
import { describeError } from '@/core/format/errors';
import { safeFetch } from '@/services/knowledge/fetch';

export const FLOW_USER_AGENT = 'wizmoni-flow/1.0 (+https://github.com/ChessWizard/wizmoni)';
export const REQUEST_TIMEOUT_MS = 12_000;
export const REQUEST_MAX_BYTES = 512 * 1024;

const SECRET_SLOT = /\{\{\s*secret\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

export class MissingSecret extends Error {
  constructor(readonly secret: string) {
    super(`The secret ${secret} is not set.`);
    this.name = 'MissingSecret';
  }
}

export function withSecrets(text: string, secrets: ReadonlyMap<string, string>, write: (value: string) => string = (value) => value): string {
  return text.replace(SECRET_SLOT, (_whole, name: string) => {
    const value = SECRET_NAME.test(name) ? secrets.get(name) : undefined;
    if (value === undefined) throw new MissingSecret(name);
    return write(value);
  });
}

export interface RequestOutcome {
  ok: boolean;
  status: number | null;
  data: unknown;
  text: string;
  error: string | null;
  ms: number;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function runRequest(request: FlowRequest, secrets: ReadonlyMap<string, string>): Promise<RequestOutcome> {
  const started = Date.now();
  try {
    const headers: Record<string, string> = {};
    for (const header of request.headers) headers[header.name.toLowerCase()] = withSecrets(header.value, secrets);
    const body = request.body ? withSecrets(request.body, secrets, (value) => JSON.stringify(value).slice(1, -1)) : undefined;
    const response = await safeFetch(withSecrets(request.url, secrets, encodeURIComponent), {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { text: body }),
      accept: headers.accept ?? 'application/json, text/plain;q=0.8, */*;q=0.5',
      agent: FLOW_USER_AGENT,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxBytes: REQUEST_MAX_BYTES,
      redirects: request.method === 'GET' ? 3 : 0,
    });
    const ok = response.status >= 200 && response.status < 300;
    return { ok, status: response.status, data: parsed(response.text), text: response.text, error: ok ? null : `HTTP ${response.status}`, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, status: null, data: null, text: '', error: describeError(error), ms: Date.now() - started };
  }
}

export async function requestEffect(request: FlowRequest, secrets: ReadonlyMap<string, string>): Promise<EffectResult> {
  const outcome = await runRequest(request, secrets);
  return outcome.ok ? { ok: true, data: outcome.data } : { ok: false, error: outcome.error ?? 'request' };
}
