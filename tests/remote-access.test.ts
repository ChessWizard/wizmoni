import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createServer, request } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { connect as tcpConnect, createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GRANTS, WINDOW, askedInShort, offersServices, readState, readableAddress, remoteHost, remoteKeysIn, remoteServicesIn, remoteTarget } from '@/core/remote/model';
import * as model from '@/core/remote/model';
import { dial, withForward } from '@/services/net/dial';
import { httpCall } from '@/services/net/http';
import { actAs } from '@/services/auth/acting';
import type { SignedInUser } from '@/services/auth/session';
import { asAssistant, forExport, inProject } from '@/services/remote/context';
import { RemoteSession, keepSession, sessionById } from '@/services/remote/tunnel';
import * as wire from '@/services/remote/wire';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

const KEY = 'abcdefghjkmnpq';
const agentPair = wire.newPair();
const bridgePair = wire.newPair();
const link = { id: 'link1', serverId: 'server1', projectId: 'project1', key: KEY, confirmed: true };
const ended: string[] = [];

function readAll(message: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    message.on('data', (part: Buffer) => parts.push(part));
    message.on('end', () => resolve(Buffer.concat(parts)));
  });
}

let breakNext = 0;
let largestPush = 0;

const bridge = createServer((message, response) => {
  void (async () => {
    const body = await readAll(message);
    const path = message.url?.split('/').pop() ?? '';
    if (path === 'hello') {
      const { message: greeting } = JSON.parse(body.toString()) as { message: string };
      const opened = wire.answerHandshake(bridgePair, agentPair.publicKey, link.id, Buffer.from(greeting, 'base64'), (session) => Buffer.from(JSON.stringify({ session })));
      keepSession(new RemoteSession(opened.reply, { ...link }, null, readState(JSON.parse(opened.asked.toString())), opened.up, opened.down, { proven: () => undefined, told: () => undefined, ended: (_session, reason) => ended.push(reason) }));
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ message: opened.answer.toString('base64') }));
      return;
    }
    const session = sessionById(String(message.headers['x-session'] ?? ''));
    if (!session) {
      response.statusCode = 410;
      response.end('{}');
      return;
    }
    if (breakNext > 0) {
      breakNext -= 1;
      if (path === 'push') session.push(body);
      response.destroy();
      return;
    }
    if (path === 'pull') {
      const stop = new AbortController();
      response.once('close', () => stop.abort());
      const out = await session.pull((JSON.parse(body.toString()) as { after: number }).after, stop.signal);
      response.end(out);
    } else if (path === 'push') {
      largestPush = Math.max(largestPush, body.length);
      response.end(JSON.stringify({ next: session.push(body) }));
    } else {
      session.close('left');
      response.end('{}');
    }
  })().catch(() => response.destroy());
});

const opened: { service: string; port: number; by: { kind: string; name: string }; purpose: string }[] = [];
let customer: { open(channel: Socket, asked: object): Promise<void> } | null = null;

function serve(channel: Socket, asked: (typeof opened)[number]) {
  opened.push(asked);
  if (customer) return void customer.open(channel, asked);
  const accept = () => (channel as unknown as { accept(): void }).accept();
  if (asked.service === 'refused') channel.destroy(new Error('Not allowed on this server.'));
  else if (asked.service === 'silent') return;
  else if (asked.service === 'echo') {
    accept();
    channel.pipe(channel);
  } else if (asked.service === 'web') {
    accept();
    web.emit('connection', channel);
  }
}

const web = createServer((message, response) => {
  if (message.url === '/large') {
    response.setHeader('content-type', 'application/octet-stream');
    const part = Buffer.alloc(100_000, 'a');
    let left = 80;
    const write = () => {
      while (left > 0) {
        left -= 1;
        if (!response.write(part)) {
          response.once('drain', write);
          return;
        }
      }
      response.end();
    };
    write();
    return;
  }
  void readAll(message).then((body) => response.end(JSON.stringify({ method: message.method, url: message.url, host: message.headers.host, size: body.length })));
});

let running: { close(reason: string): void; done: Promise<string>; session: string };

