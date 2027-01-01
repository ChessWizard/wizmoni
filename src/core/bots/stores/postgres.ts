import type { Mark, MessagePage, Removal, StoreWrite, StoredConversation, StoredMessage, TalkSearch } from './model';
import { STORE_TABLES } from './model';

export interface Statement {
  text: string;
  values: unknown[];
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;

export function tablesIn(schema: string): { conversations: string; messages: string } {
  return { conversations: `${quoted(schema)}.${quoted(STORE_TABLES.conversations)}`, messages: `${quoted(schema)}.${quoted(STORE_TABLES.messages)}` };
}

export function createTables(schema: string): string[] {
  const tables = tablesIn(schema);
  return [
    `CREATE TABLE IF NOT EXISTS ${tables.conversations} (
  "id" text COLLATE "C" PRIMARY KEY,
  "bot_id" text NOT NULL,
  "bot" text NOT NULL DEFAULT '',
  "channel" text NOT NULL,
  "external_key" text NOT NULL DEFAULT '',
  "title" text NOT NULL DEFAULT '',
  "contact_name" text NOT NULL DEFAULT '',
  "contact_key" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'open',
  "message_count" integer NOT NULL DEFAULT 0,
  "meta" jsonb,
  "created_at" timestamptz NOT NULL,
  "last_message_at" timestamptz NOT NULL,
  "written_at" timestamptz NOT NULL
)`,
    `CREATE INDEX IF NOT EXISTS "wizmoni_conversations_recent" ON ${tables.conversations} ("bot_id", "last_message_at" DESC, "id" DESC)`,
    `CREATE INDEX IF NOT EXISTS "wizmoni_conversations_contact" ON ${tables.conversations} ("bot_id", "contact_key")`,
    `CREATE TABLE IF NOT EXISTS ${tables.messages} (
  "id" text COLLATE "C" PRIMARY KEY,
  "conversation_id" text COLLATE "C" NOT NULL,
  "bot_id" text NOT NULL,
  "role" text NOT NULL,
  "author" text NOT NULL DEFAULT '',
  "text" text NOT NULL DEFAULT '',
  "external_id" text,
  "meta" jsonb,
  "created_at" timestamptz NOT NULL,
  "written_at" timestamptz NOT NULL
)`,
    `CREATE INDEX IF NOT EXISTS "wizmoni_messages_order" ON ${tables.messages} ("conversation_id", "created_at", "id")`,
    `CREATE INDEX IF NOT EXISTS "wizmoni_messages_age" ON ${tables.messages} ("bot_id", "created_at")`,
  ];
}

export function createSearch(schema: string): string[] {
  return ['CREATE EXTENSION IF NOT EXISTS pg_trgm', `CREATE INDEX IF NOT EXISTS "wizmoni_messages_search" ON ${tablesIn(schema).messages} USING gin ("text" gin_trgm_ops)`];
}

const time = (value: string) => `to_timestamp(${value}::double precision / 1000.0)`;
const millis = (column: string) => `round(extract(epoch FROM ${column}) * 1000)::double precision`;

function changed(columns: readonly string[]): string {
  return columns.map((column) => `"${column}" = excluded."${column}"`).join(', ');
}

export function writeConversations(schema: string, rows: readonly StoredConversation[], at: number): Statement {
  const values = rows.map((row) => ({ id: row.id, bot_id: row.botId, bot: row.bot, channel: row.channel, external_key: row.externalKey, title: row.title, contact_name: row.contactName, contact_key: row.contactKey, status: row.status, message_count: row.messageCount, meta: row.meta, created_at: row.createdAt, last_message_at: row.lastMessageAt }));
  return {
    text: `INSERT INTO ${tablesIn(schema).conversations} AS known ("id", "bot_id", "bot", "channel", "external_key", "title", "contact_name", "contact_key", "status", "message_count", "meta", "created_at", "last_message_at", "written_at")
SELECT "id", "bot_id", "bot", "channel", "external_key", "title", "contact_name", "contact_key", "status", "message_count", "meta", ${time('"created_at"')}, ${time('"last_message_at"')}, ${time('$2')}
FROM jsonb_to_recordset($1::jsonb) AS row("id" text, "bot_id" text, "bot" text, "channel" text, "external_key" text, "title" text, "contact_name" text, "contact_key" text, "status" text, "message_count" integer, "meta" jsonb, "created_at" double precision, "last_message_at" double precision)
ON CONFLICT ("id") DO UPDATE SET ${changed(['bot', 'external_key', 'title', 'contact_name', 'contact_key', 'status', 'message_count', 'meta', 'last_message_at', 'written_at'])}
WHERE known."written_at" <= excluded."written_at"`,
    values: [JSON.stringify(values), at],
  };
}

export function writeMessages(schema: string, rows: readonly StoredMessage[], at: number): Statement {
  const values = rows.map((row) => ({ id: row.id, conversation_id: row.conversationId, bot_id: row.botId, role: row.role, author: row.author, text: row.text, external_id: row.externalId, meta: row.meta, created_at: row.createdAt }));
  return {
    text: `INSERT INTO ${tablesIn(schema).messages} AS known ("id", "conversation_id", "bot_id", "role", "author", "text", "external_id", "meta", "created_at", "written_at")
SELECT "id", "conversation_id", "bot_id", "role", "author", "text", "external_id", "meta", ${time('"created_at"')}, ${time('$2')}
FROM jsonb_to_recordset($1::jsonb) AS row("id" text, "conversation_id" text, "bot_id" text, "role" text, "author" text, "text" text, "external_id" text, "meta" jsonb, "created_at" double precision)
ON CONFLICT ("id") DO UPDATE SET ${changed(['text', 'external_id', 'meta', 'written_at'])}
WHERE known."written_at" <= excluded."written_at"`,
    values: [JSON.stringify(values), at],
  };
}

export function writes(schema: string, { conversations, messages, at }: StoreWrite): Statement[] {
  return [...(conversations.length ? [writeConversations(schema, conversations, at)] : []), ...(messages.length ? [writeMessages(schema, messages, at)] : [])];
}

class Conditions {
  readonly values: unknown[] = [];
  private readonly parts: string[] = [];

