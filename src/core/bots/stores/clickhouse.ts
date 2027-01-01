import type { Mark, MessagePage, Removal, StoreWrite, StoredConversation, StoredMessage, TalkSearch } from './model';
import { STORE_TABLES } from './model';

const quoted = (name: string) => `\`${name.replace(/[`\\]/g, '')}\``;

export function literal(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\0/g, '')}'`;
}

const listed = (values: readonly string[]) => `(${values.map(literal).join(', ')})`;
const time = (at: number) => `fromUnixTimestamp64Milli(toInt64(${Math.trunc(at)}), 'UTC')`;
const stamp = (at: number) => new Date(at).toISOString().replace('T', ' ').replace('Z', '');

export function tablesIn(database: string): { conversations: string; messages: string } {
  return { conversations: `${quoted(database)}.${quoted(STORE_TABLES.conversations)}`, messages: `${quoted(database)}.${quoted(STORE_TABLES.messages)}` };
}

const OLD_INDEX = 'lowerUTF8(`text`) TYPE ngrambf_v1(3, 32768, 2, 0) GRANULARITY 4';
const TEXT_INDEX = '`text` TYPE text(tokenizer = ngrams(3), preprocessor = lowerUTF8(`text`))';
const SEARCH_INDEX = 'wizmoni_messages_search';

export function hasTextIndex(version: string): boolean {
  const [year = 0, month = 0] = version.split('.').map(Number);
  return year > 26 || (year === 26 && month >= 2);
}

export function createTables(database: string, version = ''): string[] {
  const tables = tablesIn(database);
  return [
    `CREATE TABLE IF NOT EXISTS ${tables.conversations} (
  \`id\` String,
  \`bot_id\` LowCardinality(String),
  \`bot\` LowCardinality(String),
  \`channel\` LowCardinality(String),
  \`external_key\` String,
  \`title\` String,
  \`contact_name\` String,
  \`contact_key\` String,
  \`status\` LowCardinality(String),
  \`message_count\` UInt32,
  \`meta\` String CODEC(ZSTD(3)),
  \`created_at\` DateTime64(3, 'UTC'),
  \`last_message_at\` DateTime64(3, 'UTC'),
  \`written_at\` DateTime64(3, 'UTC')
) ENGINE = ReplacingMergeTree(\`written_at\`)
PARTITION BY toYYYYMM(\`created_at\`)
ORDER BY (\`bot_id\`, \`id\`)`,
    `CREATE TABLE IF NOT EXISTS ${tables.messages} (
  \`id\` String,
  \`conversation_id\` String,
  \`bot_id\` LowCardinality(String),
  \`role\` LowCardinality(String),
  \`author\` String,
  \`text\` String CODEC(ZSTD(3)),
  \`external_id\` String,
  \`meta\` String CODEC(ZSTD(3)),
  \`created_at\` DateTime64(3, 'UTC'),
  \`written_at\` DateTime64(3, 'UTC'),
  INDEX \`${SEARCH_INDEX}\` ${hasTextIndex(version) ? TEXT_INDEX : OLD_INDEX}
) ENGINE = ReplacingMergeTree(\`written_at\`)
PARTITION BY toYYYYMM(\`created_at\`)
ORDER BY (\`bot_id\`, \`conversation_id\`, \`created_at\`, \`id\`)`,
  ];
}

function insert(table: string, rows: readonly Record<string, unknown>[]): string {
  return `INSERT INTO ${table} FORMAT JSONEachRow\n${rows.map((row) => JSON.stringify(row)).join('\n')}`;
}

const conversationRow = (row: StoredConversation, at: number) => ({
  id: row.id,
  bot_id: row.botId,
  bot: row.bot,
  channel: row.channel,
  external_key: row.externalKey,
  title: row.title,
  contact_name: row.contactName,
  contact_key: row.contactKey,
  status: row.status,
  message_count: row.messageCount,
  meta: row.meta ? JSON.stringify(row.meta) : '',
  created_at: stamp(row.createdAt),
  last_message_at: stamp(row.lastMessageAt),
  written_at: stamp(at),
});