async function start() {
  const { Link, Transport } = agent as unknown as { Link: new (options: object) => { start(state: object): Promise<typeof running> }; Transport: new (address: string, proxy: string) => object };
  const transport = new Transport(`http://127.0.0.1:${(bridge.address() as AddressInfo).port}`, '');
  running = await new Link({ transport, id: link.id, identity: agentPair, peer: bridgePair.publicKey, onOpen: serve, speed: () => 0 }).start({ allow: ['observe'], services: [] });
  await vi.waitFor(() => expect(sessionById(running.session)?.proven).toBe(true));
}

beforeAll(async () => {
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  await start();
});

afterAll(() => {
  running.close('done');
  bridge.closeAllConnections();
  bridge.close();
});

describe('what both programs share', () => {
  it('uses the same frames, window and permissions', () => {
    expect(agent.FRAME).toEqual(model.FRAME);
    expect(agent.WINDOW).toBe(WINDOW);
    expect(agent.GRANTS).toEqual([...GRANTS]);
    expect(agent.PROTOCOL).toBe(model.REMOTE_PROTOCOL);
    expect(agent.READER_ROLE).toBe(model.REMOTE_READER);
  });

  it('shows the same check code on both sides', () => {
    const code = wire.checkCode(agentPair.publicKey, bridgePair.publicKey);
    expect(code).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
    expect(agent.checkCode(agentPair.publicKey, bridgePair.publicKey)).toBe(code);
    expect(agent.checkCode(agentPair.publicKey, wire.newPair().publicKey)).not.toBe(code);
  });

  it('names no product in the program customers run', async () => {
    const { readFile } = await import('node:fs/promises');
    expect(await readFile('public/onprem-access.mjs', 'utf8')).not.toMatch(/wizmoni/i);
  });
});

describe('the handshake', () => {
  const greet = (self: wire.RemotePair, peer: Buffer, id = link.id) => agent.startHandshake(self, peer, `onprem-access/1|${id}`, 'hello');
  const answer = (message: Buffer, peer = agentPair.publicKey) => wire.answerHandshake(bridgePair, peer, link.id, message, (session) => Buffer.from(session));

  it('gives both sides the same two keys', () => {
    const shake = greet(agentPair, bridgePair.publicKey);
    const theirs = answer(shake.message);
    const mine = shake.finish(theirs.answer);
    expect(theirs.asked.toString()).toBe('hello');
    expect(mine.answer.toString()).toBe(theirs.reply);
    expect(mine.up).toEqual(theirs.up);
    expect(mine.down).toEqual(theirs.down);
    expect(mine.up).not.toEqual(mine.down);
  });

  it('refuses another key, another link and a changed message', () => {
    const stranger = wire.newPair();
    expect(() => answer(greet(stranger, bridgePair.publicKey).message)).toThrow();
    expect(() => answer(greet(agentPair, wire.newPair().publicKey).message)).toThrow();
    expect(() => answer(greet(agentPair, bridgePair.publicKey, 'link2').message)).toThrow();
    const message = Buffer.from(greet(agentPair, bridgePair.publicKey).message);
    message[message.length - 1] ^= 1;
    expect(() => answer(message)).toThrow();
  });

  it('is refused by the agent when another program answers', () => {
    const shake = greet(agentPair, bridgePair.publicKey);
    const impostor = wire.newPair();
    expect(() => shake.finish(Buffer.concat([impostor.publicKey, Buffer.alloc(60)]))).toThrow();
  });
});

