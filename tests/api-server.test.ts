import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiChatEvent, ApiEventBody } from '@/core/api/contract';
import type { Answered } from './helpers/api';
import { SITE, connect, makeApi, makeBot, makeKey, stopTheNetwork, until } from './helpers/api';

const claude = vi.hoisted(() => ({ asked: [] as { question: string; system: string; context: string; history: { role: string; content: string }[]; files: number }[], say: null as null | ((question: string) => { text: string; handOff?: string; fail?: string; params?: Record<string, number>; wait?: Promise<void> }) }));

vi.mock('@/services/claude/engines', async (original) => ({
  ...(await original<object>()),
  apiChat: async function* (input: { question: string; system: string; context: string; history: { role: string; content: string }[]; files: unknown[]; tools?: { run: (name: string, input: unknown) => Promise<unknown> } }) {
    claude.asked.push({ question: input.question, system: String(input.system), context: input.context, history: input.history, files: input.files.length });
    const answer = claude.say?.(input.question) ?? { text: `You said: ${input.question}` };
    if (answer.wait) await answer.wait;
    if (answer.fail) {
      yield { kind: 'error', message: answer.fail, params: answer.params };
      return;
    }
    if (answer.handOff) await input.tools?.run('hand_off', { reason: answer.handOff });
    for (const word of answer.text.split(/(?<= )/)) yield { kind: 'delta', text: word };
    yield { kind: 'done', text: answer.text, meta: { model: 'claude-test', inputTokens: 12, outputTokens: 7 } };
  },
}));

const suffix = Math.random().toString(36).slice(2, 8);
const outside = stopTheNetwork();

let prisma: PrismaClient;
let server: Awaited<ReturnType<typeof makeApi>>;
let secret: Awaited<ReturnType<typeof makeKey>>;
let page: Awaited<ReturnType<typeof makeKey>>;
let shop: Awaited<ReturnType<typeof makeBot>>;
let team: Awaited<ReturnType<typeof makeBot>>;

const TOO_LONG = { fail: 'claude.error.tooLongBy', params: { used: 1_245_312, limit: 1_000_000 } };
const codeOf = (answer: Answered) => (answer.json as { error?: { code: string } }).error?.code;
const as = <T>(answer: Answered) => answer.json as unknown as T;
const typesOf = (answer: Answered) => (answer.events as unknown as ApiChatEvent[]).map((event) => event.type);

beforeAll(async () => {
  prisma = await connect();
  server = await makeApi();
  shop = await makeBot(prisma, {
    name: `Shop ${suffix}`,
    config: { greeting: 'Hello! How can I help?', unknownPolicy: 'handoff', handoffMessage: 'A person will answer soon.', files: true },
    web: { visitors: 'anyone', starters: ['Where is my order?'], files: true, tickets: true, appearance: { preset: 'midnight', accent: '#7c3aed' } },
    slack: { teamId: 'T1', teamName: 'Acme', ticketRoom: 'C0SUPPORT1', channels: ['C0SUPPORT1', 'C0NEWS0001'] },
    whatsapp: { phoneNumberId: '1055500001', displayPhone: '+90 555 000 00 01', contacts: 'anyone' },
    meet: { backend: 'recall', replies: 'chat', language: 'en' },
  });
  team = await makeBot(prisma, { name: `Team ${suffix}`, audience: 'internal', web: { visitors: 'signed', person: false, rating: false, history: false } });
  secret = await makeKey({ kind: 'secret', name: 'Backend' });
  page = await makeKey({ kind: 'publishable', botIds: [shop.bot.id, team.bot.id] });
});

afterAll(async () => {
  await prisma.apiKey.deleteMany({ where: { id: { in: [secret.id, page.id] } } });
  await prisma.bot.deleteMany({ where: { id: { in: [shop.bot.id, team.bot.id] } } });
});

beforeEach(() => {
  outside.clear();
  claude.asked.length = 0;
  claude.say = null;
});

async function visitor(headers: Record<string, string> = page.auth): Promise<Record<string, string>> {
  const started = await server.call('POST', `/v1/chat/${shop.bot.id}/sessions`, { headers, body: {} });
  expect(started.status).toBe(200);
  return { authorization: `Bearer ${as<{ token: string }>(started).token}`, origin: SITE };
}

let sequence = 0;
async function send(session: Record<string, string>, text: string, more: Record<string, unknown> = {}): Promise<{ answer: Answered; events: ApiChatEvent[]; conversationId: string; id: string }> {
  const id = (more.id as string | undefined) ?? `message-${suffix}-${(sequence += 1)}`;
  const answer = await server.call('POST', '/v1/chat/messages', { headers: session, body: { id, text, ...more } });
  const events = answer.events as unknown as ApiChatEvent[];
  const first = events.find((event) => event.type === 'conversation');
  return { answer, events, id, conversationId: first?.type === 'conversation' ? first.conversation.id : '' };
}

