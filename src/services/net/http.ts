import type { IncomingHttpHeaders } from 'node:http';
import { request as plainRequest } from 'node:http';
import { request as tlsRequest } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { httpConnection } from './dial';

/**
 * One HTTP client for every call wizmoni makes to something it watches: NATS monitoring,
 * endpoint checks, the Kubernetes API, a Docker engine over TCP or its socket. It speaks to
 * private certificate authorities, presents a client certificate for mutual TLS, and adds
 * basic, bearer or custom-header authentication, which `fetch` cannot all do.
 */
export interface TlsMaterial {
  ca?: string;
  cert?: string;
  key?: string;
  serverName?: string;
  insecure?: boolean;
}

export type HttpAuth =
  | { mode: 'none' }
  | { mode: 'basic'; username: string; password: string }
  | { mode: 'bearer'; token: string }
  | { mode: 'header'; name: string; value: string };

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  auth?: HttpAuth;
  tls?: TlsMaterial;
  timeoutMs?: number;
  socketPath?: string;
  maxBytes?: number;
}

export interface PeerCertificateInfo {
  subject: string;
  issuer: string;
  validTo: number;
}

export interface HttpResult {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** The same body as bytes, for answers that are not text (Docker's multiplexed log stream). */
  raw: Buffer;
  latencyMs: number;
  certificate: PeerCertificateInfo | null;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly body: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function authHeaders(auth: HttpAuth | undefined): Record<string, string> {
  if (!auth || auth.mode === 'none') return {};
  if (auth.mode === 'basic') return { authorization: `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}` };
  if (auth.mode === 'bearer') return { authorization: `Bearer ${auth.token}` };
  return auth.name ? { [auth.name.toLowerCase()]: auth.value } : {};
}

function certificateOf(socket: unknown): PeerCertificateInfo | null {
  const tls = socket as Partial<TLSSocket> | undefined;
  if (!tls?.getPeerCertificate) return null;
  const peer = tls.getPeerCertificate(false);
  if (!peer || !peer.valid_to) return null;
  const name = (value: unknown) => (value && typeof value === 'object' ? Object.entries(value as Record<string, string>).map(([key, part]) => `${key}=${part}`).join(', ') : String(value ?? ''));
  return { subject: name(peer.subject), issuer: name(peer.issuer), validTo: Date.parse(peer.valid_to) };
}

export function httpCall(url: string, options: HttpOptions = {}): Promise<HttpResult> {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  if (!secure && target.protocol !== 'http:') return Promise.reject(new Error(`Unsupported address ${target.protocol}//`));
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 64 * 1024 * 1024;
  const headers: Record<string, string> = { accept: 'application/json, */*', ...options.headers, ...authHeaders(options.auth) };
  if (options.body !== undefined) headers['content-length'] = String(Buffer.byteLength(options.body));
  const tls = options.tls ?? {};
  const tlsOptions = secure ? { ca: tls.ca || undefined, cert: tls.cert || undefined, key: tls.key || undefined, servername: tls.serverName || undefined, rejectUnauthorized: !tls.insecure } : {};
  return new Promise((resolve, reject) => {
    const send = secure ? tlsRequest : plainRequest;
    const request = send(
      {
        protocol: target.protocol,
        hostname: target.hostname.replace(/^\[|\]$/g, ''),
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method: options.method ?? 'GET',
        headers,
        socketPath: options.socketPath,
        ...tlsOptions,
        ...(options.socketPath ? {} : httpConnection(target, tlsOptions)),
      },
      (response) => {
        const certificate = secure ? certificateOf(response.socket) : null;
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy(new Error(`The response from ${target.host} is larger than ${Math.round(maxBytes / 1048576)} MB.`));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const raw = Buffer.concat(chunks);
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: raw.toString('utf8'), raw, latencyMs: Date.now() - started, certificate });
        });
        response.on('error', reject);
      },
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`No answer from ${target.host} within ${timeoutMs} ms.`)));
    request.on('error', reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

/** A JSON GET or write that throws with the server's own message on a non-2xx answer. */
export async function httpJson<T>(url: string, options: HttpOptions = {}): Promise<T> {
  const result = await httpCall(url, options);
  if (result.status < 200 || result.status >= 300) {
    let message = `${result.status}`;
    try {
      const parsed = JSON.parse(result.body) as { error?: string | { message?: string }; message?: string };
      const detail = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.message);
      if (detail) message = `${result.status}: ${detail}`;
    } catch {
      if (result.body.trim()) message = `${result.status}: ${result.body.trim().slice(0, 200)}`;
    }
    throw new HttpError(`${new URL(url).pathname} answered ${message}`, result.status, result.body);
  }
  return (result.body ? JSON.parse(result.body) : null) as T;
}
