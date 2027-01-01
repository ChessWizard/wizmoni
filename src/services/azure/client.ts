import type { AzureKind, AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import { azureAccess } from './auth';

export class AzureError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'AzureError';
  }
}

export interface AzureCall {
  method?: string;
  version: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** The longest wait Azure may ask for when it is asked too often. */
  patienceMs?: number;
}

const PAGES = 40;
const RETRIES = 2;

export function azureErrorOf(status: number, body: string): AzureError {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; message?: unknown; innererror?: { message?: unknown } } | string; code?: unknown; message?: unknown; Code?: unknown; Message?: unknown };
    const inner = typeof parsed.error === 'object' && parsed.error ? parsed.error : { code: parsed.code ?? parsed.Code ?? parsed.error, message: parsed.message ?? parsed.Message };
    const message = typeof inner.message === 'string' ? inner.message.split(/\r?\n/)[0].slice(0, 600) : '';
    return new AzureError(status, typeof inner.code === 'string' && inner.code ? inner.code : `HTTP ${status}`, message);
  } catch {
    return new AzureError(status, `HTTP ${status}`, body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200));
  }
}

export async function azureSend(url: string, token: string, init: { method: string; body?: string | Uint8Array; headers?: Record<string, string>; timeoutMs?: number; patienceMs?: number }): Promise<Response> {
  for (let turn = 0; ; turn += 1) {
    const response = await fetch(url, { method: init.method, headers: { authorization: `Bearer ${token}`, ...init.headers }, body: init.body as BodyInit | undefined, redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 20_000) });
    if (response.ok) return response;
    const text = await response.text();
    const again = response.status === 429 || (init.method === 'GET' && response.status >= 500);
    if (!again || turn >= RETRIES) throw azureErrorOf(response.status, text);
    const asked = Math.max(0, ...[...response.headers].flatMap(([name, value]) => (name.endsWith('retry-after') && Number.isFinite(Number(value)) ? [Number(value)] : [])));
    await new Promise((resolve) => setTimeout(resolve, Math.min(asked > 0 ? asked * 1000 : 300 * 2 ** turn, init.patienceMs ?? 5_000)));
  }
}

async function send(credentialId: string | null, path: string, call: AzureCall): Promise<Response> {
  const access = await azureAccess(credentialId);
  const url = new URL(path.startsWith('https://') ? path : `${access.hosts.management}${path}`);
  if (url.origin !== access.hosts.management) throw new Error('This address does not belong to the management API of Azure.');
  if (!url.searchParams.has('api-version')) url.searchParams.set('api-version', call.version);
  for (const [name, value] of Object.entries(call.query ?? {})) if (value !== undefined) url.searchParams.set(name, value);
  return azureSend(url.toString(), access.token, {
    method: call.method ?? 'GET',
    body: call.body === undefined ? undefined : JSON.stringify(call.body),
    headers: { ...(call.body === undefined ? {} : { 'content-type': 'application/json' }), ...call.headers },
    timeoutMs: call.timeoutMs,
    patienceMs: call.patienceMs,
  });
}

export async function azureText(credentialId: string | null, path: string, call: AzureCall): Promise<string> {
  return (await send(credentialId, path, call)).text();
}

export async function azureCall<T>(credentialId: string | null, path: string, call: AzureCall): Promise<T> {
  const text = await azureText(credentialId, path, call);
  return (text ? JSON.parse(text) : {}) as T;
}

/** A change that Azure carries out in the background: the address where its progress can be read, when there is one. */
export async function azureChange(credentialId: string | null, path: string, call: AzureCall): Promise<{ status: number; watch: string | null }> {
  const response = await send(credentialId, path, call);
  await response.arrayBuffer();
  return { status: response.status, watch: response.headers.get('azure-asyncoperation') ?? response.headers.get('location') };
}

/** Waits for a change Azure carries out in the background; `false` when it is still at it once the time is over. */
export async function azureFinished(credentialId: string | null, watch: string, { everyMs, mostMs }: { everyMs: number; mostMs: number }): Promise<boolean> {
  for (const until = Date.now() + mostMs; ; ) {
    const response = await send(credentialId, watch, { version: AZURE_API.network });
    const text = await response.text();
    const { status, error } = (text.trim() ? JSON.parse(text) : {}) as { status?: string; error?: { code?: string; message?: string } };
    if (status && /^(?:failed|cancell?ed)$/i.test(status)) throw new AzureError(409, error?.code ?? status, error?.message ?? '');
    if (status ? /^succeeded$/i.test(status) : response.status !== 202) return true;
    if (Date.now() + everyMs > until) return false;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

export async function azurePages<T>(credentialId: string | null, path: string, call: AzureCall, most = 5_000): Promise<T[]> {
  const out: T[] = [];
  let at: string | undefined = path;
  for (let page = 0; at && page < PAGES && out.length < most; page += 1) {
    const found: { value?: T[]; nextLink?: string } = await azureCall(credentialId, at, call);
    out.push(...(found.value ?? []));
    at = found.nextLink || undefined;
  }
  return out.slice(0, most);
}

export function azureResource<T>(credentialId: string | null, kind: AzureKind, target: AzureTarget, call: AzureCall & { child?: string }): Promise<T> {
  return azureCall<T>(credentialId, `${azureId(kind, target)}${call.child ?? ''}`, call);
}

export interface AzureSubscription {
  id: string;
  name: string;
}

export async function azureSubscriptions(credentialId: string | null): Promise<AzureSubscription[]> {
  const found = await azurePages<{ subscriptionId?: string; displayName?: string; state?: string }>(credentialId, '/subscriptions', { version: AZURE_API.subscriptions });
  return found.flatMap((item) => (item.subscriptionId && item.state !== 'Deleted' && item.state !== 'Disabled' ? [{ id: item.subscriptionId, name: item.displayName ?? item.subscriptionId }] : []));
}