describe('the front door', () => {
  it('answers what needs no key', async () => {
    expect((await server.call('GET', '/health')).json).toEqual({ ok: true, version: '0.0.0-test' });
    expect((await server.call('GET', '/ready')).status).toBe(200);
    const spec = await server.call('GET', '/v1/openapi.json');
    expect(as<{ openapi: string }>(spec).openapi).toBe('3.1.0');
    expect(codeOf(await server.call('GET', '/v1/nothing'))).toBe('route_not_found');
    expect(codeOf(await server.call('PUT', '/v1/bots'))).toBe('method_not_allowed');
  });

  it('gives every refusal the same shape and a request id', async () => {
    const refused = await server.call('GET', '/v1/bots', { headers: { 'x-request-id': 'my-request-0001' } });
    expect(refused.status).toBe(401);
    expect(refused.json).toEqual({ error: { type: 'authentication', code: 'key_missing', message: expect.stringContaining('wzsk_'), requestId: 'my-request-0001' } });
    expect(refused.headers).toMatchObject({ 'x-request-id': 'my-request-0001', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('takes secret keys only from servers', async () => {
    expect(codeOf(await server.call('GET', '/v1/bots', { headers: { authorization: 'Bearer wzsk_unknown_key_value' } }))).toBe('key_invalid');
    expect(codeOf(await server.call('GET', '/v1/bots', { headers: { authorization: `Bearer ${page.key}` } }))).toBe('key_invalid');
    for (const [name, value] of [['origin', SITE], ['sec-fetch-site', 'cross-site'], ['sec-fetch-dest', 'empty']]) {
      expect(codeOf(await server.call('GET', '/v1/bots', { headers: { ...secret.auth, [name]: value } }))).toBe('secret_key_in_browser');
    }
  });

  it('holds a key to its permissions, bots, networks and lifetime', async () => {
    const narrow = await makeKey({ kind: 'secret', name: 'Narrow', botIds: [shop.bot.id], scopes: ['bots:read'], networks: ['198.51.100.0/24'] });
    const inside = { headers: narrow.auth, address: '198.51.100.7' };
    expect(as<{ items: { id: string }[] }>(await server.call('GET', '/v1/bots', inside)).items.map((bot) => bot.id)).toEqual([shop.bot.id]);
    expect(codeOf(await server.call('GET', '/v1/bots', { headers: narrow.auth }))).toBe('network_not_allowed');
    expect(codeOf(await server.call('POST', `/v1/bots/${shop.bot.id}/ask`, { ...inside, body: { question: 'Hi' } }))).toBe('scope_missing');
    expect(codeOf(await server.call('GET', `/v1/bots/${team.bot.id}`, inside))).toBe('bot_not_found');
    const { forgetApiKeys, revokeApiKey } = await import('@/services/api/keys');
    await prisma.apiKey.update({ where: { id: narrow.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    forgetApiKeys();
    expect(codeOf(await server.call('GET', '/v1/bots', inside))).toBe('key_expired');
    await revokeApiKey(narrow.id);
    expect(codeOf(await server.call('GET', '/v1/bots', inside))).toBe('key_revoked');
    await prisma.apiKey.delete({ where: { id: narrow.id } });
  });

  it('answers a browser that asks first', async () => {
    const asked = await server.call('OPTIONS', '/v1/chat/messages', { headers: { origin: SITE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
    expect(asked.status).toBe(204);
    expect(asked.headers).toMatchObject({ 'access-control-allow-origin': SITE, 'access-control-allow-methods': 'POST', vary: 'Origin' });
    expect(asked.headers['access-control-allow-credentials']).toBeUndefined();
    const closed = await server.call('OPTIONS', `/v1/bots/${shop.bot.id}/ask`, { headers: { origin: SITE, 'access-control-request-method': 'POST' } });
    expect(closed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('says what is wrong with a request, and where', async () => {
    const wrong = await server.call('POST', `/v1/bots/${shop.bot.id}/ask`, { headers: secret.auth, body: { question: '' } });
    expect(wrong.status).toBe(400);
    expect(as<{ error: { param: string } }>(wrong).error).toMatchObject({ code: 'invalid_parameter', param: 'question' });
    expect(codeOf(await server.call('POST', `/v1/bots/${shop.bot.id}/ask`, { headers: secret.auth, body: '{oops' }))).toBe('invalid_json');
    expect(codeOf(await server.call('POST', `/v1/bots/${shop.bot.id}/ask`, { headers: { ...secret.auth, 'content-type': 'text/plain' }, body: 'hi' }))).toBe('unsupported_media_type');
    expect(server.errors).toEqual([]);
  });
});

describe('bots', () => {
  it('lists bots with what each channel can do', async () => {
    const found = as<{ channels: { type: string; label: string; can: string[] }[] }>(await server.call('GET', `/v1/bots/${shop.bot.id}`, { headers: secret.auth }));
    const can = Object.fromEntries(found.channels.map((channel) => [channel.type, channel.can]));
    expect(can.slack).toEqual(['chat', 'notice', 'ticket']);
    expect(can.whatsapp).toContain('template');
    expect(can.meet).toEqual(['join', 'schedule', 'transcript', 'report']);
    expect(can.web).toEqual(['chat', 'sessions', 'files', 'rating', 'person']);
    expect(found.channels.find((channel) => channel.type === 'slack')?.label).toBe('Acme');
    expect(as<{ name: string; server: { version: string } }>(await server.call('GET', '/v1/key', { headers: secret.auth }))).toMatchObject({ name: 'Backend', server: { version: '0.0.0-test' } });
  });

  it('answers a question, whole or as it is written', async () => {
    const path = `/v1/bots/${shop.bot.id}/ask`;
    const whole = await server.call('POST', path, { headers: secret.auth, body: { question: 'Do you ship abroad?', history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }], user: { id: 'u-1', name: 'Mia' }, attributes: { plan: 'pro' } } });
    expect(whole.json).toEqual({ text: 'You said: Do you ship abroad?', handedOff: false, handoffReason: null, sources: [], usage: { model: 'claude-test', inputTokens: 12, outputTokens: 7, milliseconds: expect.any(Number) } });
    expect(claude.asked[0].history).toHaveLength(2);
    expect(claude.asked[0].context).toContain('plan: pro');
    const earlier = Array.from({ length: 60 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `turn ${index} ${'x'.repeat(40_000)}` }));
    expect((await server.call('POST', path, { headers: secret.auth, body: { question: 'And now?', history: earlier } })).status).toBe(200);
    const sent = claude.asked[1].history;
    expect(sent.length).toBeLessThan(60);
    expect(sent.length).toBeGreaterThan(20);
    expect(sent[0].role).toBe('user');
    expect(sent.at(-1)?.content.startsWith('turn 59 ')).toBe(true);
    const written = await server.call('POST', path, { headers: secret.auth, body: { question: 'One two', stream: true } });
    expect(written.headers['content-type']).toContain('text/event-stream');
    expect((written.events as unknown as { type: string }[]).map((event) => event.type)).toEqual(['activity', 'delta', 'delta', 'delta', 'delta', 'answer']);
    claude.say = () => ({ text: '', fail: 'overloaded' });
    expect(codeOf(await server.call('POST', path, { headers: secret.auth, body: { question: 'Again' } }))).toBe('answer_failed');
    claude.say = () => ({ text: '', ...TOO_LONG });
    const tooMuch = await server.call('POST', path, { headers: secret.auth, body: { question: 'word '.repeat(300_000) } });
    expect(tooMuch.status).toBe(413);
    expect(tooMuch.json).toMatchObject({ error: { code: 'too_large', param: 'question', detail: expect.stringContaining('about 1,245,312 tokens') } });
    expect(codeOf(await server.call('POST', path, { headers: secret.auth, body: { question: 'Again', project: 'nowhere' } }))).toBe('invalid_parameter');
  });

  it('carries a request out once when it is sent twice', async () => {
    const path = `/v1/bots/${shop.bot.id}/ask`;
    const headers = { ...secret.auth, 'idempotency-key': `ask-${suffix}` };
    const first = await server.call('POST', path, { headers, body: { question: 'Once?' } });
    const second = await server.call('POST', path, { headers, body: { question: 'Once?' } });
    expect(second.json).toEqual(first.json);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(claude.asked).toHaveLength(1);
    expect(codeOf(await server.call('POST', path, { headers, body: { question: 'Other?' } }))).toBe('idempotency_mismatch');
    claude.say = () => ({ text: '', fail: 'busy' });
    const retry = { ...secret.auth, 'idempotency-key': `retry-${suffix}` };
    expect((await server.call('POST', path, { headers: retry, body: { question: 'Fails' } })).status).toBe(502);
    claude.say = null;
    expect((await server.call('POST', path, { headers: retry, body: { question: 'Fails' } })).status).toBe(200);
  });

  it('stops for the day at its own limit', async () => {
    const small = await makeBot(prisma, { name: `Small ${suffix}`, config: { dailyMessages: 1 } });
    const path = `/v1/bots/${small.bot.id}/ask`;
    expect((await server.call('POST', path, { headers: secret.auth, body: { question: 'One' } })).status).toBe(200);
    const over = await server.call('POST', path, { headers: secret.auth, body: { question: 'Two' } });
    expect(codeOf(over)).toBe('daily_limit');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    await prisma.bot.update({ where: { id: small.bot.id }, data: { enabled: false } });
    expect(codeOf(await server.call('POST', path, { headers: secret.auth, body: { question: 'Three' } }))).toBe('bot_paused');
    await prisma.bot.delete({ where: { id: small.bot.id } });
  });
});

describe('chat on a page', () => {
  it('gives a page what it needs, and only on its own sites', async () => {
    const config = await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: page.auth });
    expect(config.json).toMatchObject({ bot: { name: `Shop ${suffix}` }, signIn: 'optional', greeting: 'Hello! How can I help?', starters: ['Where is my order?'], features: { files: true, rating: true, history: true, person: true }, appearance: { preset: 'midnight', accent: '#7c3aed', layout: 'bubble', title: `Shop ${suffix}` } });
    expect(config.headers['access-control-allow-origin']).toBe(SITE);
    const elsewhere = await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: { ...page.auth, origin: 'https://evil.example' } });
    expect(codeOf(elsewhere)).toBe('origin_not_allowed');
    expect(elsewhere.headers['access-control-allow-origin']).toBe('https://evil.example');
    expect(codeOf(await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: { 'x-wizmoni-key': page.key } }))).toBe('origin_not_allowed');
    const sameSite = await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: { 'x-wizmoni-key': page.key, 'sec-fetch-site': 'same-origin', referer: `${SITE}/cart` } });
    expect(sameSite.status).toBe(200);
  });

  it('streams an answer, keeps the conversation and never answers twice', async () => {
    const session = await visitor();
    const first = await send(session, 'Where is my order?', { page: { url: `${SITE}/orders?token=hidden`, title: 'Orders' } });
    expect(first.answer.status).toBe(200);
    expect(typesOf(first.answer)).toEqual(['conversation', 'message', 'activity', 'delta', 'delta', 'delta', 'delta', 'delta', 'delta', 'message', 'conversation', 'done']);
    expect(claude.asked[0].context).toContain(`${SITE}/orders`);
    expect(claude.asked[0].context).not.toContain('hidden');
    expect(claude.asked[0].context).toContain('anonymous visitor');
    const again = await send(session, 'Where is my order?', { id: first.id, conversationId: first.conversationId });
    expect(typesOf(again.answer)).toEqual(['conversation', 'message', 'message', 'done']);
    expect(claude.asked).toHaveLength(1);
    const next = await send(session, 'Thanks', { conversationId: first.conversationId });
    expect(next.conversationId).toBe(first.conversationId);
    expect(claude.asked[1].history.map((turn) => turn.content)).toEqual(expect.arrayContaining(['Where is my order?', 'You said: Where is my order?']));
    const list = as<{ items: { id: string; messageCount: number; answering: boolean }[] }>(await server.call('GET', '/v1/chat/conversations', { headers: session }));
    expect(list.items).toEqual([expect.objectContaining({ id: first.conversationId, answering: false })]);
    const messages = as<{ items: { role: string; event: string | null }[] }>(await server.call('GET', `/v1/chat/conversations/${first.conversationId}/messages`, { headers: session }));
    expect(messages.items.map((message) => [message.role, message.event])).toEqual([['assistant', 'greeting'], ['user', null], ['assistant', null], ['user', null], ['assistant', null]]);
  });

  it('keeps people apart', async () => {
    const [mine, other] = [await visitor(), await visitor()];
    const { conversationId } = await send(mine, 'Private');
    expect(codeOf(await server.call('GET', `/v1/chat/conversations/${conversationId}/messages`, { headers: other }))).toBe('conversation_not_found');
    expect(codeOf((await send(other, 'Let me in', { conversationId })).answer)).toBe('conversation_not_found');
    expect(as<{ items: unknown[] }>(await server.call('GET', '/v1/chat/conversations', { headers: other })).items).toEqual([]);
    expect(codeOf(await server.call('GET', '/v1/chat/conversations', { headers: { ...mine, origin: 'https://evil.example' } }))).toBe('origin_not_allowed');
  });

  it('answers one message at a time and tells the other listeners', async () => {
    const session = await visitor();
    const { conversationId } = await send(session, 'Hi');
    let go = () => {};
    claude.say = (question) => ({ text: `Slow: ${question}`, wait: new Promise<void>((resolve) => (go = resolve)) });
    const heard: ApiChatEvent[] = [];
    const leave = new AbortController();
    const listening = server.call('GET', `/v1/chat/conversations/${conversationId}/events`, { headers: session, signal: leave.signal, onEvent: (event) => heard.push(event) });
    await until(() => heard.length > 0);
    const slow = send(session, 'Take your time', { conversationId });
    await until(() => claude.asked.length === 2);
    expect(codeOf((await send(session, 'And this', { conversationId })).answer)).toBe('conversation_busy');
    await until(() => heard.some((event) => event.type === 'conversation' && event.conversation.answering));
    go();
    expect(typesOf((await slow).answer).at(-1)).toBe('done');
    await until(() => heard.some((event) => event.type === 'message' && event.message.text === 'Slow: Take your time'));
    leave.abort();
    await listening;
    expect(server.api.state.hub.size).toBe(0);
  });

  it('finishes an answer the page did not wait for', async () => {
    const session = await visitor();
    let go = () => {};
    claude.say = () => ({ text: 'Still here', wait: new Promise<void>((resolve) => (go = resolve)) });
    const leave = new AbortController();
    const id = `lost-${suffix}-0001`;
    const lost = server.call('POST', '/v1/chat/messages', { headers: session, body: { id, text: 'Hello?' }, signal: leave.signal });
    await until(() => claude.asked.length === 1);
    leave.abort();
    await lost;
    go();
    await until(() => server.api.state.work.busy, (busy) => busy === 0);
    const again = await send(session, 'Hello?', { id });
    expect(again.events.flatMap((event) => (event.type === 'message' ? [event.message.text] : []))).toEqual(['Hello?', 'Still here']);
    expect(claude.asked).toHaveLength(1);
  });

  it('tells the person when the assistant fails, and tries again with the same message', async () => {
    const session = await visitor();
    claude.say = () => ({ text: '', fail: 'overloaded_error: secret detail' });
    const failed = await send(session, 'Anyone there?');
    const problem = failed.events.find((event) => event.type === 'error');
    expect(problem).toEqual({ type: 'error', error: { type: 'server', code: 'answer_failed', message: expect.not.stringContaining('secret detail') } });
    claude.say = null;
    const retried = await send(session, 'Anyone there?', { id: failed.id, conversationId: failed.conversationId });
    expect(typesOf(retried.answer).at(-1)).toBe('done');
    const seen = as<{ items: { text: string }[] }>(await server.call('GET', `/v1/chat/conversations/${failed.conversationId}/messages`, { headers: session }));
    expect(JSON.stringify(seen.items)).not.toContain('secret detail');
  });

  it('takes files, shows them to the assistant and gives them back to their sender only', async () => {
    const session = await visitor();
    const form = new FormData();
    form.set('message', JSON.stringify({ id: `file-${suffix}-0001`, text: 'What does this say?' }));
    form.append('files', new File(['The code is 42.'], 'note.txt', { type: 'text/plain' }));
    const sent = await server.call('POST', '/v1/chat/messages', { headers: session, form });
    expect(sent.status).toBe(200);
    expect(claude.asked[0].files).toBe(1);
    const message = (sent.events as unknown as ApiChatEvent[]).find((event) => event.type === 'message');
    const file = message?.type === 'message' ? message.message.files[0] : null;
    expect(file).toMatchObject({ name: 'note.txt', kind: 'document', size: 15 });
    const back = await server.call('GET', `/v1/chat/files/${file?.id}`, { headers: session });
    expect(back.text).toBe('The code is 42.');
    expect(back.headers['content-disposition']).toContain('attachment');
    expect(codeOf(await server.call('GET', `/v1/chat/files/${file?.id}`, { headers: await visitor() }))).toBe('file_not_found');
    const bad = new FormData();
    bad.set('message', JSON.stringify({ id: `file-${suffix}-0002`, text: '' }));
    bad.append('files', new File([new Uint8Array([0, 1, 2, 3])], 'tool.exe', { type: 'application/octet-stream' }));
    expect(codeOf(await server.call('POST', '/v1/chat/messages', { headers: session, form: bad }))).toBe('invalid_file');
  });

  it('takes a message as long as the owner of the bot allows, and says so when it is longer', async () => {
    const session = await visitor();
    const config = as<{ limits: Record<string, number> }>(await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: page.auth }));
    expect(config.limits).toEqual({ message: 20_000, files: 10, imageBytes: 7_500_000, fileBytes: 20_000_000, totalBytes: 90_000_000 });
    const long = 'word '.repeat(3_999).trim();
    expect(typesOf((await send(session, long)).answer).at(-1)).toBe('done');
    expect(claude.asked[0].question).toBe(long);
    const refused = (await send(session, 'x'.repeat(20_001))).answer;
    expect(refused.status).toBe(413);
    expect(refused.json).toMatchObject({ error: { code: 'too_large', param: 'text', message: 'text: at most 20,000 characters.' } });
    expect(claude.asked).toHaveLength(1);
  });

  it('tells the person when a message is more than the model can read', async () => {
    const session = await visitor();
    claude.say = () => ({ text: '', ...TOO_LONG });
    const long = await send(session, 'word '.repeat(2_400));
    expect(long.events.find((event) => event.type === 'error')).toEqual({ type: 'error', error: { type: 'invalid_request', code: 'too_large', message: expect.stringContaining('in parts') } });
    const short = await send(session, 'Hello?');
    expect(short.events.find((event) => event.type === 'error')).toMatchObject({ error: { code: 'answer_failed' } });
  });

  it('rates an answer, and takes the rating back', async () => {
    const session = await visitor();
    const { events } = await send(session, 'Rate me');
    const answer = events.flatMap((event) => (event.type === 'message' && event.message.role === 'assistant' ? [event.message] : []))[0];
    const path = `/v1/chat/messages/${answer.id}/rating`;
    expect(as<{ rating: string }>(await server.call('POST', path, { headers: session, body: { rating: 'up', comment: 'Clear' } })).rating).toBe('up');
    expect(as<{ rating: null }>(await server.call('POST', path, { headers: session, body: { rating: null } })).rating).toBeNull();
    expect(codeOf(await server.call('POST', path, { headers: await visitor(), body: { rating: 'up' } }))).toBe('message_not_found');
  });

  it('renews and ends a visitor pass', async () => {
    const session = await visitor();
    const { conversationId } = await send(session, 'Before');
    const renewed = as<{ token: string; signedIn: boolean }>(await server.call('POST', '/v1/chat/session/renew', { headers: session }));
    expect(renewed.signedIn).toBe(false);
    const fresh = { authorization: `Bearer ${renewed.token}`, origin: SITE };
    expect(as<{ items: { id: string }[] }>(await server.call('GET', '/v1/chat/conversations', { headers: fresh })).items[0].id).toBe(conversationId);
    expect((await server.call('DELETE', '/v1/chat/session', { headers: fresh })).json).toEqual({ ok: true });
    expect(codeOf(await server.call('GET', '/v1/chat/session', { headers: fresh }))).toBe('session_invalid');
  });
});

