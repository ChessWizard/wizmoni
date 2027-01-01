import type pg from 'pg';
import { EXACT_TO, aboutAmount, plannedRows } from '@/core/bots/amounts';
import type { Mark, Meta, PostgresStoreConfig, StoredMessage } from '@/core/bots/stores/model';
import { STORE_TABLES } from '@/core/bots/stores/model';
import { newestFirst } from '@/core/bots/stores/newest';
import * as sql from '@/core/bots/stores/postgres';
import type { PostgresAccess } from '@/services/postgres/client';
import { withClient } from '@/services/postgres/client';
import type { StoreDriver, StoreSession } from './driver';

const CONNECT_MS = 8_000;
const WORK_MS = 30_000;

interface MessageRow {
  id: string;
  conversation_id: string;
  bot_id: string;
  role: string;
  author: string;
  text: string;
  external_id: string | null;
  meta: Meta | null;
  created_ms: number;
}

const messageOf = (row: MessageRow): StoredMessage => ({ id: row.id, conversationId: row.conversation_id, botId: row.bot_id, role: row.role, author: row.author, text: row.text, externalId: row.external_id, meta: row.meta, createdAt: Number(row.created_ms) });

class PostgresSession implements StoreSession {
  constructor(
    private readonly client: pg.Client,
    private readonly schema: string,
  ) {}

  private async ask<T extends pg.QueryResultRow>({ text, values }: sql.Statement): Promise<T[]> {
    return (await this.client.query<T>(text, values)).rows;
  }

  private async together(statements: readonly sql.Statement[]): Promise<void> {
    if (!statements.length) return;
    await this.client.query('BEGIN');
    try {
      for (const { text, values } of statements) await this.client.query(text, values);
      await this.client.query('COMMIT');
    } catch (error) {
      await this.client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async version() {
    const [row] = await this.ask<{ server_version: string }>({ text: 'SHOW server_version', values: [] });
    return (row?.server_version ?? '').split(' ')[0];
  }

  async columns() {
    const rows = await this.ask<{ table_name: string; column_name: string }>(sql.columnsOf(this.schema));
    const of = (table: string) => rows.filter((row) => row.table_name === table).map((row) => row.column_name);
    return { conversations: of(STORE_TABLES.conversations), messages: of(STORE_TABLES.messages) };
  }

  async create() {
    await this.together(sql.createTables(this.schema).map((text) => ({ text, values: [] })));
  }

  async createSearch() {
    try {
      for (const text of sql.createSearch(this.schema)) await this.client.query(text);
      return true;
    } catch {
      return false;
    }
  }

  async write(batch: Parameters<StoreSession['write']>[0]) {
    await this.together(sql.writes(this.schema, batch));
  }

  async messages(...[botId, conversationId, page]: Parameters<StoreSession['messages']>) {
    return (await this.ask<MessageRow>(sql.selectMessages(this.schema, botId, conversationId, page))).map(messageOf);
  }

  async search(...[botId, search, after, take]: Parameters<StoreSession['search']>) {
    const marks = async (statement: sql.Statement): Promise<Mark[]> => (await this.ask<{ id: string; last_ms: number }>(statement)).map((row) => ({ id: row.id, at: Number(row.last_ms) }));
    return newestFirst({
      after,
      take,
      edge: async (from, count) => (await marks(sql.edgeOf(this.schema, botId, search, from, count)))[0] ?? null,
      find: (from, down, count) => marks(sql.searchConversations(this.schema, botId, search, from, count, down)),
    });
  }

  async known(...[botId, conversations, ids]: Parameters<StoreSession['known']>) {
    return new Set((await this.ask<{ id: string }>(sql.knownMessages(this.schema, botId, conversations, ids))).map((row) => row.id));
  }

  async remove(...[botId, removal]: Parameters<StoreSession['remove']>) {
    await this.together(sql.removals(this.schema, botId, removal));
  }

  async size(botId: string) {
    const [row] = await this.ask<{ conversations: number; messages: number; bytes: number | null; oldest_ms: number | null }>(sql.sizeOf(this.schema, botId, EXACT_TO + 1));
    const amounts = { conversations: Number(row?.conversations ?? 0), messages: Number(row?.messages ?? 0) };
    const about = Math.max(amounts.conversations, amounts.messages) > EXACT_TO;
    for (const table of ['conversations', 'messages'] as const) if (amounts[table] > EXACT_TO) amounts[table] = aboutAmount(plannedRows(await this.ask(sql.expectedOf(this.schema, botId, table)))).count;
    return { ...amounts, about, bytes: row?.bytes === null || row?.bytes === undefined ? null : Number(row.bytes), oldest: row?.oldest_ms ? Number(row.oldest_ms) : null };
  }
}

export function postgresStore(config: PostgresStoreConfig, password: string | null): StoreDriver {
  const access: PostgresAccess = {
    address: config.address,
    port: config.port,
    database: config.database,
    username: config.username,
    password: password || undefined,
    key: undefined,
    sslMode: config.sslMode,
    tls: { ca: config.ca, cert: '', serverName: '', insecure: false },
    timeoutMs: CONNECT_MS,
  };
  return { kind: 'postgres', open: (work, timeoutMs = WORK_MS) => withClient({ ...access, timeoutMs: Math.min(CONNECT_MS, timeoutMs) }, (client) => work(new PostgresSession(client, config.schema)), timeoutMs) };
}
