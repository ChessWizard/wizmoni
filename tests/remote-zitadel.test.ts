import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer as createHttp } from 'node:http';
import type { AddressInfo, Server, Socket } from 'node:net';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

interface Site {
  open(channel: Socket, request: object): Promise<void>;
  load(): Promise<boolean>;
  state(): Promise<{ services: { name: string; type: string; address: string; image: string; exposes: number[]; ports: { port: number; guard: string }[] }[] }>;
  places: { at: number };
  diary: { flush(): Promise<void>; read(limit: number): Promise<{ service: string; asked?: string[]; refused?: string }[]> };
}

const folder = mkdtempSync(path.join(tmpdir(), 'wizmoni-zitadel-'));
const place = (...names: string[]) => path.join(folder, ...names);
const servers: Server[] = [];
const got: { method: string; path: string; headers: IncomingHttpHeaders; body: string }[] = [];
const inbound = createServer({ pauseOnConnect: true, allowHalfOpen: true });
const containers = [
  { Id: 'a'.repeat(64), service: 'auth', image: 'ghcr.io/zitadel/zitadel:v4.15.3', ports: [8080] },
  { Id: 'b'.repeat(64), service: 'proxy', image: 'nginx:1.29', ports: [80, 443] },
];
const environment = ['ZITADEL_MASTERKEY=geheim', 'ZITADEL_EXTERNALDOMAIN=auth.example.com', 'ZITADEL_EXTERNALPORT=443', 'ZITADEL_EXTERNALSECURE=true'];
let site: Site;
let port = 0;

const portOf = (server: Server) => (server.address() as AddressInfo).port;

async function listening(server: Server, at: string | number): Promise<Server> {
  servers.push(server);
  await new Promise<void>((resolve) => (typeof at === 'string' ? server.listen(at, resolve) : server.listen(at, '127.0.0.1', resolve)));
  return server;
}

async function allow(...grants: string[]) {
  writeFileSync(place('policy.json'), JSON.stringify({ version: 1, allow: grants, hidden: [], members: ['project:suite'], until: null, console: null, paused: false }));
  await site.load();
}

async function ask(method: string, address: string, { body = '', headers = {}, purpose = 'read' }: { body?: string; headers?: Record<string, string>; purpose?: string } = {}) {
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
  client.on('error', () => undefined);
  let answer = '';
  client.setEncoding('utf8').on('data', (part: string) => (answer += part));
  const closed = new Promise<void>((resolve) => channel.once('close', resolve));
  void site.open(channel, { service: 'auth', port, by: { kind: 'person', name: 'Wizard' }, purpose });
  await Promise.race([ready, closed]);
  const lines = Object.entries({ host: 'x', connection: 'close', ...(body ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) } : {}), ...headers }).map(([name, value]) => `${name}: ${value}`);
  const answered = new Promise<void>((resolve) => client.once('end', resolve).once('close', () => resolve()));
  client.write(`${method} ${address} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n${body}`);
  await Promise.race([answered, new Promise((resolve) => setTimeout(resolve, 1_500))]);
  client.destroy();
  channel.destroy();
  await closed;
  return { status: Number(answer.split(' ')[1]), body: answer.split('\r\n\r\n').slice(1).join('\r\n\r\n') };
}

const diary = async () => {
  await site.diary.flush();
  return site.diary.read(200);
};

beforeAll(async () => {
  mkdirSync(place('out'));
  await listening(inbound, 0);
  const zitadel = await listening(
    createHttp((request, response) => {
      let body = '';
      request.setEncoding('utf8').on('data', (part: string) => (body += part));
      request.on('end', () => {
        got.push({ method: request.method ?? '', path: request.url ?? '', headers: request.headers, body });
        response.setHeader('content-type', 'application/json');
        response.end('{"ok":true}');
      });
    }),
    0,
  );
  port = portOf(zitadel);
  await listening(
    createHttp((request, response) => {
      const id = /^\/containers\/([ab]{64})\/json$/.exec(request.url ?? '')?.[1];
      const labels = (service: string) => ({ 'com.docker.compose.project': 'suite', 'com.docker.compose.service': service });
      response.setHeader('content-type', 'application/json');
      if (request.url?.startsWith('/containers/json'))
        response.end(
          JSON.stringify(containers.map((item) => ({ Id: item.Id, Names: [`/suite-${item.service}-1`], Image: item.image, State: 'running', Status: 'Up', Command: 'start', Ports: item.ports.flatMap((PrivatePort) => [{ PrivatePort, Type: 'tcp' }, { PrivatePort, PublicPort: PrivatePort, Type: 'tcp' }, { PrivatePort: 53, Type: 'udp' }]), Labels: labels(item.service) }))),
        );
      else if (id) response.end(JSON.stringify({ Id: id, Config: { Env: environment, Cmd: ['start'], Labels: labels('auth') }, HostConfig: {}, NetworkSettings: { Networks: { suite: { IPAddress: '127.0.0.1' } } }, State: { Running: true } }));
      else response.writeHead(404).end('{"message":"no"}');
    }),
    place('docker.sock'),
  );
  writeFileSync(place('profile.json'), JSON.stringify({ services: [{ name: 'auth', type: 'zitadel', port }] }));
  writeFileSync(place('policy.json'), JSON.stringify({ version: 1, allow: ['observe'], hidden: [], members: ['project:suite'], until: null, console: null, paused: false }));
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
  rmSync(place('out/access.log'), { force: true });
  await allow('observe', 'data', 'export');
});

