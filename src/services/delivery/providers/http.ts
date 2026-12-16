import type { CodeHost } from '@/core/delivery/model';
import { remoteErrorKey } from '@/core/delivery/providers/common';
import { httpCall } from '@/services/net/http';
import { DeliveryError } from '../errors';

export class RemoteError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

export interface RemoteTransport {
  base: string;
  headers: Record<string, string>;
  ca?: string | null;
  insecure?: boolean | null;
}

export interface RemoteInit {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  timeoutMs?: number;
}

export function remoteUrl(transport: RemoteTransport, path: string, query?: RemoteInit['query']): string {
  const url = new URL(`${transport.base}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value));
  return url.toString();
}

function messageOf(status: number, text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: unknown; error?: unknown; error_description?: unknown };
    const pick = parsed.message ?? parsed.error_description ?? parsed.error;
    if (typeof pick === 'string' && pick.trim()) return pick.trim().slice(0, 300);
    if (pick && typeof pick === 'object') return JSON.stringify(pick).slice(0, 300);
  } catch {
    if (text.trim() && text.trim().length < 300 && !text.trim().startsWith('<')) return text.trim();
  }
  return `HTTP ${status}`;
}

export async function remoteText(transport: RemoteTransport, path: string, init: RemoteInit = {}): Promise<{ status: number; text: string }> {
  const url = remoteUrl(transport, path, init.query);
  const headers: Record<string, string> = { accept: 'application/json, text/plain, */*', ...transport.headers };
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  if (body !== undefined) headers['content-type'] = 'application/json';
  const timeoutMs = init.timeoutMs ?? 20_000;
  let status: number;
  let text: string;
  try {
    if (transport.ca || transport.insecure) {
      const result = await httpCall(url, { method: init.method ?? 'GET', headers, body, tls: { ca: transport.ca ?? undefined, insecure: Boolean(transport.insecure) }, timeoutMs });
      status = result.status;
      text = result.body;
    } else {
      const response = await fetch(url, { method: init.method ?? 'GET', headers, body, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      status = response.status;
      text = await response.text();
    }
  } catch (error) {
    throw new RemoteError(null, error instanceof Error ? error.message : String(error));
  }
  if (status < 200 || status >= 300) throw new RemoteError(status, messageOf(status, text));
  return { status, text };
}

export async function remoteJson<T>(transport: RemoteTransport, path: string, init: RemoteInit = {}): Promise<T> {
  const { text } = await remoteText(transport, path, init);
  if (!text.trim()) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new RemoteError(502, 'The answer was not JSON.');
  }
}

export const PROVIDER_LABEL: Record<CodeHost, string> = { github: 'GitHub', gitlab: 'GitLab', cloudbuild: 'Cloud Build', argocd: 'Argo CD' };

export function statusOf(error: unknown): number | null | undefined {
  if (error instanceof RemoteError) return error.status;
  if (error instanceof Error && error.name === 'GcpError' && typeof (error as { status?: unknown }).status === 'number') return (error as unknown as { status: number }).status;
  return undefined;
}

export function remoteFailure(host: Exclude<CodeHost, 'github'>, error: unknown): DeliveryError {
  if (error instanceof DeliveryError) return error;
  const status = statusOf(error);
  if (status === undefined) {
    const text = error instanceof Error ? error.message : String(error);
    if (/credential|AUTH_SECRET|key file|metadata server/i.test(text) && host === 'cloudbuild') return new DeliveryError('delivery.provider.cloudbuild.error.credential');
    return new DeliveryError(remoteErrorKey(host, null));
  }
  const key = remoteErrorKey(host, status);
  const message = error instanceof Error ? error.message : '';
  return new DeliveryError(key, key === 'delivery.remote.refused' ? `${PROVIDER_LABEL[host]}: ${message}` : null);
}

export async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await work(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}