describe('people your site signed in', () => {
  const open = (bot: string, body: Record<string, unknown> = {}) => server.call('POST', `/v1/bots/${bot}/sessions`, { headers: secret.auth, body: { publishableKey: page.key, user: { id: 'user-42', name: 'Mia Chen', email: 'mia@acme.test' }, attributes: { plan: 'pro', seats: 5 }, ...body } });

  it('opens a session for a person and tells the assistant about them', async () => {
    const made = as<{ token: string; userId: string; id: string }>(await open(team.bot.id));
    expect(made).toMatchObject({ userId: 'user-42', token: expect.stringMatching(/^wzcs_/) });
    const session = { authorization: `Bearer ${made.token}`, origin: SITE };
    const { answer, conversationId } = await send(session, 'What plan am I on?');
    expect(answer.status).toBe(200);
    expect(claude.asked[0].context).toContain('plan: pro');
    expect(claude.asked[0].context).toContain('mia@acme.test');
    const seen = as<{ contact: { id: string; name: string } }>(await server.call('GET', `/v1/bots/${team.bot.id}/conversations/${conversationId}`, { headers: secret.auth }));
    expect(seen.contact).toEqual({ id: 'user-42', name: 'Mia Chen' });
    expect(as<{ items: unknown[] }>(await server.call('GET', '/v1/chat/conversations', { headers: session })).items).toEqual([]);
    const row = await prisma.apiSession.findFirst({ where: { id: made.id } });
    expect(JSON.stringify(row)).not.toContain(made.token);
    expect(codeOf(await server.call('POST', '/v1/chat/session/renew', { headers: session }))).toBe('sign_in_required');
    expect(as<{ revoked: number }>(await server.call('DELETE', `/v1/bots/${team.bot.id}/users/user-42/sessions`, { headers: secret.auth })).revoked).toBe(1);
    expect(codeOf(await server.call('GET', '/v1/chat/session', { headers: session }))).toBe('session_invalid');
  });

  it('lets nobody else into a chat for signed-in people', async () => {
    expect(codeOf(await server.call('POST', `/v1/chat/${team.bot.id}/sessions`, { headers: page.auth, body: {} }))).toBe('sign_in_required');
    expect(as<{ signIn: string }>(await server.call('GET', `/v1/chat/${team.bot.id}/config`, { headers: page.auth })).signIn).toBe('required');
    expect(codeOf(await open(team.bot.id, { publishableKey: secret.key }))).toBe('invalid_parameter');
    expect(codeOf(await open(team.bot.id, { user: { id: 'has space' } }))).toBe('invalid_parameter');
  });

  it('closes every session of a key that is revoked', async () => {
    const other = await makeKey({ kind: 'publishable', botIds: [shop.bot.id] });
    const session = await visitor(other.auth);
    expect((await server.call('GET', '/v1/chat/session', { headers: session })).status).toBe(200);
    const { revokeApiKey } = await import('@/services/api/keys');
    const { forgetApiSessions } = await import('@/services/api/sessions');
    await revokeApiKey(other.id);
    forgetApiSessions();
    expect(codeOf(await server.call('GET', '/v1/chat/session', { headers: session }))).toBe('session_invalid');
    await prisma.apiKey.delete({ where: { id: other.id } });
  });
});

