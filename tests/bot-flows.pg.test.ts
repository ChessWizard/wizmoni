import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlowDefinition } from '@/core/botflow/model';
import { flowDefinitionSchema } from '@/core/botflow/model';
import type { prisma as Client } from '@/services/db/client';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';
import type * as EnginesModule from '@/services/claude/engines';
import type * as FetchModule from '@/services/knowledge/fetch';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  calls: [] as { system: string; context: string; question: string; tools: string[] }[],
  plan: [] as { name: string; input: Record<string, unknown> }[],
  reply: 'Kargonuz yolda.',
  pick: 'sales',
  key: 'sk-ant-test' as string | null,
  requests: [] as { url: string; method?: string; headers?: Record<string, string>; text?: string }[],
  response: { status: 200, text: '{"order":{"id":"A-17","total":249.9}}' },
  after: [] as (() => Promise<void>)[],
  during: null as (() => Promise<void>) | null,
}));

vi.mock('next/server', () => ({
  after: (work: () => Promise<void>) => {
    fake.after.push(work);
  },
}));

vi.mock('@/services/settings/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsModule>()),
  anthropicKey: vi.fn(async () => ({ key: fake.key, source: 'settings' as const })),
}));

vi.mock('@/services/knowledge/fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof FetchModule>()),
  safeFetch: vi.fn(async (target: string, init: { method?: string; headers?: Record<string, string>; text?: string }) => {
    fake.requests.push({ url: target, ...init });
    await fake.during?.();
    return { status: fake.response.status, url: target, headers: {}, contentType: 'application/json', text: fake.response.text, complete: true };
  }),
}));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { system: string; context: string; question: string; tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    fake.calls.push({ system: input.system, context: input.context, question: input.question, tools: (input.tools?.definitions ?? []).map((tool) => tool.name) });
    for (const step of fake.plan) if (input.tools) await input.tools.run(step.name, step.input);
    yield { kind: 'done', text: fake.reply, meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5 } };
  },
  structuredCall: vi.fn(async () => ({ result: { choice: fake.pick }, text: '', model: 'claude-test' })),
}));

interface Sent {
  url: string;
  body: Record<string, unknown>;
}

const NUMBER = '106540352242922';
const GATEWAY_PHONE = '905551234567';
const APP_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const WEBHOOK_SECRET = 'w'.repeat(32);
const PERSON = '905551112233';

const flowOf = (value: object): FlowDefinition => flowDefinitionSchema.parse(value);

