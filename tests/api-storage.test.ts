import type { BotConversation, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiBotStorage, ApiConversation, ApiEventBody, ApiExportEvent } from '@/core/api/contract';
import { storeFormSchema } from '@/core/bots/stores/model';
import type { Answered } from './helpers/api';
import { connect, makeApi, makeBot, makeKey, stopTheNetwork, until } from './helpers/api';
import { MemoryStore } from './helpers/memory-store';

const fake = vi.hoisted(() => ({ stores: new Map<string, unknown>() }));

vi.mock('@/services/bots/stores/postgres', () => ({ postgresStore: (config: { address: string }) => fake.stores.get(config.address) }));

const DAY = 86_400_000;
const codeOf = (answer: Answered) => (answer.json as { error?: { code: string } }).error?.code;
const as = <T>(answer: Answered) => answer.json as unknown as T;
const eventsOf = (answer: Answered) => answer.events as unknown as ApiExportEvent[];

describe('kept conversations through the API', () => {
  let prisma: PrismaClient;
  let server: Awaited<ReturnType<typeof makeApi>>;
  let secret: Awaited<ReturnType<typeof makeKey>>;
  let store: MemoryStore;
  let storeId: string;
  let restore: () => void;
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    const outside = stopTheNetwork();
    restore = () => outside.clear();
    server = await makeApi();
    secret = await makeKey({ kind: 'secret', name: 'Backend' });
    store = new MemoryStore();
    fake.stores.set('kept.acme.test', store);
    const { saveStore } = await import('@/services/bots/stores/repo');
    storeId = (await saveStore(null, storeFormSchema.parse({ name: 'Archive', config: { kind: 'postgres', address: 'kept.acme.test', database: 'talks', username: 'wizmoni' }, password: 'kept-password' }), 'user-1')).id;
  });

  afterAll(() => restore());

  beforeEach(() => {
    store.failure = null;
  });

  const newBot = async (name: string) => (await makeBot(prisma, { name: `${name} ${(count += 1)}`, web: {} })).bot;

  async function talk(botId: string, key: string, lines: readonly { role?: 'user' | 'bot'; text: string; at: number }[], extra: Partial<BotConversation> = {}): Promise<BotConversation> {
    const row = await prisma.botConversation.create({ data: { botId, provider: 'web', externalKey: `${key}-${(count += 1)}`, title: lines[0].text, contactName: key, contactKey: key, messageCount: lines.length, createdAt: new Date(lines[0].at), lastMessageAt: new Date(lines[lines.length - 1].at), unstored: 1, ...(extra as object) } });
    await prisma.botMessage.createMany({ data: lines.map((line, index) => ({ conversationId: row.id, role: line.role ?? 'user', author: key, text: line.text, externalId: `${row.id}-${index}`, createdAt: new Date(line.at), unstored: 1 })) });
    return row;
  }

  async function moveOut(botId: string): Promise<void> {
    const { syncStore } = await import('@/services/bots/stores/sync');
    const saved = await server.call('PATCH', `/v1/bots/${botId}/storage`, { headers: secret.auth, body: { databaseId: storeId, localDays: 30 } });
    expect(saved.status).toBe(200);
    for (let round = 0; round < 6; round += 1) await syncStore(storeId);
  }

  it('filters conversations by time and refuses a cursor it did not give', async () => {
    const bot = await newBot('Time');
    const day = (value: string) => Date.parse(`${value}T12:00:00Z`);
    await talk(bot.id, 'web:user:a', [{ text: 'early', at: day('2026-11-01') }, { text: 'and again', at: day('2026-11-05') }]);
    await talk(bot.id, 'web:user:b', [{ text: 'middle', at: day('2026-11-10') }]);
    await talk(bot.id, 'web:user:c', [{ text: 'late', at: day('2026-11-20') }]);
    const list = async (query: Record<string, string>) => as<{ items: ApiConversation[] }>(await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth, query })).items.map((item) => item.title);
    expect(await list({})).toEqual(['late', 'middle', 'early']);
    expect(await list({ from: '2026-11-04T00:00:00Z', to: '2026-11-15T00:00:00+03:00' })).toEqual(['middle', 'early']);
    expect(await list({ from: '2026-11-15T00:00:00Z' })).toEqual(['late']);
    expect(codeOf(await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth, query: { from: 'yesterday' } }))).toBe('invalid_parameter');
    const lost = await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth, query: { cursor: 'made-up' } });
    expect([lost.status, codeOf(lost), (lost.json as { error: { param?: string } }).error.param]).toEqual([400, 'invalid_parameter', 'cursor']);
  });

  it('exports whole conversations from both databases and says when it is complete', async () => {
    const bot = await newBot('Export');
    const now = Date.now();
    const long = await talk(bot.id, 'web:user:long', Array.from({ length: 2_100 }, (_, index) => ({ role: index % 2 ? ('bot' as const) : ('user' as const), text: `line ${index}`, at: now - 60 * DAY + index * 1_800_000 })));
    await talk(bot.id, 'web:user:short', [{ text: 'hello', at: now - 1_000 }]);
    await moveOut(bot.id);
    expect(await prisma.botMessage.count({ where: { conversationId: long.id } })).toBeLessThan(2_100);

    const events = eventsOf(await server.call('GET', `/v1/bots/${bot.id}/conversations/export`, { headers: secret.auth }));
    expect(events.filter((event) => event.type === 'conversation').map((event) => (event.type === 'conversation' ? event.conversation.contact.id : ''))).toEqual(['short', 'long']);
    expect(events.at(-1)).toEqual({ type: 'done', conversations: 2, messages: 2_101 });
    const messages = events.flatMap((event) => (event.type === 'messages' ? event.messages : []));
    expect(messages.filter((message) => message.conversationId === long.id).map((message) => message.text)).toEqual(Array.from({ length: 2_100 }, (_, index) => `line ${index}`));
    expect(Math.max(...events.map((event) => (event.type === 'messages' ? event.messages.length : 0)))).toBeLessThanOrEqual(100);

    const one = eventsOf(await server.call('GET', `/v1/bots/${bot.id}/conversations/export`, { headers: secret.auth, query: { contact: 'short' } }));
    expect(one.map((event) => event.type)).toEqual(['conversation', 'messages', 'done']);

    store.failure = 'connect ECONNREFUSED';
    const refused = await server.call('GET', `/v1/bots/${bot.id}/conversations/export`, { headers: secret.auth });
    expect([refused.status, codeOf(refused), refused.headers['retry-after']]).toEqual([503, 'unavailable', '30']);
    expect(codeOf(await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth, query: { search: 'line 3' } }))).toBe('unavailable');
    expect((await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth })).status).toBe(200);
    store.failure = null;
    const broken = eventsOf(await server.call('GET', `/v1/bots/${bot.id}/conversations/export`, { headers: secret.auth, onEvent: () => (store.failure = 'gone') }));
    expect(broken.at(-1)).toMatchObject({ type: 'error', error: { code: 'unavailable' } });
    expect(broken.some((event) => event.type === 'done')).toBe(false);
  });

  it('forgets a person on every id they are known by', async () => {
    const bot = await newBot('Person');
    const at = Date.now() - 1_000;
    const known = await talk(bot.id, 'US.13491208655302741918', [{ text: 'by number', at }], { provider: 'whatsapp', meta: { phone: '905320000001' } });
    const other = await talk(bot.id, '905320000002', [{ text: 'someone else', at }], { provider: 'whatsapp', meta: { phone: '905320000002' } });
    await prisma.botTicket.create({ data: { botId: bot.id, conversationId: known.id, title: 'Broken lamp', number: 1, room: 'C1' } });
    for (const key of ['US.13491208655302741918', 'flow:US.13491208655302741918', 'whatsapp:US.13491208655302741918', 'whatsapp:905320000002']) await prisma.botUsage.create({ data: { botId: bot.id, day: '2026-12-30', key, messages: 1 } });
    const found = as<{ items: ApiConversation[] }>(await server.call('GET', `/v1/bots/${bot.id}/conversations`, { headers: secret.auth, query: { contact: '+90 532 000 00 01' } }));
    expect(found.items.map((item) => item.id)).toEqual([known.id]);

    const reader = await makeKey({ kind: 'secret', scopes: ['conversations:read', 'conversations:delete'] });
    const path = `/v1/bots/${bot.id}/contacts/${encodeURIComponent('+90 532 000 00 01')}`;
    expect(codeOf(await server.call('DELETE', path, { headers: reader.auth, query: { tickets: 'true' } }))).toBe('scope_missing');
    expect((await server.call('DELETE', path, { headers: secret.auth, query: { tickets: 'true' } })).json).toEqual({ ok: true, conversations: 1, tickets: 1 });
    expect((await prisma.botConversation.findMany({ where: { botId: bot.id } })).map((row) => row.id)).toEqual([other.id]);
    expect((await prisma.botUsage.findMany({ where: { botId: bot.id } })).map((row) => row.key)).toEqual(['whatsapp:905320000002']);
    expect((await server.call('DELETE', path, { headers: secret.auth })).json).toEqual({ ok: true, conversations: 0, tickets: 0 });
  });

  it('shows how conversations are kept, and changes only what it is told to', async () => {
    const bot = await newBot('Storage');
    await talk(bot.id, 'web:user:a', [{ text: 'one', at: Date.parse('2026-12-01T10:00:00Z') }, { role: 'bot', text: 'two', at: Date.parse('2026-12-01T10:00:05Z') }]);
    const path = `/v1/bots/${bot.id}/storage`;
    expect((await server.call('GET', path, { headers: secret.auth })).json).toMatchObject({ keep: 'all', days: 0, quietHours: 24, localDays: 30, mask: false, database: null, databases: expect.arrayContaining([{ id: storeId, name: 'Archive', kind: 'postgres', status: 'ready' }]), held: { conversations: 1, messages: 2, oldestAt: '2026-12-01T10:00:00.000Z' }, waiting: 0 });

    const changed = as<ApiBotStorage>(await server.call('PATCH', path, { headers: secret.auth, body: { days: 365, databaseId: storeId } }));
    expect(changed).toMatchObject({ keep: 'all', days: 365, mask: false, database: { id: storeId, name: 'Archive' }, waiting: 1 });
    expect(JSON.stringify(changed)).not.toMatch(/kept\.acme\.test|kept-password/);
    expect(as<ApiBotStorage>(await server.call('PATCH', path, { headers: secret.auth, body: { mask: true } }))).toMatchObject({ days: 365, mask: true, database: { id: storeId } });

    const wrong = async (body: object) => (await server.call('PATCH', path, { headers: secret.auth, body })).json as unknown as { error: { code: string; param?: string } };
    expect((await wrong({ days: 9_999 })).error).toMatchObject({ code: 'invalid_parameter', param: 'days' });
    expect((await wrong({ databaseId: 'nowhere' })).error).toMatchObject({ code: 'invalid_parameter', param: 'databaseId' });
    expect((await wrong({ keep: 'needed', databaseId: storeId })).error).toMatchObject({ code: 'invalid_parameter', param: 'databaseId' });
    expect(as<ApiBotStorage>(await server.call('PATCH', path, { headers: secret.auth, body: { keep: 'needed', quietHours: 2 } }))).toMatchObject({ keep: 'needed', quietHours: 2, days: 365, database: null });

    const reader = await makeKey({ kind: 'secret', scopes: ['storage:read'] });
    expect((await server.call('GET', path, { headers: reader.auth })).status).toBe(200);
    expect(codeOf(await server.call('PATCH', path, { headers: reader.auth, body: { mask: false } }))).toBe('scope_missing');
    const elsewhere = await makeKey({ kind: 'secret', scopes: ['storage:read'], botIds: [(await newBot('Elsewhere')).id] });
    expect(codeOf(await server.call('GET', path, { headers: elsewhere.auth }))).toBe('bot_not_found');
    expect((await prisma.auditEvent.findMany({ where: { kind: 'bots.storage.saved' } })).map((row) => row.detail)).toContainEqual({ bot: bot.name, keep: 'needed', quietHours: 2, mask: true, store: null, leaving: 'bring', via: 'api', key: 'Backend' });
  });

  it('tells a server which conversations are gone, whoever deleted them', async () => {
    const { forgetFollowers } = await import('@/services/api/events');
    const { storageTick } = await import('@/services/bots/storage');
    forgetFollowers();
    const bot = await newBot('Gone');
    const now = Date.now();
    const start = as<{ cursor: string }>(await server.call('GET', '/v1/events', { headers: secret.auth }));
    const old = await talk(bot.id, 'web:user:old', [{ text: 'old', at: now - 90 * DAY }]);
    const asked = await talk(bot.id, 'web:user:asked', [{ text: 'delete me', at: now - DAY }]);
    await talk(bot.id, 'web:user:stays', [{ text: 'stay', at: now - DAY }]);
    await server.call('PATCH', `/v1/bots/${bot.id}/storage`, { headers: secret.auth, body: { days: 30 } });
    await storageTick();
    await server.call('DELETE', `/v1/bots/${bot.id}/conversations/${asked.id}`, { headers: secret.auth });
    const read = async () => as<{ items: ApiEventBody[] }>(await server.call('GET', '/v1/events', { headers: secret.auth, query: { after: start.cursor, bot: bot.id, types: 'conversation.deleted' } }));
    const heard = await until(read, (page) => page.items.length >= 2, 4_000);
    expect(heard.items.map((event) => (event.type === 'conversation.deleted' ? [event.channel, event.conversationId] : []))).toEqual([['web', old.id], ['web', asked.id]]);
  });
});