describe('from the bot to a person', () => {
  it('opens a ticket in Slack, and what the team writes reaches the page', async () => {
    const session = await visitor();
    claude.say = () => ({ text: 'Let me get someone.', handOff: 'The parcel is lost' });
    const { answer, conversationId } = await send(session, 'My parcel is lost');
    const last = (answer.events as unknown as ApiChatEvent[]).filter((event) => event.type === 'conversation').at(-1);
    expect(last).toMatchObject({ conversation: { status: 'handoff' } });
    const [posted] = outside.to('slack.com', 'chat.postMessage');
    expect(posted.body.channel).toBe('C0SUPPORT1');
    expect(String(posted.body.blocks)).toContain('The parcel is lost');
    const tickets = as<{ items: { id: string; number: number; conversationId: string; status: string }[] }>(await server.call('GET', `/v1/bots/${shop.bot.id}/tickets`, { headers: secret.auth }));
    const ticket = tickets.items.find((item) => item.conversationId === conversationId);
    expect(ticket).toMatchObject({ status: 'open' });

    outside.clear();
    const waiting = await send(session, 'Hello?', { conversationId });
    expect(typesOf(waiting.answer)).toEqual(['conversation', 'message', 'done']);
    expect(claude.asked).toHaveLength(1);
    expect(String(outside.to('slack.com', 'chat.postMessage')[0].body.text)).toContain('Hello?');

    const reply = await server.call('POST', `/v1/bots/${shop.bot.id}/conversations/${conversationId}/messages`, { headers: secret.auth, body: { text: 'Found it! It arrives **tomorrow**.', author: 'Deniz' } });
    expect(reply.json).toMatchObject({ role: 'agent', author: 'Deniz' });
    const seen = as<{ items: { role: string; text: string; author: string }[] }>(await server.call('GET', `/v1/chat/conversations/${conversationId}/messages`, { headers: session, query: { order: 'desc', limit: 1 } }));
    expect(seen.items[0]).toMatchObject({ role: 'agent', author: 'Deniz', text: 'Found it! It arrives **tomorrow**.' });

    const solved = await server.call('PATCH', `/v1/bots/${shop.bot.id}/tickets/${ticket?.id}`, { headers: secret.auth, body: { status: 'resolved', assignee: 'Deniz' } });
    expect(solved.json).toMatchObject({ status: 'resolved', assignee: 'Deniz', resolvedAt: expect.any(String) });
    expect(outside.to('slack.com', 'chat.update')).toHaveLength(1);
    expect(as<{ status: string }>(await server.call('GET', `/v1/bots/${shop.bot.id}/conversations/${conversationId}`, { headers: secret.auth })).status).toBe('closed');
    claude.say = null;
    const back = await send(session, 'Thank you', { conversationId });
    expect(typesOf(back.answer).at(-1)).toBe('done');
    expect(claude.asked).toHaveLength(2);
  });

  it('calls a person when the visitor asks, and hands back when told to', async () => {
    const session = await visitor();
    const { conversationId } = await send(session, 'Hi');
    expect(as<{ status: string }>(await server.call('POST', `/v1/chat/conversations/${conversationId}/person`, { headers: session })).status).toBe('handoff');
    const moved = await server.call('PATCH', `/v1/bots/${shop.bot.id}/conversations/${conversationId}`, { headers: secret.auth, body: { status: 'open' } });
    expect(as<{ status: string }>(moved).status).toBe('open');
    const events = as<{ items: { event: string | null; text: string; author: string }[] }>(await server.call('GET', `/v1/chat/conversations/${conversationId}/messages`, { headers: session })).items.filter((message) => message.event && message.event !== 'greeting');
    expect(events).toEqual([expect.objectContaining({ event: 'handoff', text: '', author: '' }), expect.objectContaining({ event: 'reopened', text: '', author: '' })]);
    expect(as<{ status: string }>(await server.call('POST', `/v1/chat/conversations/${conversationId}/close`, { headers: session })).status).toBe('closed');
    expect((await server.call('DELETE', `/v1/bots/${shop.bot.id}/conversations/${conversationId}`, { headers: secret.auth })).json).toEqual({ ok: true });
    expect(codeOf(await server.call('GET', `/v1/chat/conversations/${conversationId}/messages`, { headers: session }))).toBe('conversation_not_found');
  });
});

