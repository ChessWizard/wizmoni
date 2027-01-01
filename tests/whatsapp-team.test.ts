import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type { WhatsAppIncoming } from '@/core/whatsapp/events';
import { failureText } from '@/shared/i18n/flow-texts';
import { createTranslator } from '@/shared/i18n/translate';
import { connect, makeBot, stopTheNetwork } from './helpers/api';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null }, asked: [] as { question: string; context: string }[] }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => 'en') }));
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));
vi.mock('@/services/claude/engines', async (original) => ({
  ...(await original<object>()),
  apiChat: async function* (input: { question: string; context: string }) {
    fake.asked.push({ question: input.question, context: input.context });
    yield { kind: 'done', text: `About: ${input.question}`, meta: { model: 'claude-test', inputTokens: 1, outputTokens: 1 } };
  },
}));

const suffix = Math.random().toString(36).slice(2, 8);
const outside = stopTheNetwork();
const HOUR = 3_600_000;
const PERSON = '15551110022';
const APPROVED = { id: '7', name: 'order_update', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} is on its way.', example: { body_text: [['Wizard', '1001']] } }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Track it' }] }] };

let prisma: PrismaClient;
let shop: Awaited<ReturnType<typeof makeBot>>;
let count = 0;

const graph = (path = '/messages') => outside.to('graph.facebook.com', path).map((item) => item.body);
const channelRow = () => prisma.botChannel.findUniqueOrThrow({ where: { id: shop.channels.whatsapp } });
const messagesOf = (conversationId: string) => prisma.botMessage.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

