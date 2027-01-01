import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { connect, createServer as createTcp } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MASKED } from '@/core/hosts/mask';
import { readTree } from '@/core/hosts/tar';
import { deriveMachine, machineInstances, machineReadingSchema } from '@/core/machines/derive';
import { CONFIG_DIRS, maskConfig, secretFile } from '@/core/proxies/config';
import { AGENT_VERSION, GRANTS } from '@/core/remote/model';
import { tarOf } from '@/services/onprem/tar';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

const tool = agent as unknown as {
  VERSION: string;
  GRANTS: string[];
  MASK?: string;
  Agent: new (options: object) => { load(): Promise<boolean>; open(channel: object, request: object): Promise<void>; machine: { read(): Promise<unknown> }; diary: { flush(): Promise<void>; read(limit: number): Promise<{ asked: string[]; refused?: string[] }[]> } };
  maskConfig(text: string): string;
  maskArchive(archive: Uint8Array): Buffer;
};

const folder = mkdtempSync(path.join(tmpdir(), 'wizmoni-config-'));
const inbound = createTcp({ pauseOnConnect: true, allowHalfOpen: true });
const servers: Server[] = [];
const asked: string[] = [];
const GB = 1024 ** 3;
const secretWord = ['pa', '55w0rd'].join('');
const keyText = `${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\nMIIhidden\n${['-----END', 'PRIVATE KEY-----'].join(' ')}\n`;
const conf = `events {}\nhttp {\n  server {\n    listen 443 ssl;\n    server_name shop.example.com;\n    location / { proxy_pass http://svc:${secretWord}@10.0.0.1:8080; proxy_set_header X-Api-Key k-123456; }\n  }\n}\n`;
const long = `nginx/conf.d/${'part-'.repeat(24)}end.conf`;

function longEntry(name: string, body: string): Buffer {
  const label = Buffer.from(`${name}\0`);
  const [first] = [tarOf([{ name: '././@LongLink', data: label }])];
  const head = Buffer.from(first.slice(0, 512));
  head.write('L', 156);
  head.write('        ', 148);
  head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  const fill = Buffer.alloc((512 - (label.length % 512)) % 512);
  return Buffer.concat([head, label, fill, Buffer.from(tarOf([{ name: name.slice(0, 99), data: Buffer.from(body) }])).subarray(0, -1024)]);
}

const files = [
  { name: 'nginx/nginx.conf', data: Buffer.from(conf) },
  { name: 'nginx/tls/shop.pem', data: Buffer.from(keyText) },
  { name: 'nginx/.htpasswd', data: Buffer.from('wizard:$apr1$H6uskkkW$IgXLP6ewTrSuBkTrqE8wj/\n') },
  { name: 'nginx/modules/ngx.so', data: Buffer.from([0, 1, 2, 3]) },
];
const archive = Buffer.concat([Buffer.from(tarOf(files)).subarray(0, -1024), longEntry(long, 'listen 80;\n'), Buffer.alloc(1024)]);

