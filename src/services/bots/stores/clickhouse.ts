import * as sql from '@/core/bots/stores/clickhouse';
import type { ClickHouseStoreConfig, Mark, Meta, StoredMessage } from '@/core/bots/stores/model';
import { STORE_TABLES } from '@/core/bots/stores/model';
import { newestFirst } from '@/core/bots/stores/newest';
import type { ClickHouseAccess } from '@/services/clickhouse/client';
import { chQuery } from '@/services/clickhouse/client';
import type { StoreDriver, StoreSession } from './driver';

const WORK_MS = 60_000;
const COUNTED_TO = 1_000_000;
const LOOKED_THROUGH = [5_000, 200_000];
const ANSWER_BYTES = 64 * 1024 * 1024;

interface MessageRow {
  id: string;
  conversation_id: string;
  bot_id: string;
  role: string;
  author: string;
  text: string;
  external_id: string;
  meta: string;
  created_ms: number;
}

function metaOf(text: string): Meta | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Meta) : null;
  } catch {
    return null;
  }
}

const messageOf = (row: MessageRow): StoredMessage => ({ id: row.id, conversationId: row.conversation_id, botId: row.bot_id, role: row.role, author: row.author, text: row.text, externalId: row.external_id || null, meta: metaOf(row.meta), createdAt: Number(row.created_ms) });

class ClickHouseSession implements StoreSession {
  constructor(
    private readonly access: ClickHouseAccess,
    private readonly timeoutMs: number,
  ) {}

  private async ask<T>(text: string): Promise<T[]> {
    return (await chQuery<T>(this.access, text, { timeoutMs: this.timeoutMs, maxBytes: ANSWER_BYTES })).rows;
  }

  private async run(text: string): Promise<void> {
    await chQuery(this.access, text, { timeoutMs: this.timeoutMs, formatParam: true });
  }

  async version() {
    const [row] = await this.ask<{ version: string }>('SELECT version() AS `version`');
    return row?.version ?? '';
  }

  async columns() {
    const rows = await this.ask<{ table: string; name: string }>(sql.columnsOf(this.access.database));
    const of = (table: string) => rows.filter((row) => row.table === table).map((row) => row.name);
    return { conversations: of(STORE_TABLES.conversations), messages: of(STORE_TABLES.messages) };
  }

  async create() {
    for (const text of sql.createTables(this.access.database, await this.version())) await this.run(text);
  }

  async createSearch() {
    return true;
  }

  async write(batch: Parameters<StoreSession['write']>[0]) {
    for (const text of sql.writes(this.access.database, batch)) await this.run(text);
  }

  async messages(...[botId, conversationId, page]: Parameters<StoreSession['messages']>) {
    return (await this.ask<MessageRow>(sql.selectMessages(this.access.database, botId, conversationId, page))).map(messageOf);
  }

  async search(...[botId, search, after, take]: Parameters<StoreSession['search']>) {
    const { database } = this.access;
    const marks = async (text: string): Promise<Mark[]> => (await this.ask<{ id: string; last_ms: number }>(text)).map((row) => ({ id: row.id, at: Number(row.last_ms) }));
    const [index] = await this.ask<{ type: string }>(sql.searchIndexOf(database)).catch(() => []);
    return newestFirst({
      after,
      take,
      steps: LOOKED_THROUGH,
      edge: async (from, count) => (await marks(sql.edgeOf(database, botId, search, from, count)))[0] ?? null,
      find: (from, down, count) => marks(sql.searchConversations(database, botId, search, { after: from, down, take: count, textIndex: index?.type === 'text' })),
    });
  }

  async known(...[botId, conversations, ids]: Parameters<StoreSession['known']>) {
    return new Set((await this.ask<{ id: string }>(sql.knownMessages(this.access.database, botId, conversations, ids))).map((row) => row.id));
  }

  async remove(...[botId, removal]: Parameters<StoreSession['remove']>) {
    for (const text of sql.removals(this.access.database, botId, removal)) await this.run(text);
  }

  async size(botId: string) {
    const count = (exact: boolean) => this.ask<{ conversations: number; messages: number; oldest_ms: number | null }>(sql.sizeOf(this.access.database, botId, exact));
    const [[stored], parts] = await Promise.all([count(false), this.ask<{ bytes: number }>(sql.bytesOf(this.access.database)).catch(() => [])]);
    const about = Number(stored?.messages ?? 0) > COUNTED_TO;
    const [row] = about ? [stored] : await count(true);
    return { conversations: Number(row?.conversations ?? 0), messages: Number(row?.messages ?? 0), bytes: parts[0] ? Number(parts[0].bytes) : null, oldest: row?.oldest_ms ? Number(row.oldest_ms) : null, about };
  }
}

export function clickhouseStore(config: ClickHouseStoreConfig, password: string | null): StoreDriver {
  const access: ClickHouseAccess = { url: config.url, username: config.username, password: password ?? '', database: config.database, tls: { ca: config.ca, cert: '', key: undefined, serverName: '', insecure: false }, timeoutMs: WORK_MS };
  return { kind: 'clickhouse', open: (work, timeoutMs = WORK_MS) => work(new ClickHouseSession(access, timeoutMs)) };
}
