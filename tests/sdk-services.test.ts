import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Access, Claims } from '@/core/auth/claims';
import { DEFAULT_CLAIMS, allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { API_SCOPES } from '@/core/api/keys';
import { LOOK_PLAN_SHAPE } from '@/core/sdk/design';
import type { Tester } from '@/services/sdk/trial';
import type { Answered } from './helpers/api';
import { SITE, connect, makeApi, makeBot, makeKey } from './helpers/api';
import { chat, manifest, own, serverPart } from './helpers/sdk';

const CONSOLE = 'https://console.acme.test';
const HOUR = 3_600_000;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; name: string; access: { claims: Claims } },
  origin: 'https://console.acme.test' as string | null,
  asked: [] as { context: string; instruction: string; jsonShape: string; files?: readonly unknown[] }[],
  answer: null as unknown,
}));

vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(fake.origin ? { origin: fake.origin } : {}), cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/services/auth/guard', async (original) => {
  const may = (features: Feature | readonly Feature[]) => Boolean(fake.user && [features].flat().every((feature) => fake.user && allows(fake.user.access, feature)));
  const need = (is: boolean) => {
    if (!is || !fake.user) throw new Error('forbidden');
    return fake.user;
  };
  return {
    ...(await original<object>()),
    requireFeature: async (features: Feature | readonly Feature[]) => need(may(features)),
    apiFeature: async (features: Feature | readonly Feature[]) => (may(features) ? fake.user : null),
    requireAccess: async (area: 'sdk', permission: 'view') => need(Boolean(fake.user && permits(fake.user.access, area, permission))),
  };
});
vi.mock('@/services/bots/designer', async (original) => ({ ...(await original<object>()), targetFor: async () => ({ target: { kind: 'test' } }) }));
vi.mock('@/services/claude/engines', async (original) => ({
  ...(await original<object>()),
  structuredCall: async (input: { context: string; instruction: string; jsonShape: string; files?: readonly unknown[] }) => {
    fake.asked.push(input);
    return fake.answer instanceof Error ? { result: null, text: fake.answer.message } : { result: fake.answer, text: '', model: 'claude-test' };
  },
}));

const suffix = Math.random().toString(36).slice(2, 8);

let prisma: PrismaClient;
let server: Awaited<ReturnType<typeof makeApi>>;
let shop: Awaited<ReturnType<typeof makeBot>>;
let team: Awaited<ReturnType<typeof makeBot>>;
let isUp = true;
const requests: { method: string; path: string; headers: Record<string, string>; body: unknown }[] = [];

async function network(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  if (url.origin !== 'http://127.0.0.1:3201' || !isUp) throw new TypeError('fetch failed');
  if (url.pathname === '/health') return Response.json({ ok: true, version: '1.0.0' });
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
  requests.push({ method: init.method ?? 'GET', path: `${url.pathname}${url.search}`, headers, body });
  const answer: Answered = await server.call(init.method ?? 'GET', url.pathname, { headers, body, query: Object.fromEntries(url.searchParams) });
  return new Response(answer.json === null ? null : JSON.stringify(answer.json), { status: answer.status, headers: answer.headers });
}

const claimsOf = (role: keyof typeof DEFAULT_CLAIMS, more: Partial<Claims> = {}): Access => ({ claims: { ...DEFAULT_CLAIMS[role], ...more } }) as Access;
const tester = (id = 'robin', access = claimsOf('ADMIN')): Tester => ({ id: `${id}-${suffix}`, access });
const signIn = (access: Access, id = 'robin') => void (fake.user = { id: `${id}-${suffix}`, name: 'Robin', access });
const audits = async (kind: string) => (await prisma.auditEvent.findMany({ where: { kind }, orderBy: { at: 'asc' } })).map((row) => row.detail as Record<string, unknown>);
const signal = () => new AbortController().signal;