describe('Slack', () => {
  const slack = (path: string) => `/v1/bots/${shop.bot.id}/${path}`;

  it('posts a notice, answers under it and changes it', async () => {
    const posted = as<{ id: string; ts: string }>(await server.call('POST', slack('slack/messages'), { headers: secret.auth, body: { room: 'C0NEWS0001', title: 'Deployed', text: 'Version **1.4** is live.', tone: 'success', fields: [{ label: 'Service', value: 'web' }] } }));
    expect(posted.id).toBe(`C0NEWS0001:${posted.ts}`);
    await server.call('POST', slack('slack/messages'), { headers: secret.auth, body: { text: 'All checks passed.', replyTo: posted.id } });
    expect(outside.to('slack.com', 'chat.postMessage')[1].body).toMatchObject({ channel: 'C0NEWS0001', thread_ts: posted.ts });
    await server.call('PATCH', slack(`slack/messages/${encodeURIComponent(posted.id)}`), { headers: secret.auth, body: { title: 'Rolled back', tone: 'danger' } });
    expect(outside.to('slack.com', 'chat.update')[0].body).toMatchObject({ channel: 'C0NEWS0001', ts: posted.ts });
    expect(codeOf(await server.call('POST', slack('slack/messages'), { headers: secret.auth, body: { room: 'C0SECRET01', text: 'Hi' } }))).toBe('room_not_allowed');
    outside.reply('slack.com', () => ({ json: { ok: false, error: 'not_in_channel' } }));
    const refused = await server.call('POST', slack('slack/messages'), { headers: secret.auth, body: { text: 'Hi' } });
    expect(refused.status).toBe(502);
    expect(as<{ error: object }>(refused).error).toMatchObject({ code: 'channel_failed', detail: 'not_in_channel', message: expect.stringContaining('/invite') });
  });

  it('keeps tickets with their comments, and one per reference', async () => {
    const reference = `order-${suffix}`;
    const made = as<{ id: string; number: number; room: string }>(await server.call('POST', slack('tickets'), { headers: secret.auth, body: { title: 'Refund order 1042', body: 'Asked twice.', priority: 'high', reference, requester: { name: 'Mia Chen' }, labels: ['billing'] } }));
    expect(made).toMatchObject({ room: 'C0SUPPORT1', number: expect.any(Number) });
    expect(codeOf(await server.call('POST', slack('tickets'), { headers: secret.auth, body: { title: 'Again', reference } }))).toBe('reference_taken');
    expect(as<{ items: { id: string }[] }>(await server.call('GET', slack('tickets'), { headers: secret.auth, query: { reference } })).items.map((item) => item.id)).toEqual([made.id]);
    const comment = await server.call('POST', slack(`tickets/${made.id}/entries`), { headers: secret.auth, body: { text: 'Refunded.', author: 'Billing' } });
    expect(comment.json).toMatchObject({ kind: 'comment', source: 'api', author: 'Billing' });
    await server.call('PATCH', slack(`tickets/${made.id}`), { headers: secret.auth, body: { status: 'in_progress' } });
    const entries = as<{ items: { kind: string; text: string }[] }>(await server.call('GET', slack(`tickets/${made.id}/entries`), { headers: secret.auth }));
    expect(entries.items.map((entry) => [entry.kind, entry.text])).toEqual([['comment', 'Refunded.'], ['status', 'in_progress']]);
    expect(codeOf(await server.call('GET', `/v1/bots/${team.bot.id}/tickets/${made.id}`, { headers: secret.auth }))).toBe('ticket_not_found');
    expect(codeOf(await server.call('POST', `/v1/bots/${team.bot.id}/tickets`, { headers: secret.auth, body: { title: 'x' } }))).toBe('channel_not_ready');
  });

  it('leaves no ticket behind when Slack refuses it', async () => {
    outside.reply('slack.com', () => ({ json: { ok: false, error: 'channel_not_found' } }));
    const reference = `lost-${suffix}`;
    expect(codeOf(await server.call('POST', slack('tickets'), { headers: secret.auth, body: { title: 'Lost', reference } }))).toBe('channel_failed');
    expect(as<{ items: unknown[] }>(await server.call('GET', slack('tickets'), { headers: secret.auth, query: { reference } })).items).toEqual([]);
  });
});

