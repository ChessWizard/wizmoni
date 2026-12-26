import type { ApiSecret, EndpointConfig, EndpointSecret, TlsConfig } from '@/core/resources/kinds';
import { endpointConfigSchema, servesHttp, webappConfigSchema } from '@/core/resources/kinds';
import { authOf } from '@/services/endpoints/probe';
import { isTunnelledUrl } from '@/services/net/dial';
import type { TlsMaterial } from '@/services/net/http';
import { authHeaders, httpCall } from '@/services/net/http';
import { apiSecretOf, endpointSecretOf } from '@/services/resources/repo';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface HttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  tls?: TlsMaterial | null;
  signal?: AbortSignal;
}

export interface HttpAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
  ms: number;
}

export interface ResourceHttp {
  headers: Record<string, string>;
  tls: TlsMaterial | null;
  origin: string | null;
}

export const NO_RESOURCE_HTTP: ResourceHttp = { headers: {}, tls: null, origin: null };

export function originOfUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function credentialsFor(auth: ResourceHttp, url: string): { headers: Record<string, string>; tls: TlsMaterial | null } {
  const origin = originOfUrl(url);
  if (!auth.origin || !origin || origin !== auth.origin) return { headers: {}, tls: null };
  return { headers: auth.headers, tls: auth.tls };
}

function needsNode(tls: TlsMaterial | null | undefined): boolean {
  return Boolean(tls && (tls.ca || tls.cert || tls.key || tls.insecure || tls.serverName));
}

function flatten(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) if (value !== undefined) out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  return out;
}

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`The answer is larger than ${MAX_BODY_BYTES / 1048576} MB.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

export async function sendHttp(request: HttpRequest): Promise<HttpAnswer> {
  const started = performance.now();
  if (needsNode(request.tls) || isTunnelledUrl(request.url)) {
    if (request.signal?.aborted) throw new Error('Stopped.');
    const result = await httpCall(request.url, { method: request.method, headers: request.headers, body: request.body, tls: request.tls ?? undefined, timeoutMs: request.timeoutMs, maxBytes: MAX_BODY_BYTES });
    return { status: result.status, headers: flatten(result.headers), body: result.body, ms: performance.now() - started };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs);
  const forward = () => controller.abort();
  request.signal?.addEventListener('abort', forward, { once: true });
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body && request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
      redirect: 'follow',
      signal: controller.signal,
    });
    const body = await readCapped(response);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    return { status: response.status, headers, body, ms: performance.now() - started };
  } catch (error) {
    if (controller.signal.aborted && !request.signal?.aborted) throw new Error(`No answer within ${request.timeoutMs} ms.`);
    if (request.signal?.aborted) throw new Error('Stopped.');
    throw error;
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', forward);
  }
}

function tlsOf(tls: TlsConfig, key: string | undefined): TlsMaterial | null {
  const material: TlsMaterial = { ca: tls.ca || undefined, cert: tls.cert || undefined, key: key || undefined, serverName: tls.serverName || undefined, insecure: tls.insecure || undefined };
  return needsNode(material) ? material : null;
}

export async function resourceHttp(resource: { id: string; kind: string; config: unknown }): Promise<ResourceHttp> {
  if (resource.kind === 'endpoint') {
    const parsed = endpointConfigSchema.safeParse(resource.config);
    if (!parsed.success) return NO_RESOURCE_HTTP;
    const config: EndpointConfig = parsed.data;
    const secret: EndpointSecret = await endpointSecretOf(resource.id);
    return { headers: { ...Object.fromEntries(config.headers.map((header) => [header.name.toLowerCase(), header.value])), ...authHeaders(authOf(config, secret)) }, tls: tlsOf(config.tls, secret.key), origin: originOfUrl(config.target) };
  }
  if (servesHttp(resource.kind)) {
    const parsed = webappConfigSchema.safeParse(resource.config);
    if (!parsed.success) return NO_RESOURCE_HTTP;
    const config = parsed.data;
    const secret: ApiSecret = await apiSecretOf(resource.id);
    const health = config.health;
    const auth = authOf({ auth: health.auth } as EndpointConfig, { password: secret.healthPassword, token: secret.healthToken, header: secret.healthHeader, key: secret.healthKey });
    return { headers: { ...Object.fromEntries(health.headers.map((header) => [header.name.toLowerCase(), header.value])), ...authHeaders(auth) }, tls: tlsOf(health.tls, secret.healthKey), origin: originOfUrl(health.target || config.url) };
  }
  return NO_RESOURCE_HTTP;
}
