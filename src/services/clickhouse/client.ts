import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { ClickHouseConfig, ClickHouseSecret } from '@/core/resources/kinds';
import { httpConnection } from '@/services/net/dial';
import type { TlsMaterial } from '@/services/net/http';
import { httpCall } from '@/services/net/http';

/**
 * ClickHouse over its HTTP interface: one statement per request, the user and password in the
 * `X-ClickHouse-User`/`X-ClickHouse-Key` headers (never in the address), results as JSON. A
 * query wizmoni makes for itself carries no settings, so it also works for a user whose
 * profile is `readonly = 1`; the explorer's queries ask for `readonly = 2` and row and time
 * limits, and fall back to the user's own limits when the profile forbids changing settings.
 */
export interface ClickHouseAccess {
  url: string;
  username: string;
  password: string;
  database: string;
  tls: TlsMaterial;
  timeoutMs: number;
}

export function clickhouseAccess(config: ClickHouseConfig, secret: ClickHouseSecret): ClickHouseAccess {
  return {
    url: config.url,
    username: config.username || 'default',
    password: secret.password ?? '',
    database: config.database || 'default',
    tls: { ca: config.tls.ca, cert: config.tls.cert, key: secret.key, serverName: config.tls.serverName, insecure: config.tls.insecure },
    timeoutMs: config.timeoutMs,
  };
}

export class ClickHouseError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ClickHouseError';
  }
}

export interface QueryResult<T> {
  rows: T[];
  columns: { name: string; type: string }[];
  rowsBeforeLimit: number | null;
  elapsedSec: number | null;
  readRows: number;
  readBytes: number;
  truncated: boolean;
}

export interface QueryOptions {
  settings?: Record<string, string | number>;
  maxBytes?: number;
  timeoutMs?: number;
  database?: string;
  /** Ask for JSON with `default_format` instead of a FORMAT clause, for statements that take none (BACKUP). */
  formatParam?: boolean;
}

const NUMERIC = /^(U?Int(8|16|32|64|128|256)|Float(32|64)|Decimal)/;

function toNumbers<T>(rows: Record<string, unknown>[], columns: { name: string; type: string }[]): T[] {
  const numeric = columns.filter((column) => NUMERIC.test(column.type.replace(/^(Nullable|LowCardinality)\(/, ''))).map((column) => column.name);
  if (!numeric.length) return rows as T[];
  return rows.map((row) => {
    const next = { ...row };
    for (const name of numeric) {
      const value = next[name];
      if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) next[name] = Number(value);
    }
    return next as T;
  });
}

function errorOf(status: number, body: string, codeHeader: string | string[] | undefined): ClickHouseError {
  const text = body.trim();
  const code = Number(Array.isArray(codeHeader) ? codeHeader[0] : codeHeader) || Number(/Code: (\d+)/.exec(text)?.[1]) || null;
  const message = text.replace(/\s*\(version [^)]*\)\s*$/, '').slice(0, 600) || `ClickHouse answered ${status}`;
  return new ClickHouseError(message, code, status);
}

/** Run one statement and read its JSON answer; `FORMAT JSON` is added when the statement has no FORMAT. */
export async function chQuery<T = Record<string, unknown>>(access: ClickHouseAccess, sql: string, options: QueryOptions = {}): Promise<QueryResult<T>> {
  const params = new URLSearchParams({ database: options.database ?? access.database });
  for (const [key, value] of Object.entries(options.settings ?? {})) params.set(key, String(value));
  const base = access.url.replace(/\/+$/, '');
  if (options.formatParam) params.set('default_format', 'JSON');
  const statement = options.formatParam || /\bFORMAT\s+\w+\s*;?\s*$/i.test(sql) ? sql : `${sql.trim().replace(/;\s*$/, '')}\nFORMAT JSON`;
  const result = await httpCall(`${base}/?${params.toString()}`, {
    method: 'POST',
    body: statement,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'x-clickhouse-user': access.username, ...(access.password ? { 'x-clickhouse-key': access.password } : {}) },
    tls: access.tls,
    timeoutMs: options.timeoutMs ?? access.timeoutMs,
    maxBytes: options.maxBytes ?? 16 * 1024 * 1024,
  });
  if (result.status < 200 || result.status >= 300 || result.headers['x-clickhouse-exception-code']) {
    throw errorOf(result.status, result.body, result.headers['x-clickhouse-exception-code']);
  }
  const summaryHeader = result.headers['x-clickhouse-summary'];
  let readRows = 0;
  let readBytes = 0;
  try {
    const summary = JSON.parse(Array.isArray(summaryHeader) ? summaryHeader[0] : (summaryHeader ?? '{}')) as { read_rows?: string; read_bytes?: string };
    readRows = Number(summary.read_rows) || 0;
    readBytes = Number(summary.read_bytes) || 0;
  } catch {
  }
  const parsed = JSON.parse(result.body || '{}') as { meta?: { name: string; type: string }[]; data?: Record<string, unknown>[]; rows_before_limit_at_least?: number; statistics?: { elapsed?: number } };
  const columns = parsed.meta ?? [];
  return {
    rows: toNumbers<T>(parsed.data ?? [], columns),
    columns,
    rowsBeforeLimit: typeof parsed.rows_before_limit_at_least === 'number' ? parsed.rows_before_limit_at_least : null,
    elapsedSec: parsed.statistics?.elapsed ?? null,
    readRows,
    readBytes,
    truncated: false,
  };
}

