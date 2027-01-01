import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { connect, makeApi, stopTheNetwork } from './helpers/api';
import { MemoryPrisma } from './helpers/memory-prisma';

(globalThis as { __wizmoniPrisma?: unknown }).__wizmoniPrisma = new MemoryPrisma().client();

const prisma = await connect();
const { openAcme } = await import('../scripts/acme/open');

const GIF = 'R0lGODlhAgACAIAAALRTCf///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQECgAAACwAAAAAAgACAAACBARBEAUAIfkEBAoAAAAsAAAAAAIAAgAAAgQMwzAFADs=';
const ORIGIN = 'http://localhost:4330';
const API = 'http://localhost:3201';

const words = (language: string) => ({
  language,
  nav: { lamps: 'Lamps' },
  shop: { lead: 'Lamps made by hand.' },
  lamps: [{ name: 'Dune', price: '$89', about: 'Soft and warm.', question: 'Is Dune bright enough?' }],
  order: { question: 'Where is my order 1042 now?' },
  help: { returnsAsk: 'How do I return a lamp?', deliveryAsk: 'How long does it take?' },
  bot: {
    greeting: 'Hi, I am Lumi!',
    starters: ['Where is my order?'],
    teaser: 'Looking for a lamp?',
    otherwise: 'I can help with lamps.',
    answers: [
      { when: 'dune|kumul', text: 'Dune gives 800 lumen.' },
      { when: '1042', text: 'It left this morning.' },
      { when: 'return|iade', text: 'Within 30 days.' },
      { when: 'person|insan', text: 'I am passing this on to Mina.', handOff: true },
    ],
  },
});

async function shopFolder(): Promise<string> {
  const shop = await mkdtemp(join(tmpdir(), 'wizmoni-acme-'));
  await Promise.all([mkdir(join(shop, 'words')), mkdir(join(shop, 'site'))]);
  await Promise.all([
    ...['en', 'tr'].map((language) => writeFile(join(shop, 'words', `${language}.json`), JSON.stringify(words(language)))),
    writeFile(join(shop, 'look.json'), JSON.stringify({ preset: 'paper', accent: '#b45309', launcher: 'avatar', position: '100% 60%', draggable: true, snap: 'side' })),
    writeFile(join(shop, 'site', 'lumi.gif'), Buffer.from(GIF, 'base64')),
  ]);
  return shop;
}

