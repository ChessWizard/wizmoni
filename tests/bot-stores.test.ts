import type { Bot, BotConversation, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreForm } from '@/core/bots/stores/model';
import { storeFormSchema } from '@/core/bots/stores/model';
import { connect, makeBot, stopTheNetwork } from './helpers/api';
import { MemoryStore } from './helpers/memory-store';

const fake = vi.hoisted(() => ({ stores: new Map<string, unknown>() }));

vi.mock('@/services/bots/stores/postgres', () => ({ postgresStore: (config: { address: string }) => fake.stores.get(config.address) }));

const DAY = 86_400_000;
const suffix = Math.random().toString(36).slice(2, 8);

describe('conversations in another database', () => {
  let prisma: PrismaClient;
  let count = 0;
  let restore: () => void;
  let first: MemoryStore;
  let second: MemoryStore;

  beforeAll(async () => {
    prisma = await connect();
    const outside = stopTheNetwork();
    restore = () => outside.clear();
  });

  afterAll(() => restore());

  beforeEach(() => {
    fake.stores.clear();
    first = new MemoryStore();
    second = new MemoryStore();
    fake.stores.set('one.acme.test', first);
    fake.stores.set('two.acme.test', second);
  });

  const form = (address: string, name = `${address} ${suffix} ${(count += 1)}`): StoreForm => ({ name, config: { kind: 'postgres', address, database: 'talks', username: 'wizmoni' }, password: 'store-password' });

  async function addStore(address: string) {
    const { saveStore } = await import('@/services/bots/stores/repo');
    return saveStore(null, storeFormSchema.parse(form(address)), 'user-1');
  }

  async function newBot(name: string): Promise<Bot> {
    return (await makeBot(prisma, { name: `${name} ${suffix} ${(count += 1)}`, web: {} })).bot;
  }

  async function talk(bot: Bot, key: string, lines: readonly { role?: 'user' | 'bot'; text: string; at: number }[], meta: object | null = null): Promise<BotConversation> {
    const { openConversation, appendMessage } = await import('@/services/bots/conversations');
    const row = await openConversation({ botId: bot.id, channelId: null, provider: 'web', externalKey: key, title: lines[0].text, contactName: key, contactKey: key, userId: null, projectId: null, meta });
    for (const [index, line] of lines.entries()) await appendMessage(row.id, { role: line.role ?? 'user', author: key, text: line.text, externalId: `${key}-${index}`, at: new Date(line.at) });
    await prisma.botConversation.update({ where: { id: row.id }, data: { createdAt: new Date(lines[0].at) } });
    return prisma.botConversation.findUniqueOrThrow({ where: { id: row.id } });
  }

  async function settings(bot: Bot, change: Record<string, unknown>, storeId: string | null, leaving: 'bring' | 'delete' | 'leave' = 'bring') {
    const { saveBotStorage } = await import('@/services/bots/storage');
    const { botStorageSchema } = await import('@/core/bots/storage');
    await saveBotStorage(bot.id, botStorageSchema.parse({ storage: change, storeId, leaving }));
  }

  const sync = async (id: string, now = Date.now()) => (await import('@/services/bots/stores/sync')).syncStore(id, now);
  const reads = () => import('@/services/bots/conversation-reads');
  const fresh = (id: string) => prisma.botConversation.findUniqueOrThrow({ where: { id } });

  it('tests a database before it keeps it and never gives the password back', async () => {
    const { saveStore, listStores } = await import('@/services/bots/stores/repo');
    second.mayCreate = false;
    await expect(saveStore(null, storeFormSchema.parse(form('two.acme.test')), 'user-1')).rejects.toThrow('permission denied');
    const row = await addStore('one.acme.test');
    expect(row).toMatchObject({ status: 'ready', version: 'Memory 1.0', search: true, kind: 'postgres' });
    expect(first.created).toBe(true);
    expect(row.secret).not.toContain('store-password');
    const [shown] = (await listStores()).filter((item) => item.id === row.id);
    expect(shown).toMatchObject({ hasPassword: true, place: 'one.acme.test:5432/talks', bots: [], waiting: 0 });
    expect(JSON.stringify(shown)).not.toContain('store-password');
    await expect(saveStore(null, storeFormSchema.parse({ ...form('one.acme.test'), name: row.name }), 'user-1')).rejects.toThrow('bots.stores.error.twin');
  });

  it('copies what is there, then every new and changed message', async () => {
    const { appendMessage, changeMessage, setConversationStatus } = await import('@/services/bots/conversations');
    const store = await addStore('one.acme.test');
    const bot = await newBot('Copy');
    const now = Date.now();
    const row = await talk(bot, 'visitor:1', [{ text: 'Where is my order?', at: now - 5_000 }, { role: 'bot', text: 'On its way.', at: now - 4_000 }]);
    expect(await sync(store.id)).toBeNull();
    await settings(bot, {}, store.id);
    expect(await sync(store.id)).toMatchObject({ written: 2, error: null });
    expect(first.texts(row.id)).toEqual(['Where is my order?', 'On its way.']);
    expect(first.conversations.get(row.id)).toMatchObject({ botId: bot.id, status: 'open', messageCount: 2, contactKey: 'visitor:1' });
    const writes = first.writes;
    await sync(store.id);
    expect(first.writes).toBe(writes);

    const added = await appendMessage(row.id, { role: 'user', author: 'visitor:1', text: 'Thank you', at: new Date(now) });
    await changeMessage(added?.id ?? '', row.id, { text: 'Thank you!', meta: { edited: true } });
    await setConversationStatus(row.id, 'closed');
    expect(await sync(store.id)).toMatchObject({ written: 3 });
    expect(first.texts(row.id)).toEqual(['Where is my order?', 'On its way.', 'Thank you!']);
    await appendMessage(row.id, { role: 'bot', author: '', text: 'You are welcome', at: new Date(now + 1) });
    expect(await sync(store.id)).toMatchObject({ written: 1 });
    expect(first.conversations.get(row.id)).toMatchObject({ status: 'closed', messageCount: 4 });
    expect((await fresh(row.id)).unstored).toBe(0);
  });

  it('writes everything a bot has in rounds, while other bots and deletions do not wait for it', async () => {
    const { syncStore } = await import('@/services/bots/stores/sync');
    const { deleteConversations } = await import('@/services/bots/storage');
    const store = await addStore('one.acme.test');
    const [large, small] = [await newBot('Large'), await newBot('Small')];
    const now = Date.now();
    await settings(small, {}, store.id);
    const old = await talk(small, 'visitor:old', [{ text: 'Forget me', at: now - 9_000 }]);
    await sync(store.id);
    const rows = [];
    for (let index = 0; index < 5; index += 1) rows.push(await talk(large, `visitor:${index}`, [{ text: `Question ${index}`, at: now - 5_000 }, { role: 'bot', text: `Answer ${index}`, at: now - 4_000 }]));
    await settings(large, {}, store.id);
    const fresh = await talk(small, 'visitor:new', [{ text: 'Are you there?', at: now }]);
    await deleteConversations(small.id, [old.id]);
    const all = await prisma.botStoreTask.findFirstOrThrow({ where: { botId: large.id } });
    expect(all.removal).toEqual({ kind: 'again', after: '' });
    expect(await syncStore(store.id, now, -1)).toMatchObject({ more: true, error: null });
    for (let round = 0; round < 5 && (await sync(store.id))?.more; round += 1);
    expect(first.texts(fresh.id)).toEqual(['Are you there?']);
    expect(first.conversations.has(old.id)).toBe(false);
    for (const [index, row] of rows.entries()) expect(first.texts(row.id)).toEqual([`Question ${index}`, `Answer ${index}`]);
    expect(await prisma.botStoreTask.count({ where: { storeId: store.id } })).toBe(0);
    expect(await prisma.botConversation.count({ where: { botId: large.id, unstored: { gt: 0 } } })).toBe(0);
  });

  it('waits longer after every failure and goes on where it stopped', async () => {
    const { storeTick } = await import('@/services/bots/stores/sync');
    const store = await addStore('one.acme.test');
    const bot = await newBot('Away');
    await settings(bot, {}, store.id);
    const row = await talk(bot, 'visitor:2', [{ text: 'Hello', at: Date.now() - 1_000 }]);
    first.failure = 'connect ECONNREFUSED';
    await storeTick();
    const failed = await prisma.botStore.findUniqueOrThrow({ where: { id: store.id } });
    expect(failed).toMatchObject({ status: 'error', failures: 1, busyUntil: null });
    expect(failed.error).toBeTruthy();
    const opened = first.opened;
    await storeTick();
    expect(first.opened).toBe(opened);
    first.failure = null;
    await storeTick(Date.now() + 60_000);
    expect(first.texts(row.id)).toEqual(['Hello']);
    expect(await prisma.botStore.findUniqueOrThrow({ where: { id: store.id } })).toMatchObject({ status: 'ready', failures: 0, error: null });
  });

  it('moves old messages out once they are known to be there, and reads both parts as one', async () => {
    const { conversationMessages, messageRows, recentTurns, listConversations, lastHeard } = await reads();
    const store = await addStore('one.acme.test');
    const bot = await newBot('Moving');
    const now = Date.now();
    const lines = [...Array.from({ length: 6 }, (_, index) => ({ role: index % 2 ? ('bot' as const) : ('user' as const), text: index === 0 ? 'The zebra invoice' : `old ${index}`, at: now - 60 * DAY + index * 1_000 })), { role: 'user' as const, text: 'new 1', at: now - 2_000 }, { role: 'bot' as const, text: 'new 2', at: now - 1_000 }];
    const row = await talk(bot, 'visitor:3', lines);
    await settings(bot, { localDays: 30 }, store.id);
    await sync(store.id);
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(2);
    const moved = await fresh(row.id);
    expect(moved.movedTo).toBe(store.id);
    expect(first.texts(row.id)).toEqual(lines.map((line) => line.text));

    const opened = first.opened;
    const newest = await conversationMessages(moved, { take: 2 });
    expect(newest.messages.map((message) => message.text)).toEqual(['new 1', 'new 2']);
    expect(first.opened).toBe(opened + 1);
    const before = await conversationMessages(moved, { before: newest.older, take: 4 });
    expect(before.messages.map((message) => message.text)).toEqual(['old 2', 'old 3', 'old 4', 'old 5']);
    expect((await conversationMessages(moved, { before: before.older, take: 4 })).messages.map((message) => message.text)).toEqual(['The zebra invoice', 'old 1']);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await messageRows(moved, { cursor, order: 'asc', take: 3 });
      seen.push(...page.rows.map((message) => message.text));
      cursor = page.next;
    } while (cursor);
    expect(seen).toEqual(lines.map((line) => line.text));

    expect((await recentTurns(moved, 4)).map((turn) => turn.content)).toEqual(['visitor:3: old 4', 'old 5', 'visitor:3: new 1', 'new 2']);
    expect((await listConversations(bot.id, { query: 'ZEBRA inv' })).items.map((item) => item.id)).toEqual([row.id]);
    expect((await listConversations(bot.id, { query: 'old 3' })).items.map((item) => item.id)).toEqual([row.id]);
    expect((await listConversations(bot.id, { query: 'nothing like it' })).items).toEqual([]);

    first.failure = 'gone';
    const partly = await conversationMessages(moved, { take: 50 });
    expect(partly.messages.map((message) => message.text)).toEqual(['new 1', 'new 2']);
    expect(partly.unread?.store).toBe(store.name);
    expect((await recentTurns(moved, 4)).map((turn) => turn.content)).toEqual(['visitor:3: new 1', 'new 2']);
    expect((await listConversations(bot.id, { query: 'old 3' })).unread?.store).toBe(store.name);
    await expect(messageRows(moved, { order: 'asc', take: 3 })).rejects.toThrow(store.name);
    first.failure = null;
    expect((await lastHeard(moved))?.at.getTime()).toBe(now - 2_000);
    await prisma.botMessage.deleteMany({ where: { conversationId: row.id, role: 'user' } });
    expect((await lastHeard(moved))?.at.getTime()).toBe(now - 60 * DAY + 4_000);
  });

  it('keeps here what the other database does not have, and sends it again', async () => {
    const store = await addStore('one.acme.test');
    const bot = await newBot('Lost');
    const now = Date.now();
    const row = await talk(bot, 'visitor:4', [{ text: 'first', at: now - 50 * DAY }, { text: 'second', at: now - 49 * DAY }]);
    await settings(bot, { localDays: 365 }, store.id);
    await sync(store.id);
    const lost = [...first.messages.values()].find((message) => message.text === 'second');
    first.messages.delete(lost?.id ?? '');
    await settings(bot, { localDays: 30 }, store.id);
    await sync(store.id);
    expect((await prisma.botMessage.findMany({ where: { conversationId: row.id }, orderBy: { createdAt: 'asc' } })).map((message) => message.text)).toEqual(['first', 'second']);
    expect(await fresh(row.id)).toMatchObject({ movedAt: null, movedTo: null });
    await sync(store.id);
    expect(first.texts(row.id)).toEqual(['first', 'second']);
    await sync(store.id, now + DAY);
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(0);
    const { appendMessage } = await import('@/services/bots/conversations');
    await appendMessage(row.id, { role: 'user', author: 'visitor:4', text: 'third', at: new Date(now + 2 * DAY) });
    await sync(store.id, now + 2 * DAY);
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(1);
    await sync(store.id, now + 40 * DAY);
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(0);
    expect(first.texts(row.id)).toEqual(['first', 'second', 'third']);
  });

  it('brings messages back when the bot leaves a database, and removes the copies when asked', async () => {
    const { deleteStore } = await import('@/services/bots/stores/repo');
    const store = await addStore('one.acme.test');
    const other = await addStore('two.acme.test');
    const bot = await newBot('Leaving');
    const now = Date.now();
    const row = await talk(bot, 'visitor:5', [{ text: 'long ago', at: now - 90 * DAY }, { text: 'today', at: now - 1_000 }]);
    await settings(bot, { localDays: 30 }, store.id);
    await sync(store.id);
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(1);
    expect(await deleteStore(store.id)).toContain('bots.stores.error.used');

    await settings(bot, { localDays: 365 }, other.id, 'delete');
    expect(await deleteStore(store.id)).toContain('bots.stores.error.holds');
    expect(await sync(store.id)).toMatchObject({ returned: 1 });
    expect((await fresh(row.id)).movedTo).toBeNull();
    expect(await prisma.botMessage.count({ where: { conversationId: row.id } })).toBe(2);
    await sync(store.id);
    expect(first.conversations.size).toBe(0);
    expect(first.messages.size).toBe(0);
    await sync(other.id);
    expect(second.texts(row.id)).toEqual(['long ago', 'today']);
    expect(await deleteStore(store.id)).toBeNull();
  });

  it('deletes a conversation and a person in both places', async () => {
    const { deleteConversations, deletePerson } = await import('@/services/bots/storage');
    const store = await addStore('one.acme.test');
    const bot = await newBot('Deleting');
    await settings(bot, {}, store.id);
    const now = Date.now();
    const one = await talk(bot, 'visitor:6', [{ text: 'one', at: now - 3_000 }]);
    const two = await talk(bot, 'visitor:7', [{ text: 'two', at: now - 2_000 }]);
    const three = await talk(bot, 'visitor:8', [{ text: 'three', at: now - 1_000 }]);
    await prisma.botTicket.create({ data: { botId: bot.id, conversationId: two.id, number: 1, title: 'A ticket', room: '' } });
    await sync(store.id);
    expect(first.conversations.size).toBe(3);

    first.failure = 'away';
    expect(await deleteConversations(bot.id, [one.id, 'unknown'])).toBe(1);
    expect(await deletePerson(bot.id, ['visitor:7'], { tickets: true })).toEqual({ conversations: 1, tickets: 1 });
    const again = await talk(bot, 'visitor:7', [{ text: 'me again', at: Date.now() + 5_000 }]);
    await sync(store.id);
    expect(first.conversations.size).toBe(3);
    first.failure = null;
    await sync(store.id);
    await sync(store.id);
    expect([...first.conversations.keys()].sort()).toEqual([three.id, again.id].sort());
    expect(await prisma.botStoreTask.count({ where: { botId: bot.id } })).toBe(0);
  });

  it('lets a bot go with or without its copies', async () => {
    const { leaveStores } = await import('@/services/bots/storage');
    const store = await addStore('one.acme.test');
    const [stays, goes] = [await newBot('Stays'), await newBot('Goes')];
    for (const bot of [stays, goes]) {
      await settings(bot, { localDays: 30 }, store.id);
      await talk(bot, `visitor:${bot.id}`, [{ text: 'old', at: Date.now() - 80 * DAY }]);
    }
    await sync(store.id);
    await leaveStores(stays.id, 'leave');
    await leaveStores(goes.id, 'delete');
    await prisma.bot.deleteMany({ where: { id: { in: [stays.id, goes.id] } } });
    await sync(store.id);
    expect([...first.conversations.values()].map((row) => row.botId)).toEqual([stays.id]);
  });

  it('deletes what a bot no longer keeps, except what is still needed', async () => {
    const { storageTick, forgetPreview } = await import('@/services/bots/storage');
    const { storageSchema } = await import('@/core/bots/storage');
    const bot = await newBot('Forgetting');
    const now = Date.now();
    const quiet = await talk(bot, 'visitor:9', [{ text: 'quiet', at: now - 30 * 3_600_000 }]);
    const recent = await talk(bot, 'visitor:10', [{ text: 'recent', at: now - 3_600_000 }]);
    const waiting = await talk(bot, 'visitor:11', [{ text: 'waiting', at: now - 30 * 3_600_000 }]);
    const ticket = await talk(bot, 'visitor:12', [{ text: 'ticket', at: now - 30 * 3_600_000 }]);
    const stopped = await talk(bot, 'visitor:13', [{ text: 'stop campaigns', at: now - 30 * 3_600_000 }], { phone: '905550000013', marketing: 'stopped', page: 'x' });
    await prisma.botConversation.update({ where: { id: waiting.id }, data: { status: 'handoff' } });
    await prisma.botTicket.create({ data: { botId: bot.id, conversationId: ticket.id, number: 1, title: 'Open', room: '' } });
    const storage = storageSchema.parse({ keep: 'needed', quietHours: 24 });
    expect(await forgetPreview(bot.id, storage, now)).toEqual({ conversations: { count: 2, about: false }, messages: { count: 2, about: false } });
    await storageTick(now);
    expect(await prisma.botConversation.count({ where: { botId: bot.id } })).toBe(5);
    await settings(bot, storage, null);
    await storageTick(now);
    const left = await prisma.botConversation.findMany({ where: { botId: bot.id } });
    expect(left.map((row) => row.id).sort()).toEqual([recent.id, waiting.id, ticket.id, stopped.id].sort());
    expect(left.some((row) => row.id === quiet.id)).toBe(false);
    expect(left.find((row) => row.id === stopped.id)).toMatchObject({ title: '', contactName: '', messageCount: 0, meta: { phone: '905550000013', marketing: 'stopped' } });
    expect(await prisma.botMessage.count({ where: { conversationId: stopped.id } })).toBe(0);
    expect((await (await reads()).listConversations(bot.id, {})).items.map((item) => item.id)).not.toContain(stopped.id);
    const back = await talk(bot, 'visitor:13', [{ text: 'back again', at: now }]);
    expect(back).toMatchObject({ id: stopped.id, title: 'back again' });
  });

  it('keeps messages for as many days as the bot says, here and there', async () => {
    const { storageTick } = await import('@/services/bots/storage');
    const store = await addStore('one.acme.test');
    const bot = await newBot('Days');
    const now = Date.now();
    const old = await talk(bot, 'visitor:14', [{ text: 'gone', at: now - 100 * DAY }]);
    const long = await talk(bot, 'visitor:15', [{ text: 'first words', at: now - 100 * DAY }, { text: 'last words', at: now - DAY }]);
    await settings(bot, { days: 0, localDays: 365 }, store.id);
    await sync(store.id);
    expect(first.messages.size).toBe(3);
    await settings(bot, { days: 60, localDays: 30 }, store.id);
    await storageTick(now);
    expect(await prisma.botConversation.findUnique({ where: { id: old.id } })).toBeNull();
    expect((await prisma.botMessage.findMany({ where: { conversationId: long.id } })).map((row) => row.text)).toEqual(['last words']);
    await sync(store.id, now);
    expect([...first.messages.values()].map((row) => row.text)).toEqual(['last words']);
    expect([...first.conversations.keys()]).toEqual([long.id]);
  });

  it('hides personal numbers in what it stores when the bot is set to', async () => {
    const bot = await newBot('Masking');
    const said = 'My card is 4111 1111 1111 1111';
    const open = await talk(bot, 'visitor:16', [{ text: said, at: Date.now() - 1_000 }]);
    expect((await prisma.botMessage.findFirstOrThrow({ where: { conversationId: open.id } })).text).toBe(said);
    await settings(bot, { mask: true }, null);
    const masked = await talk(bot, 'visitor:17', [{ text: said, at: Date.now() - 1_000 }]);
    expect(masked.title).not.toContain('4111');
    expect((await prisma.botMessage.findFirstOrThrow({ where: { conversationId: masked.id } })).text).toBe('My card is •••• •••• •••• 1111');
  });

  it('stores a meeting after its report, moves it out and reads it from there', async () => {
    const { appendUtterance, meetingDetail, setActionItemDone } = await import('@/services/bots/meetings');
    const store = await addStore('one.acme.test');
    const bot = await newBot('Meeting');
    await settings(bot, { localDays: 30 }, store.id);
    const now = Date.now();
    const start = now - 70 * DAY;
    const meeting = await prisma.botMeeting.create({ data: { botId: bot.id, meetingUrl: 'https://meet.google.com/abc-defg-hij', title: 'Weekly', status: 'ended', mode: 'listen', startedAt: new Date(start), endedAt: new Date(start + 3_600_000), createdAt: new Date(start), reportStatus: 'pending' } });
    for (const [index, text] of ['Good morning', 'Let us begin'].entries()) await appendUtterance(meeting.id, { kind: 'speech', speaker: 'Wizard', text, externalId: `line-${index}`, meta: { offsetMs: index * 1_000 }, at: new Date(start + index * 1_000) });
    await sync(store.id, now);
    expect(first.conversations.size).toBe(0);
    const item = await prisma.botActionItem.create({ data: { meetingId: meeting.id, text: 'Send the plan', owner: 'Wizard', due: '', position: 0 } });
    await prisma.botMeeting.update({ where: { id: meeting.id }, data: { reportStatus: 'ready' } });
    await sync(store.id, now + DAY);
    expect(first.conversations.get(meeting.id)).toMatchObject({ channel: 'meet', title: 'Weekly', messageCount: 2, meta: { items: [{ text: 'Send the plan', done: false }] } });
    expect(await prisma.botUtterance.count({ where: { meetingId: meeting.id } })).toBe(0);
    const detail = await meetingDetail(bot.id, meeting.id);
    expect(detail?.utterances.map((line) => [line.kind, line.speaker, line.text, line.meta])).toEqual([
      ['speech', 'Wizard', 'Good morning', { offsetMs: 0 }],
      ['speech', 'Wizard', 'Let us begin', { offsetMs: 1_000 }],
    ]);
    await setActionItemDone(bot.id, item.id, true);
    await sync(store.id, now + DAY);
    expect(first.conversations.get(meeting.id)).toMatchObject({ messageCount: 2, meta: { items: [{ text: 'Send the plan', done: true }] } });
    first.failure = 'away';
    expect(await meetingDetail(bot.id, meeting.id)).toMatchObject({ utterances: [], unread: { store: store.name } });
    first.failure = null;
    await settings(bot, {}, null);
    await sync(store.id, now + DAY);
    expect((await prisma.botUtterance.findMany({ where: { meetingId: meeting.id }, orderBy: { at: 'asc' } })).map((line) => line.text)).toEqual(['Good morning', 'Let us begin']);
  });

  it('never sends trial conversations out', async () => {
    const store = await addStore('one.acme.test');
    const bot = await newBot('Trial');
    await settings(bot, {}, store.id);
    const row = await talk(bot, 'visitor:18', [{ text: 'a trial', at: Date.now() - 1_000 }]);
    const channel = await prisma.botChannel.create({ data: { botId: bot.id, provider: 'whatsapp', secret: '', config: {} } });
    const trial = await prisma.botTest.create({ data: { botId: bot.id, channelId: channel.id, parts: [], flows: [], endsAt: new Date(Date.now() + DAY) } });
    await prisma.botConversation.update({ where: { id: row.id }, data: { testId: trial.id } });
    await sync(store.id);
    expect(first.conversations.size).toBe(0);
  });
});
