import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { Role } from '@/core/auth/roles';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';
import type { ChatChunk, ChatTools, HistoryTurn } from '@/services/claude/engines';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

interface Call {
  context: string;
  question: string;
  history: HistoryTurn[];
  tools: string[];
}

const fake = vi.hoisted(() => ({
  calls: [] as Call[],
  plan: [] as { name: string; input: Record<string, unknown> }[],
  reply: 'Sipariş sistemi **çalışıyor**.',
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
  apiChat: async function* (input: { context: string; question: string; history: HistoryTurn[]; tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    fake.calls.push({ context: input.context, question: input.question, history: input.history, tools: (input.tools?.definitions ?? []).map((tool) => tool.name) });
    for (const step of fake.plan) if (input.tools) await input.tools.run(step.name, step.input);
    yield { kind: 'delta', text: fake.reply };
    yield { kind: 'done', text: fake.reply, meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5 } };
  },
}));

interface GraphCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

const NUMBER = '106540352242922';
const SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TOKEN = `EAAG${'t'.repeat(60)}`;
const T0 = Math.floor(Date.now() / 1000) - 3_600;

describe.skipIf(!url)('whatsapp bots on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const graph: GraphCall[] = [];
  const failing = { code: null as number | null };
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
        graph.push({ url: String(target), method: init.method ?? 'GET', body });
        if (failing.code && body?.type === 'text') return Response.json({ error: { message: 'Re-engagement message', code: failing.code } }, { status: 400 });
        if (String(target).includes('fields=')) return Response.json({ display_phone_number: '+90 555 000 00 00', verified_name: `Shop ${suffix}`, id: NUMBER });
        if (body?.status === 'read') return Response.json({ success: true });
        sent += 1;
        return Response.json({ messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${suffix}.${sent}` }] });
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

  async function admin() {
    const created = await prisma.user.create({ data: { email: `wa-admin-${suffix}-${users.length}@example.test`, name: `Admin ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    users.push(created.id);
    fake.user = { id: created.id, email: created.email, name: created.name, role: 'ADMIN', locale: 'en' };
    return created;
  }

  function webhook(phone: string, messages: object[], contacts: object[]) {
    return Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '905550000000', phone_number_id: phone }, contacts, messages } }] }] }));
  }

  const sign = (raw: Buffer, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

  async function deliver(channelId: string, raw: Buffer) {
    const { receiveWhatsApp } = await import('@/features/bots/whatsapp/webhook');
    const received = await receiveWhatsApp(channelId, raw, sign(raw));
    expect(received.status).toBe(200);
    await received.work?.();
  }

  it('answers customers by its own name, keeps one conversation per person and lets the team take over', async () => {
    const { saveBotAction, saveGrantsAction, saveWhatsAppChannelAction, replyConversationAction } = await import('@/features/bots/actions');
    const { verifyWhatsApp, receiveWhatsApp } = await import('@/features/bots/whatsapp/webhook');
    const { channelSecret } = await import('@/services/bots/channels');
    const { whatsappSecretSchema } = await import('@/core/whatsapp/model');
    const user = await admin();
    fake.calls.length = 0;
    graph.length = 0;

    const project = await prisma.project.create({ data: { slug: `wa-${suffix}`, name: `Store ${suffix}` } });
    projects.push(project.id);
    const config = { greeting: 'Merhaba! Ben Wizard.', language: 'tr' as const, unknownPolicy: 'handoff' as const, handoffMessage: 'Bir ekip arkadaşım buradan yazacak.', contactDailyMessages: 20 };
    const created = await saveBotAction(null, { name: `Wizard ${suffix}`, purpose: 'support', audience: 'external', config }, [{ projectId: project.id, role: 'public', scopes: ['status'], resources: [] }]);
    expect(created).toMatchObject({ ok: 'bots.created' });
    const botId = (created as { id: string }).id;
    bots.push(botId);

    const blocked = await saveWhatsAppChannelAction(botId, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: NUMBER, defaultProjectId: 'missing' } });
    expect(blocked).toEqual({ error: 'bots.error.channelProjects' });
    expect(graph).toHaveLength(0);
    const added = await saveWhatsAppChannelAction(botId, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: NUMBER, defaultProjectId: project.id } });
    expect(added).toMatchObject({ ok: 'form.saved', detail: `Shop ${suffix} · +90 555 000 00 00` });
    expect(graph).toEqual([{ url: `https://graph.facebook.com/v24.0/${NUMBER}?fields=display_phone_number,verified_name`, method: 'GET', body: null }]);
    const channelId = (added as { id: string }).id;
    const row = await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } });
    expect(row).toMatchObject({ provider: 'whatsapp', externalId: NUMBER, status: 'idle' });
    expect(row.config).toMatchObject({ phoneNumberId: NUMBER, displayPhone: '+90 555 000 00 00', contacts: 'anyone' });
    expect(row.secret).not.toContain(TOKEN);
    const secret = channelSecret(row, whatsappSecretSchema);
    expect(secret?.accessToken).toBe(TOKEN);

    const again = await saveWhatsAppChannelAction(botId, channelId, { enabled: true, accessToken: '', appSecret: '', settings: { phoneNumberId: NUMBER, defaultProjectId: project.id } });
    expect(again).toMatchObject({ ok: 'form.saved' });
    expect(graph).toHaveLength(1);
    expect(channelSecret(await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } }), whatsappSecretSchema)?.verifyToken).toBe(secret?.verifyToken);
    const other = await saveBotAction(null, { name: `Wizard two ${suffix}`, audience: 'external', config: {} });
    bots.push((other as { id: string }).id);
    expect(await saveWhatsAppChannelAction((other as { id: string }).id, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: NUMBER } })).toMatchObject({ error: 'whatsapp.error.sameNumber', detail: `Wizard ${suffix}` });

    const verify = (token: string) => verifyWhatsApp(channelId, new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.challenge': '1158201444', 'hub.verify_token': token }));
    expect(await verify('wrong')).toBeNull();
    expect(await verifyWhatsApp('missing', new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.challenge': '1', 'hub.verify_token': secret?.verifyToken ?? '' }))).toBeNull();
    expect(await verify(secret?.verifyToken ?? '')).toBe('1158201444');
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).status).toBe('connected');

    const ayse = [{ profile: { name: 'Ayşe' }, wa_id: '905551112233', user_id: 'TR.88812345' }];
    const message = (id: string, body: string, at = T0) => ({ from: '905551112233', from_user_id: 'TR.88812345', id: `${id}.${suffix}`, timestamp: String(at), type: 'text', text: { body } });
    const first = webhook(NUMBER, [message('wamid.in.1', 'Siparişim nerede?')], ayse);
    expect((await receiveWhatsApp(channelId, first, sign(first, 'not-the-secret'))).status).toBe(401);
    expect((await receiveWhatsApp('missing', first, sign(first))).status).toBe(404);
    const unparsable = Buffer.from('{oops');
    expect((await receiveWhatsApp(channelId, unparsable, sign(unparsable))).status).toBe(400);
    graph.length = 0;
    await deliver(channelId, first);

    expect(graph.map((call) => (call.body?.status === 'read' ? 'read' : (call.body?.text as { body: string }).body))).toEqual(['read', 'Merhaba! Ben Wizard.', 'Sipariş sistemi *çalışıyor*.']);
    expect(graph[0].body).toMatchObject({ message_id: `wamid.in.1.${suffix}`, typing_indicator: { type: 'text' } });
    expect(graph[1].body).toMatchObject({ to: '+905551112233', recipient_type: 'individual' });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].question).toBe('Siparişim nerede?');
    expect(fake.calls[0].tools).toEqual(['get_public_status', 'hand_off']);
    expect(fake.calls[0].context).toContain('You are answering in a WhatsApp chat');
    expect(fake.calls[0].context).toContain('You have just greeted the person with this message: "Merhaba! Ben Wizard."');
    expect(fake.calls[0].context).toContain('Do not include links to internal pages');
    expect(fake.calls[0].context).toContain(`This conversation is about the project with the slug ${project.slug}`);
    expect(fake.calls[0].context).toContain('Asked by: Ayşe');

    const conversation = await prisma.botConversation.findFirstOrThrow({ where: { botId, provider: 'whatsapp' }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(conversation).toMatchObject({ externalKey: `${NUMBER}:TR.88812345`, contactKey: 'TR.88812345', contactName: 'Ayşe', title: 'Siparişim nerede?', projectId: project.id, status: 'open', messageCount: 3 });
    expect(conversation.messages.map((item) => [item.role, item.text])).toEqual([
      ['user', 'Siparişim nerede?'],
      ['bot', 'Merhaba! Ben Wizard.'],
      ['bot', 'Sipariş sistemi **çalışıyor**.'],
    ]);
    expect(conversation.messages[1].meta).toMatchObject({ event: 'greeting' });
    expect(conversation.messages[2].externalId).toMatch(/^wamid\.out\./);

    graph.length = 0;
    await deliver(channelId, first);
    expect(graph).toHaveLength(0);
    expect(fake.calls).toHaveLength(1);

    await deliver(channelId, webhook(NUMBER, [message('wamid.in.2', 'Kargo ne zaman gelir?', T0 + 100)], ayse));
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].context).not.toContain('greeted');
    expect(fake.calls[1].history.map((turn) => turn.role)).toEqual(['user', 'assistant', 'assistant']);
    expect(graph.filter((call) => call.body?.type === 'text')).toHaveLength(1);

    graph.length = 0;
    await deliver(channelId, webhook(NUMBER, [{ from: '905551112233', from_user_id: 'TR.88812345', id: `wamid.in.3.${suffix}`, timestamp: String(T0 + 200), type: 'audio', audio: { id: 'm1', mime_type: 'audio/ogg; codecs=opus' } }], ayse));
    expect(graph.map((call) => (call.body?.text as { body: string } | undefined)?.body)).toEqual(['Yazı, fotoğraf, PDF ve belgeleri okuyabiliyorum. Lütfen sorunuzu yazın.']);
    expect(fake.calls).toHaveLength(2);

    fake.plan = [{ name: 'hand_off', input: { reason: 'iade talebi' } }];
    fake.reply = 'Bunu ekibe soruyorum.';
    graph.length = 0;
    await deliver(channelId, webhook(NUMBER, [message('wamid.in.4', 'İade istiyorum', T0 + 300)], ayse));
    fake.plan = [];
    fake.reply = 'Sipariş sistemi **çalışıyor**.';
    expect(graph.filter((call) => call.body?.type === 'text').map((call) => (call.body?.text as { body: string }).body)).toEqual(['Bir ekip arkadaşım buradan yazacak.']);
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: conversation.id } })).status).toBe('handoff');

    graph.length = 0;
    await deliver(channelId, webhook(NUMBER, [message('wamid.in.5', 'Orada mısınız?', T0 + 400)], ayse));
    expect(graph).toHaveLength(0);
    expect(fake.calls).toHaveLength(3);
    expect(await prisma.botMessage.count({ where: { conversationId: conversation.id, text: 'Orada mısınız?' } })).toBe(1);

    expect(await replyConversationAction(botId, conversation.id, '   ')).toEqual({ error: 'bots.reply.empty' });
    const replied = await replyConversationAction(botId, conversation.id, '**Merhaba** Ayşe, iadeyi başlattım.');
    expect(replied).toEqual({ ok: 'bots.reply.sent' });
    expect(graph.at(-1)?.body).toMatchObject({ to: '+905551112233', text: { body: '*Merhaba* Ayşe, iadeyi başlattım.' } });
    const agent = await prisma.botMessage.findFirstOrThrow({ where: { conversationId: conversation.id, role: 'agent' } });
    expect(agent).toMatchObject({ author: user.name, text: '**Merhaba** Ayşe, iadeyi başlattım.' });
    expect(await prisma.auditEvent.count({ where: { userId: user.id, kind: 'bots.conversation.replied' } })).toBe(1);

    failing.code = 131047;
    const late = await replyConversationAction(botId, conversation.id, 'Bir şey daha');
    failing.code = null;
    expect(late).toEqual({ error: 'bots.reply.failed', detail: '#131047 Re-engagement message' });
    expect(await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).toMatchObject({ status: 'connected', lastError: null });

    await prisma.botConversation.update({ where: { id: conversation.id }, data: { status: 'open' } });
    failing.code = 131047;
    await deliver(channelId, webhook(NUMBER, [message('wamid.in.6', 'Teşekkürler', T0 + 500)], ayse));
    failing.code = null;
    const notes = await prisma.botMessage.findMany({ where: { conversationId: conversation.id, role: 'note' }, orderBy: { createdAt: 'asc' } });
    expect(notes.at(-1)).toMatchObject({ text: '#131047 Re-engagement message', meta: { event: 'undelivered' } });
    await deliver(channelId, webhook(NUMBER, [message('wamid.in.7', 'Tamam', T0 + 600)], ayse));
    expect(await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).toMatchObject({ status: 'connected', lastError: null });

    expect(await saveBotAction(botId, { name: `Wizard ${suffix}`, purpose: 'support', audience: 'internal', config })).toEqual({ error: 'whatsapp.error.internalOpen' });
    expect(await saveGrantsAction(botId, [])).toEqual({ error: 'bots.error.channelProjects' });

    const stranger = webhook('999999', [message('wamid.in.8', 'Başka numara')], ayse);
    const before = fake.calls.length;
    await deliver(channelId, stranger);
    expect(fake.calls).toHaveLength(before);

    expect(await saveBotAction(botId, { name: `Wizard ${suffix}`, purpose: 'support', audience: 'external', config: { ...config, language: 'auto', languages: ['tr', 'en', 'de'], primaryLanguage: 'en' } })).toMatchObject({ ok: 'form.saved' });
    const hans = [{ profile: { name: 'Hans' }, wa_id: '4915112345678', user_id: 'DE.4711' }];
    const german = (id: string, body: string, at: number) => ({ from: '4915112345678', from_user_id: 'DE.4711', id: `${id}.${suffix}`, timestamp: String(at), type: 'text', text: { body } });
    graph.length = 0;
    fake.reply = 'Hallo! Ich bin Wizard. Das Bestellsystem **läuft**.';
    await deliver(channelId, webhook(NUMBER, [german('wamid.de.1', 'Wo ist meine Bestellung?', T0 + 1000)], hans));
    expect(graph.filter((call) => call.body?.type === 'text').map((call) => (call.body?.text as { body: string }).body)).toEqual(['Hallo! Ich bin Wizard. Das Bestellsystem *läuft*.']);
    expect(fake.calls.at(-1)?.context).toContain(`This is the person's first message. Open your reply with this greeting, in the language you answer in, then answer their message: "Merhaba! Ben Wizard."`);
    expect(fake.calls.at(-1)?.context).not.toContain('You have just greeted');
    const germanChat = await prisma.botConversation.findFirstOrThrow({ where: { botId, contactKey: 'DE.4711' }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(germanChat.messages.map((item) => item.role)).toEqual(['user', 'bot']);

    graph.length = 0;
    fake.plan = [{ name: 'hand_off', input: { reason: 'Rückerstattung' } }];
    fake.reply = 'Ich verbinde Sie mit unserem Team, jemand schreibt Ihnen hier.';
    await deliver(channelId, webhook(NUMBER, [german('wamid.de.2', 'Ich möchte mein Geld zurück', T0 + 1100)], hans));
    fake.plan = [];
    expect(graph.filter((call) => call.body?.type === 'text').map((call) => (call.body?.text as { body: string }).body)).toEqual(['Ich verbinde Sie mit unserem Team, jemand schreibt Ihnen hier.']);
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: germanChat.id } })).status).toBe('handoff');
  });

  it('keeps an internal bot to its listed numbers and never lets it propose changes', async () => {
    const { saveBotAction, saveWhatsAppChannelAction } = await import('@/features/bots/actions');
    await admin();
    fake.calls.length = 0;
    const project = await prisma.project.create({ data: { slug: `wai-${suffix}`, name: `Ops ${suffix}` } });
    projects.push(project.id);
    const created = await saveBotAction(null, { name: `Ops bot ${suffix}`, purpose: 'team', audience: 'internal', config: { actions: 'apply', contactDailyMessages: 2 } }, [{ projectId: project.id, role: 'engineer', scopes: ['findings', 'incidents', 'logs'], resources: [] }]);
    const botId = (created as { id: string }).id;
    bots.push(botId);
    const phone = `20${Date.now()}`.slice(0, 15);
    expect(await saveWhatsAppChannelAction(botId, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: phone, contacts: 'anyone' } })).toEqual({ error: 'whatsapp.error.internalOpen' });
    expect(await saveWhatsAppChannelAction(botId, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: phone, contacts: 'list', allowList: [] } })).toEqual({ error: 'whatsapp.error.emptyList' });
    const added = await saveWhatsAppChannelAction(botId, null, { enabled: true, accessToken: TOKEN, appSecret: SECRET, settings: { phoneNumberId: phone, contacts: 'list', allowList: ['+90 555 444 33 22', '+90 555 444 33 22'] } });
    expect(added).toMatchObject({ ok: 'form.saved' });
    const channelId = (added as { id: string }).id;
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).config).toMatchObject({ allowList: ['905554443322'] });

    const say = (from: string, id: string, body: string) => webhook(phone, [{ from, from_user_id: `TR.${from}`, id: `${id}.${suffix}`, timestamp: String(T0), type: 'text', text: { body } }], [{ profile: { name: from }, wa_id: from, user_id: `TR.${from}` }]);
    graph.length = 0;
    await deliver(channelId, say('905550000001', 'wamid.x.1', 'loglar?'));
    expect(fake.calls).toHaveLength(0);
    expect(graph).toHaveLength(0);
    expect(await prisma.botConversation.count({ where: { botId } })).toBe(0);

    await deliver(channelId, say('905554443322', 'wamid.x.2', 'orders-api neden yavaş?'));
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].tools).toContain('search_logs');
    expect(fake.calls[0].tools).not.toContain('propose_change');
    expect(fake.calls[0].context).toContain('Do not include links to internal pages');
    await deliver(channelId, say('905554443322', 'wamid.x.3', 'peki şimdi?'));
    graph.length = 0;
    await deliver(channelId, say('905554443322', 'wamid.x.4', 'bir daha?'));
    expect(fake.calls).toHaveLength(2);
    expect(graph.filter((call) => call.body?.type === 'text').map((call) => (call.body?.text as { body: string }).body)).toEqual(['Bugün daha fazla mesaja cevap veremiyoruz. Lütfen yarın tekrar yazın.']);

    await prisma.bot.update({ where: { id: botId }, data: { enabled: false } });
    graph.length = 0;
    await deliver(channelId, say('905554443322', 'wamid.x.5', 'kapalı mısın?'));
    expect(graph).toHaveLength(0);
  });
});
