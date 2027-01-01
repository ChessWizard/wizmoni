import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import type { AddressInfo, Server, Socket } from 'node:net';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

interface Entry {
  by: string;
  service: string;
  asked?: string[];
  refused?: string;
  count?: number;
  daily?: boolean;
  continued?: boolean;
}

interface Site {
  open(channel: Socket, request: object): Promise<void>;
  load(): Promise<boolean>;
  state(): Promise<{ services: { name: string; kept?: boolean }[]; allow: string[]; problem: string | null }>;
  machine: { read(): Promise<{ containers: { service: string }[] }> };
  places: { at: number; containers(fresh?: boolean): Promise<{ service: string }[]> };
  diary: { begin(): Promise<void>; full(now?: number): boolean; flush(): Promise<void>; read(limit: number): Promise<Entry[]> };
}

const folder = mkdtempSync(path.join(tmpdir(), 'wizmoni-doors-'));
const place = (...names: string[]) => path.join(folder, ...names);
const servers: Server[] = [];
const got: string[] = [];
const asked: string[] = [];
const label = (service: string) => ({ 'com.docker.compose.project': 'suite', 'com.docker.compose.service': service });
const running = [
  { Id: 'a'.repeat(64), service: 'events', image: 'nats:2' },
  { Id: 'b'.repeat(64), service: 'cache', image: 'redis:7' },
  { Id: 'c'.repeat(64), service: 'orders-db', image: 'postgres:17' },
  { Id: 'd'.repeat(64), service: 'web', image: 'web:1' },
];
const foreign = { Id: 'e'.repeat(64), Names: ['/payroll-db-1'], Image: 'postgres:17', State: 'running', Status: 'Up', Command: 'postgres', Labels: { 'com.docker.compose.project': 'payroll', 'com.docker.compose.service': 'db' } };
let site: Site;

async function listening(server: Server, at: string | number): Promise<Server> {
  servers.push(server);
  await new Promise<void>((resolve) => (typeof at === 'string' ? server.listen(at, resolve) : server.listen(at, '127.0.0.1', resolve)));
  return server;
}

const portOf = (server: Server) => (server.address() as AddressInfo).port;

function allow(change: object = {}) {
  writeFileSync(place('policy.json'), JSON.stringify({ version: 1, allow: ['observe', 'logs', 'data', 'export'], hidden: [], members: ['project:suite'], until: null, console: null, paused: false, ...change }));
}

const inbound = createServer({ pauseOnConnect: true, allowHalfOpen: true });
const ports = { events: 0, cache: 0 };

async function talk(service: string, port: number, said: string | string[], { by = { kind: 'person', name: 'Wizard' }, purpose = 'read' }: { by?: object; purpose?: string } = {}): Promise<string> {
  const arrived = new Promise<Socket>((resolve) => inbound.once('connection', resolve));
  const client = connect(portOf(inbound), '127.0.0.1');
  const channel = await arrived;
  Object.defineProperty(channel, 'sent', { get: () => channel.bytesWritten });
  let accepted: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (accepted = resolve));
  Object.assign(channel, {
    accept: () => {
      channel.resume();
      accepted();
    },
  });
  channel.on('error', () => undefined);
  let answer = '';
  client.setEncoding('utf8').on('data', (part: string) => (answer += part));
  client.on('error', () => undefined);
  const closed = new Promise<void>((resolve) => channel.once('close', resolve));
  const ended = new Promise<void>((resolve) => client.once('close', resolve));
  void site.open(channel, { service, port, by, purpose });
  await Promise.race([ready, closed]);
  for (const part of [said].flat()) {
    client.write(part);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  client.end();
  await Promise.race([Promise.all([closed, ended]), new Promise((resolve) => setTimeout(resolve, 1_500))]);
  client.destroy();
  channel.destroy();
  await closed;
  return answer;
}

const get = async (service: string, address: string, options?: Parameters<typeof talk>[3]) => {
  const answer = await talk(service, 80, `GET ${address} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`, options);
  const [head = '', ...body] = answer.split('\r\n\r\n');
  return { status: Number(head.split(' ')[1]), body: body.join('\r\n\r\n') };
};

const lines = async (): Promise<Entry[]> => {
  await site.diary.flush();
  return site.diary.read(200);
};

