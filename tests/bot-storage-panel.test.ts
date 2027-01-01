import type { Bot, BotConversation, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type { StoreForm } from '@/core/bots/stores/model';
import { storeFormSchema } from '@/core/bots/stores/model';
import { connect, makeBot, stopTheNetwork } from './helpers/api';
import { MemoryStore } from './helpers/memory-store';

const fake = vi.hoisted(() => ({ stores: new Map<string, unknown>(), user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null } }));

vi.mock('@/services/bots/stores/postgres', () => ({ postgresStore: (config: { address: string }) => fake.stores.get(config.address) }));
vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => 'en') }));
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));

const DAY = 86_400_000;
const suffix = Math.random().toString(36).slice(2, 8);

describe('conversations in the panel', () => {
  let prisma: PrismaClient;
  let restore: () => void;
  let store: MemoryStore;
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    const outside = stopTheNetwork();
    restore = () => outside.clear();
  });

  afterAll(() => restore());

  beforeEach(() => {
    fake.stores.clear();
    store = new MemoryStore();
    fake.stores.set('one.acme.test', store);
  });

  const actions = () => import('@/features/bots/storage-actions');
  const form = (name = `Archive ${suffix} ${(count += 1)}`): StoreForm => ({ name, config: { kind: 'postgres', address: 'one.acme.test', database: 'talks', username: 'wizmoni' }, password: 'store-password' });

  async function as(role: Role) {
    const email = `${role.toLowerCase()}-${suffix}-${(count += 1)}@acme.test`;
    const user = await prisma.user.create({ data: { email, name: 'Robin', role, passwordHash: 'none' } });
    fake.user = { id: user.id, email, name: user.name, role, locale: null };
  }

  async function newBot(name: string): Promise<Bot> {
    return (await makeBot(prisma, { name: `${name} ${(count += 1)}`, web: {} })).bot;
  }

  async function talk(bot: Bot, key: string, lines: readonly { role: 'user' | 'bot'; text: string; at: number; meta?: object }[], extra: object = {}): Promise<BotConversation> {
    const last = lines[lines.length - 1];
    const row = await prisma.botConversation.create({ data: { botId: bot.id, provider: 'web', externalKey: `${key}-${(count += 1)}`, title: lines[0].text, contactName: `Name of ${key}`, contactKey: key, messageCount: lines.length, createdAt: new Date(lines[0].at), lastMessageAt: new Date(last.at), unstored: 1, ...extra } });
    await prisma.botMessage.createMany({ data: lines.map((line, index) => ({ conversationId: row.id, role: line.role, author: line.role === 'bot' ? bot.name : key, text: line.text, externalId: `${row.id}-${index}`, createdAt: new Date(line.at), unstored: 1, ...(line.meta ? { meta: line.meta } : {}) })) });
    return row;
  }

  async function connected(bot: Bot): Promise<string> {
    const { saveStore } = await import('@/services/bots/stores/repo');
    const { saveBotStorage } = await import('@/services/bots/storage');
    const { botStorageSchema } = await import('@/core/bots/storage');
    const { syncStore } = await import('@/services/bots/stores/sync');
    const row = await saveStore(null, storeFormSchema.parse(form()), 'user-1');
    await saveBotStorage(bot.id, botStorageSchema.parse({ storage: { localDays: 30 }, storeId: row.id }));
    for (let round = 0; round < 6; round += 1) await syncStore(row.id);
    return row.id;
  }

  const words = { columns: { conversation: 'Conversation', channel: 'Channel', status: 'Status', title: 'Title', person: 'Person', personId: 'Person id', time: 'Time', role: 'Role', author: 'Author', text: 'Text', files: 'Files' }, channel: (value: string) => value, status: (value: string) => value, role: (value: string) => value, time: (at: number) => new Date(at).toISOString() };

  async function exported(bot: Bot, format: 'csv' | 'jsonl' | 'json', filter: object = {}, chosen: string[] = []): Promise<string> {
    const { exportConversations } = await import('@/services/bots/conversation-export');
    let text = '';
    for await (const piece of exportConversations(bot.id, filter, chosen, format, words)) text += piece;
    return text;
  }

  it('exports every message from both databases, however long a conversation is', async () => {
    const bot = await newBot('Export');
    const now = Date.now();
    const long = await talk(bot, 'visitor:long', Array.from({ length: 2_300 }, (_, index) => ({ role: index % 2 ? ('bot' as const) : ('user' as const), text: `line ${index}`, at: now - 60 * DAY + index * 30 * 60_000 })));
    await talk(bot, 'visitor:short', [{ role: 'user', text: '=HYPERLINK("https://evil.test")', at: now - 2_000 }, { role: 'bot', text: 'Hello, "you"', at: now - 1_000 }]);
    await connected(bot);
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: long.id } })).movedAt).toBeTruthy();
    expect(await prisma.botMessage.count({ where: { conversationId: long.id } })).toBeLessThan(2_300);

    const json = JSON.parse(await exported(bot, 'json')) as { id: string; person: { name: string }; messages: { text: string; at: string }[] }[];
    expect(json.map((item) => item.messages.length)).toEqual([2, 2_300]);
    expect(json[1].messages.map((item) => item.text)).toEqual(Array.from({ length: 2_300 }, (_, index) => `line ${index}`));
    expect(json[0].person.name).toBe('Name of visitor:short');

    const lines = (await exported(bot, 'jsonl', {}, [long.id])).trim().split('\n');
    expect(lines).toHaveLength(1);
    expect((JSON.parse(lines[0]) as { messages: unknown[] }).messages).toHaveLength(2_300);

    const csv = await exported(bot, 'csv');
    expect(csv.startsWith('\uFEFFConversation,Channel,')).toBe(true);
    expect(csv.trim().split('\r\n')).toHaveLength(2_303);
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.test"")"`);
  });

  it('exports nothing rather than a part when a database is away', async () => {
    const { StoreUnreachable } = await import('@/services/bots/stores/read');
    const bot = await newBot('Away');
    await talk(bot, 'visitor:1', [{ role: 'user', text: 'old', at: Date.now() - 60 * DAY }, { role: 'user', text: 'new', at: Date.now() - DAY }]);
    await connected(bot);
    store.failure = 'connect ECONNREFUSED';
    await expect(exported(bot, 'csv')).rejects.toThrow(StoreUnreachable);

    const { GET } = await import('@/app/api/bots/[id]/conversations/export/route');
    const ask = (query: string) => GET(new Request(`http://wizmoni.test/api/bots/${bot.id}/conversations/export?${query}`), { params: Promise.resolve({ id: bot.id }) });
    fake.user = null;
    expect((await ask('format=csv')).status).toBe(401);
    await as('OWNER');
    const refused = await ask('format=csv&check=1');
    expect([refused.status, await refused.text()]).toEqual([503, expect.stringContaining('did not answer')]);
    store.failure = null;
    expect((await ask('format=csv&check=1')).status).toBe(204);
    const file = await ask('format=jsonl&zone=Europe/Istanbul');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="away-\d+-\d{4}-\d\d-\d\d\.jsonl"$/);
    expect((JSON.parse((await file.text()).trim()) as { messages: { text: string }[] }).messages.map((message) => message.text)).toEqual(['old', 'new']);
    expect((await ask('format=exe')).status).toBe(400);
  });

  it('finds everything page by page when most of what the other database finds does not fit the filter', async () => {
    const { listConversations } = await import('@/services/bots/conversation-reads');
    const bot = await newBot('Search');
    const now = Date.now();
    for (let index = 0; index < 90; index += 1) {
      await talk(bot, `visitor:${index}`, [{ role: 'user', text: 'Where is my parcel?', at: now - 60 * DAY - index * 60_000 }, { role: 'bot', text: 'It is coming.', at: now - DAY - index * 60_000 }], { title: `Talk ${index}`, status: index >= 80 ? 'closed' : 'open' });
    }
    await connected(bot);
    expect(await prisma.botMessage.count({ where: { conversation: { botId: bot.id }, text: { contains: 'parcel' } } })).toBe(0);
    const found: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Awaited<ReturnType<typeof listConversations>> = await listConversations(bot.id, { query: 'parcel', status: 'closed', cursor, take: 5 });
      found.push(...page.items.map((item) => item.title));
      cursor = page.next;
      pages += 1;
    } while (cursor && pages < 60);
    expect(found).toEqual(Array.from({ length: 10 }, (_, index) => `Talk ${80 + index}`));
    expect(JSON.parse(await exported(bot, 'json', { query: 'parcel', status: 'closed' }))).toHaveLength(10);
  });

  it('lets only people with the right change how conversations are kept', async () => {
    const { saveBotStorageAction, saveStoreAction, forgetPreviewAction } = await actions();
    const bot = await newBot('Rights');
    await as('VIEWER');
    await expect(saveBotStorageAction(bot.id, { storage: { keep: 'needed' } })).rejects.toThrow();
    await expect(saveStoreAction(bot.id, null, form())).rejects.toThrow();

    await as('OWNER');
    expect(await saveBotStorageAction(bot.id, { storage: { days: 5_000 } })).toEqual({ error: 'bots.storage.error.number' });
    expect(await saveBotStorageAction(bot.id, { storage: { keep: 'all' }, storeId: 'nowhere' })).toEqual({ error: 'bots.stores.error.missing' });
    await talk(bot, 'visitor:old', [{ role: 'user', text: 'old', at: Date.now() - 100 * DAY }]);
    await talk(bot, 'visitor:new', [{ role: 'user', text: 'new', at: Date.now() - DAY }]);
    expect(await forgetPreviewAction(bot.id, { days: 90 })).toEqual({ conversations: { count: 1, about: false }, messages: { count: 1, about: false } });
    expect(await saveBotStorageAction(bot.id, { storage: { days: 90, mask: true } })).toEqual({ ok: 'form.saved' });
    const log = await prisma.auditEvent.findFirst({ where: { kind: 'bots.storage.saved' }, orderBy: { at: 'desc' } });
    expect(log?.detail).toMatchObject({ bot: bot.name, keep: 'all', days: 90, mask: true });
  });

  it('says why a database cannot be connected, and never repeats its password', async () => {
    const { saveStoreAction, checkStoreAction, deleteStoreAction } = await actions();
    const bot = await newBot('Connect');
    await as('OWNER');
    store.failure = 'password authentication failed for user "wizmoni"';
    const refused = await saveStoreAction(bot.id, null, form());
    expect(refused).toMatchObject({ error: 'bots.stores.error.refused' });
    expect(JSON.stringify(refused)).not.toContain('store-password');
    store.failure = null;
    store.mayCreate = false;
    expect(await saveStoreAction(bot.id, null, form())).toMatchObject({ error: expect.stringMatching(/^bots\.stores\.error\.create \{"reason":"permission denied/) });
    expect(await saveStoreAction(bot.id, null, { ...form(), name: ' ' })).toEqual({ error: 'bots.stores.error.name' });
    store.mayCreate = true;
    const saved = await saveStoreAction(bot.id, null, form());
    expect(saved).toMatchObject({ ok: 'bots.stores.saved', id: expect.any(String) });
    const id = saved && 'id' in saved ? String(saved.id) : '';
    expect(await checkStoreAction(bot.id, id)).toEqual({ ok: 'bots.stores.checked' });
    store.failure = 'timeout';
    expect(await checkStoreAction(bot.id, id)).toMatchObject({ error: 'bots.stores.error.refused' });
    await prisma.bot.update({ where: { id: bot.id }, data: { storeId: id } });
    expect(await deleteStoreAction(bot.id, id)).toEqual({ error: 'bots.stores.error.used {"count":1}' });
    await prisma.bot.update({ where: { id: bot.id }, data: { storeId: null } });
    expect(await deleteStoreAction(bot.id, id)).toEqual({ ok: 'bots.stores.deleted' });
    expect(JSON.stringify(await prisma.auditEvent.findMany({ where: { kind: { startsWith: 'bots.store.' } } }))).not.toContain('store-password');
  });

  it('closes and deletes several conversations at once, and everything about one person', async () => {
    const { deleteConversationsAction, deletePersonAction, setConversationsStatusAction } = await actions();
    const bot = await newBot('Manage');
    await as('OWNER');
    const at = Date.now() - 1_000;
    const [one, two, three, other] = [await talk(bot, 'visitor:a', [{ role: 'user', text: 'one', at }]), await talk(bot, 'visitor:a', [{ role: 'user', text: 'two', at }]), await talk(bot, 'visitor:b', [{ role: 'user', text: 'three', at }], { status: 'closed' }), await talk(await newBot('Other'), 'visitor:a', [{ role: 'user', text: 'elsewhere', at }])];
    expect(await setConversationsStatusAction(bot.id, [one.id, three.id, other.id], 'closed')).toEqual({ ok: 'form.saved' });
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: one.id } })).status).toBe('closed');
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('open');
    expect(await prisma.botMessage.count({ where: { conversationId: three.id, role: 'note' } })).toBe(0);
    expect(await prisma.botMessage.count({ where: { conversationId: one.id, role: 'note' } })).toBe(1);
    expect(await deleteConversationsAction(bot.id, [other.id])).toEqual({ error: 'bots.error.conversationMissing' });
    expect(await deleteConversationsAction(bot.id, [three.id])).toEqual({ ok: 'bots.conversation.deletedMany' });
    await prisma.botTicket.create({ data: { botId: bot.id, conversationId: two.id, title: 'Broken cup', number: 1, room: 'C1' } });
    expect(await deletePersonAction(bot.id, one.id, true)).toEqual({ ok: 'bots.person.deleted' });
    expect(await prisma.botConversation.count({ where: { botId: bot.id } })).toBe(0);
    expect(await prisma.botTicket.count({ where: { botId: bot.id } })).toBe(0);
    expect(await prisma.botConversation.count({ where: { id: other.id } })).toBe(1);
  });

  it('asks what happens to the copies when a bot is deleted', async () => {
    const { deleteBotAction } = await import('@/features/bots/actions');
    const { syncStore } = await import('@/services/bots/stores/sync');
    await as('OWNER');
    for (const copies of ['leave', 'delete'] as const) {
      const bot = await newBot(`Gone ${copies}`);
      const row = await talk(bot, 'visitor:c', [{ role: 'user', text: 'kept?', at: Date.now() - 1_000 }]);
      const id = await connected(bot);
      expect(store.texts(row.id)).toEqual(['kept?']);
      expect(await deleteBotAction(bot.id, copies)).toMatchObject({ ok: expect.any(String) });
      await syncStore(id);
      expect(store.texts(row.id)).toEqual(copies === 'leave' ? ['kept?'] : []);
    }
  });

  it('lets the assistant find and read what is only in the other database', async () => {
    const { exploreTools } = await import('@/services/claude/explore-tools');
    const { ASSISTANT_GRANTS } = await import('@/core/claude/access');
    const bot = await newBot('Reader');
    const row = await talk(bot, 'visitor:deep', [{ role: 'user', text: 'The walrus invoice', at: Date.now() - 60 * DAY }, { role: 'bot', text: 'Paid.', at: Date.now() - DAY }], { status: 'handoff', title: 'An old question' });
    await connected(bot);
    const project = await prisma.project.create({ data: { name: `Reader ${count}`, slug: `reader-${count}` } });
    const { run } = exploreTools({ project, user: { id: 'user-1' }, consoleAdmin: true, grants: Object.fromEntries(ASSISTANT_GRANTS.map((grant) => [grant, true])) as never });
    const ask = async (name: string, input: object) => JSON.parse((await run(name, input)).content) as unknown;
    expect(await ask('list_bot_conversations', { text: 'walrus', bot: bot.name, status: 'handoff' })).toMatchObject([{ id: row.id, bot: bot.name, status: 'handoff' }]);
    expect(await ask('list_bot_conversations', { text: 'walrus', bot: bot.name, status: 'closed' })).toEqual([]);
    expect(await ask('read_bot_conversation', { id: row.id })).toMatchObject({ messages: [{ text: 'The walrus invoice' }, { text: 'Paid.' }] });
    store.failure = 'gone';
    expect(await ask('read_bot_conversation', { id: row.id })).toMatchObject({ missing: expect.stringContaining('did not answer'), messages: [{ text: 'Paid.' }] });
    expect(await ask('list_bot_conversations', { text: 'walrus', bot: bot.name })).toMatchObject({ missing: [expect.stringContaining('did not answer')], conversations: [] });
  });

  it('keeps the changes a conversation led to, but not the words', async () => {
    const { deleteConversations } = await import('@/services/bots/storage');
    const { sessionFor } = await import('@/services/bots/conversations');
    const bot = await newBot('Titles');
    await as('OWNER');
    const project = await prisma.project.create({ data: { name: `Titles ${count}`, slug: `titles-${count}` } });
    const at = Date.now();
    const [plain, changed] = [await talk(bot, 'U1', [{ role: 'user', text: 'secret question', at }]), await talk(bot, 'U2', [{ role: 'user', text: 'another secret', at }])];
    const first = await sessionFor(plain.id, project, fake.user?.id ?? '', `Slack · ${bot.name} · secret question`);
    const second = await sessionFor(changed.id, project, fake.user?.id ?? '', `Slack · ${bot.name} · another secret`);
    await prisma.assistantAction.create({ data: { sessionId: second, projectId: project.id, kind: 'pause', payload: {}, refs: {}, preview: {}, status: 'APPLIED' } });
    await deleteConversations(bot.id, [plain.id, changed.id]);
    expect(await prisma.chatSession.findUnique({ where: { id: first } })).toBeNull();
    expect((await prisma.chatSession.findUniqueOrThrow({ where: { id: second } })).title).toBe(`Slack · ${bot.name}`);
    expect(await prisma.assistantAction.count({ where: { sessionId: second } })).toBe(1);
  });
});