describe('addresses', () => {
  it('reads and writes the names of services', () => {
    expect(remoteHost('orders-db', KEY)).toBe(`orders-db.${KEY}.agent.internal`);
    expect(readableAddress(`http://orders-api.${KEY}.agent.internal:80/health`)).toBe('http://orders-api:80/health');
    expect(readableAddress('https://orders.example.com/health?from=x.agent.internal.example.com')).toBe('https://orders.example.com/health?from=x.agent.internal.example.com');
    const cache = { address: `redis://Cache.${KEY}.agent.internal:6379`, docker: { host: `http://docker.${KEY}.agent.internal`, composeService: 'cache' } };
    const worker = { docker: { host: `http://docker.${KEY}.agent.internal`, composeService: 'worker' } };
    expect(remoteServicesIn(cache)).toEqual(['cache']);
    expect(remoteServicesIn(worker)).toEqual(['worker']);
    expect(remoteServicesIn({ address: `http://agent.${KEY}.agent.internal` })).toEqual([]);
    expect(remoteServicesIn({ docker: { host: '', composeService: 'ours' } })).toEqual([]);
    const { services } = readState({ services: [{ name: 'cache', type: 'redis', container: 'cache' }, { name: 'Jobs', type: 'app', container: 'worker' }] });
    expect([cache, worker].map((config) => offersServices({ services }, remoteServicesIn(config)))).toEqual([true, true]);
    expect(offersServices({ services: services.slice(1) }, remoteServicesIn(cache))).toBe(false);
    expect(remoteTarget(`Orders.db.${KEY}.agent.internal`)).toEqual({ service: 'orders.db', key: KEY });
    expect(remoteTarget('db.example.com')).toBeNull();
    expect(remoteTarget('agent.internal.example.com')).toBeNull();
  });

  it('finds every server an address points at', () => {
    expect(remoteKeysIn({ url: `http://web.${KEY}.agent.internal:80/x`, other: 'redis://cache.second.agent.internal:6379' })).toEqual([KEY, 'second']);
    expect(remoteKeysIn({ url: 'https://example.com' })).toEqual([]);
  });

  it('keeps only what it knows from the state an agent sends', () => {
    const state = readState({ allow: ['observe', 'root', 'data'], services: [{ name: 'db', type: 'postgres', state: 'running', ports: [{ port: 5432, guard: 'postgres' }] }, { name: '../x' }, 'no'], until: 'soon', machine: { name: '<script>' } });
    expect(state.allow).toEqual(['observe', 'data']);
    expect(state.services.map((item) => item.name)).toEqual(['db']);
    expect(state.until).toBeNull();
    expect(state.machine.name).toBe('');
    expect([state.services[0].up, state.services[0].total, state.services[0].code]).toEqual([undefined, undefined, undefined]);
    expect(readState('nonsense').allow).toEqual([]);
  });
});

describe('the log of what was asked', () => {
  it('leaves out the statements around a query, never the query', () => {
    expect(askedInShort(['BEGIN TRANSACTION READ ONLY', "SET LOCAL work_mem = '64MB'", 'DECLARE c CURSOR FOR SELECT * FROM orders', 'FETCH FORWARD 501 FROM c', 'ROLLBACK'])).toEqual(['SELECT * FROM orders']);
    expect(askedInShort(['DECLARE reading NO SCROLL CURSOR FOR SELECT 1'])).toEqual(['SELECT 1']);
    expect(askedInShort(['SELECT 1; COMMIT'])).toEqual(['SELECT 1; COMMIT']);
    expect(askedInShort(['BEGIN; SELECT * FROM salaries', "SET LOCAL work_mem = '1MB'; SELECT 2", 'SELECT   1'])).toEqual(['BEGIN; SELECT * FROM salaries', "SET LOCAL work_mem = '1MB'; SELECT 2", 'SELECT 1']);
    expect(askedInShort(['ROLLBACK'])).toEqual(['ROLLBACK']);
    expect(askedInShort([])).toEqual([]);
  });
});