beforeAll(async () => {
  mkdirSync(place('out'));
  await listening(inbound, 0);
  const events = await listening(
    createServer((socket) => {
      socket.write('INFO {"server_name":"n1","headers":true}\r\n');
      socket.on('data', (part) => got.push(part.toString())).on('error', () => undefined);
    }),
    0,
  );
  const cache = await listening(
    createServer((socket) => {
      socket.on('data', (part) => {
        got.push(part.toString());
        socket.write('+OK\r\n'.repeat(part.toString().split('*').length - 1));
      }).on('error', () => undefined);
    }),
    0,
  );
  await listening(
    createHttp((request, response) => {
      const id = /^\/containers\/([a-d]{64})\/json$/.exec(request.url ?? '')?.[1];
      response.setHeader('content-type', 'application/json');
      asked.push(decodeURIComponent(request.url ?? ''));
      if (request.url?.startsWith('/containers/json')) response.end(JSON.stringify([foreign, ...running.map((item) => ({ Id: item.Id, Names: [`/suite-${item.service}-1`], Image: item.image, State: 'running', Status: 'Up', Command: 'serve --key geheim', Labels: { ...label(item.service), token: 'geheim' } }))]));
      else if (id) response.end(JSON.stringify({ Id: id, Config: { Env: ['KEY=geheim'], Cmd: ['serve', '--key', 'geheim'], Labels: label('x') }, HostConfig: {}, NetworkSettings: { Networks: { suite: { IPAddress: '127.0.0.1' } } }, State: { Running: true } }));
      else response.writeHead(404).end('{"message":"no"}');
    }),
    place('docker.sock'),
  );
  Object.assign(ports, { events: portOf(events), cache: portOf(cache) });
  writeFileSync(
    place('profile.json'),
    JSON.stringify({
      services: [
        { name: 'events', type: 'nats', port: ports.events },
        { name: 'cache', type: 'redis', port: ports.cache },
        { name: 'main-database', type: 'postgres', container: 'orders-db' },
      ],
    }),
  );
  allow();
  const { Agent } = agent as unknown as { Agent: new (options: object) => Site };
  site = new Agent({ folder, out: place('out'), socketPath: place('docker.sock') });
  await site.load();
});