beforeAll(async () => {
  prisma = await connect();
  vi.stubEnv('WIZMONI_API_URL', 'https://api.acme.test');
  vi.stubGlobal('fetch', network);
  server = await makeApi();
  shop = await makeBot(prisma, { name: `Shop ${suffix}`, config: { greeting: 'Hello! How can I help?', language: 'en' }, web: { visitors: 'anyone', starters: ['Where is my order?'], appearance: { preset: 'candy', layout: 'sidebar' } }, slack: { teamId: 'T1', teamName: 'Acme', ticketRoom: 'C0SUPPORT1', channels: ['C0SUPPORT1'] } });
  team = await makeBot(prisma, { name: `Team ${suffix}`, audience: 'internal' });
});

afterAll(async () => {
  await prisma.apiKey.deleteMany({ where: { OR: [{ trial: true }, { botIds: { hasSome: [shop.bot.id, team.bot.id] } }] } });
  await prisma.sdkSetup.deleteMany({});
  await prisma.bot.deleteMany({ where: { id: { in: [shop.bot.id, team.bot.id] } } });
  await prisma.apiServer.deleteMany({ where: { id: `server-${suffix}` } });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  requests.length = 0;
  fake.asked.length = 0;
  fake.origin = CONSOLE;
  isUp = true;
  signIn(claimsOf('ADMIN'));
  const { forgetReach } = await import('@/services/api/reach');
  const { forgetSites } = await import('@/services/api/sites');
  forgetReach();
  forgetSites();
});

describe('the keys of the simulator', () => {
  it('work from the console alone, for one bot and two hours', async () => {
    const { TRIAL_MS, trialPageKey } = await import('@/services/sdk/trial');
    const page = await trialPageKey(tester(), shop.bot.id, CONSOLE);
    expect(page.expiresAt - Date.now()).toBeGreaterThan(TRIAL_MS - 5_000);
    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: page.id } });
    expect(row).toMatchObject({ kind: 'publishable', trial: true, allBots: false, botIds: [shop.bot.id], origins: [CONSOLE], scopes: [] });
    const open = (origin: string) => server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: { 'x-wizmoni-key': page.key, origin } });
    expect((await open(CONSOLE)).status).toBe(200);
    expect((await open(SITE)).status).toBe(403);
    expect((await server.call('GET', `/v1/chat/${team.bot.id}/config`, { headers: { 'x-wizmoni-key': page.key, origin: CONSOLE } })).status).toBe(404);
  });

  it('are used again while they last, and never by somebody else or from another address', async () => {
    const { trialPageKey } = await import('@/services/sdk/trial');
    const first = await trialPageKey(tester('kim'), shop.bot.id, CONSOLE);
    expect((await trialPageKey(tester('kim'), shop.bot.id, CONSOLE)).id).toBe(first.id);
    expect((await trialPageKey(tester('lee'), shop.bot.id, CONSOLE)).id).not.toBe(first.id);
    expect((await trialPageKey(tester('kim'), shop.bot.id, 'https://other.acme.test')).id).not.toBe(first.id);
    expect((await trialPageKey(tester('kim'), shop.bot.id, CONSOLE, Date.now() + 1.75 * HOUR)).id).not.toBe(first.id);
  });

  it('can do no more on the server than the person who asks', async () => {
    const { forgetTrialKeys, trialServerKey } = await import('@/services/sdk/trial');
    const admin = await trialServerKey(tester(), shop.bot.id);
    expect(await trialServerKey(tester(), shop.bot.id)).toBe(admin);
    const developer = await trialServerKey(tester('robin', claimsOf('DEVELOPER', { bots: 'view' } as Partial<Claims>)), shop.bot.id);
    expect(developer).not.toBe(admin);
    const rows = await prisma.apiKey.findMany({ where: { trial: true, kind: 'secret', createdById: `robin-${suffix}` }, orderBy: { createdAt: 'asc' } });
    expect(rows[0].scopes.sort()).toEqual([...API_SCOPES].sort());
    expect(rows[1].scopes).not.toContain('whatsapp:send');
    expect(rows.every((row) => row.value === null)).toBe(true);
    forgetTrialKeys();
    expect(await trialServerKey(tester(), shop.bot.id)).not.toBe(admin);
    expect((await audits('apiKey.created')).every((detail) => detail.trial === true && !JSON.stringify(detail).includes(admin))).toBe(true);
  });

  it('are deleted a day after they ended', async () => {
    const { pruneTrialKeys } = await import('@/services/api/keys');
    const own = await makeKey({ kind: 'secret', botIds: [shop.bot.id] });
    expect(await pruneTrialKeys(Date.now() + 25 * HOUR)).toBe(0);
    expect(await pruneTrialKeys(Date.now() + 27 * HOUR)).toBeGreaterThan(0);
    expect(await prisma.apiKey.count({ where: { trial: true } })).toBe(0);
    expect(await prisma.apiKey.count({ where: { id: own.id } })).toBe(1);
    (await import('@/services/sdk/trial')).forgetTrialKeys();
  });
});

