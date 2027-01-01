import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { request as plainRequest } from 'node:http';
import { request as tlsRequest } from 'node:https';
import { pipeline } from 'node:stream/promises';
import type { TLSSocket } from 'node:tls';
import { readableAddress } from '@/core/remote/model';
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
  body?: string | Uint8Array;
  auth?: HttpAuth;
  tls?: TlsMaterial;
  timeoutMs?: number;
  socketPath?: string;
  maxBytes?: number;
  cut?: boolean;
  rawPath?: string;
  onPart?: (part: Buffer) => void;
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

interface Opened {
  request: ClientRequest;
  response: IncomingMessage;
}

function open(url: string, options: HttpOptions, defaultTimeoutMs: number): Promise<Opened> {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  if (!secure && target.protocol !== 'http:') return Promise.reject(new Error(`Unsupported address ${target.protocol}//`));
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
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
        path: options.rawPath ?? `${target.pathname}${target.search}`,
        method: options.method ?? 'GET',
        headers,
        socketPath: options.socketPath,
        ...tlsOptions,
        ...(options.socketPath ? {} : httpConnection(target, tlsOptions)),
      },
      (response) => resolve({ request, response }),
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`No answer from ${readableAddress(target.host)} within ${timeoutMs} ms.`)));
    request.on('error', reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

export async function httpCall(url: string, options: HttpOptions = {}): Promise<HttpResult> {
  const started = Date.now();
  const maxBytes = options.maxBytes ?? 64 * 1024 * 1024;
  const { request, response } = await open(url, options, 10_000);
  const certificate = certificateOf(response.socket);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = () => {
      const raw = Buffer.concat(chunks).subarray(0, maxBytes);
      resolve({ status: response.statusCode ?? 0, headers: response.headers, body: raw.toString('utf8'), raw, latencyMs: Date.now() - started, certificate });
    };
    request.on('error', reject);
    response.on('data', (chunk: Buffer) => {
      options.onPart?.(chunk);
      size += chunk.length;
      if (size > maxBytes && options.cut) {
        chunks.push(chunk);
        finish();
        request.destroy();
        return;
      }
      if (size > maxBytes) {
        request.destroy(new Error(`The response from ${new URL(url).host} is larger than ${Math.round(maxBytes / 1048576)} MB.`));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', finish);
    response.on('error', reject);
  });
}

export async function httpToFile(url: string, file: string, options: HttpOptions & { before?: string; after?: string } = {}): Promise<{ status: number; bytes: number; body: string }> {
  const { response } = await open(url, options, 30 * 60_000);
  const status = response.statusCode ?? 0;
  if (status < 200 || status >= 300) {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response) {
      if (size < 64 * 1024) parts.push(part as Buffer);
      size += (part as Buffer).length;
    }
    return { status, bytes: 0, body: Buffer.concat(parts).toString('utf8') };
  }
  await pipeline(
    async function* () {
      if (options.before) yield Buffer.from(options.before);
      for await (const part of response) yield part as Buffer;
      if (!response.complete) throw new Error(`The answer from ${new URL(url).host} was cut short.`);
      if (options.after) yield Buffer.from(options.after);
    },
    createWriteStream(file, { mode: 0o600 }),
  );
  return { status, bytes: (await stat(file)).size, body: '' };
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
