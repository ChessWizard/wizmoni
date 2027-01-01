import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';
import type { ChatChunk } from '@/services/claude/engines';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  questions: [] as string[],
  reply: 'Kargonuz **yolda**.',
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
}));

vi.mock('@/services/settings/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsModule>()),
  anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })),
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { question: string }): AsyncGenerator<ChatChunk> {
    fake.questions.push(input.question);
    yield { kind: 'delta', text: fake.reply };
    yield { kind: 'done', text: fake.reply, meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5 } };
  },
}));

interface GatewayCall {
  url: string;
  auth: string | null;
  body: Record<string, unknown> | null;
}

const PHONE = '905551234567';
const KEY = `sk_test_${'g'.repeat(32)}`;
const T0 = Math.floor(Date.now() / 1000) - 3_600;

describe.skipIf(!url)('whatsapp numbers connected through Gateway on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const calls: GatewayCall[] = [];
  const answer = { status: 200, code: '' };
  const saved = { fetch: globalThis.fetch, url: process.env.WIZMONI_URL };
  let sent = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: RequestInit = {}) => {
        const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        calls.push({ url: String(target), auth: new Headers(init.headers).get('authorization'), body });
        if (answer.code) return Response.json({ isSuccess: false, errors: { code: answer.code, group: 'TEST', description: `${answer.code} answer`, params: {} } }, { status: answer.status });
        sent += 1;
        return Response.json({ isSuccess: true, data: { messaging_product: 'whatsapp', contacts: [{ input: '905551112233', wa_id: '905551112233' }], messages: [{ id: `wamid.gw.${suffix}.${sent}` }] } });
      }),
    );
  });

  afterAll(async () => {
    vi.stubGlobal('fetch', saved.fetch);
    if (saved.url === undefined) delete process.env.WIZMONI_URL;
    else process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) {
      await prisma.auditEvent.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  });

  function event(value: object, display = PHONE) {
    return Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: display, phone_number_id: '106540352242922' }, ...value } }] }] }));
  }

  it('connects a Gateway number with its API key, answers through Gateway and records delivery', async () => {
    const { saveBotAction, saveWhatsAppChannelAction, testWhatsAppChannelAction, replyConversationAction } = await import('@/features/bots/actions');
    const { verifyWhatsApp, receiveWhatsApp } = await import('@/features/bots/whatsapp/webhook');
    const { channelSecret } = await import('@/services/bots/channels');
    const { channelView } = await import('@/services/bots/views');
    const { gatewaySecretSchema } = await import('@/core/whatsapp/model');
    const { gatewayApiBase } = await import('@/services/whatsapp/gateway');
    const admin = await prisma.user.create({ data: { email: `gw-admin-${suffix}@example.test`, name: `Admin ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    users.push(admin.id);
    fake.user = { id: admin.id, email: admin.email, name: admin.name, role: 'ADMIN', locale: 'en' };
    const project = await prisma.project.create({ data: { slug: `gw-${suffix}`, name: `Store ${suffix}` } });
    projects.push(project.id);
    const created = await saveBotAction(null, { name: `Deniz ${suffix}`, purpose: 'support', audience: 'external', config: {} }, [{ projectId: project.id, role: 'public', scopes: ['status'], resources: [] }]);
    const botId = (created as { id: string }).id;
    bots.push(botId);

    const settings = { via: 'gateway' as const, phone: '+90 555 123 45 67', defaultProjectId: project.id };
    expect(await saveWhatsAppChannelAction(botId, null, { enabled: true, settings: { ...settings, phone: '0555 123 45 67' }, apiKey: KEY })).toEqual({ error: 'whatsapp.error.phone' });
    expect(await saveWhatsAppChannelAction(botId, null, { enabled: true, settings, apiKey: 'short' })).toEqual({ error: 'whatsapp.error.apiKey' });
    expect(calls).toHaveLength(0);

    answer.status = 401;
    answer.code = 'AUTH_001';
    expect(await saveWhatsAppChannelAction(botId, null, { enabled: true, settings, apiKey: KEY })).toEqual({ error: 'whatsapp.gateway.error.key', detail: 'AUTH_001 AUTH_001 answer' });
    expect(await testWhatsAppChannelAction(botId, null, { via: 'gateway', phone: settings.phone, apiKey: KEY })).toMatchObject({ error: 'whatsapp.gateway.error.key' });
    answer.code = '';
    calls.length = 0;
    expect(await testWhatsAppChannelAction(botId, null, { via: 'gateway', phone: settings.phone, apiKey: KEY })).toEqual({ ok: 'whatsapp.gateway.test.ok', templates: null });
    const added = await saveWhatsAppChannelAction(botId, null, { enabled: true, settings, apiKey: KEY });
    expect(added).toMatchObject({ ok: 'form.saved', detail: `+${PHONE}` });
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).toMatchObject({ url: `${gatewayApiBase()}/wa/message?is_fake=true`, auth: `Bearer ${KEY}`, body: { to: `+${PHONE}`, type: 'text' } });
    const channelId = (added as { id: string }).id;
    const row = await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } });
    expect(row).toMatchObject({ provider: 'whatsapp', externalId: `gateway:${PHONE}`, status: 'idle' });
    expect(row.config).toMatchObject({ via: 'gateway', phone: PHONE, phoneNumberId: '' });
    expect(row.secret).not.toContain(KEY);
    const secret = channelSecret(row, gatewaySecretSchema);
    expect(secret?.apiKey).toBe(KEY);
    const view = channelView(row).whatsapp;
    expect(view).toMatchObject({ displayPhone: `+${PHONE}`, webhookSecret: secret?.webhookSecret, accessTokenHint: null, verifyToken: null, webhookUrl: `https://wizmoni.example.test/api/bots/whatsapp/${channelId}` });
    expect(view?.apiKeyHint).not.toContain(KEY);

    calls.length = 0;
    expect(await saveWhatsAppChannelAction(botId, channelId, { enabled: true, settings: { ...settings, via: 'meta', phoneNumberId: '106540352242922' } })).toMatchObject({ ok: 'form.saved' });
    expect(calls).toHaveLength(0);
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).config).toMatchObject({ via: 'gateway', phone: PHONE });
    answer.status = 402;
    answer.code = 'BILL_001';
    expect(await saveWhatsAppChannelAction(botId, channelId, { enabled: true, settings, apiKey: `${KEY}x` })).toMatchObject({ ok: 'whatsapp.gateway.savedWarning', detail: 'BILL_001 BILL_001 answer' });
    answer.code = '';
    expect(channelSecret(await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } }), gatewaySecretSchema)).toEqual({ apiKey: `${KEY}x`, webhookSecret: secret?.webhookSecret, templateToken: '' });
    const other = await saveBotAction(null, { name: `Deniz two ${suffix}`, audience: 'external', config: {} });
    bots.push((other as { id: string }).id);
    expect(await saveWhatsAppChannelAction((other as { id: string }).id, null, { enabled: true, settings: { via: 'gateway', phone: PHONE }, apiKey: KEY })).toMatchObject({ error: 'whatsapp.error.sameNumber', detail: `Deniz ${suffix}` });

    expect(await verifyWhatsApp(channelId, new URLSearchParams())).toBe('ok');
    const contact = [{ profile: { name: 'Mert' }, wa_id: '905551112233' }];
    const first = event({ contacts: contact, messages: [{ from: '905551112233', id: `wamid.in.${suffix}`, timestamp: String(T0), type: 'text', text: { body: 'Kargom nerede?' } }] });
    expect((await receiveWhatsApp(channelId, first, { signature: null, authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await receiveWhatsApp(channelId, first, { signature: null, authorization: null })).status).toBe(401);
    calls.length = 0;
    const received = await receiveWhatsApp(channelId, first, { signature: null, authorization: `Bearer ${secret?.webhookSecret}` });
    expect(received.status).toBe(200);
    await received.work?.();
    expect(fake.questions).toEqual(['Kargom nerede?']);
    expect(calls).toEqual([{ url: `${gatewayApiBase()}/wa/message`, auth: `Bearer ${KEY}x`, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+905551112233', type: 'text', text: { body: 'Kargonuz *yolda*.', preview_url: false } } }]);
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).status).toBe('connected');

    const conversation = await prisma.botConversation.findFirstOrThrow({ where: { botId, provider: 'whatsapp' }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(conversation).toMatchObject({ externalKey: `gw${PHONE}:905551112233`, contactName: 'Mert', projectId: project.id });
    const reply = conversation.messages.find((item) => item.role === 'bot');
    expect(reply?.externalId).toMatch(/^wamid\.gw\./);

    const status = (id: string, state: string, extra: object = {}) => event({ statuses: [{ id, status: state, timestamp: String(T0 + 100), recipient_id: '905551112233', ...extra }] });
    const deliver = async (raw: Buffer) => {
      const done = await receiveWhatsApp(channelId, raw, { signature: null, authorization: secret?.webhookSecret ?? null });
      expect(done.status).toBe(200);
      await done.work?.();
    };
    await deliver(status(reply?.externalId ?? '', 'delivered'));
    await deliver(status(reply?.externalId ?? '', 'read'));
    await deliver(status(reply?.externalId ?? '', 'delivered'));
    expect((await prisma.botMessage.findUniqueOrThrow({ where: { id: reply?.id ?? '' } })).meta).toMatchObject({ delivery: 'read', deliveryAt: (T0 + 100) * 1000 });

    calls.length = 0;
    expect(await replyConversationAction(botId, conversation.id, 'Ben ekipten Ayla, yardımcı olayım.')).toEqual({ ok: 'bots.reply.sent' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${gatewayApiBase()}/wa/message`, body: { to: '+905551112233', text: { body: 'Ben ekipten Ayla, yardımcı olayım.' } } });
    const team = await prisma.botMessage.findFirstOrThrow({ where: { conversationId: conversation.id, role: 'agent' } });
    await deliver(status(team.externalId ?? '', 'failed', { errors: [{ code: 131047, title: 'Re-engagement message', error_data: { details: 'More than 24 hours have passed' } }] }));
    expect((await prisma.botMessage.findUniqueOrThrow({ where: { id: team.id } })).meta).toMatchObject({ delivery: 'failed', deliveryError: '#131047 Re-engagement message: More than 24 hours have passed' });

    calls.length = 0;
    fake.questions.length = 0;
    await deliver(event({ contacts: contact, messages: [{ from: '905551112233', id: `wamid.other.${suffix}`, timestamp: String(T0 + 200), type: 'text', text: { body: 'Başka numara' } }] }, '905559999999'));
    expect(fake.questions).toEqual([]);
    expect(calls).toEqual([]);
  });
});