describe('WhatsApp', () => {
  const path = () => `/v1/bots/${shop.bot.id}/whatsapp/messages`;

  it('needs a template until the person writes, then takes anything for a day', async () => {
    const to = '905551112233';
    const early = await server.call('POST', path(), { headers: secret.auth, body: { to, message: { type: 'text', text: 'Hi' } } });
    expect(codeOf(early)).toBe('whatsapp_window_closed');
    expect(outside.sent).toEqual([]);
    const template = as<{ conversationId: string; providerId: string; windowClosesAt: null; message: { role: string; text: string } }>(await server.call('POST', path(), { headers: secret.auth, body: { to: '+90 (555) 111 22 33', name: 'Mia', message: { type: 'template', name: 'order_ready', language: 'en_US', values: ['1042'], preview: 'Order 1042 is ready.' } } }));
    expect(template).toMatchObject({ windowClosesAt: null, providerId: expect.stringMatching(/^wamid/), message: { role: 'assistant', text: expect.stringContaining('Order 1042 is ready.') } });
    expect(outside.to('graph.facebook.com')[0].body).toMatchObject({ to: `+${to}`, type: 'template', template: { name: 'order_ready', language: { code: 'en_US' } } });
    await prisma.botMessage.create({ data: { conversationId: template.conversationId, role: 'user', author: 'Mia', text: 'Thanks!' } });
    const buttons = as<{ conversationId: string; windowClosesAt: string }>(await server.call('POST', path(), { headers: secret.auth, body: { to, message: { type: 'buttons', text: 'Pick a time', buttons: [{ id: 'am', label: 'Morning' }, { id: 'pm', label: 'Evening' }] } } }));
    expect(buttons.conversationId).toBe(template.conversationId);
    expect(Date.parse(buttons.windowClosesAt)).toBeGreaterThan(Date.now());
    const list = as<{ items: { id: string }[] }>(await server.call('GET', `/v1/bots/${shop.bot.id}/conversations`, { headers: secret.auth, query: { channel: 'whatsapp', contact: to } }));
    expect(list.items.map((item) => item.id)).toEqual([template.conversationId]);
  });

  it('says what WhatsApp said when it refuses', async () => {
    outside.reply('graph.facebook.com', () => ({ status: 400, json: { error: { code: 131026, message: 'Message undeliverable' } } }));
    const refused = await server.call('POST', path(), { headers: secret.auth, body: { to: '905550000000', ignoreWindow: true, message: { type: 'text', text: 'Hi' } } });
    expect(refused.status).toBe(502);
    expect(as<{ error: object }>(refused).error).toMatchObject({ code: 'channel_failed', detail: expect.stringContaining('131026') });
    expect(codeOf(await server.call('POST', path(), { headers: secret.auth, body: { to: '12', message: { type: 'text', text: 'Hi' } } }))).toBe('invalid_parameter');
  });
});

