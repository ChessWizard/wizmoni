import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { connect, createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readState } from '@/core/remote/model';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

interface Service {
  name: string;
  type: string;
  project: string;
  state: string;
  unit?: boolean;
  ports: { port: number; guard: string }[];
}

interface Site {
  load(): Promise<boolean>;
  state(): Promise<{ services: Service[]; problem: string | null }>;
  open(channel: object, request: object): Promise<void>;
  diary: { flush(): Promise<void>; read(limit: number): Promise<{ service: string; asked: string[] }[]> };
  machine: { read(): Promise<{ containers: { service: string; restart: string; exitCode: number | null; memory: number | null }[] }> };
  places: {
    at: number;
    inspected: Map<string, unknown>;
    writing?: Promise<void>;
    services(): Promise<(Service & { containers: { name: string; status: string }[] })[]>;
    address(service: object): Promise<string>;
    login(service: object): Promise<Record<string, string>>;
  };
}

const { Agent, changePolicy, envLines, journalFrames, unitBlocks, unitState, unitWords } = agent as unknown as {
  Agent: new (options: object) => Site;
  changePolicy(policy: object, verb: string, values: string[]): { members: string[] };
  envLines(text: string): string[];
  journalFrames(line: string, since?: number, until?: number): Buffer | null;
  unitBlocks(text: string): Record<string, string>[];
  unitState(held: Record<string, string>): { state: string; code: number; starting?: boolean };
  unitWords(text: string): string[];
};

const folders: string[] = [];
const servers: Server[] = [];
const inbound = createTcp({ pauseOnConnect: true, allowHalfOpen: true });

function folderOf(): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'wizmoni-places-'));
  folders.push(folder);
  mkdirSync(path.join(folder, 'out'));
  return folder;
}

interface Row {
  id: string;
  name: string;
  image?: string;
  state?: string;
  status?: string;
  labels?: Record<string, string>;
}

const compose = (project: string, service: string): Record<string, string> => ({ 'com.docker.compose.project': project, 'com.docker.compose.service': service });
const swarm = (stack: string, service: string) => ({ 'com.docker.stack.namespace': stack, 'com.docker.swarm.service.name': `${stack}_${service}` });

