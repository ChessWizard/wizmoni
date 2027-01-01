import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { parseIp } from '@/core/dashboards/share';
import type { Api } from './app';
import type { ApiRequest, ApiResponse } from './http';
import { BodyTooLarge } from './http';

export interface NodeOptions {
  /** The header the proxy in front writes the caller's address into; null when there is no proxy to trust. */
  proxyHeader: 'x-forwarded-for' | 'x-real-ip' | null;
}

function headerOf(message: IncomingMessage, name: string): string | null {
  const value = message.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? null);
}

function socketAddress(message: IncomingMessage): string | null {
  const address = message.socket.remoteAddress ?? '';
  return address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '') || null;
}

function firstForwarded(message: IncomingMessage): string | null {
  const first = (headerOf(message, 'x-forwarded-for') ?? '').split(',')[0].trim() || (headerOf(message, 'x-real-ip') ?? '').trim();
  return parseIp(first) ? first : null;
}

/** A proxy adds the address it saw at the end; everything before that is what the caller claims. */
function toldByProxy(message: IncomingMessage, name: string): string | null {
  const last = (headerOf(message, name) ?? '').split(',').at(-1)?.trim() ?? '';
  return parseIp(last) ? last : null;
}

async function readRaw(message: IncomingMessage, limit: number): Promise<Buffer> {
  const told = Number(message.headers['content-length']);
  if (Number.isFinite(told) && told > limit) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new BodyTooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function toRequest(message: IncomingMessage, signal: AbortSignal, options: NodeOptions): ApiRequest {
  const url = new URL(message.url ?? '/', 'http://api.invalid');
  const header = (name: string) => headerOf(message, name);
  const direct = socketAddress(message);
  const address = (options.proxyHeader ? toldByProxy(message, options.proxyHeader) : null) ?? direct;
  let body: Promise<Buffer> | null = null;
  return {
    method: message.method ?? 'GET',
    path: url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname,
    query: url.searchParams,
    address,
    nearest: firstForwarded(message) ?? address,
    signal,
    header,
    raw: (limit) => (body ??= readRaw(message, limit)),
  };
}

function drained(response: ServerResponse, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      response.off('drain', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    response.once('drain', done);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function send(response: ServerResponse, reply: ApiResponse, method: string | undefined, signal: AbortSignal): Promise<void> {
  const { body } = reply;
  response.writeHead(reply.status, reply.headers);
  if (method === 'HEAD' || body === null || typeof body === 'string' || body instanceof Uint8Array) {
    response.end(method === 'HEAD' || body === null ? undefined : body);
    return;
  }
  response.flushHeaders();
  for await (const chunk of body) {
    if (signal.aborted) break;
    if (!response.write(chunk)) await drained(response, signal);
  }
  response.end();
}

export function nodeServer(api: Api, options: NodeOptions, report: (error: unknown) => void): Server {
  const server = createServer({ keepAliveTimeout: 75_000, requestTimeout: 120_000, maxHeaderSize: 32_768 }, (message, response) => {
    const gone = new AbortController();
    response.once('close', () => gone.abort());
    void (async () => {
      const reply = await api.handle(toRequest(message, gone.signal, options));
      if (reply.headers.connection === 'close') response.once('finish', () => message.destroy());
      await send(response, reply, message.method, gone.signal);
    })().catch((error: unknown) => {
      if (!gone.signal.aborted) report(error);
      if (response.headersSent) response.destroy();
      else response.writeHead(400, { connection: 'close' }).end();
    });
  });
  server.headersTimeout = 20_000;
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}