const messageRow = (row: StoredMessage, at: number) => ({
  id: row.id,
  conversation_id: row.conversationId,
  bot_id: row.botId,
  role: row.role,
  author: row.author,
  text: row.text,
  external_id: row.externalId ?? '',
  meta: row.meta ? JSON.stringify(row.meta) : '',
  created_at: stamp(row.createdAt),
  written_at: stamp(at),
});

export function writes(database: string, { conversations, messages, at }: StoreWrite): string[] {
  const tables = tablesIn(database);
  return [...(conversations.length ? [insert(tables.conversations, conversations.map((row) => conversationRow(row, at)))] : []), ...(messages.length ? [insert(tables.messages, messages.map((row) => messageRow(row, at)))] : [])];
}

export function likeText(query: string): string {
  return `%${query.replace(/[\\%_]/g, '\\$&')}%`;
}

const MESSAGE = '`id`, `conversation_id`, `bot_id`, `role`, `author`, `text`, `external_id`, `meta`, toUnixTimestamp64Milli(`created_at`) AS `created_ms`';

const latest = '`last_message_at` DESC, `id` DESC';

function talksWhere(botId: string, search: TalkSearch, after: Mark | null, down: Mark | null): string[] {
  return [
    `\`bot_id\` = ${literal(botId)}`,
    ...(after ? [`(\`last_message_at\`, \`id\`) < (${time(after.at)}, ${literal(after.id)})`] : []),
    ...(down ? [`(\`last_message_at\`, \`id\`) >= (${time(down.at)}, ${literal(down.id)})`] : []),
    ...(search.channel ? [`\`channel\` = ${literal(search.channel)}`] : []),
    ...(search.contacts?.length ? [`\`contact_key\` IN ${listed(search.contacts)}`] : []),
    ...(search.from ? [`\`last_message_at\` >= ${time(search.from)}`] : []),
    ...(search.to ? [`\`created_at\` < ${time(search.to)}`] : []),
  ];
}

export function searchIndexOf(database: string): string {
  return `SELECT \`type\` FROM system.data_skipping_indices WHERE \`database\` = ${literal(database)} AND \`table\` = ${literal(STORE_TABLES.messages)} AND \`name\` = ${literal(SEARCH_INDEX)}`;
}

export function edgeOf(database: string, botId: string, search: TalkSearch, after: Mark | null, count: number): string {
  return `SELECT \`id\`, toUnixTimestamp64Milli(\`last_message_at\`) AS \`last_ms\` FROM ${tablesIn(database).conversations} FINAL WHERE ${talksWhere(botId, search, after, null).join(' AND ')} ORDER BY ${latest} LIMIT 1 OFFSET ${count - 1}`;
}

export interface SearchRange {
  after: Mark | null;
  down: Mark | null;
  take: number;
  textIndex: boolean;
}

export function searchConversations(database: string, botId: string, search: TalkSearch, { after, down, take, textIndex }: SearchRange): string {
  const tables = tablesIn(database);
  const bot = `\`bot_id\` = ${literal(botId)}`;
  const talks = talksWhere(botId, search, after, down).join(' AND ');
  const holds = [...(textIndex && [...search.query].length >= 3 ? [`hasAllTokens(\`text\`, tokens(lowerUTF8(${literal(search.query)}), 'ngrams', 3))`] : []), `lowerUTF8(\`text\`) LIKE lowerUTF8(${literal(likeText(search.query))})`].join(' AND ');
  const within = down ? ` AND \`conversation_id\` IN (SELECT \`id\` FROM ${tables.conversations} WHERE ${talks})` : '';
  const hits = `SELECT \`conversation_id\` FROM ${tables.messages} WHERE ${bot}${within} AND ${holds}`;
  return `SELECT \`id\`, toUnixTimestamp64Milli(\`last_message_at\`) AS \`last_ms\` FROM ${tables.conversations} FINAL WHERE ${talks} AND \`id\` IN (SELECT \`conversation_id\` FROM ${tables.messages} FINAL WHERE ${bot} AND \`conversation_id\` IN (${hits}) AND ${holds}) ORDER BY ${latest} LIMIT ${take}`;
}