describe('a real call', () => {
  it('goes to the API with a key nobody sees, and comes back as it is', async () => {
    const { realCall } = await import('@/services/sdk/relay');
    const answer = await realCall(tester(), { botId: shop.bot.id, method: 'GET', path: `/v1/bots/${shop.bot.id}/conversations?limit=5` }, { origin: CONSOLE, signal: signal() });
    expect(answer).toBeInstanceOf(Response);
    if (!(answer instanceof Response)) return;
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ items: [], next: null });
    expect(requests[0]).toMatchObject({ method: 'GET', path: `/v1/bots/${shop.bot.id}/conversations?limit=5` });
    expect(requests[0].headers.authorization).toMatch(/^Bearer wzsk_/);
    expect(requests[0].headers['idempotency-key']).toBeUndefined();
    expect(await audits('sdk.called')).toEqual([]);
  });

  it('is written down and sent once when it changes something', async () => {
    const { realCall } = await import('@/services/sdk/relay');
    const answer = await realCall(tester(), { botId: shop.bot.id, method: 'POST', path: `/v1/bots/${shop.bot.id}/sessions`, body: { user: { id: 'user-42', name: 'Kim' }, publishableKey: 'wzpk_from_the_browser' } }, { origin: CONSOLE, signal: signal() });
    expect(answer instanceof Response && answer.status).toBe(200);
    expect((requests[0].body as { publishableKey: string }).publishableKey).not.toBe('wzpk_from_the_browser');
    expect(await audits('sdk.called')).toEqual([{ bot: shop.bot.id, method: 'POST', path: `/v1/bots/${shop.bot.id}/sessions` }]);
  });

  it('is refused before anything is sent when it may not be made', async () => {
    const { realCall } = await import('@/services/sdk/relay');
    const call = (who: Tester, method: string, path: string) => realCall(who, { botId: shop.bot.id, method, path }, { origin: CONSOLE, signal: signal() });
    expect(await call(tester(), 'GET', `/v1/bots/${team.bot.id}/conversations`)).toEqual({ refused: 'sdk.error.address' });
    expect(await call(tester(), 'GET', '/v1/chat/session')).toEqual({ refused: 'sdk.error.address' });
    expect(await call(tester('viewer', claimsOf('VIEWER')), 'POST', `/v1/bots/${shop.bot.id}/whatsapp/messages`)).toEqual({ refused: 'sdk.error.scope' });
    expect(requests).toEqual([]);
    isUp = false;
    expect(await call(tester(), 'GET', `/v1/bots/${shop.bot.id}`)).toEqual({ refused: 'sdk.error.noServer' });
  });

  it('says so when the API stops answering in between', async () => {
    const { realCall } = await import('@/services/sdk/relay');
    const { reachApi } = await import('@/services/api/reach');
    expect(await reachApi()).toBe('http://127.0.0.1:3201');
    isUp = false;
    expect(await realCall(tester(), { botId: shop.bot.id, method: 'GET', path: `/v1/bots/${shop.bot.id}` }, { origin: CONSOLE, signal: signal() })).toEqual({ refused: 'sdk.error.unreached' });
  });
});