const web = {
  Id: 'a'.repeat(64),
  Names: ['/shop-web-1'],
  Image: 'nginx:1.29',
  State: 'running',
  Status: 'Up',
  Command: 'nginx',
  Ports: [
    { PrivatePort: 443, PublicPort: 8443, Type: 'tcp', IP: '0.0.0.0' },
    { PrivatePort: 443, PublicPort: 8443, Type: 'tcp', IP: '::' },
    { PrivatePort: 80, Type: 'tcp' },
  ],
  Labels: { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': 'web' },
};
const worker = { ...web, Id: 'b'.repeat(64), Names: ['/shop-worker-1'], Image: 'worker:3', State: 'exited', Status: 'Exited (137)', Ports: [], Labels: { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': 'worker' } };
const inspected: Record<string, object> = {
  [web.Id]: { Id: web.Id, RestartCount: 2, State: { Status: 'running', Running: true, StartedAt: '2026-12-30T08:00:00Z', ExitCode: 0, Health: { Status: 'healthy' } }, Config: { Env: [] }, HostConfig: { NanoCpus: 500_000_000, Memory: 256 * 1024 ** 2, RestartPolicy: { Name: 'always' } }, NetworkSettings: { Networks: {} } },
  [worker.Id]: { Id: worker.Id, RestartCount: 0, State: { Status: 'exited', Running: false, ExitCode: 137, OOMKilled: true, Error: 'killed' }, Config: { Env: [] }, HostConfig: { CpuQuota: 150_000, CpuPeriod: 100_000, Memory: 0, RestartPolicy: { Name: 'no' } }, NetworkSettings: { Networks: {} } },
};

let used = 0;

const site = new tool.Agent({ folder, out: path.join(folder, 'out'), socketPath: path.join(folder, 'docker.sock') });

function allow(grants: string[]) {
  writeFileSync(path.join(folder, 'policy.json'), JSON.stringify({ version: 1, allow: grants, hidden: [], members: ['project:shop'], until: null, console: null, paused: false }));
}

async function get(address: string): Promise<{ status: number; body: Buffer }> {
  const arrived = new Promise<ReturnType<typeof connect>>((resolve) => inbound.once('connection', resolve));
  const client = connect((inbound.address() as AddressInfo).port, '127.0.0.1');
  const channel = await arrived;
  Object.defineProperty(channel, 'sent', { get: () => channel.bytesWritten });
  Object.assign(channel, { accept: () => channel.resume() });
  channel.on('error', () => undefined);
  const parts: Buffer[] = [];
  client.on('data', (part: Buffer) => parts.push(part)).on('error', () => undefined);
  const closed = new Promise<void>((resolve) => client.once('close', resolve));
  void site.open(channel, { service: 'docker', port: 80, by: { kind: 'person', name: 'Wizard' }, purpose: 'read' });
  client.write(`GET ${address} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`);
  await closed;
  const whole = Buffer.concat(parts);
  const at = whole.indexOf('\r\n\r\n');
  return { status: Number(whole.toString('latin1', 9, 12)), body: whole.subarray(at + 4) };
}

beforeAll(async () => {
  mkdirSync(path.join(folder, 'out'));
  await new Promise<void>((resolve) => inbound.listen(0, '127.0.0.1', resolve));
  const engine = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://docker');
    asked.push(decodeURIComponent(request.url ?? ''));
    const json = (value: unknown, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (url.pathname === '/containers/json') return void json([web, worker]);
    const [, id, what] = /^\/containers\/([ab]{64})\/(\w+)$/.exec(url.pathname) ?? [];
    if (what === 'json') return void json(inspected[id]);
    if (what === 'stats') {
      used += 140_000_000;
      return void json({ cpu_stats: { cpu_usage: { total_usage: used }, system_cpu_usage: used * 10, online_cpus: 4 }, precpu_stats: {}, memory_stats: { usage: 100 * 1024 ** 2, limit: 8 * GB, stats: { inactive_file: 90 * 1024 ** 2, total_inactive_file: 20 * 1024 ** 2 } } });
    }
    if (what === 'archive' && url.searchParams.get('path') === '/etc/nginx') return void response.writeHead(200, { 'content-type': 'application/x-tar' }).end(archive);
    return void json({ message: 'Could not find the file' }, 404);
  });
  servers.push(engine);
  await new Promise<void>((resolve) => engine.listen(path.join(folder, 'docker.sock'), resolve));
});

beforeEach(async () => {
  asked.length = 0;
  allow(['observe', 'config']);
  await site.load();
});

afterAll(() => {
  inbound.close();
  for (const server of servers) server.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('the agent this version hands out', () => {
  it('is the one the pages expect, with the same permissions', () => {
    expect(tool.VERSION).toBe(AGENT_VERSION);
    expect(tool.GRANTS).toEqual([...GRANTS]);
  });
});

describe('the configuration of a web server on a customer’s server', () => {
  it('comes with its passwords and keys taken out there', async () => {
    const answer = await get(`/containers/shop-web-1/archive?path=${encodeURIComponent('/etc/nginx')}`);
    expect(answer.status).toBe(200);
    const told = answer.body.toString('utf8');
    expect(told).not.toMatch(new RegExp(`${secretWord}|k-123456|MIIhidden|IgXLP6ew`));
    const tree = readTree(answer.body);
    expect(tree.files.map((file) => file.path)).toEqual(['nginx/nginx.conf', 'nginx/tls/shop.pem', 'nginx/.htpasswd', long]);
    const text = Object.fromEntries(tree.files.map((file) => [file.path, new TextDecoder().decode(file.data)]));
    expect(text['nginx/nginx.conf']).toBe(maskConfig(conf));
    expect(text['nginx/nginx.conf']).toContain('server_name shop.example.com;');
    expect(secretFile('nginx/tls/shop.pem', text['nginx/tls/shop.pem'])).toBe(true);
    expect(text[long]).toBe('listen 80;\n');
    await site.diary.flush();
    expect((await site.diary.read(20)).flatMap((entry) => entry.asked)).toContain('configuration of shop-web-1');
  });

  it('needs its own permission, and nothing else can be read this way', async () => {
    for (const place of ['/etc/shadow', '/etc/nginx/..', '/', '/run/secrets', '']) expect((await get(`/containers/shop-web-1/archive?path=${encodeURIComponent(place)}`)).status, place).toBe(403);
    expect((await get(`/containers/shop-web-1/archive?path=${encodeURIComponent('/etc/traefik')}`)).status).toBe(404);
    allow(['observe', 'logs', 'data']);
    await site.load();
    const refused = await get(`/containers/shop-web-1/archive?path=${encodeURIComponent('/etc/nginx')}`);
    expect(refused.status).toBe(403);
    expect(refused.body.toString()).toMatch(/not allowed on this server/);
    expect(asked.filter((item) => item.includes('/archive?path=/etc/nginx') || item.includes('shadow'))).toEqual([]);
  });

  it('is looked for in the same places as by the pages, and masked by the same rules', () => {
    const samples = [
      conf,
      'users:\n  - "admin:$apr1$H6uskkkW$IgXLP6ewTrSuBkTrqE8wj/"\n',
      'proxy_set_header Authorization "Basic YWRtaW46c2VjcmV0";\nproxy_set_header Authorization $http_authorization;\n',
      'listen stats\n  bind :8404\n  stats auth admin:S3cretPass\nuser admin insecure-password s3cret\n',
      'password: "pa;ss,w0rd"\naddress redis://:hunter2secret@redis:6379/0\n',
      'providers:\n  vault:\n    token: |\n      line-one-secret\n      line-two-secret\n    address: vault:8200\n',
      'minio_secret_key: abc-123\nissuer_token = "tok-55"\nhashed_password: q1w2e3\ntarget https://hooks.example.com/in?token=zzz-9;\n',
      'maxPasswordAttempts: "5"\npasswordlessType: allowed\ntoken_endpoint: https://id.example.com/oauth/v2/token\nssl_password_file /etc/nginx/pass;\nserver_tokens off;\n',
      keyText,
    ];
    for (const sample of samples) expect(tool.maskConfig(sample)).toBe(maskConfig(sample));
    expect(tool.maskConfig(conf)).toContain(MASKED);
  });

  it('can be read from every place the pages know', async () => {
    for (const place of new Set(Object.values(CONFIG_DIRS).flat())) expect((await get(`/containers/shop-web-1/archive?path=${encodeURIComponent(place)}`)).status, place).toBe(place === '/etc/nginx' ? 200 : 404);
  });
});

describe('the containers of a customer’s server', () => {
  it('come with their own limits, ports and the reason they stopped', async () => {
    const reading = machineReadingSchema.parse(JSON.parse(JSON.stringify(await site.machine.read())));
    expect(reading.containers).toEqual([
      expect.objectContaining({ id: 'a'.repeat(12), project: 'shop', service: 'web', cpuLimit: 0.5, memoryCap: 256 * 1024 ** 2, memory: 80 * 1024 ** 2, ports: ['8443→443/tcp', '80/tcp'], oom: false, restarts: 2 }),
      expect.objectContaining({ id: 'b'.repeat(12), service: 'worker', cpuLimit: 1.5, memoryCap: null, memory: null, ports: [], oom: true, problem: 'killed', exitCode: 137 }),
    ]);
    expect(reading.containers[0].cores).toBeGreaterThan(0);
    const [broken, fine] = machineInstances(deriveMachine(reading, 12));
    expect(broken).toMatchObject({ name: 'shop-worker-1', state: 'failed', oom: true, exitCode: 137, detail: 'killed', cpuLimit: 1.5, memoryLimit: null });
    expect(fine).toMatchObject({ name: 'shop-web-1', state: 'running', cpuLimit: 0.5, memoryLimit: 256 * 1024 ** 2, memoryShare: 0.3125, ports: '8443→443/tcp, 80/tcp' });
  });

  it('are measured quickly when that is asked for', async () => {
    expect((await get('/containers/shop-web-1/stats?stream=false&one-shot=true')).status).toBe(200);
    expect((await get('/containers/shop-web-1/stats?stream=false')).status).toBe(200);
    expect(asked.filter((item) => item.includes('/stats')).map((item) => item.split('?')[1])).toEqual(['stream=false&one-shot=1', 'stream=false']);
  });

  it('are still understood as an older agent tells them', () => {
    const old = { at: 1, name: 'srv', kernel: '6', arch: 'x64', cores: 4, uptimeSec: 9, load: [0, 0, 0], cpu: { busy: 0.1, steal: 0 }, memory: { total: 8 * GB, available: 4 * GB, swapTotal: 0, swapFree: 0 }, disks: [], containers: [
      { name: 'shop-db-1', service: 'db', image: 'postgres:17', state: 'running', health: 'none', restart: 'always', restarts: 0, exitCode: null, startedAt: '2026-12-30T08:00:00Z', cores: 1, memory: 2 * GB, memoryLimit: 8 * GB },
      { name: 'shop-api-1', service: 'api', image: 'api:1', state: 'paused', health: 'none', restart: 'always', restarts: 1, exitCode: null, startedAt: null, cores: null, memory: GB, memoryLimit: 2 * GB },
    ] };
    const list = machineInstances(deriveMachine(machineReadingSchema.parse(old), 5));
    expect(list.map(({ id, state, cpuLimit, cpuShare, memoryLimit, memoryShare, ports }) => ({ id, state, cpuLimit, cpuShare, memoryLimit, memoryShare, ports }))).toEqual([
      { id: 'shop-api-1', state: 'paused', cpuLimit: null, cpuShare: null, memoryLimit: 2 * GB, memoryShare: 0.5, ports: '' },
      { id: 'shop-db-1', state: 'running', cpuLimit: null, cpuShare: 0.25, memoryLimit: null, memoryShare: 0.25, ports: '' },
    ]);
  });
});