describe('meetings', () => {
  const path = (rest = '') => `/v1/bots/${shop.bot.id}/meetings${rest}`;

  it('sends the bot to a call and takes it out again', async () => {
    const url = 'https://meet.google.com/abc-defg-hij';
    const made = as<{ id: string; status: string }>(await server.call('POST', path(), { headers: secret.auth, body: { url, title: 'Weekly', mode: 'chat' } }));
    expect(made).toMatchObject({ status: 'joining', title: 'Weekly', openItems: 0, report: 'none' });
    expect(codeOf(await server.call('POST', path(), { headers: secret.auth, body: { url } }))).toBe('meeting_conflict');
    expect(codeOf(await server.call('POST', path(), { headers: secret.auth, body: { url: 'https://example.com' } }))).toBe('invalid_parameter');
    expect(codeOf(await server.call('POST', path(), { headers: secret.auth, body: { url: 'https://meet.google.com/xyz-abcd-efg', mode: 'voice' } }))).toBe('invalid_parameter');
    await prisma.botUtterance.create({ data: { meetingId: made.id, kind: 'speech', speaker: 'Mia', text: 'Let us start.' } });
    await prisma.botActionItem.create({ data: { meetingId: made.id, text: 'Send the notes', owner: 'Mia', due: '', position: 0 } });
    const detail = as<{ transcript: { text: string }[]; items: { id: string }[]; meeting: { openItems: number } }>(await server.call('GET', path(`/${made.id}`), { headers: secret.auth }));
    expect(detail).toMatchObject({ transcript: [{ text: 'Let us start.' }], meeting: { openItems: 1 }, report: null });
    expect((await server.call('PATCH', path(`/${made.id}/items/${detail.items[0].id}`), { headers: secret.auth, body: { done: true } })).json).toEqual({ ok: true });
    expect(as<{ items: { openItems: number }[] }>(await server.call('GET', path(), { headers: secret.auth })).items[0].openItems).toBe(0);
    expect((await server.call('POST', path(`/${made.id}/leave`), { headers: secret.auth })).status).toBe(200);
    expect(outside.to('us-west-2.recall.ai')).toHaveLength(2);
    expect(codeOf(await server.call('GET', path('/nothing'), { headers: secret.auth }))).toBe('meeting_not_found');
  });
});