describe.skipIf(!url)('whatsapp flows on PostgreSQL', () => {
  let prisma: typeof Client;
  const bots: string[] = [];
  const sent: Sent[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { fetch: globalThis.fetch, url: process.env.WIZMONI_URL };
  const refuse = { type: '', code: 131009, status: 400 };
  const late = { type: '', run: (id: string): void => void id };
  let ids = 0;
  let clock = 1_766_000_000;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    const { tempo } = await import('@/features/bots/whatsapp/pace');
    tempo.scale = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: RequestInit = {}) => {
        const body = (init.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
        const gateway = String(target).includes('/wa/message');
        if (body.status === 'read') return Response.json({ success: true });
        if (refuse.type && (body.type === refuse.type || (body.interactive as { type?: string } | undefined)?.type === refuse.type))
          return gateway ? Response.json({ isSuccess: false, errors: { code: 'GW_001', description: 'not accepted' } }, { status: refuse.status }) : Response.json({ error: { message: 'not accepted', code: refuse.code } }, { status: refuse.status });
        sent.push({ url: String(target), body });
        ids += 1;
        const messages = [{ id: `wamid.out.${suffix}.${ids}` }];
        if (late.type && body.type === late.type) late.run(messages[0].id);
        return Response.json(gateway ? { isSuccess: true, data: { messages } } : { messages });
      }),
    );
  });

  beforeEach(() => {
    sent.length = 0;
    fake.calls.length = 0;
    fake.plan = [];
    fake.requests.length = 0;
    fake.after.length = 0;
    fake.key = 'sk-ant-test';
    refuse.type = '';
    refuse.status = 400;
    late.type = '';
    fake.during = null;
  });

  afterAll(async () => {
    vi.stubGlobal('fetch', saved.fetch);
    if (saved.url === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    await prisma.$disconnect();
  });

  async function makeBot(via: 'meta' | 'gateway', config: object = {}): Promise<{ botId: string; channelId: string }> {
    const { encryptJson } = await import('@/services/auth/crypto');
    const { botConfigSchema } = await import('@/core/bots/model');
    const { whatsappStoredSchema } = await import('@/core/whatsapp/model');
    const bot = await prisma.bot.create({ data: { name: `Flow ${via} ${suffix} ${bots.length}`, purpose: 'support', audience: 'external', enabled: true, config: botConfigSchema.parse(config) } });
    bots.push(bot.id);
    const settings = whatsappStoredSchema.parse(via === 'meta' ? { via, phoneNumberId: NUMBER, displayPhone: '+90 555 123 45 67' } : { via, phone: GATEWAY_PHONE });
    const secret = via === 'meta' ? { accessToken: `EAAG${'t'.repeat(60)}`, appSecret: APP_SECRET, verifyToken: 'v'.repeat(24) } : { apiKey: `sk_test_${'g'.repeat(32)}`, webhookSecret: WEBHOOK_SECRET };
    const channel = await prisma.botChannel.create({ data: { botId: bot.id, provider: 'whatsapp', enabled: true, config: settings, secret: encryptJson(secret), externalId: `${via}:${suffix}:${bots.length}`, status: 'connected' } });
    return { botId: bot.id, channelId: channel.id };
  }

  async function addFlow(botId: string, name: string, definition: FlowDefinition, description = ''): Promise<string> {
    const { createFlows, publishFlow, setFlowEnabled } = await import('@/services/bots/flows');
    const [flow] = await createFlows(botId, [{ name, description, definition }], 'tester');
    await publishFlow(botId, flow.id, flow.revision);
    await setFlowEnabled(botId, flow.id, true);
    return flow.id;
  }

  async function deliver(via: 'meta' | 'gateway', channelId: string, value: object): Promise<void> {
    const { receiveWhatsApp } = await import('@/features/bots/whatsapp/webhook');
    const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: GATEWAY_PHONE, phone_number_id: NUMBER }, ...value } }] }] }));
    const received = await receiveWhatsApp(channelId, raw, { signature: `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`, authorization: `Bearer ${WEBHOOK_SECRET}` });
    expect(received.status).toBe(200);
    await received.work?.();
  }

  async function write(via: 'meta' | 'gateway', channelId: string, message: object, from = PERSON): Promise<void> {
    ids += 1;
    clock += 60;
    await deliver(via, channelId, { contacts: [{ wa_id: from, profile: { name: 'Ayşe Demir' } }], messages: [{ from, id: `wamid.in.${suffix}.${ids}`, timestamp: String(clock), ...message }] });
  }

  const text = (body: string) => ({ type: 'text', text: { body } });
  const tap = (id: string, title: string) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
  const last = () => sent.at(-1)?.body as { type: string; interactive?: { type: string; body: { text: string }; action: Record<string, unknown> }; text?: { body: string }; template?: Record<string, unknown> };
  const buttons = () => (last().interactive?.action.buttons as { reply: { id: string; title: string } }[]).map((item) => item.reply);

  const tour = () =>
    flowOf({
      settings: { words: ['TUR'], menuTo: 'pick', menuWords: ['menü'], backWords: ['geri'], stopWords: ['dur'], stopText: 'Tur durdu.', hint: 'Kısa ürün turu' },
      start: 'welcome',
      steps: [
        { id: 'welcome', kind: 'message', name: 'Karşılama', text: 'Merhaba {{first_name}}!', action: { type: 'buttons', options: [{ id: 'go', label: 'Başlayalım', to: 'pick' }, { id: 'later', label: 'Sonra', to: 'bye' }] } },
        { id: 'pick', kind: 'message', name: 'Menü', mark: 'Menü', text: 'Bir konu seçin.', action: { type: 'list', button: 'Seç', sections: [{ title: 'Konular', options: [{ id: 'mail', label: 'Haber bülteni', text: 'E-posta ile', to: 'mail' }, { id: 'demo', label: 'Canlı demo', to: 'bye' }] }] } },
        { id: 'mail', kind: 'ask', name: 'E-posta', text: 'E-postanız nedir?', type: 'email', saveAs: 'mail', next: 'bye' },
        { id: 'bye', kind: 'end', text: 'Teşekkürler {{mail|}}. Tamamlanan: {{completed}}' },
      ],
    });

  it.each(['meta', 'gateway'] as const)('starts with its word, follows taps and typed answers and finishes over %s', async (via) => {
    const { channelId, botId } = await makeBot(via);
    const flowId = await addFlow(botId, 'Ürün turu', tour());
    await write(via, channelId, text('tur'));
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain(via === 'meta' ? 'graph.facebook.com' : '/wa/message');
    expect(sent[0].body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: `+${PERSON}`,
      type: 'interactive',
      interactive: { type: 'button', body: { text: 'Merhaba Ayşe!' }, action: { buttons: [{ type: 'reply', reply: { id: `wz:${flowId}:welcome:go`, title: 'Başlayalım' } }, { type: 'reply', reply: { id: `wz:${flowId}:welcome:later`, title: 'Sonra' } }] } },
    });
    await write(via, channelId, tap(`wz:${flowId}:welcome:go`, 'Başlayalım'));
    expect(last().interactive).toMatchObject({ type: 'list', body: { text: 'Bir konu seçin.' } });
    await write(via, channelId, tap(`wz:${flowId}:welcome:go`, 'Başlayalım'));
    expect(sent).toHaveLength(2);
    await write(via, channelId, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: `wz:${flowId}:pick:mail`, title: 'Haber bülteni' } } });
    expect(last().text?.body).toBe('E-postanız nedir?');
    await write(via, channelId, text('ayse'));
    expect(last().text?.body).toContain('e-posta');
    await write(via, channelId, text('Ayse@Example.test'));
    expect(last().text?.body).toBe('Teşekkürler ayse@example.test. Tamamlanan: Menü');
    expect(fake.calls).toHaveLength(0);

    const [run] = await prisma.botFlowRun.findMany({ where: { botId }, include: { visits: true } });
    expect(run).toMatchObject({ status: 'done', flowId, startedBy: 'word', step: 'bye', wakeAt: null });
    expect(run.endedAt).not.toBeNull();
    expect(run.visits.map((visit) => visit.stepId).sort()).toEqual(['bye', 'mail', 'pick', 'welcome']);
    const messages = await prisma.botMessage.findMany({ where: { conversation: { botId } }, orderBy: { createdAt: 'asc' } });
    expect(messages.filter((message) => message.role === 'bot')).toHaveLength(5);
    expect(messages.find((message) => message.role === 'bot')?.meta).toMatchObject({ place: { flow: 'Ürün turu', step: 'Karşılama' }, out: { type: 'buttons', options: ['Başlayalım', 'Sonra'] } });

    await write(via, channelId, text('Menü'));
    expect(last().interactive).toMatchObject({ type: 'list' });
    const again = await prisma.botFlowRun.findFirstOrThrow({ where: { botId, status: 'active' } });
    expect(again.startedBy).toBe('menu');
    expect((again.state as { marks: string[] }).marks).toEqual(['Menü']);
    await write(via, channelId, text('DUR'));
    expect(last().text?.body).toBe('Tur durdu.');
    expect(await prisma.botFlowRun.count({ where: { botId, status: 'active' } })).toBe(0);
  });

  it('lets the bot answer questions outside the flow and then shows the step again', async () => {
    const { channelId, botId } = await makeBot('gateway');
    await addFlow(botId, 'Ürün turu', tour(), 'Ürünü iki dakikada tanıtır');
    await write('gateway', channelId, text('TUR'));
    await write('gateway', channelId, text('Kargom nerede?'));
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].context).toContain('in the middle of the guided flow "Ürün turu"');
    expect(fake.calls[0].system).toContain('- "Ürün turu": Ürünü iki dakikada tanıtır');
    expect(fake.calls[0].tools).toEqual(expect.arrayContaining(['start_flow', 'offer_flows']));
    expect(sent.map((item) => (item.body as { type: string }).type)).toEqual(['interactive', 'text', 'interactive']);
    expect(last().interactive?.body.text).toBe('Devam etmek için lütfen seçeneklerden birini seçin.');
    await write('gateway', channelId, text('başlayalım'));
    expect(last().interactive).toMatchObject({ type: 'list' });
  });

  it('offers its flows when it greets and starts the one Claude picks', async () => {
    const { channelId, botId } = await makeBot('meta', { greeting: 'Ben Deniz.', language: 'tr', flowIntro: 'İsterseniz turu başlatın:' });
    const flowId = await addFlow(botId, 'Ürün turu', tour());
    await write('meta', channelId, text('Merhaba'));
    expect(sent).toHaveLength(2);
    expect(last().interactive).toMatchObject({ type: 'button', body: { text: 'Kargonuz yolda.\n\nİsterseniz turu başlatın:' } });
    expect(buttons()).toEqual([{ id: `wz:${flowId}:@start:offer`, title: 'Ürün turu' }]);
    await write('meta', channelId, text('Teşekkürler'));
    expect(last().type).toBe('text');
    fake.plan = [{ name: 'start_flow', input: { flow: 'Ürün turu' } }];
    fake.reply = 'Hemen başlatıyorum.';
    await write('meta', channelId, text('Beni gezdirir misin'));
    fake.reply = 'Kargonuz yolda.';
    expect(sent.slice(-2).map((item) => (item.body as { type: string }).type)).toEqual(['text', 'interactive']);
    expect((await prisma.botFlowRun.findFirstOrThrow({ where: { botId } })).startedBy).toBe('claude');
    fake.plan = [];
    await write('meta', channelId, tap(`wz:${flowId}:@start:offer`, 'Ürün turu'));
    expect(await prisma.botFlowRun.groupBy({ by: ['status'], where: { botId }, _count: true, orderBy: { status: 'asc' } })).toEqual([
      { status: 'active', _count: 1 },
      { status: 'replaced', _count: 1 },
    ]);
  });

  it('works without Claude when it only follows its flows', async () => {
    const { channelId, botId } = await makeBot('gateway', { outside: 'flows', greeting: 'Merhaba!', flowIntro: 'Nereden başlayalım?' });
    const flowId = await addFlow(botId, 'Ürün turu', tour());
    fake.key = null;
    await write('gateway', channelId, text('selam'));
    expect(sent).toHaveLength(1);
    expect(last().interactive?.body.text).toBe('Merhaba!\n\nNereden başlayalım?');
    await write('gateway', channelId, text('selam'));
    expect(last().interactive?.body.text).toBe('Nereden başlayalım?');
    await write('gateway', channelId, tap(`wz:${flowId}:@start:offer`, 'Ürün turu'));
    await write('gateway', channelId, text('bir şey soracağım'));
    expect(last().interactive?.body.text).toBe('Devam etmek için lütfen seçeneklerden birini seçin.');
    expect(fake.calls).toHaveLength(0);
    expect(await prisma.botUsage.findMany({ where: { botId }, select: { key: true, messages: true } })).toEqual([{ key: `flow:${PERSON}`, messages: 4 }]);
  });

  it('calls outside systems with secrets that never reach a message or the stored run', async () => {
    const { saveFlowSecret } = await import('@/services/bots/flows');
    const { channelId, botId } = await makeBot('gateway');
    await saveFlowSecret(botId, 'ORDERS', 'top-secret-value');
    await addFlow(
      botId,
      'Sipariş',
      flowOf({
        settings: { words: ['sipariş'] },
        start: 'code',
        steps: [
          { id: 'code', kind: 'set', values: [{ name: 'pin', type: 'code', value: '######', secret: true }], next: 'call' },
          { id: 'call', kind: 'request', method: 'POST', url: 'https://orders.example.test/v1/orders?who={{phone}}', headers: [{ name: 'Authorization', value: 'Bearer {{secret.ORDERS}}' }], body: '{"name":"{{name}}","callback":"{{event_link}}"}', save: [{ path: 'order.id', name: 'order' }, { path: 'order.total', name: 'total' }], next: 'say', onFail: 'sorry' },
          { id: 'say', kind: 'message', text: 'Sipariş {{order}} hazır: {{total|number}} TL. PIN {{pin}}', next: 'paid' },
          { id: 'paid', kind: 'wait', until: 'event', amount: 10, unit: 'minutes', next: 'thanks', late: 'sorry' },
          { id: 'thanks', kind: 'end', text: 'Ödeme alındı: {{receipt}}' },
          { id: 'sorry', kind: 'end', text: 'Şu anda sipariş alamıyoruz.' },
        ],
      }),
    );
    await write('gateway', channelId, text('Sipariş'));
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ url: `https://orders.example.test/v1/orders?who=%2B${PERSON}`, method: 'POST', headers: { authorization: 'Bearer top-secret-value' } });
    const callback = (JSON.parse(fake.requests[0].text ?? '{}') as { name: string; callback: string }).callback;
    expect(callback).toMatch(/^https:\/\/wizmoni\.example\.test\/api\/bots\/events\//);
    const said = last().text?.body ?? '';
    expect(said).toMatch(/^Sipariş A-17 hazır: 249,9 TL\. PIN \d{6}$/);
    const pin = said.slice(-6);
    const run = await prisma.botFlowRun.findFirstOrThrow({ where: { botId } });
    expect(JSON.stringify(run.state)).not.toContain(pin);
    expect(run.sealed).toMatch(/^v1\./);
    const stored = JSON.stringify(await prisma.botMessage.findMany({ where: { conversation: { botId } } }));
    expect(stored).not.toContain(pin);
    expect(stored).not.toContain('top-secret-value');

    const { POST } = await import('@/app/api/bots/events/[token]/route');
    const token = callback.slice(callback.lastIndexOf('/') + 1);
    const call = (value: string, body: string) => POST(new Request(`https://wizmoni.example.test/api/bots/events/${value}`, { method: 'POST', body }), { params: Promise.resolve({ token: value }) });
    const signed = token.lastIndexOf('.') + 1;
    expect((await call(`${token.slice(0, signed)}${token[signed] === 'A' ? 'B' : 'A'}${token.slice(signed + 1)}`, '{}')).status).toBe(404);
    expect((await call(token, '{oops')).status).toBe(400);
    expect((await call(token, '{"receipt":"R-9","Bad Key":1}')).status).toBe(202);
    await fake.after.pop()?.();
    expect(last().text?.body).toBe('Ödeme alındı: R-9');
    expect((await call(token, '{}')).status).toBe(409);

    fake.response.status = 500;
    await write('gateway', channelId, text('Sipariş'));
    fake.response.status = 200;
    expect(last().text?.body).toBe('Şu anda sipariş alamıyoruz.');
    expect(await prisma.botMessage.findFirst({ where: { conversation: { botId }, role: 'note' }, select: { text: true, meta: true } })).toMatchObject({ text: 'HTTP 500', meta: { event: 'flowError' } });
  });

  it('waits for time, delivery and an opened link, and stops at the 24-hour window', async () => {
    const { wakeFlows } = await import('@/features/bots/whatsapp/flow-timers');
    const { channelId, botId } = await makeBot('meta');
    await addFlow(
      botId,
      'Takip',
      flowOf({
        settings: { words: ['takip'], idleMinutes: 10_080 },
        start: 'track',
        steps: [
          { id: 'track', kind: 'message', text: 'Siparişiniz yolda.', action: { type: 'link', label: 'Takip et', url: 'https://shop.example.test/t/{{ref}}', track: true }, next: 'opened' },
          { id: 'opened', kind: 'wait', until: 'open', amount: 1, unit: 'hours', next: 'seen', late: 'late' },
          { id: 'seen', kind: 'message', text: 'Sayfayı açtınız.', next: 'got' },
          { id: 'got', kind: 'wait', until: 'delivered', amount: 5, unit: 'minutes', next: 'status', late: 'late' },
          { id: 'status', kind: 'message', text: 'Durum: {{last_status}}', next: 'pause' },
          { id: 'pause', kind: 'wait', until: 'time', amount: 30, unit: 'hours', next: 'late' },
          { id: 'late', kind: 'end', text: 'Görüşmek üzere.' },
        ],
      }),
    );
    await write('meta', channelId, text('takip'));
    const link = (last().interactive?.action as { parameters: { url: string } }).parameters.url;
    expect(link).toMatch(/^https:\/\/wizmoni\.example\.test\/api\/bots\/go\//);
    expect((await prisma.botMessage.findFirstOrThrow({ where: { conversation: { botId }, role: 'bot' } })).text).not.toContain(link.slice(link.lastIndexOf('/') + 1));

    const { GET } = await import('@/app/api/bots/go/[token]/route');
    const token = link.slice(link.lastIndexOf('/') + 1);
    const open = (agent: string) => GET(new Request(link, { headers: { 'user-agent': agent } }), { params: Promise.resolve({ token }) });
    const preview = await open('WhatsApp/2.24 A');
    expect(preview.status).toBe(302);
    expect(preview.headers.get('location')).toMatch(/^https:\/\/shop\.example\.test\/t\/[A-Z0-9]+$/);
    expect(fake.after).toHaveLength(0);
    expect((await open('Mozilla/5.0 (iPhone) Safari')).status).toBe(302);
    await fake.after.pop()?.();
    expect(last().text?.body).toBe('Sayfayı açtınız.');

    const outgoing = `wamid.out.${suffix}.${ids}`;
    await deliver('meta', channelId, { statuses: [{ id: outgoing, status: 'sent', timestamp: String(clock) }] });
    expect(last().text?.body).toBe('Sayfayı açtınız.');
    await deliver('meta', channelId, { statuses: [{ id: outgoing, status: 'delivered', timestamp: String(clock + 1) }] });
    expect(last().text?.body).toBe('Durum: iletildi');

    const waiting = await prisma.botFlowRun.findFirstOrThrow({ where: { botId } });
    expect(waiting.wakeAt?.getTime() ?? 0).toBeGreaterThan(Date.now() + 29 * 3_600_000);
    expect((await wakeFlows(Date.now())).count).toBe(0);
    const count = sent.length;
    const state = waiting.state as { waiting: { until: number }; inAt: number };
    await prisma.botFlowRun.update({ where: { id: waiting.id }, data: { wakeAt: new Date(Date.now() - 1000), state: { ...state, inAt: Date.now() - 30 * 3_600_000, waiting: { ...state.waiting, until: Date.now() - 1000 } } } });
    const woken = await wakeFlows(Date.now());
    expect(woken.count).toBe(1);
    await woken.done;
    expect(sent).toHaveLength(count);
    expect(await prisma.botFlowRun.findUniqueOrThrow({ where: { id: waiting.id }, select: { status: true, wakeAt: true } })).toMatchObject({ status: 'expired', wakeAt: null });
  });

  it('verifies a one-time code on its own page', async () => {
    const { channelId, botId } = await makeBot('gateway');
    await addFlow(
      botId,
      'Giriş',
      flowOf({
        settings: { words: ['giriş'] },
        start: 'check',
        steps: [
          { id: 'check', kind: 'verify', text: 'Kodu sayfada girin.', button: 'Kodu gir', pageTitle: 'Merhaba {{first_name}} <b>', length: 6, tries: 2, next: 'ok', onFail: 'no' },
          { id: 'ok', kind: 'end', text: 'Doğrulandı.' },
          { id: 'no', kind: 'end', text: 'Kod doğrulanamadı.' },
        ],
      }),
    );
    const { GET, POST } = await import('@/app/api/bots/verify/[token]/route');
    const start = async () => {
      await write('gateway', channelId, text('giriş'));
      const code = /\*(\d{6})\*/.exec((sent.at(-2)?.body as { text: { body: string } }).text.body)?.[1] ?? '';
      const link = (last().interactive?.action as { parameters: { url: string } }).parameters.url;
      const token = link.slice(link.lastIndexOf('/') + 1);
      return { code, token, post: (value: string) => POST(new Request(link, { method: 'POST', body: new URLSearchParams({ code: value }).toString() }), { params: Promise.resolve({ token }) }) };
    };
    const first = await start();
    const page = await GET(new Request('https://wizmoni.example.test/', {}), { params: Promise.resolve({ token: first.token }) });
    const html = await page.text();
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(html).toContain('Merhaba Ayşe &lt;b&gt;');
    expect(html).not.toContain(first.code);
    expect(JSON.stringify(await prisma.botMessage.findMany({ where: { conversation: { botId } } }))).not.toContain(first.code);
    const other = first.code === '000000' ? '111111' : '000000';
    expect(await (await first.post(other)).text()).toContain('Kalan deneme: 1');
    expect(await (await first.post(`${first.code.slice(0, 3)} ${first.code.slice(3)}`)).text()).toContain('Doğrulandı');
    await fake.after.pop()?.();
    expect(last().text?.body).toBe('Doğrulandı.');
    expect(await (await first.post(first.code)).text()).toContain('artık geçerli değil');

    const second = await start();
    const wrong = second.code === '000000' ? '111111' : '000000';
    await second.post(wrong);
    expect(await (await second.post(wrong)).text()).toContain('artık geçerli değil');
    expect(last().text?.body).toBe('Kod doğrulanamadı.');
  });

  it('sends a message again without its picture when WhatsApp reports later that it could not be delivered', async () => {
    const { arrived } = await import('@/features/bots/whatsapp/pace');
    const { channelId, botId } = await makeBot('meta');
    const picture = { kind: 'image', url: 'https://cdn.example.test/missing.png' };
    const flowId = await addFlow(
      botId,
      'Katalog',
      flowOf({
        settings: { words: ['katalog'] },
        start: 'cover',
        steps: [
          { id: 'cover', kind: 'message', text: 'Kapak', header: picture, next: 'pick' },
          { id: 'pick', kind: 'message', text: 'Bir ürün seçin.', header: picture, action: { type: 'buttons', options: [{ id: 'kit', label: 'Kit', to: 'bye' }] } },
          { id: 'bye', kind: 'end', text: 'Teşekkürler.' },
        ],
      }),
    );
    const failure = { code: 131053, title: 'Media upload error', error_data: { details: 'Failed to download' } };
    late.type = 'image';
    late.run = (id) => arrived({ id, state: 'failed', at: Date.now(), error: '#131053 Media upload error' });
    await write('meta', channelId, text('katalog'));
    late.type = '';
    expect(sent.map((item) => (item.body as { type: string }).type)).toEqual(['image', 'text', 'interactive']);
    expect((sent[1].body as { text: { body: string } }).text.body).toBe('Kapak\nhttps://cdn.example.test/missing.png');
    expect(last().interactive).toMatchObject({ type: 'button', header: { type: 'image' } });

    const lost = `wamid.out.${suffix}.${ids}`;
    await deliver('meta', channelId, { statuses: [{ id: lost, status: 'failed', timestamp: String(clock), errors: [failure] }] });
    expect(sent).toHaveLength(4);
    expect(last().interactive).toMatchObject({ type: 'button', body: { text: 'Bir ürün seçin.' } });
    expect(last().interactive).not.toHaveProperty('header');
    expect(await prisma.botMessage.findFirstOrThrow({ where: { externalId: lost }, select: { meta: true } })).toMatchObject({ meta: { delivery: 'failed', deliveryError: '#131053 Media upload error: Failed to download' } });
    await deliver('meta', channelId, { statuses: [{ id: lost, status: 'failed', timestamp: String(clock), errors: [failure] }] });
    expect(sent).toHaveLength(4);
    await write('meta', channelId, tap(`wz:${flowId}:pick:kit`, 'Kit'));
    expect(last().text?.body).toBe('Teşekkürler.');
    expect(await prisma.botFlowRun.findFirstOrThrow({ where: { botId } })).toMatchObject({ status: 'done', error: null });
  });

  it('does not miss a delivery reported while the flow is still busy', async () => {
    const { channelId, botId } = await makeBot('meta');
    await addFlow(
      botId,
      'Kargo',
      flowOf({
        settings: { words: ['kargo'] },
        start: 'hello',
        steps: [
          { id: 'hello', kind: 'message', text: 'Bakıyorum.', next: 'call' },
          { id: 'call', kind: 'request', url: 'https://orders.example.test/v1/state', save: [{ path: 'order.id', name: 'order' }], next: 'got' },
          { id: 'got', kind: 'wait', until: 'delivered', amount: 5, unit: 'minutes', next: 'tell', late: 'sorry' },
          { id: 'tell', kind: 'end', text: 'Kargo {{order}} yolda.' },
          { id: 'sorry', kind: 'end', text: 'Mesaj ulaşmadı.' },
        ],
      }),
    );
    let reported: Promise<void> = Promise.resolve();
    fake.during = async () => {
      reported = deliver('meta', channelId, { statuses: [{ id: `wamid.out.${suffix}.${ids}`, status: 'delivered', timestamp: String(clock) }] });
      await new Promise((resolve) => setTimeout(resolve, 60));
    };
    await write('meta', channelId, text('kargo'));
    fake.during = null;
    await reported;
    expect(sent.map((item) => (item.body as { text: { body: string } }).text.body)).toEqual(['Bakıyorum.', 'Kargo A-17 yolda.']);
    expect(await prisma.botFlowRun.findFirstOrThrow({ where: { botId } })).toMatchObject({ status: 'done' });
  });

  it('answers a start sent twice before the first answer only once', async () => {
    const { channelId, botId } = await makeBot('meta', { outside: 'flows', flowIntro: 'Nereden başlayalım?' });
    const flowId = await addFlow(botId, 'Ürün turu', tour());
    await Promise.all([write('meta', channelId, text('TUR')), write('meta', channelId, text('tur'))]);
    expect(sent).toHaveLength(1);
    await write('meta', channelId, text('dur'));
    await write('meta', channelId, text('selam'));
    const count = sent.length;
    const offer = tap(`wz:${flowId}:@start:offer`, 'Ürün turu');
    await Promise.all([write('meta', channelId, offer), write('meta', channelId, offer)]);
    expect(sent).toHaveLength(count + 1);
    expect(await prisma.botFlowRun.count({ where: { botId } })).toBe(2);
  });

  it('falls back to a simpler message, uses the failure exit and tells the team', async () => {
    const { channelId, botId } = await makeBot('gateway');
    const flowId = await addFlow(
      botId,
      'Vitrin',
      flowOf({
        settings: { words: ['vitrin'] },
        start: 'cards',
        steps: [
          { id: 'cards', kind: 'message', text: 'Ürünler', action: { type: 'cards', cards: ['Kit', 'Çanta'].map((title, index) => ({ id: `c${index}`, title, url: `https://cdn.example.test/${index}.jpg`, options: [{ id: `o${index}`, label: 'İncele', to: 'pick' }] })) }, saveAs: 'product' },
          { id: 'pick', kind: 'claude', use: 'pick', instruction: 'Hangi ekip?', options: [{ id: 'sales', label: 'Satış', to: 'sales' }, { id: 'help', label: 'Destek', to: 'offer' }] },
          { id: 'sales', kind: 'notify', text: '{{name}} {{product}} istiyor', next: 'offer' },
          { id: 'offer', kind: 'template', template: 'demo_offer', language: 'tr', category: 'marketing', text: 'Fırsat', next: 'end', onFail: 'plan-b' },
          { id: 'plan-b', kind: 'message', text: 'Fırsat şu anda gösterilemiyor.', next: 'team' },
          { id: 'team', kind: 'handoff', text: 'Ekip devraldı.', reason: '{{product}}' },
          { id: 'end', kind: 'end' },
        ],
      }),
    );
    refuse.type = 'carousel';
    await write('gateway', channelId, text('vitrin'));
    expect(last().interactive).toMatchObject({ type: 'list', action: { sections: [{ rows: [{ id: `wz:${flowId}:cards:o0`, title: 'Kit' }, { id: `wz:${flowId}:cards:o1`, title: 'Çanta' }] }] } });
    refuse.type = 'template';
    await write('gateway', channelId, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: `wz:${flowId}:cards:o1`, title: 'Çanta' } } });
    expect(sent.map((item) => (item.body as { text?: { body: string } }).text?.body).filter(Boolean)).toEqual(['Fırsat şu anda gösterilemiyor.', 'Ekip devraldı.']);
    const notes = await prisma.botMessage.findMany({ where: { conversation: { botId }, role: 'note' }, orderBy: { createdAt: 'asc' }, select: { text: true, meta: true } });
    expect(notes).toMatchObject([
      { text: 'Ayşe Demir Çanta istiyor', meta: { event: 'flowNote', place: { flow: 'Vitrin' } } },
      { text: 'GW_001 not accepted', meta: { event: 'undelivered' } },
      { text: 'Çanta', meta: { event: 'handoff' } },
    ]);
    expect(await prisma.botConversation.findFirstOrThrow({ where: { botId } })).toMatchObject({ status: 'handoff' });
    expect(await prisma.botFlowRun.findFirstOrThrow({ where: { botId } })).toMatchObject({ status: 'handoff' });
    const count = sent.length;
    await write('gateway', channelId, text('vitrin'));
    expect(sent).toHaveLength(count);
  });
});
