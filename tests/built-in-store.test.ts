import { mkdtempSync } from 'node:fs';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Kinds from '@/core/resources/kinds';
import { CLICKHOUSE_IMAGE, CLICKHOUSE_TAG, CONFIG_FOLDER, DOCKER_ID, INSTALLED_ID, SERVER_CONFIG, STORE_CONTAINER, STORE_LABEL, STORE_ROLE, STORE_VOLUME, accountFrom, containerBody, memoryFor, originOf } from '@/core/bots/stores/built-in';
import { connect } from './helpers/api';
import { MemoryStore } from './helpers/memory-store';

const fake = vi.hoisted(() => ({ socket: '', store: null as unknown }));

vi.mock('@/services/bots/stores/clickhouse', () => ({ clickhouseStore: () => fake.store }));
vi.mock('@/core/resources/kinds', async (original) => {
  const real = await original<typeof Kinds>();
  return { ...real, dockerTargetSchema: { ...real.dockerTargetSchema, parse: (value: unknown) => ({ ...real.dockerTargetSchema.parse(value), socketPath: fake.socket }) } };
});

const GIB = 1024 ** 3;

describe('what the built-in database is made of', () => {
  it('reads the account the installer writes and refuses anything else', () => {
    expect(accountFrom('https://robin:p%40ss@clickhouse.example.com:8443/talks/')).toEqual({ config: { kind: 'clickhouse', url: 'https://clickhouse.example.com:8443', database: 'talks', username: 'robin', ca: '' }, password: 'p@ss' });
    expect(accountFrom('http://clickhouse:8123')).toMatchObject({ config: { database: 'default', username: 'default' }, password: '' });
    for (const wrong of [undefined, '', '  ', 'clickhouse', 'tcp://clickhouse:9000/talks', 'postgresql://a:b@db/talks']) expect(accountFrom(wrong)).toBeNull();
  });

  it('takes half of the memory, between one and four gigabytes', () => {
    expect([1 * GIB, 4 * GIB, 64 * GIB].map(memoryFor)).toEqual([GIB, 2 * GIB, 4 * GIB]);
  });

  it('is reachable from this machine only, or from the network of wizmoni only', () => {
    const alone = containerBody({ password: 'secret', memory: GIB, network: null, port: 40_123 });
    expect(alone.HostConfig).toMatchObject({ PortBindings: { '8123/tcp': [{ HostIp: '127.0.0.1', HostPort: '40123' }] }, Binds: [`${STORE_VOLUME}:/var/lib/clickhouse`], Memory: GIB });
    expect(alone.HostConfig).not.toHaveProperty('NetworkMode');
    const beside = containerBody({ password: 'secret', memory: GIB, network: 'wizmoni_default', port: null });
    expect(beside.HostConfig).not.toHaveProperty('PortBindings');
    expect(beside).toMatchObject({ HostConfig: { NetworkMode: 'wizmoni_default' }, NetworkingConfig: { EndpointsConfig: { wizmoni_default: { Aliases: [STORE_CONTAINER] } } } });
  });

  it('knows its own rows by their id', () => {
    expect([INSTALLED_ID, DOCKER_ID, 'cm123'].map(originOf)).toEqual(['installer', 'docker', 'own']);
  });
});

interface Box {
  Id: string;
  Config: { Env: string[]; Labels: Record<string, string> };
  HostConfig: { PortBindings?: Record<string, { HostIp: string; HostPort: string }[]> };
  State: { Running: boolean };
}