const valuesOf = (text: string) => Object.fromEntries(text.split('\n').filter((line) => /^\w+=/.test(line)).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

describe('demo:acme', () => {
  beforeEach(async () => {
    stopTheNetwork();
    vi.stubEnv('OWNER_EMAIL', '');
    for (const table of ['apiKey', 'botChannel', 'botKnowledge', 'botGrant', 'bot', 'project', 'picture', 'user'] as const) await (prisma[table] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
  });

  const owner = () => prisma.user.create({ data: { email: 'wizard@example.com', name: 'Wizard', passwordHash: 'x', role: 'OWNER' } });

  it('opens the project, the bot with what it knows, its chat and its keys', async () => {
    const { id: userId } = await owner();
    const shop = await shopFolder();
    const { project, bot } = await openAcme({ shop, language: 'en', origin: ORIGIN, apiUrl: API });
    expect(project).toEqual({ name: 'Acme', slug: 'acme' });
    expect(bot).toMatchObject({ name: 'Lumi', isNew: true });
    const [row] = await prisma.bot.findMany();
    expect(row).toMatchObject({ id: bot.id, audience: 'external', enabled: true, createdById: userId, config: { greeting: 'Hi, I am Lumi!', primaryLanguage: 'en', actions: 'none', unknownPolicy: 'handoff', handoffMessage: 'I am passing this on to Mina.' } });
    const known = await prisma.botKnowledge.findMany({ orderBy: { position: 'asc' } });
    expect(known.map(({ title, content }) => [title, content])).toEqual([
      ['Lamps', '- Dune: $89. Soft and warm.'],
      ['Is Dune bright enough?', 'Dune gives 800 lumen.'],
      ['Where is my order 1042 now?', 'It left this morning.'],
      ['How do I return a lamp?', 'Within 30 days.'],
      ['How long does it take?', 'I can help with lamps.'],
    ]);
    const [chat] = await prisma.botChannel.findMany();
    const [logo] = await prisma.picture.findMany();
    expect(logo).toMatchObject({ mediaType: 'image/gif', isMoving: true });
    expect(chat).toMatchObject({ provider: 'web', enabled: true, externalId: `web:${bot.id}`, config: { visitors: 'anyone', files: true, appearance: { title: 'Lumi', avatarUrl: `picture:${logo?.id}.gif`, position: '100% 60%', draggable: true, teaser: 'Looking for a lamp?' } } });
  });

  it('writes the keys only into the file of the shop, and they work for its address only', async () => {
    await owner();
    const shop = await shopFolder();
    const { bot } = await openAcme({ shop, language: 'tr', origin: ORIGIN, apiUrl: API });
    const file = join(shop, '.env');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const values = valuesOf(await readFile(file, 'utf8'));
    expect(values).toMatchObject({ WIZMONI_API_URL: API, WIZMONI_BOT: bot.id });
    expect(JSON.stringify(await prisma.apiKey.findMany())).not.toContain(values.WIZMONI_SECRET_KEY);
    const { call } = await makeApi();
    const session = (origin: string) => call('POST', `/v1/chat/${bot.id}/sessions`, { headers: { 'x-wizmoni-key': values.WIZMONI_PUBLISHABLE_KEY ?? '', origin }, body: {} });
    expect((await session(ORIGIN)).status).toBe(200);
    expect((await session('https://elsewhere.example.com')).status).toBe(403);
    expect((await call('GET', `/v1/bots/${bot.id}`, { headers: { authorization: `Bearer ${values.WIZMONI_SECRET_KEY}` } })).json).toMatchObject({ id: bot.id, name: 'Lumi' });
  });

  it('keeps the bot when it runs again, and takes back the keys it made before', async () => {
    await owner();
    const shop = await shopFolder();
    const first = await openAcme({ shop, language: 'en', origin: ORIGIN, apiUrl: API });
    const before = valuesOf(await readFile(join(shop, '.env'), 'utf8'));
    const second = await openAcme({ shop, language: 'en', origin: ORIGIN, apiUrl: API });
    expect(second.bot).toEqual({ ...first.bot, isNew: false });
    expect(await prisma.bot.count()).toBe(1);
    expect(await prisma.picture.count()).toBe(1);
    expect(await prisma.apiKey.count({ where: { revokedAt: null } })).toBe(2);
    const { call } = await makeApi();
    expect((await call('GET', `/v1/bots/${first.bot.id}`, { headers: { authorization: `Bearer ${before.WIZMONI_SECRET_KEY}` } })).status).toBe(401);
    const turkish = await openAcme({ shop, language: 'tr', origin: ORIGIN, apiUrl: API });
    expect(turkish.bot).toMatchObject({ name: 'Lumi (tr)', isNew: true });
    expect((await openAcme({ shop, language: 'tr', origin: ORIGIN, apiUrl: API })).bot).toEqual({ ...turkish.bot, isNew: false });
    expect([await prisma.project.count(), await prisma.bot.count(), await prisma.picture.count()]).toEqual([1, 2, 1]);
  });

  it('leaves a file alone that somebody else wrote, and asks for an owner', async () => {
    const shop = await shopFolder();
    await expect(openAcme({ shop, language: 'en', origin: ORIGIN, apiUrl: API })).rejects.toThrow('no owner yet');
    await owner();
    await writeFile(join(shop, '.env'), 'WIZMONI_SECRET_KEY=mine\n');
    await expect(openAcme({ shop, language: 'en', origin: ORIGIN, apiUrl: API })).rejects.toThrow('Move it away first');
    expect(await readFile(join(shop, '.env'), 'utf8')).toBe('WIZMONI_SECRET_KEY=mine\n');
    expect(await prisma.bot.count()).toBe(0);
  });
});