export function selectMessages(database: string, botId: string, conversationId: string, page: MessagePage): string {
  const down = page.order === 'desc';
  const where = [
    `\`bot_id\` = ${literal(botId)}`,
    `\`conversation_id\` = ${literal(conversationId)}`,
    ...(page.after ? [`(\`created_at\`, \`id\`) ${down ? '<' : '>'} (${time(page.after.at)}, ${literal(page.after.id)})`] : []),
    ...(page.before ? [`\`created_at\` < ${time(page.before)}`] : []),
    ...(page.roles?.length ? [`\`role\` IN ${listed(page.roles)}`] : []),
  ];
  return `SELECT ${MESSAGE} FROM ${tablesIn(database).messages} FINAL WHERE ${where.join(' AND ')} ORDER BY \`created_at\` ${down ? 'DESC' : 'ASC'}, \`id\` ${down ? 'DESC' : 'ASC'} LIMIT ${page.take}`;
}

export function knownMessages(database: string, botId: string, conversations: readonly string[], ids: readonly string[]): string {
  return `SELECT DISTINCT \`id\` FROM ${tablesIn(database).messages} WHERE \`bot_id\` = ${literal(botId)} AND \`conversation_id\` IN ${listed(conversations)} AND \`id\` IN ${listed(ids)}`;
}

export function removals(database: string, botId: string, removal: Removal): string[] {
  const { conversations, messages } = tablesIn(database);
  const bot = `\`bot_id\` = ${literal(botId)}`;
  if (removal.kind === 'conversations') return [`DELETE FROM ${messages} WHERE ${bot} AND \`conversation_id\` IN ${listed(removal.ids)}`, `DELETE FROM ${conversations} WHERE ${bot} AND \`id\` IN ${listed(removal.ids)}`];
  if (removal.kind === 'contacts') {
    const theirs = `${bot} AND \`contact_key\` IN ${listed(removal.ids)} AND \`created_at\` < ${time(removal.before)}`;
    return [`DELETE FROM ${messages} WHERE ${bot} AND \`conversation_id\` IN (SELECT \`id\` FROM ${conversations} WHERE ${theirs})`, `DELETE FROM ${conversations} WHERE ${theirs}`];
  }
  if (removal.kind === 'older') return [`DELETE FROM ${messages} WHERE ${bot} AND \`created_at\` < ${time(removal.before)}`, `DELETE FROM ${conversations} WHERE ${bot} AND \`last_message_at\` < ${time(removal.before)}`];
  return [`DELETE FROM ${messages} WHERE ${bot}`, `DELETE FROM ${conversations} WHERE ${bot}`];
}

export function columnsOf(database: string): string {
  return `SELECT \`table\`, \`name\` FROM system.columns WHERE \`database\` = ${literal(database)} AND \`table\` IN ${listed(Object.values(STORE_TABLES))}`;
}

const oldestMs = 'if(count() = 0, NULL, toUnixTimestamp64Milli(min(`created_at`))) AS `oldest_ms`';

export function sizeOf(database: string, botId: string, exact: boolean): string {
  const tables = tablesIn(database);
  const bot = `\`bot_id\` = ${literal(botId)}`;
  const final = exact ? ' FINAL' : '';
  return `SELECT (SELECT count() FROM ${tables.conversations}${final} WHERE ${bot}) AS \`conversations\`, count() AS \`messages\`, ${oldestMs} FROM ${tables.messages}${final} WHERE ${bot}`;
}

export function bytesOf(database: string): string {
  return `SELECT sum(\`bytes_on_disk\`) AS \`bytes\` FROM system.parts WHERE \`active\` AND \`database\` = ${literal(database)} AND \`table\` IN ${listed(Object.values(STORE_TABLES))}`;
}
