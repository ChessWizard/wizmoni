import { z } from 'zod';
import { POSTGRES_SSL_MODES } from '../../resources/kinds';

export const STORE_KINDS = ['postgres', 'clickhouse'] as const;
export type StoreKind = (typeof STORE_KINDS)[number];

export const STORE_STATES = ['new', 'ready', 'error'] as const;
export type StoreState = (typeof STORE_STATES)[number];

export const STORE_NAME_MAX = 60;
export const STORE_TABLES = { conversations: 'wizmoni_conversations', messages: 'wizmoni_messages' } as const;

const SCHEMA_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/;
const certificate = z.string().trim().max(40_000, 'bots.stores.error.ca').default('');

export const postgresStoreSchema = z.object({
  kind: z.literal('postgres'),
  address: z.string().trim().min(1, 'bots.stores.error.address').max(255, 'bots.stores.error.address').regex(/^[^\s/]+$/, 'bots.stores.error.address'),
  port: z.number({ error: 'bots.stores.error.port' }).int('bots.stores.error.port').min(1, 'bots.stores.error.port').max(65_535, 'bots.stores.error.port').default(5432),
  database: z.string().trim().min(1, 'bots.stores.error.database').max(63, 'bots.stores.error.database'),
  username: z.string().trim().min(1, 'bots.stores.error.username').max(63, 'bots.stores.error.username'),
  schema: z.string().trim().regex(SCHEMA_NAME, 'bots.stores.error.schema').default('public'),
  sslMode: z.enum(POSTGRES_SSL_MODES).default('require'),
  ca: certificate,
});

function isServerAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export const clickhouseStoreSchema = z.object({
  kind: z.literal('clickhouse'),
  url: z.string().trim().max(500, 'bots.stores.error.url').refine(isServerAddress, 'bots.stores.error.url'),
  database: z.string().trim().regex(SCHEMA_NAME, 'bots.stores.error.database').default('default'),
  username: z.string().trim().min(1, 'bots.stores.error.username').max(100, 'bots.stores.error.username').default('default'),
  ca: certificate,
});

export const storeConfigSchema = z.discriminatedUnion('kind', [postgresStoreSchema, clickhouseStoreSchema]);
export type StoreConfig = z.infer<typeof storeConfigSchema>;
export type PostgresStoreConfig = z.infer<typeof postgresStoreSchema>;
export type ClickHouseStoreConfig = z.infer<typeof clickhouseStoreSchema>;

export const storeFormSchema = z.object({
  name: z.string().trim().min(1, 'bots.stores.error.name').max(STORE_NAME_MAX, 'bots.stores.error.name'),
  config: storeConfigSchema,
  password: z.string().max(1000, 'bots.stores.error.password').nullable().default(null),
});
export type StoreForm = z.input<typeof storeFormSchema>;

export function storePlace(config: StoreConfig): string {
  if (config.kind === 'postgres') return `${config.address}:${config.port}/${config.database}${config.schema === 'public' ? '' : `.${config.schema}`}`;
  return `${config.url.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/${config.database}`;
}

export type Meta = Record<string, unknown>;

export const CONVERSATION_COLUMNS = ['id', 'bot_id', 'bot', 'channel', 'external_key', 'title', 'contact_name', 'contact_key', 'status', 'message_count', 'meta', 'created_at', 'last_message_at', 'written_at'] as const;
export const MESSAGE_COLUMNS = ['id', 'conversation_id', 'bot_id', 'role', 'author', 'text', 'external_id', 'meta', 'created_at', 'written_at'] as const;

export interface StoredConversation {
  id: string;
  botId: string;
  bot: string;
  channel: string;
  externalKey: string;
  title: string;
  contactName: string;
  contactKey: string;
  status: string;
  messageCount: number;
  meta: Meta | null;
  createdAt: number;
  lastMessageAt: number;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  botId: string;
  role: string;
  author: string;
  text: string;
  externalId: string | null;
  meta: Meta | null;
  createdAt: number;
}

export interface Mark {
  at: number;
  id: string;
}

