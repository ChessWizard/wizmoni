import type { EventSource } from './stream';

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  /** Who is really on the other end. Decides about allowed networks, so a header can only fill it when the server was told to trust its proxy. */
  readonly address: string | null;
  /** The best guess at the person's address, for counting requests only. */
  readonly nearest: string | null;
  readonly signal: AbortSignal;
  header(name: string): string | null;
  raw(limit: number): Promise<Buffer>;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Uint8Array | null | AsyncIterable<string>;
}

export class FileReply {
  constructor(readonly file: { name: string; mediaType: string; data: Buffer }) {}
}

export class StreamReply<T> {
  constructor(
    readonly events: EventSource<T>,
    readonly idOf?: (event: T) => string,
  ) {}
}

export class BodyTooLarge extends Error {
  constructor() {
    super('The request body is too large.');
    this.name = 'BodyTooLarge';
  }
}

export const BASE_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): ApiResponse {
  return { status, headers: { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(body) };
}

export function fileResponse({ file }: FileReply): ApiResponse {
  const plain = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  return {
    status: 200,
    headers: { ...BASE_HEADERS, 'content-type': file.mediaType, 'content-length': String(file.data.length), 'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=3600' },
    body: file.data,
  };
}