describe('setting it up over Docker', () => {
  let prisma: PrismaClient;
  let engine: Server;
  let answering: Server | null = null;
  let store: MemoryStore;
  let box: Box | null = null;
  let pullError = '';
  const calls: string[] = [];
  const files: string[] = [];

  async function begin(port: number) {
    answering = createServer((_request, response) => response.end('Ok.\n'));
    await new Promise<void>((resolve) => answering?.listen(port, '127.0.0.1', resolve));
  }

  beforeAll(async () => {
    prisma = await connect();
    await prisma.bot.updateMany({ data: { storeId: null } });
    await prisma.botConversation.updateMany({ data: { movedTo: null } });
    await prisma.botMeeting.updateMany({ data: { movedTo: null } });
    await prisma.botStore.deleteMany({});
    engine = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on('data', (part: Buffer) => parts.push(part));
      request.on('end', () => {
        const path = decodeURIComponent(request.url ?? '').replace(/^\/v[\d.]+/, '');
        const body = Buffer.concat(parts).toString('utf8');
        const say = (status: number, value?: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(value === undefined ? undefined : JSON.stringify(value));
        calls.push(`${request.method} ${path.split('?')[0]}`);
        if (path === '/info') return say(200, { OSType: 'linux', MemTotal: 8 * GIB });
        if (path.startsWith('/images/create')) {
          response.writeHead(200);
          response.write('{"status":"Downloading","id":"a","progressDetail":{"current":5,"total":10}}\n{"status":"Down');
          return response.end(`load complete","id":"a"}\n${pullError ? `${JSON.stringify({ error: pullError })}\n` : ''}`);
        }
        if (path.startsWith('/containers/create')) {
          box = { Id: 'box-1', ...(JSON.parse(body) as Omit<Box, 'Id' | 'State'>), Config: { Env: (JSON.parse(body) as { Env: string[] }).Env, Labels: (JSON.parse(body) as { Labels: Record<string, string> }).Labels }, State: { Running: false } };
          return say(201, { Id: box.Id });
        }
        if (!box) return say(404, { message: 'no such container' });
        if (path.includes('/archive')) {
          files.push(path, body);
          return say(200);
        }
        if (path.endsWith('/json')) return say(200, box);
        if (path.endsWith('/start')) {
          box.State.Running = true;
          return void begin(Number(box.HostConfig.PortBindings?.['8123/tcp']?.[0]?.HostPort)).then(() => say(204));
        }
        if (path.includes('/stop')) {
          box.State.Running = false;
          answering?.close();
          answering = null;
          return say(204);
        }
        if (request.method === 'DELETE') {
          box = null;
          return say(204);
        }
        return say(500, { message: path });
      });
    });
    fake.socket = join(mkdtempSync(join(tmpdir(), 'wz-')), 'd.sock');
    await new Promise<void>((resolve) => engine.listen(fake.socket, resolve));
  });

  afterAll(() => {
    engine.close();
    answering?.close();
  });

  beforeEach(() => {
    store = new MemoryStore();
    fake.store = store;
  });

  afterEach(async () => {
    calls.length = 0;
    files.length = 0;
    box = null;
    pullError = '';
    answering?.close();
    answering = null;
    vi.unstubAllEnvs();
    await prisma.botStore.deleteMany({});
  });

  async function run(): Promise<string | null> {
    const { startInstall } = await import('@/services/bots/stores/installer');
    return new Promise((resolve) => startInstall('user-1', async (problem) => resolve(problem)));
  }

  it('downloads, creates, starts and connects it, and leaves it alone when it is asked again', async () => {
    const { dockerReachable, installState } = await import('@/services/bots/stores/installer');
    const { listStores } = await import('@/services/bots/stores/repo');
    expect(await dockerReachable()).toBe(true);
    expect(await run()).toBeNull();
    expect(installState()).toBeNull();
    expect(calls).toEqual(expect.arrayContaining(['POST /images/create', 'POST /containers/create', 'PUT /containers/box-1/archive', 'POST /containers/box-1/start']));
    expect(files[0]).toContain(CONFIG_FOLDER);
    expect(files[1]).toContain(SERVER_CONFIG);
    const [row] = await listStores();
    expect(row).toMatchObject({ id: DOCKER_ID, origin: 'docker', kind: 'clickhouse', status: 'ready', hasPassword: true });
    const password = box?.Config.Env.find((line) => line.startsWith('CLICKHOUSE_PASSWORD='))?.split('=')[1] ?? '';
    expect(password).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(row)).not.toContain(password);
    calls.length = 0;
    expect(await run()).toBeNull();
    expect(calls.filter((call) => !call.startsWith('GET'))).toEqual([]);
    expect(await prisma.botStore.count()).toBe(1);
  });

  it('starts a stopped one again without a download', async () => {
    await run();
    if (box) box.State.Running = false;
    answering?.close();
    calls.length = 0;
    expect(await run()).toBeNull();
    expect(calls.filter((call) => !call.startsWith('GET'))).toEqual(['POST /containers/box-1/start']);
  });

  it('tells what went wrong and can be tried again', async () => {
    const { installState } = await import('@/services/bots/stores/installer');
    pullError = 'toomanyrequests';
    expect(await run()).toContain('toomanyrequests');
    expect(installState()).toMatchObject({ step: 'pull', error: expect.stringContaining('bots.stores.install.error.docker') });
    pullError = '';
    expect(await run()).toBeNull();
  });

  it('never touches a container of the same name that is not its own', async () => {
    const { uninstall } = await import('@/services/bots/stores/installer');
    box = { Id: 'theirs', Config: { Env: [], Labels: {} }, HostConfig: {}, State: { Running: true } };
    expect(await run()).toContain('bots.stores.install.error.name');
    expect(await uninstall()).toContain('bots.stores.install.error.name');
    expect(calls.filter((call) => !call.startsWith('GET'))).toEqual([]);
  });

  it('is removed with its container but keeps the volume, and stays while messages are only there', async () => {
    const { uninstall } = await import('@/services/bots/stores/installer');
    const { makeBot } = await import('./helpers/api');
    await run();
    const { bot } = await makeBot(prisma, { name: 'Kept', web: {} });
    await prisma.bot.update({ where: { id: bot.id }, data: { storeId: DOCKER_ID } });
    expect(await uninstall()).toContain('bots.stores.error.used');
    expect(box).not.toBeNull();
    await prisma.bot.update({ where: { id: bot.id }, data: { storeId: null } });
    calls.length = 0;
    expect(await uninstall()).toBeNull();
    expect(box).toBeNull();
    expect(calls.some((call) => call.includes('/volumes'))).toBe(false);
    expect(await prisma.botStore.count()).toBe(0);
  });

  it('shows the one of the installer by itself, follows its password and cannot be removed here', async () => {
    const { deleteStore, listStores, saveStore } = await import('@/services/bots/stores/repo');
    const { storeFormSchema } = await import('@/core/bots/stores/model');
    const { storeTick } = await import('@/services/bots/stores/sync');
    vi.stubEnv('WIZMONI_CONVERSATIONS_URL', 'http://wizmoni:first@clickhouse:8123/wizmoni');
    expect(await listStores()).toMatchObject([{ id: INSTALLED_ID, origin: 'installer', status: 'new' }]);
    await storeTick();
    expect(await listStores()).toMatchObject([{ id: INSTALLED_ID, status: 'ready' }]);
    vi.stubEnv('WIZMONI_CONVERSATIONS_URL', 'http://wizmoni:second@clickhouse:8123/wizmoni');
    expect(await listStores()).toMatchObject([{ id: INSTALLED_ID, status: 'new' }]);
    expect(await deleteStore(INSTALLED_ID)).toBe('bots.stores.error.installed');
    await expect(saveStore(INSTALLED_ID, storeFormSchema.parse({ name: 'Mine', config: { kind: 'clickhouse', url: 'https://clickhouse.example.com', database: 'talks', username: 'robin' }, password: '' }), 'user-1')).rejects.toThrow('bots.stores.error.builtIn');
    vi.stubEnv('WIZMONI_CONVERSATIONS_URL', '');
    expect(await deleteStore(INSTALLED_ID)).toBeNull();
  });

  it('is not taken for a bot before it answers', async () => {
    const { listStores } = await import('@/services/bots/stores/repo');
    const { saveBotStorage } = await import('@/services/bots/storage');
    const { botStorageSchema } = await import('@/core/bots/storage');
    const { makeBot } = await import('./helpers/api');
    vi.stubEnv('WIZMONI_CONVERSATIONS_URL', 'http://wizmoni:first@clickhouse:8123/wizmoni');
    await listStores();
    const { bot } = await makeBot(prisma, { name: 'Early', web: {} });
    const save = () => saveBotStorage(bot.id, botStorageSchema.parse({ storage: {}, storeId: INSTALLED_ID, leaving: 'bring' }));
    store.failure = 'connect ECONNREFUSED';
    await expect(save()).rejects.toThrow('bots.stores.error.notReady');
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: bot.id } })).toMatchObject({ storeId: null });
    store.failure = null;
    await save();
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: bot.id } })).toMatchObject({ storeId: INSTALLED_ID });
    await prisma.bot.update({ where: { id: bot.id }, data: { storeId: null } });
  });

  it('uses the image it was tested with', () => {
    expect(containerBody({ password: '', memory: GIB, network: null, port: null })).toMatchObject({ Image: `${CLICKHOUSE_IMAGE}:${CLICKHOUSE_TAG}`, Labels: { [STORE_LABEL]: STORE_ROLE } });
  });
});