/** Code 164 (READONLY): the user's profile forbids changing settings. */
export function isReadonlyProfile(error: unknown): boolean {
  return error instanceof ClickHouseError && (error.code === 164 || /readonly mode/i.test(error.message));
}

/**
 * A statement people type in the explorer, refused unless it only reads: SELECT, WITH, SHOW,
 * DESCRIBE, EXPLAIN or EXISTS, one statement, no INTO OUTFILE. The server enforces the same
 * with `readonly = 2`; this check gives a clear answer before the request is sent.
 */
export function readOnlyStatement(sql: string): { ok: true; statement: string } | { ok: false; reason: string } {
  const stripped = sql
    .replace(/--[^\n]*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
    .replace(/;\s*$/, '');
  if (!stripped) return { ok: false, reason: 'explorer.sql.empty' };
  if (stripped.includes(';')) return { ok: false, reason: 'explorer.sql.multiple' };
  if (!/^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|EXISTS)\b/i.test(stripped)) return { ok: false, reason: 'explorer.sql.readOnly' };
  if (/\bINTO\s+OUTFILE\b/i.test(stripped)) return { ok: false, reason: 'explorer.sql.outfile' };
  return { ok: true, statement: stripped };
}

/**
 * Run a query and write its answer to a file, gzip-compressed, as it arrives, so a large
 * table never sits in memory. `wait_end_of_query` makes ClickHouse finish the query before it
 * answers (holding the result in a temporary file on its side), so a query that fails part
 * way returns an error status instead of a file that ends in the middle.
 */
export async function chExportToFile(access: ClickHouseAccess, sql: string, file: string, timeoutMs = 6 * 60 * 60_000): Promise<{ bytes: number }> {
  const params = new URLSearchParams({ database: access.database, wait_end_of_query: '1' });
  const target = new URL(`${access.url.replace(/\/+$/, '')}/?${params.toString()}`);
  const secure = target.protocol === 'https:';
  const send = secure ? httpsRequest : httpRequest;
  const tlsOptions = secure ? { ca: access.tls.ca || undefined, cert: access.tls.cert || undefined, key: access.tls.key || undefined, servername: access.tls.serverName || undefined, rejectUnauthorized: !access.tls.insecure } : {};
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = send(
      {
        protocol: target.protocol,
        hostname: target.hostname.replace(/^\[|\]$/g, ''),
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-length': String(Buffer.byteLength(sql)),
          'x-clickhouse-user': access.username,
          ...(access.password ? { 'x-clickhouse-key': access.password } : {}),
        },
        ...tlsOptions,
        ...httpConnection(target, tlsOptions),
      },
      resolve,
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`ClickHouse did not finish the export within ${Math.round(timeoutMs / 60_000)} minutes.`)));
    request.once('error', reject);
    request.end(sql);
  });
  const code = response.headers['x-clickhouse-exception-code'];
  if ((response.statusCode ?? 0) < 200 || (response.statusCode ?? 0) >= 300 || code) {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response) {
      if (size < 64 * 1024) parts.push(part as Buffer);
      size += (part as Buffer).length;
    }
    throw errorOf(response.statusCode ?? 0, Buffer.concat(parts).toString('utf8'), code);
  }
  await pipeline(response, createGzip(), createWriteStream(file, { mode: 0o600 }));
  return { bytes: (await stat(file)).size };
}
