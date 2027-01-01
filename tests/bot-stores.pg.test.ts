import type { Bot, BotConversation, BotStore, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TalkWords } from '@/core/bots/export';
import { TALK_COLUMNS } from '@/core/bots/export';
import type { StoreForm } from '@/core/bots/stores/model';
import { storeFormSchema } from '@/core/bots/stores/model';
import { connect, makeBot } from './helpers/api';

const POSTGRES = process.env.WIZMONI_TEST_DATABASE_URL;
const CLICKHOUSE = process.env.WIZMONI_TEST_CLICKHOUSE_URL;
const DAY = 86_400_000;
const suffix = Math.random().toString(36).slice(2, 8);
const place = `talks_${suffix}`;

interface Server {
  name: string;
  isThere: boolean;
  form: () => StoreForm;
  run: (prisma: PrismaClient, statement: string) => Promise<unknown>;
  open: string;
  close: string;
}

const userOf = (url: URL) => ({ username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) });

const servers: Server[] = [
  {
    name: 'PostgreSQL',
    isThere: Boolean(POSTGRES),
    form: () => {
      const url = new URL(POSTGRES ?? '');
      const { username, password } = userOf(url);
      return { name: `PostgreSQL ${suffix}`, password, config: { kind: 'postgres', address: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1), username, schema: place, sslMode: 'disable' } };
    },
    run: (prisma, statement) => prisma.$executeRawUnsafe(statement),
    open: `CREATE SCHEMA ${place}`,
    close: `DROP SCHEMA IF EXISTS ${place} CASCADE`,
  },
  {
    name: 'ClickHouse',
    isThere: Boolean(POSTGRES && CLICKHOUSE),
    form: () => {
      const url = new URL(CLICKHOUSE ?? '');
      const { username, password } = userOf(url);
      return { name: `ClickHouse ${suffix}`, password, config: { kind: 'clickhouse', url: url.origin, database: place, username } };
    },
    run: async (_prisma, statement) => {
      const url = new URL(CLICKHOUSE ?? '');
      const { username, password } = userOf(url);
      const answer = await fetch(url.origin, { method: 'POST', body: statement, headers: { 'x-clickhouse-user': username, 'x-clickhouse-key': password } });
      if (!answer.ok) throw new Error(await answer.text());
    },
    open: `CREATE DATABASE ${place}`,
    close: `DROP DATABASE IF EXISTS ${place}`,
  },
];

const same = (value: string) => value;
const words: TalkWords = { columns: Object.fromEntries(TALK_COLUMNS.map((name) => [name, name])) as TalkWords['columns'], channel: same, status: same, role: same, time: (at) => new Date(at).toISOString() };

interface Line {
  role?: 'user' | 'bot';
  text: string;
  at: number;
  meta?: object;
}