beforeAll(async () => {
  prisma = await connect();
  shop = await makeBot(prisma, { name: `Shop ${suffix}`, config: { greeting: 'Hello!', language: 'en', contactDailyMessages: 2 }, whatsapp: { phoneNumberId: `55${Math.floor(Math.random() * 1e9)}`, displayPhone: '+1 555 000 00 01', contacts: 'anyone', wabaId: '90000' } });
  const user = await prisma.user.create({ data: { email: `team-${suffix}@example.test`, name: 'Robin', passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
  fake.user = { id: user.id, email: user.email, name: user.name, role: 'ADMIN', locale: 'en' };
});

afterAll(async () => {
  await prisma.bot.deleteMany({ where: { id: shop.bot.id } });
  await prisma.auditEvent.deleteMany({ where: { userId: fake.user?.id } });
  await prisma.user.deleteMany({ where: { id: fake.user?.id } });
});

beforeEach(() => {
  outside.clear();
  fake.asked.length = 0;
});

async function conversation(heardHoursAgo: number | null, extra: { status?: string; meta?: object } = {}) {
  const contact = `1555222${String((count += 1)).padStart(4, '0')}`;
  const row = await prisma.botConversation.create({ data: { botId: shop.bot.id, channelId: shop.channels.whatsapp, provider: 'whatsapp', externalKey: `n:${contact}`, title: 'Order', contactName: 'Kim', contactKey: contact, status: extra.status ?? 'open', messageCount: 1, meta: { phone: contact, ...extra.meta } } });
  if (heardHoursAgo !== null) await prisma.botMessage.create({ data: { conversationId: row.id, role: 'user', author: 'Kim', text: 'Where is it?', externalId: `in.${contact}`, meta: { from: contact, type: 'text' }, createdAt: new Date(Date.now() - heardHoursAgo * HOUR) } });
  return { ...row, contact };
}

async function step(values: Record<string, string>) {
  const { newTemplateStep } = await import('@/core/whatsapp/template-step');
  const { readTemplate } = await import('@/core/whatsapp/templates');
  const definition = readTemplate(APPROVED);
  if (!definition) throw new Error('unreadable');
  return { ...newTemplateStep(definition), values };
}

describe('the team writes on WhatsApp', () => {
  it('writes freely for a day after the last message and only with a template afterwards', async () => {
    const { replyConversationAction } = await import('@/features/bots/actions');
    const open = await conversation(2);
    expect(await replyConversationAction(shop.bot.id, open.id, 'On its **way**')).toEqual({ ok: 'bots.reply.sent' });
    expect(graph()).toEqual([expect.objectContaining({ to: `+${open.contact}`, text: { body: 'On its *way*', preview_url: false } })]);
    outside.clear();
    const late = await conversation(25);
    expect(await replyConversationAction(shop.bot.id, late.id, 'Hello')).toEqual({ error: 'bots.reply.window' });
    const silent = await conversation(null);
    expect(await replyConversationAction(shop.bot.id, silent.id, 'Hello')).toEqual({ error: 'bots.reply.unheard' });
    expect(graph()).toEqual([]);
    expect(await messagesOf(late.id)).toHaveLength(1);
  });

  it('does not call the number broken because one message was refused', async () => {
    const { replyConversationAction } = await import('@/features/bots/actions');
    const open = await conversation(1);
    outside.reply('graph.facebook.com', () => ({ status: 400, json: { error: { code: 131026, message: 'Message undeliverable' } } }));
    expect(await replyConversationAction(shop.bot.id, open.id, 'Hello')).toMatchObject({ error: 'bots.reply.failed', detail: expect.stringContaining('131026') });
    expect((await channelRow()).status).not.toBe('error');
    outside.reply('graph.facebook.com', () => ({ status: 401, json: { error: { code: 190, message: 'Session has expired' } } }));
    expect(await replyConversationAction(shop.bot.id, open.id, 'Hello')).toMatchObject({ error: 'bots.reply.failed' });
    expect(await channelRow()).toMatchObject({ status: 'error', lastError: expect.stringContaining('190') });
  });

  it('sends a template outside the day and leaves the answer to the team or the bot', async () => {
    const { sendTeamTemplateAction } = await import('@/features/bots/actions');
    const late = await conversation(48);
    expect(await sendTeamTemplateAction(shop.bot.id, { conversationId: late.id, step: await step({ 'body.1': 'Kim' }), botAnswers: false })).toMatchObject({ error: 'bots.reply.failed', detail: expect.stringContaining('{{2}}') });
    expect(graph()).toEqual([]);
    expect(await sendTeamTemplateAction(shop.bot.id, { conversationId: late.id, step: await step({ 'body.1': 'Kim', 'body.2': '#7' }), botAnswers: false })).toEqual({ ok: 'bots.template.sent', id: late.id });
    const [request] = graph();
    expect(request).toMatchObject({ to: `+${late.contact}`, type: 'template', template: { name: 'order_update', language: { code: 'en_US' }, components: [{ type: 'body', parameters: [{ text: 'Kim' }, { text: '#7' }] }] } });
    expect(JSON.stringify(request)).not.toContain('payload');
    const stored = await messagesOf(late.id);
    expect(stored.map((message) => [message.role, message.author])).toEqual([['user', 'Kim'], ['agent', 'Robin'], ['note', 'Robin']]);
    expect(stored[1]).toMatchObject({ text: expect.stringContaining('Hi Kim, order #7 is on its way.'), meta: { userId: fake.user?.id, out: { type: 'template', template: 'order_update' } } });
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: late.id } })).status).toBe('handoff');
    expect(await sendTeamTemplateAction(shop.bot.id, { conversationId: late.id, step: await step({ 'body.1': 'Kim', 'body.2': '#8' }), botAnswers: true })).toMatchObject({ ok: 'bots.template.sent' });
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: late.id } })).status).toBe('open');
    const audits = await prisma.auditEvent.findMany({ where: { kind: 'bots.conversation.templateSent', userId: fake.user?.id } });
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits[0].detail)).not.toContain('Kim');
  });

  it('writes to someone new and keeps one thread for them', async () => {
    const { sendTeamTemplateAction } = await import('@/features/bots/actions');
    const values = { 'body.1': 'Lee', 'body.2': '#9' };
    expect(await sendTeamTemplateAction(shop.bot.id, { to: '555', step: await step(values), botAnswers: true })).toEqual({ error: 'bots.template.phone' });
    const first = await sendTeamTemplateAction(shop.bot.id, { to: '+1 (555) 333-4455', name: 'Lee', step: await step(values), botAnswers: true });
    expect(first).toMatchObject({ ok: 'bots.template.sent' });
    const again = await sendTeamTemplateAction(shop.bot.id, { to: '15553334455', step: await step(values), botAnswers: true });
    expect(again).toEqual(first);
    const row = await prisma.botConversation.findUniqueOrThrow({ where: { id: (first as { id: string }).id } });
    expect(row).toMatchObject({ contactName: 'Lee', contactKey: '15553334455', status: 'open', messageCount: 2 });
  });
});

