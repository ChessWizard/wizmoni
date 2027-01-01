import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type * as ServerModule from 'next/server';
import type { Role } from '@/core/auth/roles';
import { flowDefinitionSchema } from '@/core/botflow/model';
import type { BotFile } from '@/core/bots/transfer';
import { BOT_PARTS } from '@/core/bots/transfer';
import type * as RouteModule from '@/app/api/bots/import/route';
import type * as BotActions from '@/features/bots/actions';
import type * as TransferActions from '@/features/bots/transfer-actions';
import type * as SessionModule from '@/services/auth/session';
import type * as CryptoModule from '@/services/auth/crypto';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null; claims?: object | null }, later: 0 }));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof ServerModule>()), after: vi.fn(() => void (fake.later += 1)) }));

const SECRETS = ['sk-flow-value-1', 'xoxb-1234567890-abcdef', 'xapp-1234567890-abcdef', 'mcp-token-value', 'EAAG-access-token-value-123456', 'meet-api-key-value-123456'];

describe.skipIf(!url)('taking a bot elsewhere on PostgreSQL', () => {
  let prisma: typeof Client;
  let transfer: typeof TransferActions;
  let actions: typeof BotActions;
  let route: typeof RouteModule;
  let sealed: typeof CryptoModule;
  const suffix = Math.random().toString(36).slice(2, 8);
  const made = { users: [] as string[], projects: [] as string[], bots: [] as string[] };
  let owner = '';
  let botId = '';
  let home = '';
  let away = '';

  const person = async (name: string, role: Role, claims: object | null = null) => {
    const row = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name, passwordHash: 'x', role, ...(claims ? { claims } : {}) } });
    made.users.push(row.id);
    return { id: row.id, email: row.email, name: row.name, role, locale: 'en', claims };
  };

  const project = async (slug: string, name: string, resources: [string, string][]) => {
    const row = await prisma.project.create({ data: { slug: `${slug}-${suffix}`, name, resources: { create: resources.map(([resource, kind]) => ({ name: resource, kind, config: {} })) } }, include: { resources: true } });
    made.projects.push(row.id);
    return row;
  };

  const post = async (body: unknown, type = 'application/json') => {
    const reply = await route.POST(new Request('http://localhost/api/bots/import', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) }));
    return { status: reply.status, body: (await reply.json()) as { id?: string; error?: string; notes?: { key: string; params: Record<string, unknown> }[] } };
  };

  const exported = async (parts: readonly (typeof BOT_PARTS)[number][] = BOT_PARTS) => {
    const answer = await transfer.exportBotAction(botId, parts);
    if ('error' in answer) throw new Error(answer.error);
    return { ...answer, file: JSON.parse(answer.text) as BotFile };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    transfer = await import('@/features/bots/transfer-actions');
    actions = await import('@/features/bots/actions');
    route = await import('@/app/api/bots/import/route');
    sealed = await import('@/services/auth/crypto');

    fake.user = await person('owner', 'OWNER');
    owner = fake.user.id;
    const wizard = await person('wizard', 'VIEWER');
    const shop = await project('shop', `Shop ${suffix}`, [
      ['orders', 'api'],
      ['cache', 'redis'],
    ]);
    const other = await project('live', `Live shop ${suffix}`, [['orders', 'api']]);
    home = shop.id;
    away = other.id;
    const voice = await prisma.credential.create({ data: { projectId: shop.id, kind: 'gcp-service-account', name: `voice-${suffix}`, secret: sealed.encryptSecret('{}') } });

    const bot = await prisma.bot.create({
      data: {
        name: `Shop helper ${suffix}`,
        description: 'Answers shoppers',
        purpose: 'team',
        audience: 'internal',
        enabled: true,
        config: { persona: 'You help the shop team.', files: false, timeZone: 'Europe/Istanbul' },
        createdById: owner,
        grants: { create: { projectId: shop.id, role: 'custom', scopes: ['status', 'logs'], resources: shop.resources.map((resource) => resource.id) } },
        knowledge: { create: [{ title: 'Returns', content: 'Within 14 days.', position: 0 }, { title: 'Old', content: 'Not used.', enabled: false, position: 1 }] },
        flowSecrets: { create: { name: 'SHOP_KEY', value: sealed.encryptSecret(SECRETS[0]) } },
        testNumbers: { create: { name: 'Wizard', phone: '905550000009' } },
        sources: {
          create: [
            { kind: 'pages', name: 'Site', url: 'https://shop.example.com/help', config: { urls: ['https://shop.example.com/help'], refreshHours: 12 }, status: 'ready', documents: 4 },
            { kind: 'mcp', name: 'Catalog', url: 'https://mcp.example.com/', config: { slot: 1, auth: 'bearer', allowed: ['find'], tools: [{ name: 'find' }] }, secret: sealed.encryptJson({ kind: 'bearer', token: SECRETS[3] }), status: 'ready' },
          ],
        },
        channels: {
          create: [
            { provider: 'slack', enabled: true, externalId: `T1:${suffix}`, secret: sealed.encryptJson({ botToken: SECRETS[1], appToken: SECRETS[2] }), config: { channels: ['C123'], userIds: [wizard.id], defaultProjectId: shop.id, channelProjects: { C123: shop.id }, teamId: 'T1', teamName: 'Acme', botUserId: 'U1' } },
            { provider: 'whatsapp', enabled: true, externalId: `10654${suffix}`, secret: sealed.encryptJson({ accessToken: SECRETS[4], appSecret: 'app-secret-value-123', verifyToken: 'verify-token-value-1' }), config: { phoneNumberId: '106540352242922', contacts: 'list', allowList: ['905550000001'], defaultProjectId: shop.id, displayPhone: '+90 555 000 00 00' } },
            { provider: 'meet', enabled: false, secret: sealed.encryptJson({ apiKey: SECRETS[5], webhookSecret: 'whsec_0123456789abcdef', statusSecret: '' }), config: { replies: 'voice', ttsCredentialId: voice.id, wakeWords: ['helper'] } },
          ],
        },
      },
    });
    botId = bot.id;
    made.bots.push(bot.id);
    const call = { id: 'call', kind: 'request', name: 'Shop', url: 'https://shop.example.com/orders', headers: [{ name: 'Authorization', value: 'Bearer {{secret.SHOP_KEY}}' }] };
    const track = await prisma.botFlow.create({ data: { botId: bot.id, name: 'Track', position: 1, enabled: true, version: 3, definition: flowDefinitionSchema.parse({ start: 'call', steps: [call] }), live: flowDefinitionSchema.parse({ start: 'call', steps: [call] }), publishedAt: new Date(), timing: { zone: 'Europe/Istanbul', until: '2030-01-01T00:00:00.000Z', pause: { at: '2026-12-01T00:00:00.000Z', until: null, running: 'finish' } } } });
    const greet = (text: string) => flowDefinitionSchema.parse({ settings: { words: ['HELLO'] }, start: 'hi', steps: [{ id: 'hi', kind: 'message', text, next: 'go' }, { id: 'go', kind: 'flow', flow: track.id }] });
    await prisma.botFlow.create({ data: { botId: bot.id, name: 'Welcome', position: 0, enabled: true, version: 2, definition: greet('Hello again'), live: greet('Hello'), publishedAt: new Date() } });
    await prisma.botConversation.create({ data: { botId: bot.id, provider: 'whatsapp', externalKey: `talk-${suffix}`, title: 'A private question', contactName: 'Someone' } });
  });

  beforeEach(async () => {
    fake.later = 0;
    fake.user = { ...(await prisma.user.findUniqueOrThrow({ where: { id: owner }, select: { id: true, email: true, name: true } })), role: 'OWNER', locale: 'en' };
  });

  afterAll(async () => {
    await prisma.bot.deleteMany({ where: { OR: [{ id: { in: made.bots } }, { name: { contains: suffix } }] } });
    await prisma.project.deleteMany({ where: { id: { in: made.projects } } });
    await prisma.auditEvent.deleteMany({ where: { userId: { in: made.users } } });
    await prisma.user.deleteMany({ where: { id: { in: made.users } } });
    await prisma.$disconnect();
  });

  it('writes everything about the bot into the file, but no key and no conversation', async () => {
    const { text, file, written } = await exported();
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/app-secret-value|verify-token|whsec_|private question|v1\./);
    for (const id of [botId, home, ...made.users]) expect(text).not.toContain(id);
    expect(written).toEqual([]);
    expect(file.bot).toMatchObject({ name: `Shop helper ${suffix}`, purpose: 'team', audience: 'internal', config: { files: false, timeZone: 'Europe/Istanbul' } });
    expect(file.knowledge).toEqual([{ title: 'Returns', content: 'Within 14 days.', enabled: true }, { title: 'Old', content: 'Not used.', enabled: false }]);
    expect(file.sources).toMatchObject([{ kind: 'pages', refreshHours: 12, urls: ['https://shop.example.com/help'] }, { kind: 'mcp', auth: 'bearer', allowed: ['find'] }]);
    expect(file.sources[1]).not.toHaveProperty('tools');
    expect(file.access).toEqual([{ project: { slug: `shop-${suffix}`, name: `Shop ${suffix}` }, scopes: ['status', 'logs'], limited: true, resources: expect.arrayContaining([{ name: 'orders', kind: 'api' }, { name: 'cache', kind: 'redis' }]) }]);
    expect(file.channels).toMatchObject([
      { provider: 'slack', label: 'Acme', limited: true, people: [`wizard-${suffix}@example.test`], defaultProject: `shop-${suffix}`, channelProjects: { C123: `shop-${suffix}` } },
      { provider: 'whatsapp', settings: { contacts: 'list', allowList: ['905550000001'] } },
      { provider: 'meet', enabled: false, voiceCredential: `voice-${suffix}` },
    ]);
    expect(file.flows.map((flow) => [flow.name, flow.enabled, typeof flow.published])).toEqual([['Welcome', true, 'object'], ['Track', true, 'boolean']]);
    expect(file.flows[0].definition.steps[1]).toMatchObject({ kind: 'flow', flow: '#2' });
    expect(file.flows[1].timing).toMatchObject({ until: '2030-01-01T00:00:00.000Z', pause: null });
    expect(await prisma.auditEvent.count({ where: { userId: owner, kind: 'bots.exported' } })).toBe(1);
  });

  it('brings the whole bot back somewhere else, turned off', async () => {
    const { file } = await exported();
    const plan = await transfer.importPlanAction({ name: file.bot.name, projects: file.access.map((entry) => entry.project) });
    if ('error' in plan) throw new Error(plan.error);
    expect(plan).toMatchObject({ name: `Shop helper ${suffix} 2`, mayGrant: true, projects: [{ slug: `shop-${suffix}`, match: home }] });
    const answer = await post({ file, choices: { name: plan.name, parts: BOT_PARTS, projects: { [`shop-${suffix}`]: away }, secrets: { SHOP_KEY: ' new-value ' } } });
    expect(answer.status).toBe(200);
    expect(answer.body.notes?.map((note) => note.key.split('.').at(-1)).sort()).toEqual(['channels', 'resources', 'sourceToken']);
    const row = await prisma.bot.findUniqueOrThrow({ where: { id: answer.body.id }, include: { grants: true, knowledge: { orderBy: { position: 'asc' } }, sources: { orderBy: { createdAt: 'asc' } }, flows: { orderBy: { position: 'asc' } }, channels: true, flowSecrets: true, testNumbers: true, conversations: true } });
    expect(row).toMatchObject({ enabled: false, purpose: 'team', description: 'Answers shoppers', config: { persona: 'You help the shop team.', files: false }, conversations: [], createdById: owner });
    const orders = await prisma.resource.findFirstOrThrow({ where: { projectId: away, name: 'orders' } });
    expect(row.grants).toMatchObject([{ projectId: away, scopes: ['status', 'logs'], resources: [orders.id] }]);
    expect(row.knowledge.map((entry) => [entry.title, entry.enabled])).toEqual([['Returns', true], ['Old', false]]);
    expect(row.sources).toMatchObject([{ kind: 'pages', enabled: true, status: 'pending', documents: 0 }, { kind: 'mcp', enabled: false, secret: null, config: { slot: 1, auth: 'bearer', allowed: ['find'], tools: [] } }]);
    expect(fake.later).toBe(1);
    expect(sealed.decryptSecret(row.flowSecrets[0].value)).toBe('new-value');
    expect(row.testNumbers).toMatchObject([{ name: 'Wizard', phone: '905550000009' }]);
    const [welcome, track] = row.flows;
    expect(welcome).toMatchObject({ name: 'Welcome', enabled: true, version: 1, live: { steps: [{ text: 'Hello' }, { flow: track.id }] }, definition: { steps: [{ text: 'Hello again' }, { flow: track.id }] } });
    expect(track).toMatchObject({ name: 'Track', enabled: true, version: 1, timing: { until: '2030-01-01T00:00:00.000Z', pause: null } });
    for (const channel of row.channels) expect(channel).toMatchObject({ enabled: false, secret: '', externalId: null, status: 'idle' });
    expect(row.channels.find((channel) => channel.provider === 'slack')?.config).toMatchObject({ channels: ['C123'], userIds: [made.users[1]], defaultProjectId: away, channelProjects: { C123: away } });
    expect(row.channels.find((channel) => channel.provider === 'whatsapp')?.config).toMatchObject({ phoneNumberId: '106540352242922', allowList: ['905550000001'], defaultProjectId: away });
    expect(row.channels.find((channel) => channel.provider === 'meet')?.config).toMatchObject({ replies: 'voice', wakeWords: ['helper'], ttsCredentialId: expect.any(String) });
    expect(await actions.setChannelEnabledAction(row.id, row.channels[0].id, true)).toEqual({ error: 'bots.error.channelKeys' });
    const again = await prisma.bot.findUniqueOrThrow({ where: { id: botId }, include: { channels: true } });
    expect(again.enabled).toBe(true);
    expect(again.channels.every((channel) => channel.secret)).toBe(true);
  });

  it('keeps flows as drafts when a key is missing or when asked to', async () => {
    const { file } = await exported(['flows']);
    expect(file).toMatchObject({ knowledge: [], sources: [], channels: [], access: [], testNumbers: [] });
    const without = await post({ file, choices: { name: `Without key ${suffix}`, parts: ['flows'] } });
    expect(without.body.notes).toMatchObject([
      { key: 'bots.transfer.note.secrets', params: { names: 'SHOP_KEY' } },
      { key: 'bots.transfer.note.flowDraft', params: { flow: 'Track', count: 1 } },
    ]);
    expect(await prisma.botFlow.findMany({ where: { botId: without.body.id }, orderBy: { position: 'asc' }, select: { name: true, enabled: true, version: true } })).toEqual([{ name: 'Welcome', enabled: true, version: 1 }, { name: 'Track', enabled: false, version: 0 }]);
    const drafts = await post({ file, choices: { name: `Drafts ${suffix}`, parts: ['flows'], publish: false, secrets: { SHOP_KEY: 'x' } } });
    expect(await prisma.botFlow.count({ where: { botId: drafts.body.id, version: 0, enabled: false } })).toBe(2);
  });

  it('never widens what the bot may reach', async () => {
    const { file } = await exported();
    const empty = await project('empty', `Empty ${suffix}`, []);
    const answer = await post({ file, choices: { name: `Narrow ${suffix}`, parts: ['access', 'channels'], projects: { [`shop-${suffix}`]: empty.id } } });
    expect(answer.body.notes?.map((note) => note.key.split('.').at(-1)).sort()).toEqual(['accessSkipped', 'allowList', 'channels', 'slackPeople']);
    expect(await prisma.botGrant.count({ where: { botId: answer.body.id } })).toBe(0);
    const channel = await prisma.botChannel.findFirstOrThrow({ where: { botId: answer.body.id, provider: 'slack' } });
    expect(channel.config).toMatchObject({ userIds: [], defaultProjectId: null, channelProjects: {} });
    const open = { ...file, channels: [{ provider: 'whatsapp', settings: { phoneNumberId: '106540352242922', contacts: 'anyone' } }] };
    const closed = await post({ file: open, choices: { name: `Closed ${suffix}`, parts: ['channels'] } });
    expect(await prisma.botChannel.findFirstOrThrow({ where: { botId: closed.body.id } })).toMatchObject({ config: { contacts: 'list', allowList: [] } });
  });

  it('refuses what it cannot use and leaves nothing behind', async () => {
    const { file } = await exported();
    const before = await prisma.bot.count();
    expect(await post({ file, choices: { name: file.bot.name, parts: [] } })).toEqual({ status: 422, body: { error: 'bots.error.nameTaken', params: {} } });
    expect((await post({ file, choices: { name: ' ', parts: [] } })).body.error).toBe('bots.error.name');
    expect((await post({ file: { kind: 'wizmoni-flow', flows: [] }, choices: { name: 'X', parts: [] } })).body.error).toBe('bots.transfer.error.flowFile');
    expect((await post({ file, choices: { name: 'X', parts: [] } }, 'text/plain')).status).toBe(415);
    expect((await post({ file, choices: { name: `Gone ${suffix}`, parts: ['access'], projects: { [`shop-${suffix}`]: 'nowhere' } } })).body.error).toBe('bots.error.projectMissing');
    const bad = { ...file, sources: [{ ...file.sources[0], urls: ['ftp://shop.example.com'] }] };
    expect((await post({ file: bad, choices: { name: `Bad ${suffix}`, parts: ['sources'] } })).body.error).toBe('bots.sources.error.urls');
    expect(await prisma.bot.count()).toBe(before);
  });

  it('gives and takes only the parts a person may use', async () => {
    const { file } = await exported();
    const limited = await person('editor', 'EDITOR', { bots: 'configure', 'bots.knowledge': 'off', 'bots.flows.publish': 'off' });
    fake.user = limited;
    const own = await exported();
    expect(own.file.knowledge).toEqual([]);
    expect(own.file.flows).toHaveLength(2);
    const plan = await transfer.importPlanAction({ name: 'New', projects: [{ slug: `shop-${suffix}`, name: '' }] });
    expect(plan).toMatchObject({ mayGrant: false, options: [], projects: [{ match: null }] });
    const answer = await post({ file, choices: { name: `By editor ${suffix}`, parts: BOT_PARTS, projects: { [`shop-${suffix}`]: home }, secrets: { SHOP_KEY: 'x' } } });
    expect(answer.status).toBe(200);
    const row = await prisma.bot.findUniqueOrThrow({ where: { id: answer.body.id }, include: { grants: true, knowledge: true, flows: true, channels: true } });
    expect(row).toMatchObject({ grants: [], knowledge: [] });
    expect(row.flows.map((flow) => flow.version)).toEqual([0, 0]);
    expect(row.channels).toHaveLength(3);
    const closed = await person('closed', 'EDITOR', { bots: 'configure', 'bots.transfer': 'off' });
    fake.user = closed;
    expect((await post({ file, choices: { name: `By closed ${suffix}`, parts: [] } })).status).toBe(403);
    fake.user = await person('viewer', 'VIEWER');
    expect((await post({ file, choices: { name: `By viewer ${suffix}`, parts: [] } })).status).toBe(403);
    fake.user = null;
    expect((await post({ file, choices: { name: `By nobody ${suffix}`, parts: [] } })).status).toBe(403);
  });
});