for (const server of servers) {
  describe.skipIf(!server.isThere)(`conversations in a real ${server.name}`, { timeout: 120_000 }, () => {
    let prisma: PrismaClient;
    let store: BotStore;
    const bots: string[] = [];
    let first = '';

    beforeAll(async () => {
      prisma = await connect();
      await server.run(prisma, server.open);
      const { saveStore } = await import('@/services/bots/stores/repo');
      store = await saveStore(null, storeFormSchema.parse(server.form()), 'user-1');
    });

    afterAll(async () => {
      await prisma.bot.deleteMany({ where: { id: { in: bots } } });
      await prisma.botStore.deleteMany({ where: { name: { endsWith: suffix } } });
      await server.run(prisma, server.close);
    });

    async function newBot(name: string): Promise<Bot> {
      const { bot } = await makeBot(prisma, { name: `${name} ${server.name} ${suffix}`, web: {} });
      bots.push(bot.id);
      return bot;
    }

    async function talk(bot: Bot, key: string, lines: readonly Line[]): Promise<BotConversation> {
      const { openConversation, appendMessage } = await import('@/services/bots/conversations');
      const row = await openConversation({ botId: bot.id, channelId: null, provider: 'web', externalKey: key, title: lines[0].text, contactName: key, contactKey: key, userId: null, projectId: null, meta: null });
      for (const [index, line] of lines.entries()) await appendMessage(row.id, { role: line.role ?? 'user', author: key, text: line.text, externalId: `${key}-${index}`, meta: line.meta ?? null, at: new Date(line.at) });
      return prisma.botConversation.update({ where: { id: row.id }, data: { createdAt: new Date(lines[0].at) } });
    }

    async function settings(bot: Bot, change: Record<string, unknown>, storeId: string | null, leaving: 'bring' | 'delete' | 'leave' = 'bring') {
      const { saveBotStorage } = await import('@/services/bots/storage');
      const { botStorageSchema } = await import('@/core/bots/storage');
      await saveBotStorage(bot.id, botStorageSchema.parse({ storage: change, storeId, leaving }));
    }

    const sync = async (now = Date.now()) => (await import('@/services/bots/stores/sync')).syncStore(store.id, now);
    const reads = () => import('@/services/bots/conversation-reads');
    const fresh = (id: string) => prisma.botConversation.findUniqueOrThrow({ where: { id } });
    const here = async (id: string) => (await prisma.botMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } })).map((row) => row.text);

    async function there(bot: Bot, id: string) {
      const { storeDriver } = await import('@/services/bots/stores/repo');
      return storeDriver(store).open((session) => session.messages(bot.id, id, { after: null, before: null, order: 'asc', take: 100 }));
    }

    it('makes its tables, and finds them the next time', async () => {
      const { checkStore } = await import('@/services/bots/stores/repo');
      expect(store).toMatchObject({ status: 'ready', error: null });
      expect(store.version).toMatch(/^\d+\.\d+/);
      expect(await checkStore(store.id)).toBeNull();
    });

    it('keeps every word as it was written', async () => {
      const bot = await newBot('Words');
      const now = Date.now();
      const lines: Line[] = [
        { text: `It's "50%" off_now \\ back\\'slash`, at: now - 5_000, meta: { note: `it's \\ "quoted"`, list: [1, null, { deep: true }] } },
        { role: 'bot', text: 'Günaydın, İstanbul ışığı 🌙', at: now - 4_000 },
        { text: 'two\nlines\r\nand a\ttab', at: now - 3_000 },
        { text: "'); DROP TABLE wizmoni_messages; --", at: now - 2_000 },
      ];
      const row = await talk(bot, 'visitor:1', lines);
      first = row.id;
      await settings(bot, {}, store.id);
      expect(await sync()).toMatchObject({ written: 4, error: null, more: false });
      const kept = await there(bot, row.id);
      expect(kept.map(({ role, text, createdAt }) => ({ role, text, createdAt }))).toEqual(lines.map(({ role = 'user', text, at }) => ({ role, text, createdAt: at })));
      expect(kept[0]).toMatchObject({ conversationId: row.id, botId: bot.id, author: 'visitor:1', externalId: 'visitor:1-0', meta: lines[0].meta });
      expect((await fresh(row.id)).unstored).toBe(0);
    });

    it('has a changed message once, with its last words', async () => {
      const { appendMessage, changeMessage } = await import('@/services/bots/conversations');
      const bot = await newBot('Changes');
      const row = await talk(bot, 'visitor:2', [{ text: 'first', at: Date.now() - 5_000 }]);
      await settings(bot, {}, store.id);
      await sync();
      const added = await appendMessage(row.id, { role: 'bot', author: 'Wiz', text: 'second', at: new Date() });
      await sync();
      await changeMessage(added?.id ?? '', row.id, { text: 'second, changed', meta: { rating: 1 } });
      expect(await sync()).toMatchObject({ written: 1 });
      const kept = await there(bot, row.id);
      expect(kept.map((message) => message.text)).toEqual(['first', 'second, changed']);
      expect(kept[1].meta).toEqual({ rating: 1 });
    });

    it('takes over old messages, and shows, finds and exports them with the new ones', async () => {
      const { conversationMessages, listConversations, messageRows } = await reads();
      const { exportConversations } = await import('@/services/bots/conversation-export');
      const bot = await newBot('Moving');
      const now = Date.now();
      const lines: Line[] = [...Array.from({ length: 7 }, (_, index) => ({ role: index % 2 ? ('bot' as const) : ('user' as const), text: index ? `old ${index}` : 'The 100% zebra_invoice', at: now - 60 * DAY + index })), { text: 'new 1', at: now - 2_000 }, { role: 'bot', text: 'new 2', at: now - 1_000 }];
      const texts = lines.map((line) => line.text);
      const row = await talk(bot, 'visitor:3', lines);
      await prisma.botStore.update({ where: { id: store.id }, data: { tidiedAt: null } });
      await settings(bot, { localDays: 30 }, store.id);
      expect(await sync()).toMatchObject({ written: 9, moved: 7, error: null });
      expect(await here(row.id)).toEqual(['new 1', 'new 2']);
      expect((await there(bot, row.id)).map((message) => message.text)).toEqual(texts);

      const moved = await fresh(row.id);
      const newest = await conversationMessages(moved, { take: 4 });
      expect(newest.messages.map((message) => message.text)).toEqual(texts.slice(5));
      expect((await conversationMessages(moved, { before: newest.older, take: 4 })).messages.map((message) => message.text)).toEqual(texts.slice(1, 5));
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await messageRows(moved, { cursor, order: 'asc', take: 2 });
        seen.push(...page.rows.map((message) => message.text));
        cursor = page.next;
      } while (cursor);
      expect(seen).toEqual(texts);

      const found = async (query: string) => (await listConversations(bot.id, { query })).items.map((item) => item.id);
      expect(await found('ZEBRA_inv')).toEqual([row.id]);
      expect(await found('100% zebra')).toEqual([row.id]);
      expect(await found('100_ zebra')).toEqual([]);
      expect(await found('old%6')).toEqual([]);

      let file = '';
      for await (const part of exportConversations(bot.id, {}, [], 'jsonl', words)) file += part;
      const [exported] = file.trim().split('\n').map((line) => JSON.parse(line) as { messages: { text: string }[] });
      expect(exported.messages.map((message) => message.text)).toEqual(texts);
    });

    it('deletes there what is deleted here, and what is too old', async () => {
      const { deleteConversations, deletePerson, storageTick } = await import('@/services/bots/storage');
      const bot = await newBot('Deleting');
      const now = Date.now();
      await settings(bot, { localDays: 365 }, store.id);
      const one = await talk(bot, 'visitor:4', [{ text: 'one', at: now - 3_000 }]);
      const two = await talk(bot, `visitor:'5'`, [{ text: 'two', at: now - 2_000 }]);
      const long = await talk(bot, 'visitor:6', [{ text: 'first words', at: now - 100 * DAY }, { text: 'last words', at: now - DAY }]);
      await sync();
      expect(await Promise.all([one, two, long].map(async (row) => (await there(bot, row.id)).length))).toEqual([1, 1, 2]);
      await deleteConversations(bot.id, [one.id]);
      await deletePerson(bot.id, [`visitor:'5'`], { tickets: false });
      expect(await sync()).toMatchObject({ error: null, more: false });
      expect(await Promise.all([one, two, long].map(async (row) => (await there(bot, row.id)).length))).toEqual([0, 0, 2]);
      await settings(bot, { localDays: 365, days: 60 }, store.id);
      await storageTick(now);
      await sync(now + DAY);
      expect((await there(bot, long.id)).map((message) => message.text)).toEqual(['last words']);
    });

    it('says how much it holds and gives everything back', async () => {
      const { storedSize } = await import('@/services/bots/stores/read');
      const { deleteStore } = await import('@/services/bots/stores/repo');
      const bot = await newBot('Leaving');
      const now = Date.now();
      const lines: Line[] = [{ text: 'long ago', at: now - 90 * DAY, meta: { page: '/lamps' } }, { text: 'today', at: now - 1_000 }];
      const row = await talk(bot, 'visitor:7', lines);
      await prisma.botStore.update({ where: { id: store.id }, data: { tidiedAt: null } });
      await settings(bot, { localDays: 30 }, store.id);
      await sync();
      expect(await here(row.id)).toEqual(['today']);
      const size = await storedSize(store, bot.id);
      expect(size).toMatchObject({ conversations: 1, messages: 2, oldest: lines[0].at });
      expect(size.bytes).toBeGreaterThan(0);

      for (const id of bots) await settings({ id } as Bot, {}, null, id === bot.id ? 'delete' : 'leave');
      expect(await sync()).toMatchObject({ returned: 1, error: null, more: false });
      expect(await here(row.id)).toEqual(['long ago', 'today']);
      expect((await prisma.botMessage.findFirstOrThrow({ where: { conversationId: row.id, text: 'long ago' } })).meta).toEqual({ page: '/lamps' });
      await sync();
      expect(await there(bot, row.id)).toEqual([]);
      expect((await there({ id: bots[0] } as Bot, first)).length).toBe(4);
      expect(await deleteStore(store.id)).toBeNull();
    });
  });
}