  value(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  add(part: string): void {
    this.parts.push(part);
  }

  get text(): string {
    return this.parts.join(' AND ');
  }
}

export function likeText(query: string): string {
  return `%${query.replace(/[\\%_]/g, '\\$&')}%`;
}

const MESSAGE = `"id", "conversation_id", "bot_id", "role", "author", "text", "external_id", "meta", ${millis('"created_at"')} AS "created_ms"`;

function talksWhere(where: Conditions, botId: string, search: TalkSearch, after: Mark | null, down: Mark | null): void {
  where.add(`c."bot_id" = ${where.value(botId)}`);
  if (after) where.add(`(c."last_message_at", c."id") < (${time(where.value(after.at))}, ${where.value(after.id)})`);
  if (down) where.add(`(c."last_message_at", c."id") >= (${time(where.value(down.at))}, ${where.value(down.id)})`);
  if (search.channel) where.add(`c."channel" = ${where.value(search.channel)}`);
  if (search.contacts?.length) where.add(`c."contact_key" = ANY(${where.value([...search.contacts])}::text[])`);
  if (search.from) where.add(`c."last_message_at" >= ${time(where.value(search.from))}`);
  if (search.to) where.add(`c."created_at" < ${time(where.value(search.to))}`);
}

const marked = `c."id", ${millis('c."last_message_at"')} AS "last_ms"`;
const latest = 'c."last_message_at" DESC, c."id" DESC';

export function edgeOf(schema: string, botId: string, search: TalkSearch, after: Mark | null, count: number): Statement {
  const where = new Conditions();
  talksWhere(where, botId, search, after, null);
  return { text: `SELECT ${marked} FROM ${tablesIn(schema).conversations} c WHERE ${where.text} ORDER BY ${latest} LIMIT 1 OFFSET ${where.value(count - 1)}`, values: where.values };
}

export function searchConversations(schema: string, botId: string, search: TalkSearch, after: Mark | null, take: number, down: Mark | null = null): Statement {
  const tables = tablesIn(schema);
  const where = new Conditions();
  talksWhere(where, botId, search, after, down);
  const holds = `m."text" ILIKE ${where.value(likeText(search.query))}`;
  where.add(down ? `EXISTS (SELECT 1 FROM ${tables.messages} m WHERE m."conversation_id" = c."id" AND ${holds} OFFSET 0)` : `c."id" IN (SELECT m."conversation_id" FROM ${tables.messages} m WHERE m."bot_id" = ${where.value(botId)} AND ${holds})`);
  return { text: `SELECT ${marked} FROM ${tables.conversations} c WHERE ${where.text} ORDER BY ${latest} LIMIT ${where.value(take)}`, values: where.values };
}

export function selectMessages(schema: string, botId: string, conversationId: string, page: MessagePage): Statement {
  const where = new Conditions();
  const down = page.order === 'desc';
  where.add(`"conversation_id" = ${where.value(conversationId)}`);
  where.add(`"bot_id" = ${where.value(botId)}`);
  if (page.after) where.add(`("created_at", "id") ${down ? '<' : '>'} (${time(where.value(page.after.at))}, ${where.value(page.after.id)})`);
  if (page.before) where.add(`"created_at" < ${time(where.value(page.before))}`);
  if (page.roles?.length) where.add(`"role" = ANY(${where.value([...page.roles])}::text[])`);
  return { text: `SELECT ${MESSAGE} FROM ${tablesIn(schema).messages} WHERE ${where.text} ORDER BY "created_at" ${down ? 'DESC' : 'ASC'}, "id" ${down ? 'DESC' : 'ASC'} LIMIT ${where.value(page.take)}`, values: where.values };
}

export function knownMessages(schema: string, botId: string, conversations: readonly string[], ids: readonly string[]): Statement {
  return { text: `SELECT "id" FROM ${tablesIn(schema).messages} WHERE "id" = ANY($1::text[]) AND "conversation_id" = ANY($2::text[]) AND "bot_id" = $3`, values: [[...ids], [...conversations], botId] };
}

export function removals(schema: string, botId: string, removal: Removal): Statement[] {
  const { conversations, messages } = tablesIn(schema);
  if (removal.kind === 'conversations') {
    return [
      { text: `DELETE FROM ${messages} WHERE "conversation_id" = ANY($1::text[]) AND "bot_id" = $2`, values: [removal.ids, botId] },
      { text: `DELETE FROM ${conversations} WHERE "id" = ANY($1::text[]) AND "bot_id" = $2`, values: [removal.ids, botId] },
    ];
  }
  if (removal.kind === 'contacts') {
    return [
      { text: `DELETE FROM ${messages} WHERE "conversation_id" IN (SELECT "id" FROM ${conversations} WHERE "bot_id" = $1 AND "contact_key" = ANY($2::text[]) AND "created_at" < ${time('$3')})`, values: [botId, removal.ids, removal.before] },
      { text: `DELETE FROM ${conversations} WHERE "bot_id" = $1 AND "contact_key" = ANY($2::text[]) AND "created_at" < ${time('$3')}`, values: [botId, removal.ids, removal.before] },
    ];
  }
  if (removal.kind === 'older') {
    return [
      { text: `DELETE FROM ${messages} WHERE "bot_id" = $1 AND "created_at" < ${time('$2')}`, values: [botId, removal.before] },
      { text: `DELETE FROM ${conversations} WHERE "bot_id" = $1 AND "last_message_at" < ${time('$2')}`, values: [botId, removal.before] },
    ];
  }
  return [messages, conversations].map((table) => ({ text: `DELETE FROM ${table} WHERE "bot_id" = $1`, values: [botId] }));
}

export function columnsOf(schema: string): Statement {
  return { text: 'SELECT "table_name", "column_name" FROM information_schema.columns WHERE "table_schema" = $1 AND "table_name" = ANY($2::text[])', values: [schema, Object.values(STORE_TABLES)] };
}

export function sizeOf(schema: string, botId: string, limit: number): Statement {
  const tables = tablesIn(schema);
  const count = (table: string) => `(SELECT count(*) FROM (SELECT 1 FROM ${table} WHERE "bot_id" = $1 LIMIT $2) counted)::double precision`;
  return {
    text: `SELECT ${count(tables.conversations)} AS "conversations", ${count(tables.messages)} AS "messages", (SELECT ${millis('min("created_at")')} FROM ${tables.messages} WHERE "bot_id" = $1) AS "oldest_ms", (pg_total_relation_size('${tables.conversations.replace(/'/g, "''")}'::regclass) + pg_total_relation_size('${tables.messages.replace(/'/g, "''")}'::regclass))::double precision AS "bytes"`,
    values: [botId, limit],
  };
}

export function expectedOf(schema: string, botId: string, table: keyof typeof STORE_TABLES): Statement {
  return { text: `EXPLAIN (FORMAT JSON) SELECT 1 FROM ${tablesIn(schema)[table]} WHERE "bot_id" = $1`, values: [botId] };
}
