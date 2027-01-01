import type { ClientConfig, CustomTypesConfig, FieldDef, QueryResultRow } from 'pg';
import pg from 'pg';
import type { PostgresConfig, PostgresSecret, PostgresSslMode, TlsConfig } from '@/core/resources/kinds';
import { isTunnelled, newTunnelSocket } from '@/services/net/dial';

export interface PostgresAccess {
  address: string;
  port: number;
  database: string;
  username: string;
  password: string | undefined;
  key: string | undefined;
  sslMode: PostgresSslMode;
  tls: TlsConfig;
  timeoutMs: number;
}

export function postgresAccess(config: PostgresConfig, secret: PostgresSecret, database?: string): PostgresAccess {
  return {
    address: config.address,
    port: config.port,
    database: database || config.database,
    username: config.username,
    password: secret.password,
    key: secret.key,
    sslMode: config.sslMode,
    tls: config.tls,
    timeoutMs: config.timeoutMs,
  };
}

function sslOptions(access: PostgresAccess, mode: PostgresSslMode): ClientConfig['ssl'] {
  if (mode === 'disable') return false;
  const verify = mode === 'verify-full' && !access.tls.insecure;
  return {
    rejectUnauthorized: verify,
    ...(access.tls.ca ? { ca: access.tls.ca } : {}),
    ...(access.tls.cert ? { cert: access.tls.cert } : {}),
    ...(access.key ? { key: access.key } : {}),
    ...(access.tls.serverName ? { servername: access.tls.serverName } : {}),
  };
}

const DATE_TYPE = 1082;
const types: CustomTypesConfig = { getTypeParser: (id, format) => (id === DATE_TYPE ? (value: string) => value : pg.types.getTypeParser(id, format)) };

function clientConfig(access: PostgresAccess, mode: PostgresSslMode, timeoutMs: number): ClientConfig {
  return {
    host: access.address,
    port: access.port,
    database: access.database,
    user: access.username,
    password: access.password,
    ssl: sslOptions(access, mode),
    connectionTimeoutMillis: access.timeoutMs,
    query_timeout: timeoutMs,
    application_name: 'wizmoni',
    types,
    ...(isTunnelled(access.address) ? { stream: () => newTunnelSocket() } : {}),
  };
}

const NO_SSL = /does not support SSL|SSL off|server does not support ssl/i;

export async function withClient<T>(access: PostgresAccess, work: (client: pg.Client) => Promise<T>, timeoutMs = access.timeoutMs): Promise<T> {
  const attempt = async (mode: PostgresSslMode) => {
    const client = new pg.Client(clientConfig(access, mode, timeoutMs));
    client.on('error', () => {});
    try {
      await client.connect();
      return await work(client);
    } finally {
      await client.end().catch(() => {});
    }
  };
  if (access.sslMode !== 'prefer') return attempt(access.sslMode);
  try {
    return await attempt('require');
  } catch (error) {
    if (!NO_SSL.test(error instanceof Error ? error.message : String(error))) throw error;
    return attempt('disable');
  }
}

export interface PostgresResult<T> {
  rows: T[];
  fields: FieldDef[];
}

export async function pgQuery<T extends QueryResultRow = Record<string, unknown>>(access: PostgresAccess, sql: string, values: unknown[] = [], timeoutMs?: number): Promise<PostgresResult<T>> {
  return withClient(
    access,
    async (client) => {
      const result = await client.query<T>(sql, values);
      return { rows: result.rows, fields: result.fields };
    },
    timeoutMs,
  );
}

export interface ReadOnlyOptions {
  limit: number;
  timeoutMs: number;
  cursor: boolean;
  workMem?: string;
}

export async function pgReadOnly(access: PostgresAccess, statement: string, options: ReadOnlyOptions): Promise<PostgresResult<Record<string, unknown>> & { truncated: boolean }> {
  return withClient(
    access,
    async (client) => {
      await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        await client.query(`SET LOCAL statement_timeout = ${Math.max(1000, Math.round(options.timeoutMs))}`);
        await client.query(`SET LOCAL lock_timeout = 5000`);
        await client.query(`SET LOCAL idle_in_transaction_session_timeout = ${Math.max(1000, Math.round(options.timeoutMs)) + 5000}`);
        if (options.workMem) await client.query(`SET LOCAL work_mem = '${options.workMem.replace(/[^0-9A-Za-z]/g, '')}'`);
        if (options.cursor) {
          await client.query(`DECLARE wizmoni_explorer NO SCROLL CURSOR FOR ${statement}`);
          const result = await client.query(`FETCH FORWARD ${options.limit + 1} FROM wizmoni_explorer`);
          return { rows: result.rows.slice(0, options.limit), fields: result.fields, truncated: result.rows.length > options.limit };
        }
        const result = await client.query(statement);
        return { rows: result.rows.slice(0, options.limit), fields: result.fields, truncated: result.rows.length > options.limit };
      } finally {
        await client.query('ROLLBACK').catch(() => {});
      }
    },
    options.timeoutMs + 5000,
  );
}