describe.skipIf(!POSTGRES)('a search in wizmoni itself', { timeout: 60_000 }, () => {
  it('finds names and words in order over many pages, near and far', async () => {
    const prisma: PrismaClient = await connect();
    const { listConversations } = await import('@/services/bots/conversation-reads');
    const { bot } = await makeBot(prisma, { name: `Search ${suffix}`, web: {} });
    const at = Date.now() - DAY;
    const ids = Array.from({ length: 4_500 }, (_, index) => `${suffix}-${String(index).padStart(5, '0')}`);
    await prisma.botConversation.createMany({ data: ids.map((id, index) => ({ id, botId: bot.id, provider: 'web', externalKey: id, title: index === 4_400 ? 'Parcel lost' : 'Hello', contactKey: id, messageCount: 1, lastMessageAt: new Date(at - index * 1_000) })) });
    await prisma.botMessage.createMany({ data: ids.map((id, index) => ({ conversationId: id, role: 'user', author: id, text: index % 700 === 0 ? 'Where is my PARCEL?' : 'Good morning', createdAt: new Date(at - index * 1_000) })) });
    const wanted = [...ids.filter((_, index) => index % 700 === 0), ids[4_400]].sort();
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listConversations(bot.id, { query: 'parcel', take: 3, cursor });
      expect(page.cut).toBe(false);
      found.push(...page.items.map((item) => item.id));
      cursor = page.next;
    } while (cursor);
    expect(found).toEqual(wanted);
    expect((await listConversations(bot.id, { query: 'nowhere' })).items).toEqual([]);
    expect((await listConversations(bot.id, { query: 'parcel', from: at - 100_000 })).items.map((item) => item.id)).toEqual([ids[0]]);
  });
});