describe('the tunnel', () => {
  it('carries requests and answers', async () => {
    const result = await httpCall(`http://web.${KEY}.agent.internal/hello?x=1`, { method: 'POST', body: 'abc' });
    expect(JSON.parse(result.body)).toEqual({ method: 'POST', url: '/hello?x=1', host: `web.${KEY}.agent.internal`, size: 3 });
  });

  it('carries more than one window in both directions', async () => {
    const large = await httpCall(`http://web.${KEY}.agent.internal/large`, { timeoutMs: 20_000 });
    expect(large.raw.length).toBe(8_000_000);
    expect(largestPush).toBeGreaterThan(200_000);
    expect(largestPush).toBeLessThan(1_000_000);
    const sent = await httpCall(`http://web.${KEY}.agent.internal/upload`, { method: 'POST', body: 'b'.repeat(5_000_000), timeoutMs: 20_000 });
    expect((JSON.parse(sent.body) as { size: number }).size).toBe(5_000_000);
  });

  it('keeps many conversations apart', async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, index) => httpCall(`http://web.${KEY}.agent.internal/n${index}`, {})));
    expect(answers.map((item) => (JSON.parse(item.body) as { url: string }).url)).toEqual(Array.from({ length: 40 }, (_, index) => `/n${index}`));
  });

  it('loses nothing when connections break in between', async () => {
    breakNext = 6;
    const answers = await Promise.all(Array.from({ length: 8 }, (_, index) => httpCall(`http://web.${KEY}.agent.internal/b${index}`, { method: 'POST', body: 'c'.repeat(200_000), timeoutMs: 20_000 })));
    expect(answers.map((item) => (JSON.parse(item.body) as { size: number }).size)).toEqual(Array.from({ length: 8 }, () => 200_000));
    expect(breakNext).toBe(0);
  });

  it('says why a service was refused', async () => {
    await expect(httpCall(`http://refused.${KEY}.agent.internal/`)).rejects.toThrow('Not allowed on this server.');
  });

  it('gives up on a service that does not answer', async () => {
    await expect(httpCall(`http://silent.${KEY}.agent.internal/`, { timeoutMs: 300 })).rejects.toThrow();
  });

  it('is not reachable through an unknown key', async () => {
    await expect(httpCall('http://web.unknownunknown.agent.internal/')).rejects.toThrow(/not connected/);
  });

  it('is not reachable from another project', async () => {
    await expect(inProject('project2', () => httpCall(`http://web.${KEY}.agent.internal/`))).rejects.toThrow(/another project/);
    await expect(inProject('project1', () => httpCall(`http://web.${KEY}.agent.internal/`))).resolves.toMatchObject({ status: 200 });
  });

  it('tells the customer who asks and why', async () => {
    const person = { id: 'u1', name: 'Wizard', email: 'wizard@example.com', role: 'OWNER', locale: null, claims: {} } as SignedInUser;
    const asPerson = (user: SignedInUser, work: () => Promise<unknown>) => actAs(user, work);
    opened.length = 0;
    const call = () => httpCall(`http://web.${KEY}.agent.internal/who`);
    await call();
    await asPerson(person, call);
    await asAssistant(person, call);
    await asAssistant(person, () => asPerson({ ...person, name: 'Bob' }, call));
    await forExport(() => asPerson(person, call));
    expect(opened.map((item) => [item.by.kind, item.by.name, item.purpose])).toEqual([
      ['automatic', '', 'read'],
      ['person', 'Wizard', 'read'],
      ['assistant', 'Wizard', 'read'],
      ['assistant', 'Wizard', 'read'],
      ['person', 'Wizard', 'export'],
    ]);
  });

  it('forwards exactly as many local connections as asked for', async () => {
    const said = await withForward({ host: `echo.${KEY}.agent.internal`, port: 1 }, 1, async (near) => {
      const first = await new Promise<string>((resolve, reject) => {
        const socket = tcpConnect(near);
        socket.once('data', (data) => {
          resolve(data.toString());
          socket.end();
        });
        socket.once('error', reject);
        socket.write('hello');
      });
      const second = await new Promise<string>((resolve) => {
        const socket = tcpConnect(near);
        socket.on('error', () => undefined);
        socket.once('close', () => resolve('closed'));
        socket.once('data', () => resolve('open'));
        socket.write('again');
      });
      return [first, second];
    });
    expect(said).toEqual(['hello', 'closed']);
  });

  it('leaves other addresses alone', async () => {
    const plain = createTcp((socket) => socket.end('near'));
    await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
    const text = await new Promise<string>((resolve) => dial({ host: '127.0.0.1', port: (plain.address() as AddressInfo).port }).once('data', (data) => resolve(data.toString())));
    plain.close();
    expect(text).toBe('near');
  });

  it('refuses records that were changed, repeated or skipped', async () => {
    const session = sessionById(running.session);
    expect(() => session?.push(wire.encodeRecord(9_999_999, Buffer.alloc(40)))).not.toThrow();
    const shake = agent.startHandshake(agentPair, bridgePair.publicKey, `onprem-access/1|${link.id}`, '{}');
    const reply = wire.answerHandshake(bridgePair, agentPair.publicKey, link.id, shake.message, (id) => Buffer.from(id));
    const fresh = new RemoteSession(reply.reply, { ...link, key: 'other' }, null, readState({}), reply.up, reply.down, { proven: () => undefined, told: () => undefined, ended: () => undefined });
    keepSession(fresh);
    const record = wire.encodeRecord(0, agent.seal(reply.up, 0, wire.encodeFrame(model.FRAME.credit, 0, Buffer.alloc(4))));
    const changed = Buffer.from(record);
    changed[changed.length - 1] ^= 1;
    expect(() => fresh.push(changed)).toThrow();
    expect(fresh.proven).toBe(false);
    expect(fresh.push(record)).toBe(1);
    expect(fresh.proven).toBe(true);
    expect(fresh.push(record)).toBe(1);
    fresh.close('done');
  });

  it('replaces the old session only when the new one has proven itself', async () => {
    const before = running.session;
    const shake = agent.startHandshake(agentPair, bridgePair.publicKey, `onprem-access/1|${link.id}`, '{}');
    await new Promise<void>((resolve) => {
      const call = request({ port: (bridge.address() as AddressInfo).port, host: '127.0.0.1', method: 'POST', path: '/hello' }, (response) => {
        response.resume();
        response.once('end', resolve);
      });
      call.end(JSON.stringify({ message: shake.message.toString('base64') }));
    });
    await expect(httpCall(`http://web.${KEY}.agent.internal/still`)).resolves.toMatchObject({ status: 200 });
    expect(sessionById(before)?.closed).toBeNull();
    const old = running;
    await start();
    expect(sessionById(before)).toBeNull();
    await expect(old.done).resolves.toMatch(/over|replaced|closed/i);
    await expect(httpCall(`http://web.${KEY}.agent.internal/new`)).resolves.toMatchObject({ status: 200 });
  });

  it('cuts every open conversation when the agent leaves', async () => {
    const socket = dial({ host: `echo.${KEY}.agent.internal`, port: 1 });
    await new Promise((resolve) => socket.once('connect', resolve));
    const lost = new Promise<string>((resolve) => socket.once('error', (error) => resolve(error.message)));
    sessionById(running.session)?.close('test');
    await expect(lost).resolves.toMatch(/lost/);
    await expect(httpCall(`http://web.${KEY}.agent.internal/`)).rejects.toThrow(/not connected/);
  });
});

