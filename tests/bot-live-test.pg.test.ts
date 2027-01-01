import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { LiveTestInput, PersonInput, TestMove, TestView } from '@/core/botflow/live';
import type { FlowDefinition } from '@/core/botflow/model';
import { flowDefinitionSchema } from '@/core/botflow/model';
import type * as FlowActionsModule from '@/features/bots/flow-actions';
import type * as ActionsModule from '@/features/bots/test-actions';
import type * as SessionModule from '@/services/auth/session';
import type { prisma as Client } from '@/services/db/client';
import type { ChatChunk } from '@/services/claude/engines';
import type * as EnginesModule from '@/services/claude/engines';
import type * as LocaleModule from '@/services/panel/locale';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  after: [] as (() => Promise<void>)[],
  asked: 0,
}));

vi.mock('next/server', () => ({ after: (work: () => Promise<void>) => void fake.after.push(work) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('@/services/panel/locale', async (importOriginal) => ({ ...(await importOriginal<typeof LocaleModule>()), getLocale: vi.fn(async () => 'en' as const) }));

vi.mock('@/services/settings/settings', async (importOriginal) => ({ ...(await importOriginal<typeof SettingsModule>()), anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })) }));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (): AsyncGenerator<ChatChunk> {
    fake.asked += 1;
    yield { kind: 'done', text: 'Kargonuz yolda.', meta: { model: 'claude-test', inputTokens: 1, outputTokens: 1 } };
  },
}));

interface Sent {
  to: string;
  type: string;
  text: string;
  body: Record<string, unknown>;
}

const APP_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const WEBHOOK_SECRET = 'w'.repeat(32);
const GATEWAY_PHONE = '905551234567';
const AYSE = '905551112233';
const BORA = '905554445566';

const flowOf = (value: object): FlowDefinition => flowDefinitionSchema.parse(value);

