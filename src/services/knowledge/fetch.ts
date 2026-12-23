import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export const KNOWLEDGE_USER_AGENT = 'wizmoni-knowledge/1.0 (+https://github.com/ChessWizard/wizmoni)';
export const FETCH_TIMEOUT_MS = 15_000;
export const FETCH_MAX_BYTES = 4 * 1024 * 1024;
export const FETCH_MAX_REDIRECTS = 5;

export class BlockedAddressError extends Error {
  constructor(readonly address: string) {
    super(`The address ${address} is on a private or reserved network and may not be fetched.`);
    this.name = 'BlockedAddressError';
  }
}

export class FetchFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchFailure';
  }
}

export interface SafeRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  json?: unknown;
  text?: string;
  accept?: string;
  agent?: string;
  timeoutMs?: number;
  maxBytes?: number;
  redirects?: number;
  done?: (text: string) => boolean;
}

export interface SafeResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  contentType: string;
  text: string;
  complete: boolean;
}

function blocks(ranges: readonly [string, number, 'ipv4' | 'ipv6'][]): BlockList {
  const list = new BlockList();
  for (const [network, prefix, family] of ranges) list.addSubnet(network, prefix, family);
  return list;
}

const ALWAYS = blocks([
  ['0.0.0.0', 8, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['192.0.2.0', 24, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'],
  ['198.51.100.0', 24, 'ipv4'],
  ['203.0.113.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['::', 128, 'ipv6'],
  ['::1', 128, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
  ['ff00::', 8, 'ipv6'],
  ['100::', 64, 'ipv6'],
  ['2001:db8::', 32, 'ipv6'],
]);

const PRIVATE = blocks([
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['fc00::', 7, 'ipv6'],
  ['fec0::', 10, 'ipv6'],
]);

export function privateAllowed(): boolean {
  return (process.env.WIZMONI_SOURCES_ALLOW_PRIVATE ?? '').toLowerCase() === 'true';
}

function hextets(address: string): number[] | null {
  const value = address
    .toLowerCase()
    .split('%')[0]
    .replace(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/, (_match, a: string, b: string, c: string, d: string) => {
      const octets = [a, b, c, d].map(Number);
      if (octets.some((octet) => octet > 255)) return 'x';
      return `${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
    });
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(':').map((item) => (/^[0-9a-f]{1,4}$/.test(item) ? Number.parseInt(item, 16) : Number.NaN)) : []);
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const all = [...head, ...Array<number>(halves.length === 2 ? fill : 0).fill(0), ...rest];
  return all.every((item) => Number.isInteger(item)) ? all : null;
}

function embeddedIpv4(address: string): string | null {
  const parts = hextets(address);
  if (!parts) return null;
  const v4 = (high: number, low: number) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  if (parts.slice(0, 5).every((item) => item === 0) && (parts[5] === 0xffff || parts[5] === 0)) {
    if (parts[5] === 0 && parts[6] === 0) return null;
    return v4(parts[6], parts[7]);
  }
  if (parts[0] === 0x64 && parts[1] === 0xff9b && parts.slice(2, 6).every((item) => item === 0)) return v4(parts[6], parts[7]);
  if (parts[0] === 0x2002) return v4(parts[1], parts[2]);
  return null;
}

export function blockedAddress(address: string, allowPrivate = privateAllowed()): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 6) {
    const inner = embeddedIpv4(address);
    if (inner) return blockedAddress(inner, allowPrivate);
    const plain = address.split('%')[0];
    if (ALWAYS.check(plain, 'ipv6')) return true;
    return !allowPrivate && PRIVATE.check(plain, 'ipv6');
  }
  if (ALWAYS.check(address, 'ipv4')) return true;
  if (address === '255.255.255.255') return true;
  return !allowPrivate && PRIVATE.check(address, 'ipv4');
}

export function safeLookup(allowPrivate = privateAllowed()): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, '', 0);
        return;
      }
      const list = (Array.isArray(addresses) ? addresses : []) as LookupAddress[];
      const bad = list.find((item) => blockedAddress(item.address, allowPrivate));
      if (bad || !list.length) {
        callback(Object.assign(new BlockedAddressError(bad?.address ?? hostname), { code: 'EBLOCKED' }) as NodeJS.ErrnoException, '', 0);
        return;
      }
      if (options.all) callback(null, list);
      else callback(null, list[0].address, list[0].family);
    });
  };
}

function literalHost(url: URL): string | null {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return isIP(host) ? host : null;
}

export function checkUrl(raw: string, allowPrivate = privateAllowed()): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchFailure(`Not a valid address: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchFailure(`Only http and https addresses can be fetched, not ${url.protocol.replace(':', '')}.`);
  if (url.username || url.password) throw new FetchFailure('Addresses with a user name or password cannot be fetched.');
  const literal = literalHost(url);
  if (literal && blockedAddress(literal, allowPrivate)) throw new BlockedAddressError(literal);
  const host = url.hostname.toLowerCase();
  if (!literal && (host === 'localhost' || host.endsWith('.localhost'))) throw new BlockedAddressError(host);
  return url;
}

function decoded(stream: Readable, encoding: string): Readable {
  const kind = encoding.trim().toLowerCase();
  if (kind === 'gzip' || kind === 'x-gzip') return stream.pipe(createGunzip());
  if (kind === 'deflate') return stream.pipe(createInflate());
  if (kind === 'br') return stream.pipe(createBrotliDecompress());
  return stream;
}

function headerRecord(headers: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function charsetOf(contentType: string): string {
  const match = /charset\s*=\s*"?([\w-]+)"?/i.exec(contentType);
  return match ? match[1].toLowerCase() : 'utf-8';
}

function textOf(buffer: Buffer, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType)).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

interface Hop {
  status: number;
  headers: Record<string, string>;
  text: string;
  complete: boolean;
}

function once(url: URL, init: SafeRequest, body: string | null, deadline: number, allowPrivate: boolean): Promise<Hop> {
  const maxBytes = init.maxBytes ?? FETCH_MAX_BYTES;
  const headers: Record<string, string> = {
    'user-agent': init.agent ?? KNOWLEDGE_USER_AGENT,
    accept: init.accept ?? 'text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5',
    'accept-encoding': 'gzip, deflate, br',
    ...Object.fromEntries(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])),
  };
  if (body !== null) {
    headers['content-type'] ??= 'application/json';
    headers['content-length'] = String(Buffer.byteLength(body));
  }
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise<Hop>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, hop?: Hop) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(hop as Hop);
    };
    const request = transport.request(
      url,
      { method: init.method ?? (body !== null ? 'POST' : 'GET'), headers, lookup: safeLookup(allowPrivate), agent: false },
      (response) => {
        const status = response.statusCode ?? 0;
        const responseHeaders = headerRecord(response.headers);
        if (status >= 300 && status < 400 && responseHeaders.location) {
          response.resume();
          finish(null, { status, headers: responseHeaders, text: '', complete: true });
          request.destroy();
          return;
        }
        const length = Number(responseHeaders['content-length'] ?? '');
        if (Number.isFinite(length) && length > maxBytes * 4) {
          response.destroy();
          finish(new FetchFailure(`The response is larger than ${Math.round(maxBytes / 1048576)} MB.`));
          return;
        }
        let stream: Readable;
        try {
          stream = decoded(response, responseHeaders['content-encoding'] ?? '');
        } catch (error) {
          finish(error as Error);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const contentType = responseHeaders['content-type'] ?? '';
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            stream.destroy();
            finish(new FetchFailure(`The response is larger than ${Math.round(maxBytes / 1048576)} MB.`));
            return;
          }
          chunks.push(chunk);
          if (init.done && init.done(textOf(Buffer.concat(chunks), contentType))) {
            finish(null, { status, headers: responseHeaders, text: textOf(Buffer.concat(chunks), contentType), complete: false });
            response.destroy();
            stream.destroy();
          }
        });
        stream.on('end', () => finish(null, { status, headers: responseHeaders, text: textOf(Buffer.concat(chunks), contentType), complete: true }));
        stream.on('error', (error) => finish(new FetchFailure(`The response could not be read: ${error.message}`)));
        response.on('error', (error) => finish(new FetchFailure(`The response could not be read: ${error.message}`)));
      },
    );
    const timer = setTimeout(
      () => {
        request.destroy();
        finish(new FetchFailure(`No answer within ${Math.round((init.timeoutMs ?? FETCH_TIMEOUT_MS) / 1000)} seconds.`));
      },
      Math.max(1, deadline - Date.now()),
    );
    request.on('error', (error) => finish(error instanceof BlockedAddressError ? error : new FetchFailure(error.message || String(error))));
    if (body !== null) request.write(body);
    request.end();
  });
}

export async function safeFetch(raw: string, init: SafeRequest = {}): Promise<SafeResponse> {
  const allowPrivate = privateAllowed();
  const deadline = Date.now() + (init.timeoutMs ?? FETCH_TIMEOUT_MS);
  const limit = init.redirects ?? FETCH_MAX_REDIRECTS;
  let url = checkUrl(raw, allowPrivate);
  let body = init.text ?? (init.json === undefined ? null : JSON.stringify(init.json));
  let method = init.method;
  let headers = init.headers;
  for (let hop = 0; ; hop += 1) {
    const result = await once(url, { ...init, method, headers }, body, deadline, allowPrivate);
    if (result.status >= 300 && result.status < 400 && result.headers.location) {
      if (hop >= limit) throw new FetchFailure(`More than ${limit} redirects.`);
      const next = checkUrl(new URL(result.headers.location, url).href, allowPrivate);
      if (next.origin !== url.origin) headers = undefined;
      url = next;
      if (result.status === 303 || ((result.status === 301 || result.status === 302) && method === 'POST')) {
        method = 'GET';
        body = null;
      }
      continue;
    }
    return { status: result.status, url: url.href, headers: result.headers, contentType: result.headers['content-type'] ?? '', text: result.text, complete: result.complete };
  }
}