describe('events', () => {
  it('tells a server what happened, from where it left off', async () => {
    const { forgetFollowers } = await import('@/services/api/events');
    forgetFollowers();
    const start = as<{ cursor: string; items: unknown[] }>(await server.call('GET', '/v1/events', { headers: secret.auth }));
    expect(start.items).toEqual([]);
    const session = await visitor();
    const { conversationId } = await send(session, 'Make some noise');
    const read = async () => as<{ items: ApiEventBody[]; cursor: string }>(await server.call('GET', '/v1/events', { headers: secret.auth, query: { after: start.cursor, bot: shop.bot.id, types: 'message.created' } }));
    const seen = await until(read, (page) => page.items.length >= 3, 4_000);
    expect(seen.items.flatMap((event) => (event.type === 'message.created' ? [[event.message.role, event.conversation.id]] : []))).toEqual([['assistant', conversationId], ['user', conversationId], ['assistant', conversationId]]);
    expect(as<{ items: unknown[]; cursor: string }>(await server.call('GET', '/v1/events', { headers: secret.auth, query: { after: seen.cursor, types: 'message.created' } })).items).toEqual([]);

    const heard: ApiEventBody[] = [];
    const leave = new AbortController();
    const listening = server.call('GET', '/v1/events/stream', { headers: { ...secret.auth, 'last-event-id': start.cursor }, signal: leave.signal, onEvent: (event) => heard.push(event) });
    await until(() => heard.length >= 3);
    leave.abort();
    expect((await listening).text).toMatch(/^id: \d+$/m);
    expect(codeOf(await server.call('GET', '/v1/events', { headers: secret.auth, query: { types: 'nonsense' } }))).toBe('invalid_parameter');
  });

  it('tells a key only about what it may read', async () => {
    const start = as<{ cursor: string }>(await server.call('GET', '/v1/events', { headers: secret.auth }));
    const desk = await makeKey({ kind: 'secret', scopes: ['events:read', 'tickets:read', 'tickets:write'] });
    const { conversationId } = await send(await visitor(), 'Between us');
    await server.call('POST', `/v1/bots/${shop.bot.id}/tickets`, { headers: desk.auth, body: { title: 'Broken lamp' } });
    const heard = await until(async () => as<{ items: ApiEventBody[] }>(await server.call('GET', '/v1/events', { headers: desk.auth, query: { after: start.cursor } })), (page) => page.items.length >= 1, 4_000);
    expect(heard.items.map((event) => event.type)).toEqual(['ticket.created']);
    expect(JSON.stringify(heard)).not.toContain(conversationId);
    const curious = await server.call('GET', '/v1/events', { headers: desk.auth, query: { types: 'ticket.created,message.created' } });
    expect(curious.status).toBe(403);
    expect(codeOf(curious)).toBe('scope_missing');
    const blind = await makeKey({ kind: 'secret', scopes: ['events:read'] });
    expect(codeOf(await server.call('GET', '/v1/events', { headers: blind.auth }))).toBe('scope_missing');
    expect(codeOf(await server.call('GET', '/v1/events/stream', { headers: blind.auth }))).toBe('scope_missing');
  });
});

describe('limits and the end of the day', () => {
  it('slows a caller down and says for how long', async () => {
    const { RateLimiter } = await import('@/services/api/rates');
    const { api, call } = await makeApi({ limiter: new RateLimiter({ add: async (_key, _window, count) => count + 5_000 }) });
    const slow = await call('GET', '/v1/bots', { headers: secret.auth });
    expect(slow.status).toBe(429);
    expect(codeOf(slow)).toBe('rate_limited');
    expect(Number(slow.headers['retry-after'])).toBeGreaterThan(0);
    expect(api.state.version).toBe('0.0.0-test');
  });

  it('writes a log line without keys, tokens or words', async () => {
    const session = await visitor();
    await send(session, 'Nobody should read this');
    const lines = JSON.stringify(server.log);
    expect(server.log.at(-1)).toMatchObject({ route: '/v1/chat/messages', status: 200, code: null });
    expect(lines).not.toContain('Nobody should read this');
    expect(lines).not.toContain(secret.key);
    expect(lines).not.toContain(session.authorization.slice(7));
  });

  it('finishes what it started before it stops', async () => {
    const own = await makeApi();
    let go = () => {};
    claude.say = () => ({ text: 'Done in time', wait: new Promise<void>((resolve) => (go = resolve)) });
    const session = await visitor();
    const running = own.call('POST', '/v1/chat/messages', { headers: session, body: { id: `last-${suffix}-0001`, text: 'Quick!' } });
    await until(() => claude.asked.length === 1);
    const stopped = own.api.stop(5_000);
    expect(codeOf(await own.call('GET', '/v1/bots', { headers: secret.auth }))).toBe('unavailable');
    expect((await own.call('GET', '/ready')).status).toBe(503);
    go();
    expect(await stopped).toBe(true);
    expect((await running).events.at(-1)).toEqual({ type: 'done' });
  });
});
