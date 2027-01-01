import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type * as ServerModule from 'next/server';
import type { Role } from '@/core/auth/roles';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';
import type { ChatChunk, ChatTools, HistoryTurn } from '@/services/claude/engines';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  chats: [] as { context: string; question: string; tools: string[] }[],
  reports: [] as { context: string; instruction: string }[],
  reply: 'Sipariş servisi **çalışıyor**. Ayrıntı: [panel](https://panel.example.test/x)',
  report: {
    summary: 'Deploy planı konuşuldu.',
    topics: [{ title: 'Deploy', notes: ['Yarın saat onda'] }],
    decisions: ['Deploy yarın yapılacak'],
    actionItems: [
      { text: 'Duyuruyu hazırla', owner: 'Ayşe', due: 'Yarın' },
      { text: 'Testleri koş', owner: '', due: '' },
    ],
    openQuestions: [],
  },
  later: [] as (() => Promise<void> | void)[],
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
}));

vi.mock('@/services/settings/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsModule>()),
  anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })),
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof ServerModule>()),
  after: vi.fn((task: () => Promise<void> | void) => {
    fake.later.push(task);
  }),
}));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { context: string; question: string; history: HistoryTurn[]; tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    fake.chats.push({ context: input.context, question: input.question, tools: (input.tools?.definitions ?? []).map((tool) => tool.name) });
    yield { kind: 'delta', text: fake.reply };
    yield { kind: 'done', text: fake.reply, meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5 } };
  },
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.reports.push({ context: input.context, instruction: input.instruction });
    return { result: structuredClone(fake.report), text: '', model: 'claude-test' };
  }),
}));

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

const RECALL_SECRET = `whsec_${Buffer.from('recall-verification-secret-32b!!').toString('base64')}`;
const ATTENDEE_SECRET = Buffer.from('attendee-project-webhook-secret!').toString('base64');
const RECALL = 'https://eu-central-1.recall.ai/api/v1';
const ATTENDEE = 'https://attendee.example.test/api/v1';

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