async function engineOf(folder: string, rows: () => Row[]) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part: Buffer) => (body += part.toString()));
    request.on('end', () => {
      const at = decodeURIComponent(request.url ?? '');
      calls.push({ method: request.method ?? '', path: at, body: body ? JSON.parse(body) : null });
      const json = (value: unknown, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      const row = rows().find((item) => at.startsWith(`/containers/${item.id}/`));
      if (at === '/containers/json?all=true') return void json(rows().map((item) => ({ Id: item.id, Names: [`/${item.name}`], Image: item.image ?? 'web:1', State: item.state ?? 'running', Status: item.status ?? 'Up', Command: 'serve', Labels: item.labels ?? {} })));
      if (row && at.endsWith('/json')) return void json({ Id: row.id, Config: { Env: [] }, HostConfig: {}, NetworkSettings: { Networks: { net: { IPAddress: '10.0.1.7' } } } });
      if (at === '/networks/docker_gwbridge') return void json({ Containers: { s1: { IPv4Address: '172.18.0.9/16' } } });
      if (at === '/services/shop_api' && request.method === 'GET') return void json({ ID: 'svc1', Version: { Index: 41 }, Spec: { Name: 'shop_api', TaskTemplate: { ForceUpdate: 2, ContainerSpec: { Image: 'api:1' } } } });
      if (at.startsWith('/services/svc1/update')) return void json({});
      return void json({ message: 'no' }, 404);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(path.join(folder, 'docker.sock'), resolve));
  return calls;
}

function siteOf(folder: string, members: string[], options: object = {}): Site {
  allow(folder, members);
  return new Agent({ folder, out: path.join(folder, 'out'), socketPath: path.join(folder, 'docker.sock'), ...options });
}

function allow(folder: string, members: string[], change: object = {}) {
  writeFileSync(path.join(folder, 'policy.json'), JSON.stringify({ version: 1, allow: ['observe', 'logs', 'operate'], hidden: [], members, until: null, console: new Date(Date.now() + 60_000).toISOString(), paused: false, ...change }));
}

async function names(site: Site): Promise<string[]> {
  site.places.at = 0;
  await site.load();
  return (await site.places.services()).map((item) => item.name);
}

async function talk(site: Site, service: string, method: string, address: string, body = ''): Promise<{ status: number; body: string }> {
  const arrived = new Promise<ReturnType<typeof connect>>((resolve) => inbound.once('connection', resolve));
  const client = connect((inbound.address() as AddressInfo).port, '127.0.0.1');
  const channel = await arrived;
  Object.defineProperty(channel, 'sent', { get: () => channel.bytesWritten });
  Object.assign(channel, { accept: () => channel.resume() });
  channel.on('error', () => undefined);
  const parts: Buffer[] = [];
  client.on('data', (part: Buffer) => parts.push(part)).on('error', () => undefined);
  const closed = new Promise<void>((resolve) => client.once('close', resolve));
  void site.open(channel, { service, port: 80, by: { kind: 'person', name: 'Wizard' }, purpose: 'read' });
  client.write(`${method} ${address} HTTP/1.1\r\nhost: x\r\nconnection: close\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  await closed;
  const [head = '', ...rest] = Buffer.concat(parts).toString('latin1').split('\r\n\r\n');
  return { status: Number(head.split(' ')[1]), body: rest.join('\r\n\r\n') };
}

beforeAll(async () => {
  await new Promise<void>((resolve) => inbound.listen(0, '127.0.0.1', resolve));
});

afterAll(() => {
  inbound.close();
  for (const server of servers) server.close();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

describe('what belongs to the product', () => {
  it('is found in Compose projects, in stacks and among plain containers', async () => {
    const folder = folderOf();
    await engineOf(folder, () => [
      { id: 'c1', name: 'shop-web-1', labels: compose('shop', 'web') },
      { id: 'c2', name: 'shop-seed-run-1', labels: { ...compose('shop', 'seed'), 'com.docker.compose.oneoff': 'True' } },
      { id: 's1', name: 'events_nats.1.abc', image: 'nats:2', labels: swarm('events', 'nats') },
      { id: 'p1', name: 'orders-api', image: 'orders:1' },
      { id: 'p2', name: 'orders-cache', image: 'redis:7' },
      { id: 'p3', name: 'payroll', image: 'postgres:17' },
      { id: 'a1', name: 'onprem-shop-1a2b3c-access', labels: { 'access.spec': 'x' } },
    ]);
    const site = siteOf(folder, ['project:shop', 'stack:events', 'container:orders-*', 'nonsense', 'container:']);
    await site.load();
    expect((await site.state()).services.map(({ name, type, project, state }) => [name, type, project, state])).toEqual([
      ['web', 'app', 'shop', 'running'],
      ['nats', 'nats', 'events', 'running'],
      ['orders-api', 'app', '', 'running'],
      ['orders-cache', 'redis', '', 'running'],
    ]);
  });

  it('keeps the name of a service for good, so two never change places', async () => {
    const folder = folderOf();
    const shop = { id: 'c1', name: 'shop-db-1', image: 'postgres:17', labels: compose('shop', 'db') };
    const stock = { id: 'c2', name: 'stock-db-1', image: 'postgres:17', labels: compose('stock', 'db') };
    const plain = { id: 'c3', name: 'db', image: 'postgres:17' };
    let rows: Row[] = [shop, stock, plain, { id: 'c4', name: 'shop-agent-1', labels: compose('shop', 'agent') }];
    await engineOf(folder, () => rows);
    const members = ['project:shop', 'project:stock', 'container:db'];
    const site = siteOf(folder, members);
    expect(await names(site)).toEqual(['db', 'shop-agent', 'stock-db', 'container-db']);
    rows = [stock, plain];
    expect(await names(site)).toEqual(['stock-db', 'container-db']);
    await site.places.writing;
    const later = siteOf(folder, members);
    expect(await names(later)).toEqual(['stock-db', 'container-db']);
    allow(folder, members.slice(1));
    expect(await names(later)).toEqual(['stock-db', 'container-db']);
    await later.places.writing;
    expect(Object.keys(JSON.parse(readFileSync(path.join(folder, 'out/names.json'), 'utf8')) as object)).toEqual(['stock-db', 'container-db']);
  });

  it('keeps the order in which the parts were added', () => {
    const first = changePolicy({}, 'members', ['project:shop', 'container:db']);
    expect(changePolicy(first, 'members', ['project:alpha', 'project:shop', 'container:db']).members).toEqual(['project:shop', 'container:db', 'project:alpha']);
    expect(changePolicy(first, 'members', ['container:db']).members).toEqual(['container:db']);
  });
});

describe('a service with several copies', () => {
  it('says how many of them run, and how a stopped one ended', async () => {
    const folder = folderOf();
    await engineOf(folder, () => [
      { id: 'w1', name: 'shop-worker-1', labels: compose('shop', 'worker') },
      { id: 'w2', name: 'shop-worker-2', state: 'restarting', status: 'Restarting (137) 12 seconds ago', labels: compose('shop', 'worker') },
      { id: 'm1', name: 'shop-migrate-1', state: 'exited', status: 'Exited (0) 2 days ago', labels: compose('shop', 'migrate') },
      { id: 'm2', name: 'shop-mailer-1', state: 'exited', status: 'Exited (1) 3 hours ago', labels: compose('shop', 'mailer') },
    ]);
    const site = siteOf(folder, ['project:shop']);
    await site.load();
    const told = readState(JSON.parse(JSON.stringify(await site.state()))).services.map(({ name, state, up, total, code }) => ({ name, state, up, total, code }));
    expect(told).toEqual([
      { name: 'worker', state: 'running', up: 1, total: 2, code: undefined },
      { name: 'migrate', state: 'exited', up: 0, total: 1, code: 0 },
      { name: 'mailer', state: 'exited', up: 0, total: 1, code: 1 },
    ]);
  });
});

describe('a service of a Swarm', () => {
  it('is reached over the bridge of its server, without its finished tasks', async () => {
    const folder = folderOf();
    await engineOf(folder, () => [
      { id: 's1', name: 'shop_api.1.new', labels: swarm('shop', 'api') },
      { id: 's2', name: 'shop_api.1.old', state: 'exited', labels: swarm('shop', 'api') },
      { id: 's3', name: 'shop_job.1.x', state: 'exited', labels: swarm('shop', 'job') },
    ]);
    const site = siteOf(folder, ['stack:shop']);
    await site.load();
    const [api, job] = await site.places.services();
    expect(api.containers.map((item) => item.name)).toEqual(['shop_api.1.new']);
    expect(job).toMatchObject({ name: 'job', state: 'exited' });
    expect(await site.places.address(api)).toBe('172.18.0.9');
  });

  it('is restarted by the Swarm, once for all its tasks, and never stopped from here', async () => {
    const folder = folderOf();
    const calls = await engineOf(folder, () => ['s1', 's4'].map((id) => ({ id, name: `shop_api.${id}`, labels: swarm('shop', 'api') })));
    const site = siteOf(folder, ['stack:shop']);
    await site.load();
    for (const id of ['s1', 's4']) expect((await talk(site, 'docker', 'POST', `/containers/shop_api.${id}/restart`)).status).toBe(200);
    expect(calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/services/svc1/update?version=41', body: { Name: 'shop_api', TaskTemplate: { ForceUpdate: 3, ContainerSpec: { Image: 'api:1' } } } }]);
    expect(await talk(site, 'docker', 'POST', '/containers/shop_api.s1/stop')).toMatchObject({ status: 403, body: expect.stringContaining('Swarm') });
  });
});

const SYSTEMCTL = (stub: string) => `#!/bin/sh
UNIT_STUB='${stub}'
case $1 in show) ;; *) echo "$*" >>"$UNIT_STUB/calls"; exit 0 ;; esac
while [ "$1" != -- ]; do shift; done
shift
for unit in "$@"; do
  case $unit in orders-\\*.service) for file in "$UNIT_STUB"/units/orders-*; do cat "$file"; echo; done ;; *) if [ -f "$UNIT_STUB/units/$unit" ]; then cat "$UNIT_STUB/units/$unit"; else printf 'Id=%s\\nLoadState=not-found\\nActiveState=inactive\\nSubState=dead\\n' "$unit"; fi; echo ;; esac