describe('what the server says about its services', () => {
  it('names the kind, the public address and the ports without any setting', async () => {
    const { services } = await site.state();
    expect(services).toMatchObject([
      { name: 'auth', type: 'zitadel', address: 'https://auth.example.com', image: 'ghcr.io/zitadel/zitadel:v4.15.3', exposes: [8080], ports: [{ port, guard: 'zitadel' }] },
      { name: 'proxy', type: 'app', address: '', image: 'nginx:1.29', exposes: [80, 443] },
    ]);
    expect(JSON.stringify(services)).not.toMatch(/geheim|MASTERKEY/);
  });
});

describe('the door to ZITADEL', () => {
  it('passes on the state with the public name of the instance', async () => {
    for (const page of ['/debug/ready', '/debug/metrics', '/.well-known/openid-configuration', '/admin/v1/policies/password/complexity', '/v2/features/instance']) expect((await ask('GET', page)).status, page).toBe(200);
    expect(got.map((item) => item.path)).toEqual(['/debug/ready', '/debug/metrics', '/.well-known/openid-configuration', '/admin/v1/policies/password/complexity', '/v2/features/instance']);
    expect(got[0].headers).toMatchObject({ host: 'auth.example.com', 'x-zitadel-instance-host': 'auth.example.com' });
    await ask('GET', '/debug/ready', { headers: { 'x-zitadel-instance-host': 'login.example.org', authorization: 'Bearer pat', cookie: 'session=1', 'x-forwarded-for': '10.0.0.9' } });
    expect(got.at(-1)?.headers).toMatchObject({ host: 'login.example.org', authorization: 'Bearer pat' });
    expect(got.at(-1)?.headers).not.toHaveProperty('cookie');
    expect(got.at(-1)?.headers).not.toHaveProperty('x-forwarded-for');
  });

  it('reads people and events only where contents may be read', async () => {
    const search = '{"query":{"limit":5}}';
    expect((await ask('POST', '/admin/v1/events/_search', { body: search })).status).toBe(200);
    expect((await ask('GET', '/v2/users/123456789')).status).toBe(200);
    expect(got).toMatchObject([{ method: 'POST', path: '/admin/v1/events/_search', body: search }, { method: 'GET', path: '/v2/users/123456789' }]);
    await allow('observe');
    got.length = 0;
    expect((await ask('POST', '/admin/v1/events/_search', { body: search })).status).toBe(403);
    expect((await ask('GET', '/v2/users/123456789')).status).toBe(403);
    expect((await ask('GET', '/debug/healthz')).status).toBe(200);
    expect(got.map((item) => item.path)).toEqual(['/debug/healthz']);
    expect((await diary()).flatMap((entry) => entry.refused ?? [])).toContain('Reading the users and events of ZITADEL is not allowed on this server.');
  });

  it('changes nothing and lets no other address through', async () => {
    const refused: [string, string][] = [
      ['POST', '/v2/users/human'],
      ['DELETE', '/v2/users/123'],
      ['PUT', '/admin/v1/policies/password/complexity'],
      ['POST', '/admin/v1/users/_import'],
      ['POST', '/admin/v1/import'],
      ['GET', '/oauth/v2/authorize'],
      ['GET', '/debug/pprof/heap'],
      ['GET', '/v2/users/123/..%2f..%2fdebug'],
      ['POST', '/v2/users/123/password_reset'],
    ];
    for (const [method, address] of refused) expect((await ask(method, address, method === 'GET' ? {} : { body: '{}' })).status, `${method} ${address}`).toBe(403);
    expect(got).toEqual([]);
  });

  it('gives a copy only to a copy', async () => {
    expect((await ask('POST', '/admin/v1/export', { body: '{}' })).status).toBe(403);
    expect((await ask('POST', '/admin/v1/export', { body: '{}', purpose: 'export' })).status).toBe(200);
    expect(got.map((item) => item.path)).toEqual(['/admin/v1/export']);
  });
});