describe.skipIf(!url)('meeting bots on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const bots: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const calls: Call[] = [];
  const transcript = { lines: [] as object[] };
  const saved = { fetch: globalThis.fetch, url: process.env.WIZMONI_URL };
  let delivery = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    ({ prisma } = await import('@/services/db/client'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: RequestInit = {}) => {
        const address = String(target);
        const method = init.method ?? 'GET';
        const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        calls.push({ url: address, method, body });
        if (address === `${RECALL}/bot/` && method === 'POST') return Response.json({ id: `rb-${suffix}`, status_changes: [] });
        if (address === `${RECALL}/bot/rb-${suffix}/` && method === 'GET') return Response.json({ id: `rb-${suffix}`, status_changes: [{ code: 'done' }], recordings: [] });
        if (address === `${ATTENDEE}/bots` && method === 'POST') return Response.json({ id: `bot_${suffix}`, state: 'joining' });
        if (address === `${ATTENDEE}/bots/bot_${suffix}/transcript`) return Response.json(transcript.lines);
        return Response.json({});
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

  async function setup(name: string) {
    const { saveBotAction } = await import('@/features/bots/actions');
    const created = await prisma.user.create({ data: { email: `meet-admin-${suffix}-${users.length}@example.test`, name: `Admin ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
    users.push(created.id);
    fake.user = { id: created.id, email: created.email, name: created.name, role: 'ADMIN', locale: 'en' };
    const project = await prisma.project.create({ data: { slug: `meet-${suffix}-${projects.length}`, name: `Orders ${suffix}` } });
    projects.push(project.id);
    const bot = await saveBotAction(null, { name, purpose: 'meetings', audience: 'internal', config: { greeting: 'Merhaba, notları ben tutuyorum.' } }, [{ projectId: project.id, role: 'observer', scopes: ['status'], resources: [] }]);
    expect(bot).toMatchObject({ ok: 'bots.created' });
    const botId = (bot as { id: string }).id;
    bots.push(botId);
    return { botId, project, user: created };
  }

  function recallHeaders(raw: Buffer, secret = RECALL_SECRET) {
    delivery += 1;
    const id = `msg_${suffix}_${delivery}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${timestamp}.${raw.toString('utf8')}`).digest('base64');
    return new Headers({ 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` });
  }

  async function recall(channelId: string, payload: object) {
    const { receiveMeet } = await import('@/features/bots/meet/webhook');
    const raw = Buffer.from(JSON.stringify(payload));
    const received = await receiveMeet(channelId, raw, recallHeaders(raw));
    expect(received.status).toBe(200);
    await received.work?.();
  }

  async function attendee(channelId: string, payload: object) {
    const { receiveMeet } = await import('@/features/bots/meet/webhook');
    const raw = Buffer.from(JSON.stringify(payload));
    const signature = createHmac('sha256', Buffer.from(ATTENDEE_SECRET, 'base64')).update(JSON.stringify(sortKeys(payload))).digest('base64');
    const received = await receiveMeet(channelId, raw, new Headers({ 'x-webhook-signature': signature }));
    expect(received.status).toBe(200);
    await received.work?.();
  }

  it('joins a meeting through Recall.ai, answers in chat when called by name and writes the notes once', async () => {
    const { saveMeetChannelAction, testMeetChannelAction } = await import('@/features/bots/actions');
    const { sendToMeetingAction, leaveMeetingAction, reportMeetingAction, setActionItemAction, deleteMeetingAction } = await import('@/features/bots/meeting-actions');
    const { receiveMeet } = await import('@/features/bots/meet/webhook');
    const { channelSecret } = await import('@/services/bots/channels');
    const { meetSecretSchema } = await import('@/core/meet/model');
    const { meetingDetail, listMeetings } = await import('@/services/bots/meetings');
    const botName = `Wizard ${suffix}`;
    const { botId, project } = await setup(botName);
    const apiKey = `recall-${'k'.repeat(30)}`;
    const settings = { backend: 'recall' as const, region: 'eu-central-1' as const, language: 'tr' as const, replies: 'chat' as const, wakeWords: ['asistan'] };
    calls.length = 0;

    expect(await saveMeetChannelAction(botId, null, { enabled: true, settings, apiKey, webhookSecret: 'plain-secret-0123456789', statusSecret: '' })).toEqual({ error: 'meet.error.recallSecret' });
    expect(await saveMeetChannelAction(botId, null, { enabled: true, settings: { ...settings, defaultProjectId: 'missing' }, apiKey, webhookSecret: RECALL_SECRET, statusSecret: '' })).toEqual({ error: 'bots.error.channelProjects' });
    expect(calls).toHaveLength(0);
    const added = await saveMeetChannelAction(botId, null, { enabled: true, settings: { ...settings, defaultProjectId: project.id }, apiKey, webhookSecret: RECALL_SECRET, statusSecret: '' });
    expect(added).toMatchObject({ ok: 'form.saved' });
    expect(calls).toEqual([{ url: `${RECALL}/bot/?page_size=1`, method: 'GET', body: null }]);
    const channelId = (added as { id: string }).id;
    const row = await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } });
    expect(row).toMatchObject({ provider: 'meet', externalId: null, status: 'idle' });
    expect(row.secret).not.toContain(apiKey);
    expect(channelSecret(row, meetSecretSchema)).toMatchObject({ apiKey, webhookSecret: RECALL_SECRET, statusSecret: '' });
    expect(await saveMeetChannelAction(botId, channelId, { enabled: true, settings: { ...settings, defaultProjectId: project.id }, apiKey: '', webhookSecret: '', statusSecret: '' })).toMatchObject({ ok: 'form.saved' });
    expect(calls).toHaveLength(1);
    expect(await testMeetChannelAction(botId, channelId, { settings, apiKey: '' })).toEqual({ ok: 'meet.test.ok' });
    expect(calls).toHaveLength(2);

    const link = 'https://meet.google.com/abc-defg-hij';
    expect(await sendToMeetingAction(botId, { channelId, url: 'https://zoom.us/j/1', mode: 'chat' })).toEqual({ error: 'meet.error.url' });
    expect(await sendToMeetingAction(botId, { channelId, url: link, mode: 'voice' })).toEqual({ error: 'meet.error.mode' });
    expect(await sendToMeetingAction(botId, { channelId, url: link, mode: 'chat', joinAt: Date.now() + 1000 })).toEqual({ error: 'meet.error.joinPast' });
    process.env.WIZMONI_URL = 'http://localhost:3200';
    expect(await sendToMeetingAction(botId, { channelId, url: link, mode: 'chat' })).toEqual({ error: 'meet.error.publicUrl' });
    process.env.WIZMONI_URL = 'https://wizmoni.example.test';
    calls.length = 0;
    const sent = await sendToMeetingAction(botId, { channelId, url: `${link}?authuser=0`, title: 'Haftalık sync', mode: 'chat' });
    expect(sent).toMatchObject({ ok: 'meet.sent' });
    const meetingId = (sent as { id: string }).id;
    expect(calls[0]).toMatchObject({ url: `${RECALL}/bot/`, method: 'POST' });
    expect(calls[0].body).toMatchObject({
      meeting_url: link,
      bot_name: botName,
      metadata: { wizmoni_meeting: meetingId },
      recording_config: { transcript: { provider: { meeting_captions: { language_code: 'tr' } } }, realtime_endpoints: [{ type: 'webhook', url: `https://wizmoni.example.test/api/bots/meet/${channelId}` }] },
      chat: { on_bot_join: { send_to: 'everyone', message: 'Merhaba, notları ben tutuyorum.' } },
    });
    expect(calls[0].body).not.toHaveProperty('automatic_audio_output');
    expect(await prisma.botMeeting.findUniqueOrThrow({ where: { id: meetingId } })).toMatchObject({ externalId: `rb-${suffix}`, status: 'joining', projectId: project.id, mode: 'chat', title: 'Haftalık sync' });
    expect(await sendToMeetingAction(botId, { channelId, url: link, mode: 'notes' })).toEqual({ error: 'meet.error.already' });

    const bot = { id: `rb-${suffix}`, metadata: { wizmoni_meeting: meetingId } };
    const status = (code: string) => ({ event: `bot.${code}`, data: { data: { code, sub_code: null, updated_at: new Date().toISOString() }, bot } });
    const raw = Buffer.from(JSON.stringify(status('in_waiting_room')));
    expect((await receiveMeet(channelId, raw, recallHeaders(raw, `whsec_${Buffer.from('some-other-secret-value-32bytes!').toString('base64')}`))).status).toBe(401);
    expect((await receiveMeet('missing', raw, recallHeaders(raw))).status).toBe(404);
    const broken = Buffer.from('{oops');
    expect((await receiveMeet(channelId, broken, recallHeaders(broken))).status).toBe(400);
    await recall(channelId, status('in_waiting_room'));
    expect((await prisma.botMeeting.findUniqueOrThrow({ where: { id: meetingId } })).status).toBe('waiting');
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).status).toBe('connected');

    let offset = 10;
    const speech = (name: string, text: string, id = 100) => {
      offset += 5;
      return { event: 'transcript.data', data: { data: { words: text.split(' ').map((word, index) => ({ text: word, start_timestamp: index ? null : { relative: offset, absolute: new Date().toISOString() } })), participant: { id, name } }, bot } };
    };
    calls.length = 0;
    fake.chats.length = 0;
    await recall(channelId, speech('Ayşe', 'Deploy yarın saat onda.'));
    expect(fake.chats).toHaveLength(0);
    expect((await prisma.botMeeting.findUniqueOrThrow({ where: { id: meetingId } })).status).toBe('in_call');
    const question = speech('Ayşe', 'Wizard, sipariş servisi çalışıyor mu?');
    await recall(channelId, question);
    expect(fake.chats).toHaveLength(0);
    await recall(channelId, speech('Ayşe', `${botName.split(' ')[1]} değil, ${botName} sipariş servisi çalışıyor mu?`));
    expect(fake.chats).toHaveLength(0);
    await recall(channelId, speech('Ayşe', `${botName}, sipariş servisi çalışıyor mu?`));
    expect(fake.chats).toHaveLength(1);
    expect(fake.chats[0].question).toBe(`${botName}, sipariş servisi çalışıyor mu?`);
    expect(fake.chats[0].context).toContain('Haftalık sync');
    expect(fake.chats[0].context).toContain('Deploy yarın saat onda.');
    expect(calls).toEqual([{ url: `${RECALL}/bot/rb-${suffix}/send_chat_message/`, method: 'POST', body: { to: 'everyone', message: 'Sipariş servisi çalışıyor. Ayrıntı: panel (https://panel.example.test/x)' } }]);
    await recall(channelId, { event: 'participant_events.chat_message', data: { data: { participant: { id: 9, name: 'Mehmet' }, timestamp: { relative: 40, absolute: null }, data: { text: 'Asistan hata oranı kaç?', to: 'everyone' } }, bot } });
    expect(fake.chats).toHaveLength(2);
    await recall(channelId, { event: 'participant_events.chat_message', data: { data: { participant: { id: 1, name: botName }, timestamp: { relative: 41, absolute: null }, data: { text: `${botName} burada`, to: 'everyone' } }, bot } });
    await recall(channelId, speech(botName, `${botName}: Sipariş servisi çalışıyor.`, 1));
    expect(fake.chats).toHaveLength(2);
    const replay = { ...question };
    await recall(channelId, replay);
    expect(fake.chats).toHaveLength(2);

    calls.length = 0;
    expect(await leaveMeetingAction(botId, meetingId)).toEqual({ ok: 'meet.left' });
    expect(calls).toEqual([{ url: `${RECALL}/bot/rb-${suffix}/leave_call/`, method: 'POST', body: null }]);
    await recall(channelId, status('call_ended'));
    expect(await prisma.botMeeting.findUniqueOrThrow({ where: { id: meetingId } })).toMatchObject({ status: 'ended', reportStatus: 'none' });
    expect(fake.reports).toHaveLength(0);
    await recall(channelId, status('done'));
    await recall(channelId, status('done'));
    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0].context).toContain('Participants: Ayşe, Mehmet');
    expect(fake.reports[0].instruction).toContain('Turkish');

    const detail = await meetingDetail(botId, meetingId);
    expect(detail).toMatchObject({ status: 'ended', reportStatus: 'ready', answers: 2, report: { summary: 'Deploy planı konuşuldu.', model: 'claude-test' } });
    expect(detail?.items.map((item) => [item.text, item.owner, item.done])).toEqual([
      ['Duyuruyu hazırla', 'Ayşe', false],
      ['Testleri koş', '', false],
    ]);
    expect(detail?.utterances.filter((line) => line.kind === 'bot').map((line) => line.meta?.question)).toEqual([`${botName}, sipariş servisi çalışıyor mu?`, 'Asistan hata oranı kaç?']);
    expect(detail?.utterances.filter((line) => line.kind === 'event').map((line) => line.meta?.event)).toEqual(['waiting', 'in_call', 'leave', 'ended']);
    expect(detail?.utterances.some((line) => line.speaker === botName && line.kind !== 'bot')).toBe(false);

    const first = detail?.items[0].id ?? '';
    expect(await setActionItemAction(botId, first, true)).toEqual({ ok: 'form.saved' });
    expect(await setActionItemAction('other-bot', first, false)).toEqual({ error: 'meet.error.item' });
    expect(await reportMeetingAction(botId, meetingId)).toEqual({ ok: 'meet.report.ready' });
    expect(fake.reports).toHaveLength(2);
    expect((await meetingDetail(botId, meetingId))?.items.map((item) => item.done)).toEqual([true, false]);
    expect(await listMeetings(botId)).toMatchObject([{ id: meetingId, status: 'ended', answers: 2, items: { open: 1, total: 2 }, reportStatus: 'ready', project: `Orders ${suffix}` }]);

    expect(await deleteMeetingAction(botId, meetingId)).toEqual({ ok: 'meet.deleted' });
    expect(await prisma.botUtterance.count({ where: { meetingId } })).toBe(0);
    expect(await prisma.botActionItem.count({ where: { meetingId } })).toBe(0);
  });

  it('speaks through Attendee, stops at the answer limit and uses the final transcript for the notes', async () => {
    const { saveMeetChannelAction } = await import('@/features/bots/actions');
    const { sendToMeetingAction } = await import('@/features/bots/meeting-actions');
    const { meetingDetail } = await import('@/services/bots/meetings');
    const botName = `Nova ${suffix}`;
    const { botId } = await setup(botName);
    calls.length = 0;
    fake.chats.length = 0;
    fake.reports.length = 0;
    const added = await saveMeetChannelAction(botId, null, {
      enabled: true,
      settings: { backend: 'attendee', baseUrl: 'https://attendee.example.test/', language: 'tr', transcription: 'captions', replies: 'voice', answerLimit: 1 },
      apiKey: `attendee-${'k'.repeat(30)}`,
      webhookSecret: ATTENDEE_SECRET,
      statusSecret: '',
    });
    expect(added).toMatchObject({ ok: 'form.saved' });
    const channelId = (added as { id: string }).id;
    expect(calls[0]).toMatchObject({ url: `${ATTENDEE}/bots?page_size=1`, method: 'GET' });

    const sent = await sendToMeetingAction(botId, { channelId, url: 'https://meet.google.com/xyz-abcd-efg', mode: 'voice' });
    expect(sent).toMatchObject({ ok: 'meet.sent' });
    const meetingId = (sent as { id: string }).id;
    expect(calls[1]).toMatchObject({ url: `${ATTENDEE}/bots`, method: 'POST' });
    expect(calls[1].body).toMatchObject({
      metadata: { wizmoni_meeting: meetingId },
      webhooks: [{ url: `https://wizmoni.example.test/api/bots/meet/${channelId}`, triggers: ['bot.state_change', 'transcript.update', 'chat_messages.update'] }],
      transcription_settings: { meeting_closed_captions: { google_meet_language: 'tr-TR' } },
    });

    const base = { idempotency_key: 'x', bot_id: `bot_${suffix}`, bot_metadata: { wizmoni_meeting: meetingId } };
    const state = (value: string) => ({ ...base, trigger: 'bot.state_change', data: { new_state: value, old_state: 'joining', created_at: new Date().toISOString(), event_type: value, event_sub_type: null } });
    let at = 1000;
    const say = (name: string, text: string) => {
      at += 1000;
      return { ...base, trigger: 'transcript.update', data: { speaker_name: name, speaker_uuid: `u-${name}`, timestamp_ms: at, duration_ms: 500, transcription: { transcript: text } } };
    };
    await attendee(channelId, state('joined_recording'));
    expect((await prisma.botMeeting.findUniqueOrThrow({ where: { id: meetingId } })).status).toBe('in_call');
    await attendee(channelId, { ...base, bot_id: 'bot_unknown', trigger: 'transcript.update', data: { speaker_name: 'X', transcription: { transcript: `${botName} merhaba?` } } });
    expect(fake.chats).toHaveLength(0);

    calls.length = 0;
    await attendee(channelId, say('Ayşe', `${botName}, durum ne?`));
    expect(fake.chats).toHaveLength(1);
    expect(calls.map((call) => `${call.method} ${call.url.replace(ATTENDEE, '')}`)).toEqual([`POST /bots/bot_${suffix}/speech`, `POST /bots/bot_${suffix}/send_chat_message`]);
    expect(calls[0].body).toEqual({ text: 'Sipariş servisi çalışıyor. Ayrıntı: panel', text_to_speech_settings: { google: { voice_language_code: 'tr-TR' } } });

    calls.length = 0;
    await attendee(channelId, say('Mehmet', `${botName} peki hata oranı?`));
    await attendee(channelId, say('Mehmet', `${botName} ya gecikme?`));
    expect(fake.chats).toHaveLength(1);
    expect(calls).toEqual([{ url: `${ATTENDEE}/bots/bot_${suffix}/send_chat_message`, method: 'POST', body: { to: 'everyone', message: 'Bu toplantı için cevap sınırıma ulaştım; not almaya devam ediyorum.' } }]);

    transcript.lines = [
      { speaker_name: 'Ayşe', timestamp_ms: 2000, duration_ms: 500, transcription: { transcript: `${botName}, durum ne? Deploy yarın.` } },
      { speaker_name: 'Mehmet', timestamp_ms: 3000, duration_ms: 500, transcription: { transcript: `${botName} peki hata oranı?` } },
      { speaker_name: 'Mehmet', timestamp_ms: 4000, duration_ms: 500, transcription: { transcript: `${botName} ya gecikme? Testleri ben koşarım.` } },
    ];
    await attendee(channelId, state('post_processing'));
    expect(fake.reports).toHaveLength(0);
    await attendee(channelId, state('ended'));
    expect(fake.reports).toHaveLength(1);
    expect(fake.reports[0].context).toContain('Testleri ben koşarım.');
    const detail = await meetingDetail(botId, meetingId);
    expect(detail).toMatchObject({ status: 'ended', reportStatus: 'ready', answers: 1 });
    expect(detail?.utterances.filter((line) => line.kind === 'speech').map((line) => line.text)).toEqual([`${botName}, durum ne? Deploy yarın.`, `${botName} peki hata oranı?`, `${botName} ya gecikme? Testleri ben koşarım.`]);
    expect(detail?.utterances.filter((line) => line.kind === 'bot').map((line) => line.meta?.reply ?? line.meta?.event)).toEqual(['voice', 'limit']);
  });
});