export interface TalkSearch {
  query: string;
  channel?: string | null;
  contacts?: readonly string[] | null;
  from?: number | null;
  to?: number | null;
}

export interface MessagePage {
  after: Mark | null;
  before: number | null;
  order: 'asc' | 'desc';
  take: number;
  roles?: readonly string[] | null;
}

export interface StoreSize {
  conversations: number;
  messages: number;
  bytes: number | null;
  oldest: number | null;
  about: boolean;
}

export interface StoreWrite {
  conversations: StoredConversation[];
  messages: StoredMessage[];
  at: number;
}

export const REMOVALS = ['conversations', 'contacts', 'older', 'bot'] as const;
export type RemovalKind = (typeof REMOVALS)[number];
const ids = z.array(z.string().min(1).max(500)).min(1).max(1000);
export const removalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('conversations'), ids }),
  z.object({ kind: z.literal('contacts'), ids, before: z.number().int().positive() }),
  z.object({ kind: z.literal('older'), before: z.number().int().positive() }),
  z.object({ kind: z.literal('bot') }),
]);
export type Removal = z.infer<typeof removalSchema>;

export interface FoundColumns {
  conversations: readonly string[];
  messages: readonly string[];
}

export function missingColumns(found: FoundColumns): string[] {
  const missing = (table: string, wanted: readonly string[], present: readonly string[]) => (present.length ? wanted.filter((name) => !present.includes(name)).map((name) => `${table}.${name}`) : [table]);
  return [...missing(STORE_TABLES.conversations, CONVERSATION_COLUMNS, found.conversations), ...missing(STORE_TABLES.messages, MESSAGE_COLUMNS, found.messages)];
}

export function markText(mark: Mark): string {
  return `${mark.at.toString(36)}.${mark.id}`;
}

export function readMark(text: string | null | undefined): Mark | null {
  const found = /^([0-9a-z]{1,11})\.([A-Za-z0-9_-]{1,120})$/.exec(text ?? '');
  const at = found ? Number.parseInt(found[1], 36) : Number.NaN;
  return found && Number.isSafeInteger(at) ? { at, id: found[2] } : null;
}

export const byMark = (left: Mark, right: Mark) => left.at - right.at || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

export function mergedPage<T>(lists: readonly (readonly T[])[], markOf: (item: T) => Mark, order: 'asc' | 'desc', take: number): { rows: T[]; next: string | null } {
  const known = new Map<string, { mark: Mark; item: T }>();
  for (const list of lists) {
    for (const item of list) {
      const mark = markOf(item);
      if (!known.has(mark.id)) known.set(mark.id, { mark, item });
    }
  }
  const all = [...known.values()].sort((left, right) => (order === 'asc' ? byMark(left.mark, right.mark) : byMark(right.mark, left.mark)));
  const page = all.slice(0, take);
  const last = page.at(-1);
  return { rows: page.map((entry) => entry.item), next: all.length > take && last ? markText(last.mark) : null };
}

const CHARACTERS_PER_WRITE = 6_000_000;
const ROWS_PER_WRITE: Record<StoreKind, number> = { postgres: 1_000, clickhouse: 20_000 };

const weight = (words: number, meta: Meta | null) => words + (meta ? JSON.stringify(meta).length : 0) + 300;

export function writesOf({ conversations, messages, at }: StoreWrite, kind: StoreKind = 'postgres'): StoreWrite[] {
  const parts: StoreWrite[] = [];
  let part: StoreWrite = { conversations: [], messages: [], at };
  let size = 0;
  const partFor = (characters: number) => {
    const rows = part.conversations.length + part.messages.length;
    if (rows && (rows >= ROWS_PER_WRITE[kind] || size + characters > CHARACTERS_PER_WRITE)) {
      parts.push(part);
      part = { conversations: [], messages: [], at };
      size = 0;
    }
    size += characters;
    return part;
  };
  for (const row of conversations) partFor(weight(row.title.length, row.meta)).conversations.push(row);
  for (const row of messages) partFor(weight(row.text.length, row.meta)).messages.push(row);
  return part.conversations.length || part.messages.length ? [...parts, part] : parts;
}