describe('the team writes through Gateway', () => {
  const PHONE = `9055${Math.floor(1e7 + Math.random() * 8e7)}`;
  const TOKEN = 'team-template-token-0001';
  let bot: Awaited<ReturnType<typeof makeBot>>['bot'];
  let channelId = '';

  beforeAll(async () => {
    const { encryptJson } = await import('@/services/auth/crypto');
    ({ bot } = await makeBot(prisma, { name: `Gateway shop ${suffix}`, config: { language: 'en' } }));
    channelId = (await prisma.botChannel.create({ data: { botId: bot.id, provider: 'whatsapp', enabled: true, externalId: `gateway:${PHONE}`, config: { via: 'gateway', phone: PHONE, contacts: 'anyone', wabaId: '90001' }, secret: encryptJson({ apiKey: 'sk_test_team_0123456789abcdef', webhookSecret: 'whsec_team_0123456789abcdef0123', templateToken: TOKEN }) } })).id;
  });

  afterAll(async () => {
    await prisma.bot.deleteMany({ where: { id: bot.id } });
  });

  it('sends with the parts the approved template asks for and says in words why one is refused', async () => {
    const { gatewayApiBase } = await import('@/services/whatsapp/gateway');
    const { sendTeamTemplateAction } = await import('@/features/bots/actions');
    const { host } = new URL(gatewayApiBase());
    const sent = () => outside.to(host, '/wa/message').map((item) => item.body);
    const good = { json: { isSuccess: true, data: { messaging_product: 'whatsapp', contacts: [], messages: [{ id: `wamid.team.${suffix}` }] } } };
    const refused = { status: 400, json: { isSuccess: false, errors: { code: 'WA_004', group: 'whatsapp', description: 'WhatsApp refused the message', provider: { name: 'whatsapp', httpStatus: 400, error: { code: 132000, message: 'Number of parameters does not match the expected number of params', error_data: { details: 'body: number of localizable_params (2) does not match the expected number of params (3)' } } } } } };
    outside.reply(host, () => good);
    const first = await sendTeamTemplateAction(bot.id, { to: '+1 (555) 777-8899', name: 'Noa', step: await step({ 'body.1': 'Noa', 'body.2': '#12' }), botAnswers: false });
    expect(first).toMatchObject({ ok: 'bots.template.sent' });
    expect(sent()).toEqual([expect.objectContaining({ to: '+15557778899', type: 'template', template: { name: 'order_update', language: { code: 'en_US' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Noa' }, { type: 'text', text: '#12' }] }] } })]);
    const { id } = first as { id: string };
    expect(await prisma.botConversation.findUniqueOrThrow({ where: { id } })).toMatchObject({ channelId, contactKey: '15557778899', externalKey: `gw${PHONE}:15557778899`, status: 'handoff' });
    expect((await messagesOf(id)).find((message) => message.role === 'agent')).toMatchObject({ text: expect.stringContaining('Hi Noa, order #12 is on its way.'), externalId: `wamid.team.${suffix}` });

    outside.clear();
    outside.reply(host, () => refused);
    outside.reply('graph.facebook.com', () => ({ json: { data: [{ ...APPROVED, components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} leaves on {{3}}.', example: { body_text: [['Wizard', '1001', 'Monday']] } }] }] } }));
    const answer = await sendTeamTemplateAction(bot.id, { conversationId: id, step: await step({ 'body.1': 'Noa', 'body.2': '#13' }), botAnswers: false });
    expect(answer).toMatchObject({ error: 'bots.reply.failed' });
    const said = failureText(createTranslator('en'), (answer as { detail: string }).detail);
    expect(said).toMatch(/3.*2/);
    expect(said).toContain('#132000');
    expect(said).not.toContain('fit.values');
    expect(graph('/message_templates')).toHaveLength(1);
    expect(sent()).toHaveLength(1);
    expect((await prisma.botChannel.findUniqueOrThrow({ where: { id: channelId } })).status).not.toBe('error');
  });

  it('knows the lists of its numbers and the templates its flows send', async () => {
    const { flowTemplates, knownLists, templateAccounts } = await import('@/services/bots/templates');
    const { forgetTemplates } = await import('@/services/whatsapp/templates');
    const { flowDefinitionSchema } = await import('@/core/botflow/model');
    const numbers = [{ id: channelId, phone: PHONE, enabled: true }, { id: 'other', phone: '15550001122', enabled: false }];
    forgetTemplates(channelId);
    expect(knownLists(numbers)).toEqual([]);
    outside.reply('graph.facebook.com', () => ({ json: { data: [APPROVED] } }));
    expect(await templateAccounts(bot.id)).toMatchObject([{ id: channelId, number: `+${PHONE}`, via: 'gateway', enabled: true, partial: false, problem: null, templates: [{ name: 'order_update' }] }]);
    expect(knownLists(numbers)).toMatchObject([{ number: `+${PHONE}`, partial: false, templates: [{ name: 'order_update', language: 'en_US' }] }]);

    let page = 0;
    outside.reply('graph.facebook.com', () => ({ json: { data: [{ ...APPROVED, id: String((page += 1)), name: `order_${page}` }], paging: { cursors: { after: `c${page}` }, next: 'more' } } }));
    const [account] = await templateAccounts(bot.id, -1);
    expect(account).toMatchObject({ partial: true, problem: null });
    expect(account.templates).toHaveLength(60);
    outside.reply('graph.facebook.com', () => ({ status: 400, json: { error: { code: 200, message: 'Permissions error' } } }));
    expect((await templateAccounts(bot.id, -1))[0]).toMatchObject({ problem: 'permission', partial: true, templates: expect.arrayContaining([expect.objectContaining({ name: 'order_1' })]) });

    const definition = flowDefinitionSchema.parse({ start: 'news', steps: [{ id: 'news', kind: 'template', template: 'autumn_news', language: 'en_US', category: 'marketing', text: 'Hello {{name}}', values: {}, buttons: [{ id: 'more', type: 'reply', label: 'Tell me more' }] }] });
    const flow = (name: string, enabled: boolean) => prisma.botFlow.create({ data: { botId: bot.id, name, enabled, definition: definition as object, live: definition as object } });
    await flow('Old news', false);
    expect(await flowTemplates(bot.id)).toEqual([]);
    await flow('News', true);
    expect(await flowTemplates(bot.id)).toMatchObject([{ name: 'autumn_news', language: 'en_US' }]);
  });
});

describe('what the bot does with a message', () => {
  async function say(change: Partial<WhatsAppIncoming> = {}) {
    const { handleWhatsAppMessage } = await import('@/features/bots/whatsapp/handle');
    const { whatsappLink } = await import('@/services/whatsapp/link');
    const row = await prisma.botChannel.findUniqueOrThrow({ where: { id: shop.channels.whatsapp }, include: { bot: true } });
    const link = whatsappLink(row);
    if (!link) throw new Error('no link');
    await handleWhatsAppMessage({ channelId: row.id, botId: shop.bot.id, settings: link.settings, client: link.client }, { id: `in.${suffix}.${(count += 1)}`, type: 'text', kind: 'text', text: 'Hello', from: PERSON, waId: PERSON, userId: null, name: 'Sam', username: null, at: Date.now(), group: false, number: link.settings.phoneNumberId, ...change });
    return prisma.botConversation.findFirstOrThrow({ where: { botId: shop.bot.id, contactKey: change.from ?? PERSON } });
  }

  it('tells Claude what the message answers, and answers the day limit once', async () => {
    const thread = await say({ text: 'Hi', ad: { headline: 'Chat with us', text: '', url: '' } });
    expect(fake.asked[0].context).toContain('The person came here from this ad: "Chat with us"');
    const answer = (await messagesOf(thread.id)).filter((message) => message.role === 'bot').at(-1);
    await say({ text: 'This one?', quoted: answer?.externalId ?? '' });
    expect(fake.asked[1].context).toContain('The person is replying to this earlier message of yours: "About: Hi"');
    expect((await messagesOf(thread.id)).find((message) => message.text === 'This one?')?.meta).toMatchObject({ quote: { role: 'bot', text: 'About: Hi' } });
    outside.clear();
    await say({ text: 'And now?' });
    await say({ text: 'Still there?' });
    expect(fake.asked).toHaveLength(2);
    expect(graph().filter((body) => body.type === 'text')).toHaveLength(1);
    expect((await messagesOf(thread.id)).filter((message) => message.role === 'user').map((message) => message.text)).toEqual(['Hi', 'This one?', 'And now?', 'Still there?']);
  });

  it('goes on when the greeting is refused, but not when the number is broken', async () => {
    const { tempo } = await import('@/features/bots/whatsapp/pace');
    tempo.scale = 0;
    let refused = 0;
    outside.reply('graph.facebook.com', () => ([2, 3].includes((refused += 1)) ? { status: 429, json: { error: { code: 130429, message: 'Rate limit hit' } } } : { json: { messages: [{ id: `wamid.g.${suffix}.${refused}` }] } }));
    const thread = await say({ from: '15554440001', waId: '15554440001', text: 'First' });
    expect(fake.asked).toHaveLength(1);
    expect(fake.asked[0].context).not.toContain('You have just greeted');
    expect((await messagesOf(thread.id)).filter((message) => message.role === 'note').map((message) => (message.meta as { event: string }).event)).toEqual(['undelivered']);
    outside.reply('graph.facebook.com', () => ({ status: 401, json: { error: { code: 190, message: 'expired' } } }));
    await say({ from: '15554440002', waId: '15554440002', text: 'First' });
    expect(fake.asked).toHaveLength(1);
    expect((await channelRow()).status).toBe('error');
  });

  it('keeps reactions, edits and deletions with the message they belong to', async () => {
    const { takeNews } = await import('@/features/bots/whatsapp/news');
    const { whatsappStoredSchema } = await import('@/core/whatsapp/model');
    const talk = await conversation(1);
    const [heard] = await messagesOf(talk.id);
    const answer = await prisma.botMessage.create({ data: { conversationId: talk.id, role: 'bot', author: 'Shop', text: 'Tomorrow', externalId: `out.${talk.contact}`, meta: {} } });
    const channel = await prisma.botChannel.findUniqueOrThrow({ where: { id: shop.channels.whatsapp }, include: { bot: true } });
    const settings = whatsappStoredSchema.parse(channel.config);
    const news = { account: '90000', reactions: [], changes: [], moves: [], choices: [], templates: [], errors: [] };
    const { numberKey } = await import('@/core/whatsapp/model');
    await prisma.botConversation.update({ where: { id: talk.id }, data: { externalKey: `${numberKey(settings)}:${talk.contact}` } });
    await takeNews(channel, settings, null, { ...news, reactions: [{ id: answer.externalId ?? '', emoji: '👍' }], changes: [{ id: heard.externalId ?? '', text: 'Where is my order?' }], choices: [{ keys: [talk.contact], stopped: true, at: Date.now() }] });
    let stored = await messagesOf(talk.id);
    expect(stored.find((message) => message.id === answer.id)?.meta).toMatchObject({ reaction: '👍' });
    expect(stored.find((message) => message.id === heard.id)).toMatchObject({ text: 'Where is my order?', meta: { edited: true } });
    expect((await prisma.botConversation.findUniqueOrThrow({ where: { id: talk.id } })).meta).toMatchObject({ marketing: 'stopped' });
    await takeNews(channel, settings, null, { ...news, reactions: [{ id: answer.externalId ?? '', emoji: '' }], changes: [{ id: heard.externalId ?? '', text: null }], moves: [{ from: [talk.contact], phone: '15556660000', userId: null, at: Date.now() }] });
    stored = await messagesOf(talk.id);
    expect(stored.find((message) => message.id === answer.id)?.meta).not.toHaveProperty('reaction');
    expect(stored.find((message) => message.id === heard.id)).toMatchObject({ text: '', meta: { revoked: true } });
    expect(await prisma.botConversation.findUniqueOrThrow({ where: { id: talk.id } })).toMatchObject({ contactKey: '15556660000', externalKey: `${numberKey(settings)}:15556660000`, meta: { phone: '15556660000' } });
    expect(stored.filter((message) => message.role === 'note').map((message) => (message.meta as { event: string }).event)).toEqual(['marketing', 'moved']);
  });
});