afterAll(() => {
  for (const server of servers) server.close();
  rmSync(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  got.length = 0;
  allow();
  await site.load();
  rmSync(place('out/access.log'), { force: true });
});

describe('the door to NATS', () => {
  const hello = 'CONNECT {"verbose":false}\r\n';
  const said = () => got.join('').replace(/^CONNECT .*\r\n/, '');

  it('sends on what may be asked, word for word', async () => {
    await talk('events', ports.events, [hello, 'SUB _INBOX.abcdefgh12.* 1\r\n', 'PUB $JS.API.STREAM.INFO.ORDERS _INBOX.abcdefgh12.1 14\r\n{"offset": 10}\r\n']);
    expect(said()).toBe('SUB _INBOX.abcdefgh12.* 1\r\nPUB $JS.API.STREAM.INFO.ORDERS _INBOX.abcdefgh12.1 14\r\n{"offset": 10}\r\n');
  });

  it('lets no second command hide in a line or behind a message', async () => {
    for (const trick of [
      'PUB $JS.API.INFO 8\nabcd 4\r\nPUB x\r\n',
      'PUB $JS.API.INFO\rPUB orders.created 2\r\nhi\r\n',
      'SUB _INBOX.abcdefgh12.*\n 1\r\n',
      'UNSUB 1\nPUB orders.created 2\r\nhi\r\n',
      'PUB $JS.API.INFO 2\r\nhi!!PUB orders.created 2\r\nhi\r\n',
      'PUB $JS.API.INFO _INBOX.abcdefgh12 7 2\r\nhi\r\n',
      'HPUB $JS.API.INFO 9 2\r\nhi\r\n',
      'PUB $JS.API.INFO -2\r\nhi\r\n',
      'PUB $JS.API.INFO 0x2\r\nhi\r\n',
    ]) {
      got.length = 0;
      await talk('events', ports.events, [hello, trick]);
      expect(said(), trick).not.toMatch(/orders\.created|abcd|^PUB|^SUB|^UNSUB/m);
    }
    expect((await lines()).filter((entry) => entry.refused)).toHaveLength(9);
  });

  it('refuses to publish, to listen and to answer for a consumer', async () => {
    const answer = await talk('events', ports.events, [hello, 'PUB orders.created 2\r\nhi\r\n', 'SUB orders.> 1\r\n', 'PUB $JS.ACK.ORDERS.billing.1.2.3.4.5 4\r\n+ACK\r\n']);
    expect(answer.match(/-ERR 'Permissions Violation/g)).toHaveLength(3);
    expect(said()).toBe('');
  });

  it('writes the request for a copy anew, so the copy can go only to who asked', async () => {
    const ask = (body: string) => `PUB $JS.API.STREAM.SNAPSHOT.ORDERS _INBOX.abcdefgh12.1 ${body.length}\r\n${body}\r\n`;
    await talk('events', ports.events, [hello, ask('{"deliver_subject":"_INBOX.abcdefgh12.2","DELIVER_SUBJECT":"orders.created","chunk_size":1024}')], { purpose: 'export' });
    expect(said()).toMatch(/^PUB \$JS\.API\.STREAM\.SNAPSHOT\.ORDERS _INBOX\.abcdefgh12\.1 \d+\r\n\{"deliver_subject":"_INBOX\.abcdefgh12\.2","no_consumers":false,"chunk_size":1024,"jsck":false\}\r\n$/);
    got.length = 0;
    await talk('events', ports.events, [hello, ask('{"deliver_subject":"orders.created"}'), ask('nothing')], { purpose: 'export' });
    expect(said()).toBe('');
  });
});

describe('the door to Redis', () => {
  it('writes down every key that was asked for', async () => {
    const keys = ['EXISTS', 'one', 'two', 'three', 'four', 'five'];
    await talk('cache', ports.cache, `*${keys.length}\r\n${keys.map((key) => `$${key.length}\r\n${key}\r\n`).join('')}`);
    expect((await lines()).map((entry) => entry.asked)).toEqual([['EXISTS one two three four five']]);
    expect(got.join('')).toContain('five');
  });

  it('passes on commands only in the form it has checked', async () => {
    const key = 'a\r\n*1\r\n$8\r\nFLUSHALL';
    const asked = `*2\r\n$3\r\nGET\r\n$${key.length}\r\n${key}\r\n`;
    await talk('cache', ports.cache, asked);
    expect(got.join('')).toBe(asked);
    got.length = 0;
    expect(await talk('cache', ports.cache, '*1\r\n$8\r\nFLUSHALL\r\n')).toMatch(/NOPERM/);
    expect(await talk('cache', ports.cache, 'REPLCONF rdb-only 1 ip-address 10.0.0.1\r\n', { purpose: 'export' })).toMatch(/NOPERM/);
    expect(got).toEqual([]);
  });
});

describe('what the product keeps on the server', () => {
  it('is not read, not copied and said to be so, while the state is still seen', async () => {
    const command = (...words: string[]) => `*${words.length}\r\n${words.map((word) => `$${word.length}\r\n${word}\r\n`).join('')}`;
    const written = readFileSync(place('profile.json'), 'utf8');
    writeFileSync(place('profile.json'), written.replace('"name":"cache"', '"name":"cache","data":false'));
    await site.load();
    try {
      expect((await site.state()).services.filter((item) => item.kept).map((item) => item.name)).toEqual(['cache']);
      expect(await talk('cache', ports.cache, command('GET', 'order:1'))).toMatch(/NOPERM/);
      expect(await talk('cache', ports.cache, command('INFO'))).toBe('+OK\r\n');
      await talk('cache', ports.cache, command('INFO'), { purpose: 'export' });
      expect(got.join('')).toBe(command('INFO'));
      expect((await lines()).flatMap((entry) => entry.refused ?? [])).toEqual(['refused', 'The product keeps the contents of cache on this server.']);
    } finally {
      writeFileSync(place('profile.json'), written);
      await site.load();
    }
  });
});

describe('what the customer hides', () => {
  it('is hidden everywhere, whichever of its names was used', async () => {
    const seen = async () => ({
      state: (await site.state()).services.map((item) => item.name),
      docker: (JSON.parse((await get('docker', '/containers/json?all=true')).body) as { Labels: Record<string, string> }[]).map((item) => item.Labels['com.docker.compose.service']),
      machine: (await site.machine.read()).containers.map((item) => item.service),
      logs: (await get('docker', '/containers/suite-orders-db-1/json')).status,
    });
    expect(await seen()).toEqual({ state: ['events', 'cache', 'main-database', 'web'], docker: ['events', 'cache', 'orders-db', 'web'], machine: ['events', 'cache', 'orders-db', 'web'], logs: 200 });
    for (const name of ['main-database', 'orders-db']) {
      allow({ hidden: [name] });
      await site.load();
      site.places.at = 0;
      expect(await seen(), name).toEqual({ state: ['events', 'cache', 'web'], docker: ['events', 'cache', 'web'], machine: ['events', 'cache', 'web'], logs: 404 });
    }
  });

  it('never tells what else runs on the server', async () => {
    const list = await get('docker', '/containers/json?all=true');
    expect(list.body).not.toMatch(/payroll/);
    expect(JSON.stringify([await site.state(), await site.machine.read()])).not.toMatch(/payroll/);
    for (const way of ['json', 'logs', 'stats', 'top']) for (const name of ['payroll-db-1', foreign.Id]) expect((await get('docker', `/containers/${name}/${way}`)).status).toBe(404);
  });

  it('answers the filters itself and refuses those it does not know', async () => {
    const names = async (filters: object, all = true) => {
      const { status, body } = await get('docker', `/containers/json?all=${all}&filters=${encodeURIComponent(JSON.stringify(filters))}`);
      return status === 200 ? (JSON.parse(body) as { Names: string[] }[]).map((item) => item.Names[0]) : status;
    };
    expect(await names({ label: ['com.docker.compose.service=cache', 'com.docker.compose.project=suite'] })).toEqual(['/suite-cache-1']);
    expect(await names({ label: ['com.docker.compose.service=db', 'com.docker.compose.project=payroll'] })).toEqual([]);
    expect(await names({ name: ['^/suite-web-1$'] }, false)).toEqual(['/suite-web-1']);
    expect(await names({ status: ['exited'] })).toEqual([]);
    expect(await names({ volume: ['data'] })).toBe(403);
  });

  it('asks Docker once for all who ask at the same time', async () => {
    site.places.at = 0;
    asked.length = 0;
    const lists = await Promise.all(Array.from({ length: 8 }, () => site.places.containers()));
    expect(new Set(lists.map((list) => list.map((item) => item.service).join())).size).toBe(1);
    expect(asked).toEqual(['/containers/json?all=true']);
    await site.places.containers();
    await site.places.containers(true);
    expect(asked.length).toBe(2);
  });

  it('includes what runs here at all as long as reading the state is not allowed', async () => {
    allow({ allow: [] });
    await site.load();
    expect(await site.state()).toMatchObject({ allow: [], services: [] });
  });

  it('never shows a password, a command line or a label of the product', async () => {
    const list = await get('docker', '/containers/json?all=true');
    const one = await get('docker', '/containers/suite-web-1/json');
    expect(list.status + one.status).toBe(400);
    expect(list.body + one.body).not.toMatch(/geheim/);
  });
});

describe('an address that cannot be read', () => {
  it('is refused without stopping the agent', async () => {
    expect((await get('docker', '//')).status).toBe(403);
    expect((await get('agent', 'http://[')).status).toBeGreaterThanOrEqual(400);
    expect((await get('docker', '/containers/json')).status).toBe(200);
  });
});

describe('the log', () => {
  const command = (word: string) => `*2\r\n$3\r\nGET\r\n$${word.length}\r\n${word}\r\n`;
  const words = Array.from({ length: 95 }, (_, index) => `key-${index}`);

  it('holds every question of a long conversation', async () => {
    await talk('cache', ports.cache, words.map(command).join(''));
    const told = await lines();
    expect(told.flatMap((entry) => entry.asked)).toEqual(words.map((word) => `GET ${word}`));
    expect(told.map((entry) => Boolean(entry.continued))).toEqual([false, true, true]);
    expect(told.every((entry) => entry.by === 'Wizard')).toBe(true);
  });

  it('says once a day what automatic readings ask for, and how many there were', async () => {
    const by = { by: { kind: 'automatic' } };
    await talk('cache', ports.cache, words.map(command).join(''), by);
    await talk('cache', ports.cache, [command('key-1'), command('new')].join(''), by);
    const told = await lines();
    expect(told.filter((entry) => entry.daily).flatMap((entry) => entry.asked)).toEqual([...words, 'new'].map((word) => `GET ${word}`));
    expect(told.filter((entry) => entry.count).map((entry) => entry.count)).toEqual([2]);
  });

  it('cannot be filled up to push out what was written before', async () => {
    const limit = 20 * 1024 * 1024;
    writeFileSync(place('out/access.log.1'), Buffer.alloc(limit + 1, 'x'));
    await site.diary.begin();
    expect(await talk('cache', ports.cache, command('one'))).toBe('');
    expect(got).toEqual([]);
    expect(await lines()).toEqual([]);
    expect((await site.state()).problem).toMatch(/log is full/);
    expect(site.diary.full(Date.now() + 86_400_000)).toBe(false);
    const yesterday = new Date(Date.now() - 86_400_000);
    utimesSync(place('out/access.log.1'), yesterday, yesterday);
    await site.diary.begin();
    expect(await talk('cache', ports.cache, command('one'))).toMatch(/OK/);
    rmSync(place('out/access.log.1'));
  });

  it('leaves out the receipts of a copy, which are many and say nothing', async () => {
    await talk('events', ports.events, ['CONNECT {}\r\n', 'PUB $JS.SNAPSHOT.ACK.ORDERS.abc 0\r\n\r\n'.repeat(3), 'PUB $JS.API.INFO 0\r\n\r\n'], { purpose: 'export' });
    expect(got.join('').match(/SNAPSHOT\.ACK/g)).toHaveLength(3);
    expect((await lines()).flatMap((entry) => entry.asked)).toEqual(['$JS.API.INFO']);
  });

  it('says how much of a long question is left out', async () => {
    await talk('cache', ports.cache, command('x'.repeat(9_000)));
    const [{ asked = [] }] = await lines();
    expect(asked[0]).toMatch(/^GET x{7996}… \(\+1004\)$/);
  });
});