done
`;

const JOURNALCTL = (stub: string) => `#!/bin/sh
UNIT_STUB='${stub}'
echo "$*" >>"$UNIT_STUB/journal"
printf '%s\\n' '{"__REALTIME_TIMESTAMP":"1700000000123456","MESSAGE":"ready","PRIORITY":"6"}' '{"__REALTIME_TIMESTAMP":"1700000001000000","MESSAGE":[102,195,188,114],"PRIORITY":"3"}' '{"__REALTIME_TIMESTAMP":"1700000009000000","MESSAGE":"later","PRIORITY":"6"}'
`;

describe.skipIf(process.platform === 'win32')('a service of the system itself', () => {
  const stub = mkdtempSync(path.join(tmpdir(), 'wizmoni-units-'));
  folders.push(stub);
  const unit = (id: string, fields: Record<string, string>) => writeFileSync(path.join(stub, 'units', id), [`Id=${id}`, 'LoadState=loaded', 'Type=simple', 'UnitFileState=enabled', 'Restart=always', 'NRestarts=2', ...Object.entries(fields).map(([key, value]) => `${key}=${value}`), ''].join('\n'));

  beforeAll(() => {
    mkdirSync(path.join(stub, 'units'));
    writeFileSync(path.join(stub, 'systemctl'), SYSTEMCTL(stub), { mode: 0o755 });
    writeFileSync(path.join(stub, 'journalctl'), JOURNALCTL(stub), { mode: 0o755 });
    vi.stubEnv('PATH', `${stub}:${process.env.PATH}`);
    writeFileSync(path.join(stub, 'orders.env'), '# settings\nDB_PASSWORD="pa ss"\nexport MODE=live\n');
    unit('orders-api.service', { ActiveState: 'active', SubState: 'running', MainPID: '12', ActiveEnterTimestampMonotonic: '1000', Environment: 'PORT=8080 "NOTE=two words"', EnvironmentFiles: `${path.join(stub, 'orders.env')} (ignore_errors=yes)`, ExecStart: '{ path=/opt/orders/api ; argv[]=/opt/orders/api --secret geheim ; ignore_errors=no ; start_time=[n/a] }' });
    unit('orders-worker.service', { ActiveState: 'failed', SubState: 'failed', ExecMainStatus: '3' });
    unit('postgresql@16-main.service', { ActiveState: 'active', SubState: 'running', MemoryCurrent: '1048576', MemoryMax: 'infinity', CPUUsageNSec: '[not set]' });
  });

  afterAll(() => vi.unstubAllEnvs());

  const near = async () => {
    const folder = folderOf();
    const site = siteOf(folder, ['unit:postgresql@16-main', 'unit:orders-*', 'unit:gone'], { socketPath: '', near: true });
    writeFileSync(path.join(folder, 'profile.json'), JSON.stringify({ services: [{ name: 'main-db', type: 'postgres', container: 'postgresql-16-main', from: 'orders-api', user: 'reader', password: '${DB_PASSWORD}' }] }));
    await site.load();
    return site;
  };

  it('is told like a container, with the address of the server', async () => {
    const site = await near();
    expect((await site.state()).services.map(({ name, type, state, unit }) => [name, type, state, unit])).toEqual([
      ['main-db', 'postgres', 'running', true],
      ['orders-api', 'app', 'running', true],
      ['orders-worker', 'app', 'dead', true],
    ]);
    const [database, api] = await site.places.services();
    expect(await site.places.address(database)).toBe('127.0.0.1');
    expect(await site.places.login(database)).toMatchObject({ user: 'reader', password: 'pa ss' });
    expect(api.containers[0].status).toMatch(/^Up \d+ (seconds|minutes|hours|days)$/);
    expect((await site.machine.read()).containers.map(({ service, restart, exitCode }) => [service, restart, exitCode])).toEqual([
      ['postgresql-16-main', 'always', null],
      ['orders-api', 'always', null],
      ['orders-worker', 'always', 3],
    ]);
  });

  it('shows neither its settings nor its command line', async () => {
    const site = await near();
    const { status, body } = await talk(site, 'docker', 'GET', '/containers/orders-api/json');
    expect(status).toBe(200);
    expect(body).not.toMatch(/geheim|8080|two words|pa ss|live/);
    expect(JSON.parse(body)).toMatchObject({ RestartCount: 2, State: { Running: true, Pid: 12 }, Config: { Env: ['PORT=••••••', 'NOTE=••••••', 'DB_PASSWORD=••••••', 'MODE=••••••'].map((line) => Buffer.from(line).toString('latin1')) } });
  });

  it('says nothing about the processor when the system does not count it', async () => {
    const site = await near();
    const { body } = await talk(site, 'docker', 'GET', '/containers/postgresql@16-main/stats');
    expect(JSON.parse(body)).toMatchObject({ cpu_stats: {}, precpu_stats: {}, memory_stats: { usage: 1048576 } });
  });

  it('gives its log the way Docker does, only for the time asked for', async () => {
    const site = await near();
    const { status, body } = await talk(site, 'docker', 'GET', '/containers/orders-api/logs?tail=50&since=1700000000.1&until=1700000002');
    expect(status).toBe(200);
    expect(readFileSync(path.join(stub, 'journal'), 'utf8')).toContain('-u orders-api.service --no-pager -o json --output-fields=MESSAGE,PRIORITY -n 50 --since=@1700000000 --until=@1700000002');
    const text = Buffer.from(body, 'latin1').toString('utf8');
    expect(text).toMatch(/2023-11-14T22:13:20\.123456000Z ready\n/);
    expect(text).toMatch(/2023-11-14T22:13:21\.000000000Z für\n/);
    expect(text).not.toMatch(/later/);
  });

  it('is restarted by the system, and has no console', async () => {
    const site = await near();
    expect((await talk(site, 'docker', 'POST', '/containers/orders-api/restart')).status).toBe(200);
    expect(readFileSync(path.join(stub, 'calls'), 'utf8')).toBe('restart -- orders-api.service\n');
    expect(await talk(site, 'agent', 'POST', '/console', JSON.stringify({ container: 'orders-api', command: 'id' }))).toMatchObject({ status: 403, body: expect.stringContaining('only inside containers') });
    expect(await talk(site, 'docker', 'GET', '/version')).toMatchObject({ status: 403 });
    await talk(site, 'docker', 'GET', '/containers/json');
    await site.diary.flush();
    const told = await site.diary.read(50);
    expect(new Set(told.map(({ service }) => service))).toEqual(new Set(['systemd', 'agent']));
    expect(told.flatMap(({ asked }) => asked)).toEqual(expect.arrayContaining(['restart orders-api', 'list of services']));
  });

  it('is not looked for when the access runs inside a container', async () => {
    const folder = folderOf();
    await engineOf(folder, () => []);
    const site = siteOf(folder, ['unit:orders-*']);
    await site.load();
    expect((await site.state()).services).toEqual([]);
    expect(existsSync(path.join(folder, 'out/names.json'))).toBe(false);
  });
});

describe('what systemd says', () => {
  it('is read field by field', () => {
    expect(unitBlocks('Id=a.service\nEnvironmentFiles=/a (ignore_errors=no)\nEnvironmentFiles=/b (ignore_errors=yes)\nX=1=2\n\nId=b.service\n\n\nActiveState=x\n')).toEqual([
      { Id: 'a.service', EnvironmentFiles: '/a (ignore_errors=no)\n/b (ignore_errors=yes)', X: '1=2' },
      { Id: 'b.service' },
    ]);
    expect(unitWords(`A=1 "B=two words" C="x \\"y\\"" 'D=q r' E=`)).toEqual(['A=1', 'B=two words', 'C=x "y"', 'D=q r', 'E=']);
    expect(envLines('A=1\n#B=2\n;C=3\nD="a \\"b\\""\nE=\'x y\'\n F = 4 \nG=one\\\ntwo\nbroken')).toEqual(['A=1', 'D=a "b"', 'E=x y', 'F=4', 'G=onetwo']);
  });

  it.each([
    [{ ActiveState: 'active', SubState: 'running' }, 'running', 0],
    [{ ActiveState: 'activating', SubState: 'start' }, 'running', 0],
    [{ ActiveState: 'activating', SubState: 'auto-restart', ExecMainStatus: '1' }, 'restarting', 1],
    [{ ActiveState: 'failed', SubState: 'failed', ExecMainStatus: '0' }, 'dead', 1],
    [{ ActiveState: 'active', SubState: 'exited', Type: 'oneshot' }, 'exited', 0],
    [{ ActiveState: 'inactive', SubState: 'dead', UnitFileState: 'enabled' }, 'exited', 143],
    [{ ActiveState: 'inactive', SubState: 'dead', UnitFileState: 'disabled' }, 'exited', 0],
    [{ ActiveState: 'inactive', SubState: 'dead', UnitFileState: 'enabled', Type: 'oneshot' }, 'exited', 0],
  ])('%o is %s with code %i', (held, state, code) => {
    expect(unitState(held as unknown as Record<string, string>)).toMatchObject({ state, code });
  });

  it('becomes one line of the log for every line of a message', () => {
    const frame = journalFrames(JSON.stringify({ __REALTIME_TIMESTAMP: '1700000000000007', MESSAGE: 'a\nb', PRIORITY: '4' })) as Buffer;
    expect([frame[0], frame.readUInt32BE(4)]).toEqual([2, frame.length - 8]);
    expect(frame.subarray(8).toString()).toBe('2023-11-14T22:13:20.000007000Z a\n2023-11-14T22:13:20.000007000Z b\n');
    expect(journalFrames('not json')).toBeNull();
    expect(journalFrames(JSON.stringify({ MESSAGE: 'no time' }))).toBeNull();
  });
});