describe('the address the simulator sends real calls to', () => {
  const ask = async (body: unknown, headers: Record<string, string> = { origin: CONSOLE }) => (await import('@/app/api/sdk/relay/route')).POST(new Request(`${CONSOLE}/api/sdk/relay`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  const told = async (response: Response) => [response.status, response.headers.get('x-wizmoni-refused'), ((await response.json()) as { refused?: string }).refused];

  it('hands the answer on without anything of the key', async () => {
    const response = await ask({ bot: shop.bot.id, method: 'GET', path: `/v1/bots/${shop.bot.id}` });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(response.headers.get('cache-control')).toContain('no-store');
    const text = JSON.stringify([...response.headers.entries()]) + (await response.text());
    expect(text).toContain(shop.bot.id);
    expect(text).not.toContain('wzsk_');
  });

  it('refuses everybody and everything else', async () => {
    const good = { bot: shop.bot.id, method: 'GET', path: `/v1/bots/${shop.bot.id}` };
    expect(await told(await ask('no json'))).toEqual([400, '1', 'sdk.error.address']);
    expect(await told(await ask({ ...good, method: 'PUT' }))).toEqual([400, '1', 'sdk.error.address']);
    expect(await told(await ask({ ...good, path: '/v1/chat/session' }))).toEqual([400, '1', 'sdk.error.address']);
    expect(await told(await ask(good, {}))).toEqual([400, '1', 'sdk.error.origin']);
    signIn(claimsOf('VIEWER'));
    expect(await told(await ask(good))).toEqual([403, '1', 'sdk.error.forbidden']);
    fake.user = null;
    expect(await told(await ask(good))).toEqual([403, '1', 'sdk.error.forbidden']);
    expect(requests).toEqual([]);
  });
});

describe('showing the real bot', () => {
  const report = () => prisma.apiServer.upsert({ where: { id: `server-${suffix}` }, create: { id: `server-${suffix}`, version: '1.0.0', startedAt: new Date(), fingerprint: 'x', seenAt: new Date() }, update: { seenAt: new Date() } });

  it('names what is missing, one after the other', async () => {
    const { liveChatAction } = await import('@/features/sdk/actions');
    const { forgetSites } = await import('@/services/api/sites');
    const said = async (bot = shop.bot.id, person: unknown = null) => {
      forgetSites();
      const answer = await liveChatAction(bot, person);
      return 'error' in answer ? answer.error : 'live';
    };
    expect(await said(team.bot.id)).toBe('sdk.error.noWeb');
    expect(await said()).toBe('sdk.error.noServer');
    await report();
    await prisma.bot.update({ where: { id: shop.bot.id }, data: { enabled: false } });
    expect(await said()).toBe('sdk.error.botOff');
    await prisma.bot.update({ where: { id: shop.bot.id }, data: { enabled: true } });
    await prisma.botChannel.update({ where: { id: shop.channels.web }, data: { enabled: false } });
    expect(await said()).toBe('sdk.error.webOff');
    await prisma.botChannel.update({ where: { id: shop.channels.web }, data: { enabled: true } });
    fake.origin = null;
    expect(await said()).toBe('sdk.error.origin');
    fake.origin = CONSOLE;
    expect(await said(shop.bot.id, { id: '', name: 'Kim' })).toBe('sdk.error.person');
    expect(await said()).toBe('live');
    signIn(claimsOf('VIEWER'));
    await expect(liveChatAction(shop.bot.id, null)).rejects.toThrow('forbidden');
  });

  it('opens the chat as a made-up person, who is nobody of the site', async () => {
    const { liveChatAction } = await import('@/features/sdk/actions');
    await report();
    const answer = await liveChatAction(shop.bot.id, { id: 'user-42', name: 'Kim' });
    if ('error' in answer) throw new Error(answer.error);
    expect(answer.live).toMatchObject({ apiUrl: 'https://api.acme.test', bot: shop.bot.id });
    expect(answer.live.publishableKey).toMatch(/^wzpk_/);
    const session = await server.call('GET', '/v1/chat/session', { headers: { authorization: `Bearer ${answer.live.token}`, origin: CONSOLE } });
    expect(session.status).toBe(200);
    const row = await prisma.apiSession.findFirstOrThrow({ where: { botId: shop.bot.id, name: 'Kim' }, orderBy: { createdAt: 'desc' } });
    expect(row.contactKey).toContain('sdk-simulator:');
  });

  it('is no visit of a site', async () => {
    const { botReadiness } = await import('@/services/sdk/subjects');
    const none = await botReadiness(shop.bot.id, { keys: true });
    expect(none.visits).toBeNull();
    expect(none.pageKeys.every((key) => !key.origins.includes(CONSOLE))).toBe(true);
    const page = await makeKey({ kind: 'publishable', name: 'Site', botIds: [shop.bot.id] });
    const secret = await makeKey({ kind: 'secret', name: 'Shop server', botIds: [shop.bot.id], scopes: ['bots:ask'] });
    await makeKey({ kind: 'secret', name: 'Other', botIds: [team.bot.id] });
    expect((await server.call('POST', `/v1/chat/${shop.bot.id}/sessions`, { headers: page.auth, body: {} })).status).toBe(200);
    const ready = await botReadiness(shop.bot.id, { keys: true });
    expect(ready.visits).toMatchObject({ origin: SITE });
    expect(ready.pageKeys.map((key) => key.name)).toEqual(['Site']);
    expect(ready.serverKeys.find((key) => key.id === secret.id)).toMatchObject({ name: 'Shop server', scopes: ['bots:ask'] });
    expect(ready.serverKeys.map((key) => key.name)).not.toContain('Other');
    expect(JSON.stringify(ready.serverKeys)).not.toContain(secret.key);
    expect((await botReadiness(shop.bot.id, { keys: false })).serverKeys).toEqual([]);
  });

  it('knows every bot the way a page would show it, also one without a web chat', async () => {
    const { sdkBots } = await import('@/services/sdk/subjects');
    const rows = await sdkBots();
    expect(rows.find((row) => row.id === shop.bot.id)).toMatchObject({ kind: 'bot', isOn: true, isWebOn: true, channelId: shop.channels.web, config: { signIn: 'optional', greeting: 'Hello! How can I help?', appearance: { preset: 'candy', layout: 'sidebar' } } });
    expect(rows.find((row) => row.id === team.bot.id)).toMatchObject({ isWebOn: false, channelId: null, config: { signIn: 'required' } });
  });

  it('shows what a section can be about only to those who may see it', async () => {
    const { sdkSubjects } = await import('@/services/sdk/subjects');
    expect((await sdkSubjects(claimsOf('ADMIN'))).map((row) => row.id)).toContain(shop.bot.id);
    expect(await sdkSubjects(claimsOf('ADMIN', { bots: 'none' }))).toEqual([]);
  });
});

describe('saved setups', () => {
  const input = (more: object = {}) => ({ name: 'Shop front', product: 'bots', part: 'chat', subject: { kind: 'bot', id: shop.bot.id }, version: null, content: { settings: { title: 'Acme' }, target: { page: 'next' } }, ...more });

  it('are kept, opened, renamed and deleted, with who did it', async () => {
    const { deleteSetupAction, renameSetupAction, saveSetupAction } = await import('@/features/sdk/actions');
    const { listSetups, setupById } = await import('@/services/sdk/setups');
    const made = await saveSetupAction(null, input());
    if ('error' in made) throw new Error(made.error);
    expect(made.setup).toMatchObject({ name: 'Shop front', version: null, technology: 'next', subject: { kind: 'bot', id: shop.bot.id, name: `Shop ${suffix}` }, content: { settings: { title: 'Acme' } } });
    const { id } = made.setup;
    expect(await saveSetupAction(id, input({ version: manifest.version, content: { values: { ask: { question: 'Hi' } }, operation: 'ask', target: { server: 'python' } }, part: 'ask' }))).toMatchObject({ setup: { id, version: manifest.version, technology: 'python' } });
    expect(await renameSetupAction(id, '  Help page ')).toEqual({ ok: 'form.saved' });
    expect(await renameSetupAction(id, ' ')).toEqual({ error: 'sdk.error.name' });
    expect((await listSetups({ withBots: true })).map((row) => row.name)).toEqual(['Help page']);
    expect(await setupById(id, { withBots: true })).toMatchObject({ content: { operation: 'ask' } });
    expect(await deleteSetupAction(id)).toEqual({ ok: 'sdk.setup.deleted' });
    expect(await deleteSetupAction(id)).toEqual({ error: 'sdk.error.missing' });
    expect(await saveSetupAction(id, input())).toEqual({ error: 'sdk.error.missing' });
    expect((await audits('sdk.setup.updated')).map((detail) => detail.name)).toEqual(['Shop front', 'Help page']);
  });

  it('of a bot stay with people who may see bots', async () => {
    const { deleteSetupAction, renameSetupAction, saveSetupAction } = await import('@/features/sdk/actions');
    const { listSetups, setupById } = await import('@/services/sdk/setups');
    const made = await saveSetupAction(null, input());
    if ('error' in made) throw new Error(made.error);
    signIn(claimsOf('DEVELOPER'), 'dev');
    const viewer = { withBots: false };
    expect(await saveSetupAction(null, input())).toEqual({ error: 'sdk.error.forbidden' });
    const own = await saveSetupAction(null, input({ name: 'Nobody in particular', subject: null }));
    expect(own).toHaveProperty('setup');
    expect((await listSetups(viewer)).map((row) => row.name)).toEqual(['Nobody in particular']);
    expect(await setupById(made.setup.id, viewer)).toBeNull();
    expect(await renameSetupAction(made.setup.id, 'Mine')).toEqual({ error: 'sdk.error.missing' });
    expect(await deleteSetupAction(made.setup.id)).toEqual({ error: 'sdk.error.missing' });
    signIn(claimsOf('VIEWER'), 'viewer');
    await expect(saveSetupAction(null, input({ subject: null }))).rejects.toThrow('forbidden');
    await prisma.sdkSetup.deleteMany({});
  });

  it('refuse a secret key', async () => {
    const { saveSetupAction } = await import('@/features/sdk/actions');
    expect(await saveSetupAction(null, input({ content: { settings: { css: `/* wzsk_${'b'.repeat(40)} */` } } }))).toEqual({ error: 'sdk.error.secret' });
    expect(await saveSetupAction(null, { name: 'x' })).toEqual({ error: 'sdk.error.invalid' });
  });
});

describe('keeping a look with the bot', () => {
  it('changes only what was set, and makes the web chat where there is none', async () => {
    const { keepLookAction } = await import('@/features/sdk/actions');
    const { sdkBots } = await import('@/services/sdk/subjects');
    expect(await keepLookAction(shop.bot.id, { appearance: { accent: '#0f766e' }, starters: ['What is new?'] })).toEqual({ ok: 'sdk.look.kept' });
    expect((await sdkBots()).find((row) => row.id === shop.bot.id)?.web).toMatchObject({ starters: ['What is new?'], appearance: { preset: 'candy', layout: 'sidebar', accent: '#0f766e' } });
    expect(await keepLookAction(team.bot.id, { appearance: { preset: 'midnight' } })).toEqual({ ok: 'sdk.look.kept' });
    expect((await sdkBots()).find((row) => row.id === team.bot.id)).toMatchObject({ isWebOn: true, web: { visitors: 'signed', appearance: { preset: 'midnight' } } });
    expect(await keepLookAction(shop.bot.id, { appearance: { accent: 'blue; }' } })).toHaveProperty('error');
    expect(await keepLookAction('nobody', {})).toEqual({ error: 'bots.error.missing' });
    signIn(claimsOf('DEVELOPER'));
    await expect(keepLookAction(shop.bot.id, {})).rejects.toThrow('forbidden');
  });
});

describe('describing it to Claude', () => {
  const bot = { name: 'Wizard', about: 'Helps customers', language: 'en', signIn: 'optional' };

  it('gives back a plan for the chat, with what this version can do in front of it', async () => {
    const { planLookAction } = await import('@/features/sdk/actions');
    fake.answer = { summary: 'Green.', questions: [], set: [{ name: 'accent', value: '#0f766e' }], clear: [], technology: 'next', sessionServer: '' };
    const answer = await planLookAction({ part: chat, settings: { title: 'Acme' }, technology: 'html', bot, prompt: 'Make it green', earlier: ['Use our name'] });
    expect(answer).toMatchObject({ plan: { summary: 'Green.' }, model: 'claude-test' });
    const [asked] = fake.asked;
    expect(asked.jsonShape).toBe(LOOK_PLAN_SHAPE);
    for (const part of ['<bot>\nname: Wizard', '"title": "Acme"', '- accent: Main color', '<current_technology>\nhtml', '<earlier_requests>\n1. Use our name', '<request>\nMake it green']) expect(asked.context, part).toContain(part);
    expect((await audits('sdk.designed')).at(-1)).toMatchObject({ part: 'chat', bot: 'Wizard', changes: 1 });
  });

  it('keeps a logo that Claude drew, or that came with the request', async () => {
    const { planLookAction } = await import('@/features/sdk/actions');
    const { canBePicture, keepPlanPictures } = await import('@/services/sdk/pictures');
    const { pictureContent } = await import('@/services/pictures/store');
    const drawing = '<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="40"><animate attributeName="r" values="40;44;40" dur="3s" repeatCount="indefinite"/></circle></svg>';
    fake.answer = { summary: 'A logo.', questions: [], set: [{ name: 'avatarUrl', value: `Here it is: ${drawing}` }, { name: 'title', value: '<svg>' }], clear: [], technology: '', sessionServer: '' };
    const answer = await planLookAction({ part: chat, settings: {}, technology: 'html', bot, prompt: 'Draw us a logo' });
    if (!('plan' in answer)) throw new Error('no plan');
    const [logo, title] = answer.plan.set;
    expect(logo.value).toMatch(/^picture:[a-z0-9]{24}\.svg$/);
    expect(title.value).toBe('<svg>');
    expect(Buffer.from((await pictureContent(logo.value))?.data ?? []).toString()).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect((await audits('pictures.added')).at(-1)).toMatchObject({ name: 'avatarUrl.svg', by: 'claude' });

    const file = { name: 'Mark.svg', kind: 'text' as const, mediaType: 'image/svg+xml', data: '', text: drawing.replace('r="40"', 'r="30"') };
    expect([canBePicture(file), canBePicture({ kind: 'image', mediaType: 'image/png' }), canBePicture({ kind: 'text', mediaType: 'text/plain' }), canBePicture({ kind: 'pdf', mediaType: 'application/pdf' })]).toEqual([true, true, false, false]);
    const evil = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const rows = [{ name: 'avatarBusyUrl', value: 'attachment:1' }, { name: 'launcherUrl', value: 'attachment:9' }, { name: 'backgroundUrl', value: evil }, { name: 'subtitle', value: 'attachment:1' }, { name: 'avatarUrl', value: 'https://acme.test/logo.png' }];
    const kept = await keepPlanPictures(chat, rows, [{ ...file, text: file.text.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"') }], `robin-${suffix}`);
    expect(kept[0].value).toMatch(/^picture:/);
    expect(kept.slice(1)).toEqual(rows.slice(1));
    const { applyLook } = await import('@/core/sdk/design');
    expect(applyLook(chat, {}, { set: kept, clear: [] })).toMatchObject({ settings: { avatarBusyUrl: kept[0].value, avatarUrl: 'https://acme.test/logo.png' }, unknown: ['backgroundUrl'] });
    await prisma.picture.deleteMany({ where: { createdById: `robin-${suffix}` } });
  });

  it('refuses an empty request, a part it does not know, and people without the permission', async () => {
    const { planCodeAction, planLookAction, planProgramAction, planStartAction } = await import('@/features/sdk/actions');
    expect(await planLookAction({ part: chat, prompt: '  ' })).toEqual({ error: 'sdk.claude.empty' });
    expect(await planLookAction({ part: { kind: 'board' }, prompt: 'x' })).toEqual({ error: 'sdk.error.invalid' });
    expect(await planLookAction({ part: own, prompt: 'x' })).toEqual({ error: 'sdk.error.invalid' });
    expect(await planCodeAction({ part: chat, code: '', css: '', prompt: 'x' })).toEqual({ error: 'sdk.error.invalid' });
    expect(await planProgramAction({ parts: [chat], open: 'chat', module: 'x', prompt: 'x' })).toEqual({ error: 'sdk.error.invalid' });
    expect(await planStartAction({ prompt: '', parts: [{ id: 'bots/chat', kind: 'widget', name: 'Chat', about: '' }] })).toEqual({ error: 'sdk.claude.empty' });
    fake.answer = new Error('Claude says no.');
    expect(await planLookAction({ part: chat, prompt: 'x' })).toEqual({ error: 'Claude says no.' });
    signIn(claimsOf('VIEWER'));
    await expect(planLookAction({ part: chat, prompt: 'x' })).rejects.toThrow('forbidden');
  });

  it('writes a design and a program, and keeps only files that fit into a folder', async () => {
    const { planCodeAction, planProgramAction } = await import('@/features/sdk/actions');
    fake.answer = { summary: 'Done.', questions: [], code: 'export function mountChat() {}', css: '.chat {}', technology: 'react' };
    expect(await planCodeAction({ part: own, code: 'old code', css: 'old css', prompt: 'x', technology: 'html' })).toMatchObject({ plan: { code: 'export function mountChat() {}' } });
    expect(fake.asked[0].context).toContain('<current_code>\nold code');
    fake.answer = { summary: '', questions: [], code: ' ', css: '', technology: '' };
    expect(await planCodeAction({ part: own, code: '', css: '', prompt: 'x' })).toEqual({ error: 'sdk.claude.noCode' });
    fake.answer = { summary: 'Done.', questions: [], technology: 'node', files: [{ path: './notify.mjs', about: 'Sends', content: 'x' }, { path: '../../etc/passwd', about: '', content: 'x' }, { path: '/root/x', about: '', content: 'x' }], steps: [] };
    const made = await planProgramAction({ parts: [chat, serverPart('whatsapp'), serverPart('slack')], open: 'whatsapp', module: '@wizmoni/sdk', prompt: 'Tell people', current: [{ path: 'old.mjs', content: 'old' }] });
    expect(made).toMatchObject({ plan: { files: [{ path: 'notify.mjs' }] } });
    const { context } = fake.asked.at(-1) ?? { context: '' };
    for (const part of ['bot.whatsapp.send(', 'bot.slack.notify(', '=== old.mjs ===\nold', '<open_part>\nwhatsapp']) expect(context, part).toContain(part);
  });

  it('finds the place to begin, and names bots only to people who may see them', async () => {
    const { planStartAction } = await import('@/features/sdk/actions');
    const parts = [{ id: 'bots/chat', kind: 'widget', name: 'Chat', about: 'x' }, { id: 'bots/whatsapp', kind: 'server', name: 'WhatsApp', about: 'x' }];
    fake.answer = { part: ' bots/whatsapp ', technology: 'Python', bot: shop.bot.id };
    expect(await planStartAction({ prompt: 'Tell people their order is on its way', parts })).toEqual({ plan: { part: 'bots/whatsapp', technology: 'python', bot: shop.bot.id } });
    expect(fake.asked[0].context).toContain(`Shop ${suffix}`);
    fake.answer = { part: 'bots/boards', technology: '', bot: 'nobody' };
    expect(await planStartAction({ prompt: 'x', parts })).toEqual({ plan: { part: 'bots/chat', technology: '', bot: '' } });
    signIn(claimsOf('DEVELOPER'));
    await planStartAction({ prompt: 'x', parts });
    expect(fake.asked.at(-1)?.context).not.toContain(`Shop ${suffix}`);
  });
});

describe('what is ready', () => {
  it('says as much as somebody may know', async () => {
    const { readinessAction } = await import('@/features/sdk/actions');
    expect(await readinessAction(shop.bot.id)).toMatchObject({ api: { apiUrl: 'https://api.acme.test', servers: 1 }, bot: { id: shop.bot.id }, subject: { pageKeys: expect.any(Array) as unknown } });
    signIn(claimsOf('DEVELOPER'));
    expect(await readinessAction(shop.bot.id)).toMatchObject({ bot: null, subject: null });
    signIn(claimsOf('EDITOR'));
    await expect(readinessAction(null)).rejects.toThrow('forbidden');
  });
});