describe('the log on the server of the customer', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'wizmoni-agent-'));
  const place = (...names: string[]) => path.join(folder, ...names);
  const wizard = { id: 'u1', name: 'Wizard' } as SignedInUser;
  const own = (route: string, init: { method?: string; body?: string } = {}) => inProject('project1', () => httpCall(`http://agent.${KEY}.agent.internal${route}`, init));
  type Entry = { by: string; asked?: string[]; refused?: string; count?: number };
  let site: { link: unknown; places: object; postgres: object; status: object; tidyAt: number; tidy(): Promise<void>; load(): Promise<boolean>; diary: { flush(): Promise<void>; read(limit: number): Promise<Entry[]> } } & NonNullable<typeof customer>;
  const lines = async (): Promise<Entry[]> => {
    await site.diary.flush();
    return site.diary.read(100);
  };

  beforeAll(async () => {
    for (const name of ['out', 'work', 'done']) mkdirSync(place(name));
    writeFileSync(place('policy.json'), JSON.stringify({ version: 1, allow: ['observe', 'commands'], hidden: [], members: [], until: null, console: null, paused: false }));
    writeFileSync(place('profile.json'), JSON.stringify({ commands: [{ name: 'greet', title: 'Greet', run: 'greet.sh', args: [{ name: 'who', pattern: '[a-z]{1,10}' }] }] }));
    const { Agent } = agent as unknown as { Agent: new (options: object) => typeof site };
    site = new Agent({ folder, out: place('out'), socketPath: place('no.sock') });
    await site.load();
    customer = site;
    await start();
  });

  afterAll(() => {
    customer = null;
    rmSync(folder, { recursive: true, force: true });
  });

  it('names who ran a command and only counts how often its result was asked for', async () => {
    const given = await actAs(wizard, () => own('/commands', { method: 'POST', body: JSON.stringify({ name: 'greet', args: ['bob'] }) }));
    const { id } = JSON.parse(given.body.toString()) as { id: string };
    expect(readdirSync(place('out/queue'))).toEqual([`${id}.task`]);
    const state = async () => JSON.parse((await actAs(wizard, () => own(`/tasks/${id}`))).body.toString()) as object;
    expect(await state()).toEqual({ state: 'waiting' });
    renameSync(place('out/queue', `${id}.task`), place('work', `${id}.task`));
    expect(await state()).toEqual({ state: 'running' });
    writeFileSync(place('done', `${id}.result`), 'done 0\nhello bob\n');
    expect(await state()).toMatchObject({ state: 'done', output: 'hello bob\n' });
    await vi.waitFor(async () => {
      const told = await lines();
      expect(told.filter((entry) => entry.by === 'Wizard').map((entry) => entry.asked)).toEqual([['command: greet bob']]);
      expect(told.filter((entry) => entry.count).reduce((sum, entry) => sum + (entry.count ?? 0), 0)).toBe(3);
    });
  });

  it('tells wizmoni its new state right after something was changed', async () => {
    const session = sessionById(running.session) as RemoteSession;
    writeFileSync(place('policy.json'), readFileSync(place('policy.json'), 'utf8').replace('"paused":false', '"paused":false,"until":"2999-01-01T00:00:00Z"'));
    await site.load();
    expect(session.state.until).toBeNull();
    const news = session.news(5_000);
    site.link = running;
    await actAs(wizard, () => own('/commands', { method: 'POST', body: JSON.stringify({ name: 'greet', args: ['eve'] }) }));
    await news;
    expect(session.state.until).toBe('2999-01-01T00:00:00.000Z');
    const started = Date.now();
    await session.news(30);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it('removes its reading users when either side closes the access', async () => {
    const removed: string[][] = [];
    const { places, postgres, status } = site;
    site.places = Object.assign(Object.create(places) as object, { services: async () => [{ name: 'orders-db', type: 'postgres', container: 'orders-db', state: 'running', entry: {} }] });
    site.postgres = { remove: async (_: unknown, roles: string[]) => void removed.push(roles) };
    await site.tidy();
    site.status = { ...status, ended: true };
    site.tidyAt = 0;
    await site.tidy();
    await site.tidy();
    expect(removed).toEqual([['onprem_access_data'], ['onprem_access', 'onprem_access_data']]);
    Object.assign(site, { places, postgres, status });
  });

  it('writes down what was refused, also when nobody in person asked', async () => {
    await expect(actAs(wizard, () => own('/commands', { method: 'POST', body: JSON.stringify({ name: 'greet', args: ['bob; id'] }) }))).resolves.toMatchObject({ status: 403 });
    await expect(own('/settings')).resolves.toMatchObject({ status: 403 });
    await expect(asAssistant(wizard, () => own('/state'))).rejects.toThrow('not allowed');
    await vi.waitFor(async () => expect((await lines()).filter((entry) => entry.refused).map((entry) => [entry.by, entry.refused])).toEqual([['Wizard', 'A value of the command is not accepted.'], ['automatic', 'Changing the settings is not allowed on this server.'], ['Wizard', 'Reading for the AI assistant is not allowed on this server.']]));
    expect(readFileSync(place('out/access.log'), 'utf8')).not.toContain('hello bob');
  });
});