describe.skipIf(!url)('testing bot flows for real on PostgreSQL', () => {
  let prisma: typeof Client;
  let actions: typeof ActionsModule;
  let flowActions: typeof FlowActionsModule;
  const bots: string[] = [];
  const users: string[] = [];
  const sent: Sent[] = [];
  const refuse = { to: '', run: null as (() => void) | null };
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { fetch: globalThis.fetch, url: process.env.WIZMONI_URL };
  let ids = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    actions = await import('@/features/bots/test-actions');
    flowActions = await import('@/features/bots/flow-actions');
    const { tempo } = await import('@/features/bots/whatsapp/pace');
    tempo.scale = 0;
    const owner = await prisma.user.create({ data: { email: `live-${suffix}@example.test`, name: 'Live Tester', passwordHash: 'x', role: 'OWNER' } });
    users.push(owner.id);
    fake.user = { id: owner.id, email: owner.email, name: owner.name, role: 'OWNER', locale: 'en' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: RequestInit = {}) => {
        const body = (init.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
        const gateway = String(target).includes('/wa/message');
        if (body.status === 'read') return Response.json({ success: true });
        if (refuse.to && body.to === `+${refuse.to}`) return Response.json({ error: { message: 'Recipient phone number not in allowed list', code: 131030 } }, { status: 401 });
        ids += 1;
        const interactive = body.interactive as { body?: { text: string } } | undefined;
        sent.push({ to: String(body.to).replace(/^\+/, ''), type: String(body.type), text: (body.text as { body?: string } | undefined)?.body ?? interactive?.body?.text ?? '', body });
        refuse.run?.();
        const messages = [{ id: `wamid.live.${suffix}.${ids}` }];
        return Response.json(gateway ? { isSuccess: true, data: { messages } } : { messages });
      }),
    );
  });

  beforeEach(() => {
    sent.length = 0;
    fake.after.length = 0;
    fake.asked = 0;
    refuse.to = '';
    refuse.run = null;
  });

  afterAll(async () => {
    vi.stubGlobal('fetch', saved.fetch);
    if (saved.url === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  async function settle(): Promise<void> {
    while (fake.after.length) await fake.after.shift()?.();
  }

  async function makeBot(via: 'meta' | 'gateway' = 'meta', change: { enabled?: boolean; config?: object; settings?: object } = {}) {
    const { encryptJson } = await import('@/services/auth/crypto');
    const { botConfigSchema } = await import('@/core/bots/model');
    const { whatsappStoredSchema } = await import('@/core/whatsapp/model');
    const enabled = change.enabled ?? true;
    const bot = await prisma.bot.create({ data: { name: `Live ${suffix} ${bots.length}`, purpose: 'support', audience: 'external', enabled, config: botConfigSchema.parse({ language: 'tr', ...change.config }) } });
    bots.push(bot.id);
    const settings = whatsappStoredSchema.parse({ ...(via === 'meta' ? { via, phoneNumberId: '106540352242922', displayPhone: '+90 555 123 45 67' } : { via, phone: GATEWAY_PHONE }), ...change.settings });
    const secret = via === 'meta' ? { accessToken: `EAAG${'t'.repeat(60)}`, appSecret: APP_SECRET, verifyToken: 'v'.repeat(24) } : { apiKey: `sk_test_${'g'.repeat(32)}`, webhookSecret: WEBHOOK_SECRET };
    const channel = await prisma.botChannel.create({ data: { botId: bot.id, provider: 'whatsapp', enabled, config: settings, secret: encryptJson(secret), externalId: `live:${suffix}:${bots.length}`, status: 'connected' } });
    return { botId: bot.id, channelId: channel.id, via };
  }

  async function addFlow(botId: string, name: string, definition: FlowDefinition, live = true): Promise<string> {
    const { createFlows, publishFlow, setFlowEnabled } = await import('@/services/bots/flows');
    const [flow] = await createFlows(botId, [{ name, description: '', definition }], 'tester');
    if (live) {
      await publishFlow(botId, flow.id, flow.revision);
      await setFlowEnabled(botId, flow.id, true);
    }
    return flow.id;
  }

  async function deliver(channelId: string, value: object): Promise<void> {
    const { receiveWhatsApp } = await import('@/features/bots/whatsapp/webhook');
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: GATEWAY_PHONE, phone_number_id: '106540352242922' }, ...value } }] }] }));
    const received = await receiveWhatsApp(channelId, raw, { signature: `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`, authorization: `Bearer ${WEBHOOK_SECRET}` });
    expect(received.status).toBe(200);
    await received.work?.();
  }

  async function write(channelId: string, body: string, from = AYSE): Promise<void> {
    ids += 1;
    await deliver(channelId, { contacts: [{ wa_id: from, profile: { name: 'Ayşe Demir' } }], messages: [{ from, id: `wamid.in.${suffix}.${ids}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] });
  }

  async function start(bot: { botId: string; channelId: string }, input: Partial<LiveTestInput> & Pick<LiveTestInput, 'parts'>): Promise<string> {
    const made = await actions.startLiveTestAction(bot.botId, { channelId: bot.channelId, start: 'now', numbers: [{ name: 'Ayşe', phone: '+90 555 111 22 33' }], values: {}, ...input });
    if ('error' in made) throw new Error(`${made.error} ${made.detail ?? ''}`);
    await settle();
    return made.id;
  }

  async function look(id: string, index = 0): Promise<{ test: TestView; talk: Awaited<ReturnType<typeof talkOf>> }> {
    const { testView } = await import('@/services/bots/tests');
    const test = await testView(id);
    if (!test) throw new Error('test');
    return { test, talk: await talkOf(id, test.targets[index].id) };
  }

  async function talkOf(id: string, target: string) {
    const { testTalk } = await import('@/services/bots/tests');
    const talk = await testTalk(id, target);
    if (!talk) throw new Error('talk');
    return talk;
  }

  async function answer(bot: { botId: string }, id: string, input: PersonInput, index = 0): Promise<void> {
    const { test } = await look(id, index);
    expect(await actions.answerTestAction(bot.botId, id, test.targets[index].id, input)).toHaveProperty('ok');
    await settle();
  }

  async function move(bot: { botId: string }, id: string, change: TestMove): Promise<void> {
    expect(await actions.moveTestAction(bot.botId, id, 'all', change)).toHaveProperty('ok');
    await settle();
  }

  const hello = (text = 'Merhaba {{first_name}}') =>
    flowOf({
      settings: { words: ['SELAM'], menuTo: 'hi', menuWords: ['menü'] },
      start: 'hi',
      steps: [
        { id: 'hi', kind: 'message', name: 'Karşılama', text, action: { type: 'buttons', options: [{ id: 'go', label: 'Devam', to: 'ask' }] } },
        { id: 'ask', kind: 'ask', name: 'Şehir', text: 'Hangi şehir?', type: 'text', saveAs: 'city', next: 'bye' },
        { id: 'bye', kind: 'message', name: 'Son', text: '{{city}} kaydedildi', next: '' },
      ],
    });
  const track = () => flowOf({ settings: { words: ['TAKIP'] }, start: 'note', steps: [{ id: 'note', kind: 'message', name: 'Bilgi', text: '{{city|?}} için {{order|?}} yolda', next: '' }] });

  it.each(['meta', 'gateway'] as const)('plays an unpublished flow to a real number over %s and lets the panel answer for the person', async (via) => {
    const bot = await makeBot(via, { enabled: false });
    const flow = await addFlow(bot.botId, 'Karşılama', hello(), false);
    const id = await start(bot, { parts: [{ flow }], keep: true });
    expect(sent).toMatchObject([{ to: AYSE, type: 'interactive', text: 'Merhaba Ayşe' }]);
    let view = await look(id);
    expect(view.test).toMatchObject({ active: true, start: 'now', channel: { via, phone: GATEWAY_PHONE }, parts: [{ flow, name: 'Karşılama' }], by: 'Live Tester' });
    expect(view.test.targets[0]).toMatchObject({ name: 'Ayşe', phone: AYSE, state: 'running', step: 'hi', stepName: 'Karşılama', waiting: { for: 'choice' } });
    expect(view.talk.entries).toMatchObject([{ from: 'bot', flow, step: 'hi', out: { type: 'buttons', options: [{ label: 'Devam' }] }, panel: false }]);

    await write(bot.channelId, 'devam');
    expect(sent.at(-1)).toMatchObject({ to: AYSE, type: 'text', text: 'Hangi şehir?' });
    await answer(bot, id, { type: 'text', text: 'İzmir' });
    expect(sent.at(-1)?.text).toBe('İzmir kaydedildi');
    view = await look(id);
    expect(view.test.targets[0]).toMatchObject({ state: 'done', waiting: null });
    expect(view.talk.entries.map((entry) => [entry.from, entry.text, entry.panel])).toEqual([
      ['bot', expect.stringContaining('Merhaba Ayşe'), false],
      ['person', 'devam', false],
      ['bot', 'Hangi şehir?', false],
      ['person', 'İzmir', true],
      ['bot', 'İzmir kaydedildi', false],
    ]);
    expect(view.talk.values).toContainEqual({ name: 'city', value: 'İzmir' });
    expect(fake.asked).toBe(0);

    const { flowStats, flowRuns } = await import('@/services/bots/flows');
    const { listConversations } = await import('@/services/bots/conversation-reads');
    expect((await flowStats(bot.botId)).get(flow)).toBeUndefined();
    expect((await flowRuns(bot.botId, flow, {})).items).toEqual([]);
    expect(await prisma.botFlowVisit.count({ where: { run: { botId: bot.botId } } })).toBe(0);
    expect((await listConversations(bot.botId, {})).items).toEqual([]);
    const { numbers, tests } = await actions.testDeskAction(bot.botId);
    expect(numbers).toMatchObject([{ name: 'Ayşe', phone: AYSE, heard: { [bot.channelId]: expect.any(Number) } }]);
    expect(tests.map((test) => test.id)).toEqual([id]);
    const [log] = await prisma.auditEvent.findMany({ where: { kind: 'bots.flow.tested', userId: fake.user?.id }, orderBy: { at: 'desc' }, take: 1 });
    expect(log.detail).toMatchObject({ flows: ['Karşılama'], numbers: 1, start: 'now', via });
    expect(JSON.stringify(log.detail)).not.toContain(AYSE);
  });

  it('runs flows one after another, carries what was saved and starts over from any of them', async () => {
    const bot = await makeBot();
    const first = await addFlow(bot.botId, 'Karşılama', hello());
    const second = await addFlow(bot.botId, 'Takip', track());
    const id = await start(bot, { parts: [{ flow: first, from: 'ask' }, { flow: second }], values: { order: 'A-17' } });
    expect(sent.map((item) => item.text)).toEqual(['Hangi şehir?']);
    await answer(bot, id, { type: 'text', text: 'Bursa' });
    expect(sent.map((item) => item.text)).toEqual(['Hangi şehir?', 'Bursa kaydedildi', 'Bursa için A-17 yolda']);
    let view = await look(id);
    expect(view.test.targets[0]).toMatchObject({ state: 'done', part: 1 });
    expect(view.talk.entries.filter((entry) => entry.event === 'testPart').map((entry) => entry.text)).toEqual(['1/2: Karşılama', '2/2: Takip']);

    await move(bot, id, { type: 'start', part: 1, keep: true });
    expect(sent.at(-1)?.text).toBe('Bursa için A-17 yolda');
    await move(bot, id, { type: 'start', part: 1, keep: false });
    expect(sent.at(-1)?.text).toBe('? için A-17 yolda');
    await move(bot, id, { type: 'start', part: 0, keep: false });
    expect(sent.at(-1)?.text).toBe('Hangi şehir?');
    await move(bot, id, { type: 'stop' });
    view = await look(id);
    expect(view.test.targets[0].state).toBe('stopped');
    expect(await prisma.botFlowRun.count({ where: { testId: id, status: 'active' } })).toBe(0);
  });

  it('plays only the chosen part to every number and keeps the numbers apart', async () => {
    const bot = await makeBot();
    const flow = await addFlow(bot.botId, 'Karşılama', hello());
    const id = await start(bot, {
      parts: [{ flow, from: 'ask', to: 'ask' }],
      numbers: [
        { name: 'Ayşe', phone: AYSE },
        { name: 'Bora', phone: BORA },
        { name: 'Ayşe', phone: `+${AYSE}` },
      ],
    });
    expect(sent.map((item) => item.to).sort()).toEqual([AYSE, BORA]);
    await write(bot.channelId, 'Ankara', BORA);
    const { test } = await look(id);
    expect(test.targets.map((target) => [target.phone, target.state])).toEqual([
      [AYSE, 'running'],
      [BORA, 'done'],
    ]);
    expect(sent).toHaveLength(2);
  });

  it('waits for the person when asked to and then leaves the number as it was', async () => {
    const bot = await makeBot('meta', { settings: { contacts: 'list', allowList: ['905550000001'] } });
    const flow = await addFlow(bot.botId, 'Karşılama', hello());
    const id = await start(bot, { parts: [{ flow }], start: 'message' });
    expect(sent).toEqual([]);
    expect((await look(id)).test.targets[0]).toMatchObject({ state: 'waiting', conversationId: null });
    await write(bot.channelId, 'Herhangi bir şey');
    expect(sent.map((item) => item.text)).toEqual(['Merhaba Ayşe']);
    await write(bot.channelId, 'Kargom nerede?');
    expect(fake.asked).toBe(0);
    expect(await actions.endTestAction(bot.botId, id)).toEqual({ ok: 'botflow.live.ended' });
    sent.length = 0;
    await write(bot.channelId, 'SELAM');
    expect(sent).toEqual([]);
    const view = await look(id);
    expect(view.test).toMatchObject({ active: false, targets: [{ state: 'stopped', waiting: null }] });
    expect(await actions.answerTestAction(bot.botId, id, view.test.targets[0].id, { type: 'text', text: 'x' })).toEqual({ error: 'botflow.live.error.over' });
  });

  it('says why a number got nothing and stops sending when the test ends', async () => {
    const bot = await makeBot();
    const flow = await addFlow(bot.botId, 'Uzun', flowOf({ start: 'a', steps: [{ id: 'a', kind: 'message', name: 'A', text: 'bir', next: 'b' }, { id: 'b', kind: 'message', name: 'B', text: 'iki', next: 'c' }, { id: 'c', kind: 'message', name: 'C', text: 'üç', next: '' }] }));
    refuse.to = AYSE;
    const failed = await start(bot, { parts: [{ flow }] });
    expect((await look(failed)).test.targets[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('131030') });
    refuse.to = '';
    const { finishTest } = await import('@/features/bots/whatsapp/live-test');
    const made = await actions.startLiveTestAction(bot.botId, { channelId: bot.channelId, start: 'now', parts: [{ flow }], numbers: [{ phone: BORA }], values: {} });
    if ('error' in made) throw new Error(made.error);
    refuse.run = () => void finishTest(bot.botId, made.id);
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sent.length).toBeLessThan(3);
    expect((await look(made.id)).test).toMatchObject({ active: false, targets: [{ state: 'stopped' }] });
  });

  it('refuses what cannot be tested', async () => {
    const bot = await makeBot();
    const other = await makeBot();
    const flow = await addFlow(bot.botId, 'Karşılama', hello());
    const empty = await addFlow(bot.botId, 'Boş', flowOf({ start: '', steps: [] }), false);
    const base: LiveTestInput = { channelId: bot.channelId, start: 'now', parts: [{ flow }], numbers: [{ phone: AYSE }], values: {} };
    const ask = (change: Partial<LiveTestInput>) => actions.startLiveTestAction(bot.botId, { ...base, ...change });
    expect(await ask({ channelId: other.channelId })).toEqual({ error: 'botflow.live.error.channel' });
    expect(await ask({ numbers: [{ phone: '0555 111 22 33' }] })).toEqual({ error: 'botflow.live.error.phone' });
    expect(await ask({ numbers: [] })).toEqual({ error: 'botflow.live.error.numbers' });
    expect(await ask({ parts: [{ flow: empty }] })).toEqual({ error: 'botflow.live.error.part.empty', detail: 'Boş' });
    expect(await ask({ parts: [{ flow, from: 'bye', to: 'hi' }] })).toEqual({ error: 'botflow.live.error.part.apart', detail: 'Karşılama' });
    expect(await ask({ parts: [{ flow: 'missing' }] })).toEqual({ error: 'botflow.live.error.gone' });
    expect(sent).toEqual([]);
  });

  it('follows the schedule of a flow and lets a pause finish or stop what is running', async () => {
    const bot = await makeBot('meta', { config: { outside: 'flows', greeting: 'Hoş geldiniz' } });
    const flow = await addFlow(bot.botId, 'Karşılama', hello());
    await write(bot.channelId, 'SELAM');
    expect(sent.at(-1)?.text).toBe('Merhaba Ayşe');

    expect(await flowActions.pauseFlowAction(bot.botId, flow, { until: null, running: 'finish' })).toMatchObject({ timing: { pause: { until: null, running: 'finish' } } });
    await write(bot.channelId, 'devam');
    expect(sent.at(-1)?.text).toBe('Hangi şehir?');
    await write(bot.channelId, 'Van');
    expect(sent.at(-1)?.text).toBe('Van kaydedildi');

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    expect(await flowActions.saveFlowTimingAction(bot.botId, flow, { zone: 'Europe/Istanbul', from: tomorrow, until: null, windows: [], running: 'stop', closedText: 'Kampanya henüz başlamadı.' })).toHaveProperty('timing');
    expect(await flowActions.resumeFlowAction(bot.botId, flow)).toMatchObject({ timing: { pause: null } });
    await write(bot.channelId, 'SELAM');
    expect(sent.at(-1)?.text).toBe('Kampanya henüz başlamadı.');
    await write(bot.channelId, 'menü');
    expect(sent.at(-1)?.text).toBe('Kampanya henüz başlamadı.');

    const id = await start(bot, { parts: [{ flow }], numbers: [{ phone: BORA, name: 'Bora' }] });
    expect(sent.at(-1)).toMatchObject({ to: BORA, text: 'Merhaba Bora' });
    await actions.endTestAction(bot.botId, id);

    expect(await flowActions.saveFlowTimingAction(bot.botId, flow, { from: tomorrow, until: new Date().toISOString() })).toEqual({ error: 'botflow.timing.error.order' });
    expect(await flowActions.pauseFlowAction(bot.botId, flow, { until: new Date(Date.now() - 1000).toISOString(), running: 'finish' })).toEqual({ error: 'botflow.timing.error.past' });
    expect(await flowActions.saveFlowTimingAction(bot.botId, flow, {})).toMatchObject({ timing: { from: null, windows: [] } });
    await write(bot.channelId, 'SELAM');
    expect(sent.at(-1)?.text).toBe('Merhaba Ayşe');
    await flowActions.pauseFlowAction(bot.botId, flow, { until: null, running: 'stop' });
    const before = sent.length;
    await write(bot.channelId, 'devam');
    expect(sent.slice(before).map((item) => item.text)).toEqual([expect.stringContaining('yardımcı olamıyorum')]);
    expect(await prisma.botFlowRun.count({ where: { botId: bot.botId, status: 'active' } })).toBe(0);
  });
});
