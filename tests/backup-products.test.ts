import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoveragePolicy, CoverageResource } from '@/core/backups/coverage';
import { backupScope, coverageOf, coveredResources, policiesIn } from '@/core/backups/coverage';
import { inFolder, proxyRestoreCommand, restoreSteps, zitadelImportCommand } from '@/core/backups/formats';
import { BACKUP_STRATEGIES, backupSubject, partStrategies, STRATEGY_HOLDS, STRATEGY_OPTIONS, strategiesFor } from '@/core/backups/types';
import { hostOf } from '@/core/hosts/target';
import { remoteHost } from '@/core/remote/model';
import { configSchemaFor } from '@/core/resources/kinds';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const world = vi.hoisted(() => ({
  secrets: new Map<string, Record<string, string>>(),
  members: new Map<string, unknown[]>(),
  clusters: new Map<string, unknown[]>(),
}));

vi.mock('@/services/resources/repo', async (original) => ({
  ...(await original<object>()),
  rawSecretOf: async (id: string) => world.secrets.get(id) ?? {},
  stackMembers: async (id: string) => world.members.get(id) ?? [],
  clusterMembers: async (id: string) => world.clusters.get(id) ?? [],
}));
vi.mock('@/services/hosts/access', () => ({
  reachable: async (resource: { id: string; name: string; kind: string; config: { docker?: unknown; platform?: string; host?: string } }) => ({
    ...resource,
    secret: world.secrets.get(resource.id) ?? {},
    host: hostOf(resource.kind as never, resource.config),
    docker: resource.config.host === 'docker' || resource.config.platform === 'docker' ? resource.config.docker : null,
    kube: null,
    platformSecret: {},
    product: null,
  }),
}));
vi.mock('@/services/live/views', () => ({ stateOf: async () => ({ derived: { kind: 'zitadel', counts: { organizations: 2, users: 7 } } }) }));

const ON_DOCKER = { container: 'web-1', composeProject: '', composeService: '' };
const NOW = Date.UTC(2026, 11, 25, 9, 0, 0);
const HOUR = 3_600_000;

type Handler = (request: IncomingMessage, response: ServerResponse, body: string) => void;
let server: Server;
let address = '';
let answer: Handler = (_request, response) => response.end();
let raw = '';

beforeAll(async () => {
  server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => answer(request, response, Buffer.concat(parts).toString('utf8')));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(async () => {
  raw = await mkdtemp(join(tmpdir(), 'wizmoni-products-'));
  world.secrets.clear();
  world.members.clear();
  world.clusters.clear();
});
afterEach(() => rm(raw, { recursive: true, force: true }));

const record = (id: string, kind: Parameters<typeof configSchemaFor>[0], config: object, more: object = {}) =>
  ({ id, name: id, kind, projectId: 'p', enabled: true, credentialId: null, clusterId: null, stackId: null, config: configSchemaFor(kind).parse(config), ...more }) as never;

function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

function tarOf(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  for (const [path, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(path, 0);
    header.write('0000644\0', 100);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('0', 156);
    header.write('ustar\0', 257);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

const EXPORT = { orgs: [{ orgId: '1', projects: [{}, {}], humanUsers: [{}, {}, {}], machineUsers: [{}] }, { orgId: '2', humanUsers: [{}] }] };

function dockerAnd(files: Record<string, string>): Handler {
  return (request, response) => {
    if (request.url?.startsWith('/containers/json')) return json(response, [{ Id: 'c'.repeat(64), Names: ['/web-1'], State: 'running' }]);
    if (request.url?.includes('/archive?path=%2Fetc%2Fnginx')) return response.end(tarOf(files));
    if (request.url?.includes('/json')) return json(response, { Name: '/web-1', Config: { Image: 'nginx:1.29', Env: ['TOKEN=abc'] }, HostConfig: {} });
    return json(response, { message: 'not found' }, 404);
  };
}

const nginxFiles = {
  'nginx/nginx.conf': 'http { include conf.d/*.conf; }\n',
  'nginx/conf.d/shop.conf': 'server { proxy_set_header Authorization "Bearer abcdefghijkl"; }\n',
  'nginx/ssl/shop.key': '-----BEGIN PRIVATE KEY-----\nxyz\n-----END PRIVATE KEY-----\n',
  'nginx/modules/ngx_a.so': '\u007fELF',
};

const dockerProxy = (more: object = {}) => record('edge', 'proxy', { engine: 'nginx', host: 'docker', docker: { host: address.replace('http', 'tcp'), container: 'web-1' } }, more);

describe('what each kind can back up', () => {
  it('exports ZITADEL, copies web server files where it can reach them, and takes a product group as a whole', () => {
    expect(strategiesFor(backupSubject('zitadel', { url: 'https://id.acme.test' }))).toEqual(['zitadel-export']);
    expect(strategiesFor(backupSubject('proxy', { engine: 'nginx', host: 'docker', docker: ON_DOCKER }))).toEqual(['proxy-config', 'platform-config']);
    expect(strategiesFor(backupSubject('proxy', { engine: 'nginx', statusUrl: 'http://web/stub_status' }))).toEqual([]);
    expect(strategiesFor(backupSubject('proxy', { engine: 'caddy', statusUrl: 'http://web:2019' }))).toEqual(['proxy-config']);
    expect(strategiesFor(backupSubject('stack', { template: 'zitadel' }))).toEqual(['stack-set']);
    expect(strategiesFor(backupSubject('machine', {}))).toEqual([]);
  });

  it('leaves out the files of a web server that is only reached over a remote access connection', () => {
    const remote = { engine: 'nginx', host: 'docker', docker: { ...ON_DOCKER, host: `tcp://${remoteHost('docker', 'abcdefghijklmnop')}:2375` } };
    expect(strategiesFor(backupSubject('proxy', remote))).toEqual(['platform-config']);
  });

  it('gives a group the strategies that write files, with definitions on request', () => {
    const redis = backupSubject('redis', { address: 'r:6379', host: 'docker', docker: ON_DOCKER });
    expect(partStrategies(redis, true)).toEqual(['redis-rdb', 'platform-config']);
    expect(partStrategies(redis, false)).toEqual(['redis-rdb']);
    expect(partStrategies(backupSubject('clickhouse', { url: 'http://c:8123' }), true)).toEqual(['clickhouse-export']);
    expect(partStrategies(backupSubject('stack', {}), true)).toEqual([]);
  });

  it('starts with the careful choices', () => {
    expect(STRATEGY_OPTIONS['zitadel-export'].parse({})).toMatchObject({ organizations: [], passwords: false, otp: false, settings: true });
    expect(STRATEGY_OPTIONS['zitadel-export'].safeParse({ organizations: ['x"; drop'] }).success).toBe(false);
    expect(STRATEGY_OPTIONS['stack-set'].parse({})).toMatchObject({ members: [], definitions: true });
  });

  it('names every strategy, its hint and where it lands without a target in both languages', () => {
    for (const messages of [en, tr] as Record<string, string>[]) {
      for (const strategy of BACKUP_STRATEGIES) for (const family of ['strategy', 'strategyHint', 'storedBy']) expect(messages[`backup.${family}.${strategy}`], `${family}.${strategy}`).toBeTruthy();
    }
    expect(Object.keys(STRATEGY_HOLDS).sort()).toEqual([...BACKUP_STRATEGIES].sort());
  });
});

describe('restore steps', () => {
  const manifest = { resource: 'auth', project: 'acme', policy: 'nightly', createdAt: '2026-12-25T02:00:00Z', encrypted: true, items: [{ name: 'zitadel-export.json', restoreCommand: zitadelImportCommand('https://id.acme.test/', 'zitadel-export.json') }] };

  it('names the tools the strategy needs and speaks of NATS only when a stream is restored', () => {
    const text = restoreSteps({ ...manifest, strategy: 'zitadel-export' }, '.enc', 200_000);
    expect(text).toContain('curl and network access to the ZITADEL instance');
    expect(text).toContain('-out "${f%.enc}"');
    expect(text).toContain("--data @zitadel-export.json https://id.acme.test/admin/v1/import");
    expect(text).not.toContain('NATS');
    const streams = restoreSteps({ ...manifest, encrypted: false, strategy: 'nats-stream-backup', items: [{ name: 'orders', restoreCommand: 'nats stream restore ./orders' }] }, '.enc', 200_000);
    expect(streams).toContain('3. Restore each item, pointing NATS_URL');
    expect(streams).not.toContain('openssl');
  });

  it('brings web server files back by where they came from, and says when secrets are missing', () => {
    const place = { engine: 'nginx', container: 'web-1', directory: '/etc/nginx', folder: 'config' };
    const docker = proxyRestoreCommand({ ...place, source: 'docker' }, true);
    expect(docker).toContain('Secrets were masked');
    expect(docker).toContain('docker cp config/. web-1:/etc/nginx/');
    expect(docker).toContain('docker exec web-1 nginx -t && docker exec web-1 nginx -s reload');
    expect(proxyRestoreCommand({ ...place, source: 'kubernetes' }, false)).toBe('kubectl apply -f config');
    expect(proxyRestoreCommand({ ...place, engine: 'caddy', source: 'admin' }, false)).toContain('http://localhost:2019/load');
    expect(proxyRestoreCommand({ ...place, engine: 'traefik', source: 'admin' }, false)).toContain('for reference');
    expect(inFolder("it's", 'psql')).toBe("cd 'it'\\''s'\npsql");
    expect(inFolder('db', undefined)).toBeUndefined();
  });
});

describe('ZITADEL export', () => {
  const zitadel = () => record('auth', 'zitadel', { url: address });
  const strategies = () => import('@/services/backups/strategies');

  it('streams an import-ready file and counts what is in it', async () => {
    world.secrets.set('auth', { token: 'pat-1' });
    const asked: { url?: string; body: string; auth?: string }[] = [];
    answer = (request, response, body) => {
      asked.push({ url: request.url, body, auth: request.headers.authorization });
      if (request.url === '/admin/v1/export') {
        response.writeHead(200, { 'content-type': 'application/json' });
        const text = JSON.stringify(EXPORT);
        response.write(text.slice(0, 20));
        setTimeout(() => response.end(text.slice(20)), 5);
        return;
      }
      if (request.url === '/admin/v1/smtp') return json(response, { smtpConfig: { host: 'mail', password: 'hunter2' }, details: { sequence: '1' } });
      if (request.url === '/admin/v1/policies/label') return json(response, { message: 'permission denied' }, 403);
      return json(response, { result: [] });
    };
    const log: string[] = [];
    const items = await (await strategies()).produceFiles('zitadel-export', { resource: zitadel(), options: { organizations: ['1'] }, keepEnv: false, raw, log });
    expect(items.map((item) => item.name)).toEqual(['zitadel-export.json', 'zitadel-settings.json']);
    const file = JSON.parse(await readFile(join(raw, 'zitadel-export.json'), 'utf8')) as { dataOrgs: unknown; timeout: string };
    expect(file).toEqual({ dataOrgs: EXPORT, timeout: '1800s' });
    expect(JSON.parse(asked[0].body)).toEqual({ orgIds: ['1'], withPasswords: false, withOtp: false, responseOutput: true, timeout: '1800s' });
    expect(asked[0].auth).toBe('Bearer pat-1');
    expect(log[0]).toContain('2 organizations, 5 users, 2 projects');
    const settings = await readFile(join(raw, 'zitadel-settings.json'), 'utf8');
    expect(settings).not.toContain('hunter2');
    expect(settings).not.toContain('"details"');
    expect(log.some((line) => line.startsWith('settings: labelPolicy could not be read'))).toBe(true);
  });

  it('refuses password hashes for a target that does not encrypt, before anything is asked', async () => {
    world.secrets.set('auth', { token: 'pat-1' });
    let calls = 0;
    answer = (_request, response) => {
      calls += 1;
      json(response, EXPORT);
    };
    const { produceFiles, planBackup } = await strategies();
    await expect(produceFiles('zitadel-export', { resource: zitadel(), options: { passwords: true }, keepEnv: false, raw, log: [] })).rejects.toThrow('encrypt');
    expect(calls).toBe(0);
    const plan = await planBackup('zitadel-export', { resource: zitadel(), options: { passwords: true }, keepEnv: false, target: null });
    expect(plan.notes.map((note) => note.key)).toEqual(['backup.plan.zitadelCounts', 'backup.plan.zitadelHashes', 'backup.plan.zitadelNoEvents']);
  });

  it('fails on a refusal, on a cut answer and on an export without organizations', async () => {
    world.secrets.set('auth', { token: 'pat-1' });
    const { produceFiles } = await strategies();
    const run = () => produceFiles('zitadel-export', { resource: zitadel(), options: { settings: false }, keepEnv: false, raw, log: [] });
    answer = (_request, response) => json(response, { message: 'No matching permissions found (AUTH-5mWD2)' }, 403);
    await expect(run()).rejects.toThrow(/403.*No matching permissions/);
    answer = (_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"orgs":[');
      setTimeout(() => response.destroy(), 5);
    };
    await expect(run()).rejects.toThrow();
    answer = (_request, response) => json(response, { orgs: [] });
    await expect(run()).rejects.toThrow('without any organization');
    world.secrets.clear();
    await expect(run()).rejects.toThrow('zitadel.error.token');
  });
});

describe('web server configuration', () => {
  const strategies = () => import('@/services/backups/strategies');

  it('masks passwords and leaves private keys out unless every target encrypts', async () => {
    answer = dockerAnd(nginxFiles);
    const { produceFiles } = await strategies();
    const log: string[] = [];
    const [item] = await produceFiles('proxy-config', { resource: dockerProxy(), options: {}, keepEnv: false, raw, log });
    expect(item).toMatchObject({ name: 'config', location: 'config' });
    expect(item.restoreCommand).toContain('Secrets were masked');
    expect(await readFile(join(raw, 'config/conf.d/shop.conf'), 'utf8')).not.toContain('abcdefghijkl');
    expect(await readFile(join(raw, 'config/nginx.conf'), 'utf8')).toBe(nginxFiles['nginx/nginx.conf']);
    await expect(readFile(join(raw, 'config/ssl/shop.key'))).rejects.toThrow();
    expect(log.join('\n')).toContain('left out: ssl/shop.key');
    expect(log.join('\n')).not.toContain('ngx_a.so');
  });

  it('keeps every byte for encrypting targets and says so in the plan', async () => {
    answer = dockerAnd(nginxFiles);
    const { produceFiles, planBackup } = await strategies();
    const [item] = await produceFiles('proxy-config', { resource: dockerProxy(), options: {}, keepEnv: true, raw, log: [] });
    expect(item.restoreCommand).not.toContain('masked');
    expect(await readFile(join(raw, 'config/ssl/shop.key'), 'utf8')).toBe(nginxFiles['nginx/ssl/shop.key']);
    const plan = await planBackup('proxy-config', { resource: dockerProxy(), options: {}, keepEnv: true, target: null });
    expect(plan.items.map((entry) => entry.name)).toEqual(['nginx.conf', 'conf.d/shop.conf', 'ssl/shop.key']);
    expect(plan.notes.map((note) => note.key)).toEqual(['backup.plan.keysKept']);
  });

  it('never writes outside its folder, whatever the archive names its files', async () => {
    answer = dockerAnd({ 'nginx/../../../escape.conf': 'x', 'nginx/ok.conf': 'y' });
    const { produceFiles } = await strategies();
    await produceFiles('proxy-config', { resource: dockerProxy(), options: {}, keepEnv: true, raw, log: [] });
    expect(await readFile(join(raw, 'config/escape.conf'), 'utf8')).toBe('x');
  });
});

describe('a product group in one set', () => {
  const strategies = () => import('@/services/backups/strategies');
  const stack = () => record('auth-stack', 'stack', { template: 'zitadel' });
  const both: Handler = (request, response, body) => (request.url === '/admin/v1/export' ? json(response, EXPORT) : request.url?.startsWith('/admin') || request.url?.startsWith('/v2') ? json(response, { result: [] }) : dockerAnd(nginxFiles)(request, response, body));

  it('puts every member in its own folder, with commands that start there', async () => {
    answer = both;
    world.secrets.set('auth', { token: 'pat-1' });
    world.members.set('auth-stack', [record('auth', 'zitadel', { url: address }), dockerProxy({ name: 'Auth' }), record('status', 'endpoint', { target: 'https://acme.test' })]);
    const items = await (await strategies()).produceFiles('stack-set', { resource: stack(), options: { definitions: false }, keepEnv: false, raw, log: [] });
    expect(items.map((item) => [item.name, item.location])).toEqual([
      ['auth · zitadel-export.json', 'auth/zitadel-export.json'],
      ['auth · zitadel-settings.json', 'auth/zitadel-settings.json'],
      ['Auth · config', 'Auth-2/config'],
    ]);
    expect(items[0].restoreCommand).toMatch(/^cd auth\n/);
    expect(items[2].restoreCommand).toMatch(/^cd Auth-2\n/);
  });

  it('fails as a whole and names the member that failed', async () => {
    answer = (request, response, body) => (request.url === '/admin/v1/export' ? json(response, { message: 'down' }, 503) : both(request, response, body));
    world.secrets.set('auth', { token: 'pat-1' });
    world.members.set('auth-stack', [dockerProxy(), record('auth', 'zitadel', { url: address })]);
    await expect((await strategies()).produceFiles('stack-set', { resource: stack(), options: {}, keepEnv: false, raw, log: [] })).rejects.toThrow(/^auth: .*503/);
  });

  it('plans each member, warns about the master key once and about a member that cannot give its data', async () => {
    answer = both;
    world.members.set('auth-stack', [record('auth', 'zitadel', { url: address }), dockerProxy()]);
    const { planBackup, produceFiles } = await strategies();
    const plan = await planBackup('stack-set', { resource: stack(), options: { definitions: false }, keepEnv: false, target: null });
    expect(plan.items.map((item) => item.name)).toEqual(['edge · nginx.conf', 'edge · conf.d/shop.conf']);
    expect(plan.notes.map((note) => [note.about ?? null, note.key])).toEqual([
      [null, 'backup.plan.zitadelMasterkey'],
      ['auth', 'backup.plan.member.noToken'],
      ['edge', 'backup.plan.secretsMasked'],
      ['edge', 'backup.plan.filesLeftOut'],
    ]);
    const log: string[] = [];
    await produceFiles('stack-set', { resource: stack(), options: { definitions: false }, keepEnv: false, raw, log });
    expect(log[0]).toContain('auth: its data was left out');
  });

  it('takes only the chosen members, and refuses a group with nothing to save', async () => {
    answer = both;
    world.secrets.set('auth', { token: 'pat-1' });
    world.members.set('auth-stack', [record('auth', 'zitadel', { url: address }), dockerProxy()]);
    const { produceFiles } = await strategies();
    const items = await produceFiles('stack-set', { resource: stack(), options: { members: ['edge'], definitions: false }, keepEnv: false, raw, log: [] });
    expect(items.map((item) => item.name)).toEqual(['edge · config']);
    world.members.set('auth-stack', [record('status', 'endpoint', { target: 'https://acme.test' })]);
    await expect(produceFiles('stack-set', { resource: stack(), options: {}, keepEnv: false, raw, log: [] })).rejects.toThrow('Nothing in this product group');
  });
});

describe('coverage', () => {
  const link = (id: string, kind: CoverageResource['kind'], more: Partial<CoverageResource> = {}): CoverageResource => ({ id, name: id, kind, config: {}, clusterId: null, stackId: null, ...more });
  const policy = (resourceId: string, strategy: string, more: Partial<CoveragePolicy> = {}): CoveragePolicy => ({ id: `${resourceId}-${strategy}`, name: `${resourceId}-${strategy}`, resourceId, strategy, options: {}, enabled: true, everyMinutes: 1440, createdAt: NOW - 30 * 24 * HOUR, lastSuccess: NOW - 2 * HOUR, ...more });
  const project = [
    link('stack', 'stack', { config: { template: 'zitadel' } }),
    link('auth', 'zitadel', { stackId: 'stack' }),
    link('db', 'cluster', { stackId: 'stack', config: { memberKind: 'postgres' } }),
    link('db-1', 'postgres', { clusterId: 'db' }),
    link('db-2', 'postgres', { clusterId: 'db' }),
    link('cache', 'redis'),
    link('site', 'webapp', { config: { platform: 'docker', docker: ON_DOCKER } }),
  ];
  const stateOf = (rows: ReturnType<typeof coverageOf>) => Object.fromEntries(rows.map((row) => [row.id, row.state]));

  it('counts one dump of a PostgreSQL cluster for its other servers and for the ZITADEL that lives in it', () => {
    expect(coveredResources(policy('db-1', 'postgres-dump'), project).sort()).toEqual(['auth', 'db-2']);
    expect(coveredResources(policy('db-1', 'platform-config'), project)).toEqual([]);
    expect(coveredResources(policy('cache', 'redis-rdb'), project)).toEqual([]);
  });

  it('spreads a group policy over its members, or over the chosen ones', () => {
    expect(coveredResources(policy('stack', 'stack-set'), project).sort()).toEqual(['auth', 'db', 'db-1', 'db-2']);
    expect(coveredResources(policy('stack', 'stack-set', { options: { members: ['auth'] } }), project)).toEqual(['auth']);
    expect(coveredResources(policy('stack', 'stack-set', { options: { members: ['db-1'] } }), project).sort()).toEqual(['auth', 'db-1', 'db-2']);
  });

  it('shows what is up to date, late, off, only a definition, or not backed up at all', () => {
    expect(stateOf(coverageOf(project, [], NOW))).toEqual({ stack: 'none', auth: 'none', 'db-1': 'none', 'db-2': 'none', cache: 'none', site: 'none' });
    const rows = coverageOf(project, [policy('db-1', 'postgres-dump'), policy('cache', 'platform-config'), policy('site', 'platform-config', { lastSuccess: NOW - 9 * 24 * HOUR })], NOW);
    expect(stateOf(rows)).toEqual({ stack: 'ok', auth: 'ok', 'db-1': 'ok', 'db-2': 'ok', cache: 'definition', site: 'late' });
    expect(rows.find((row) => row.id === 'stack')).toMatchObject({ holds: 'group', members: { covered: 3, total: 3 }, policies: [] });
    expect(rows.at(-1)).toMatchObject({ id: 'site', holds: 'settings' });
    expect(stateOf(coverageOf([link('cache', 'redis')], [policy('cache', 'redis-rdb', { enabled: false })], NOW))).toEqual({ cache: 'off' });
    expect(stateOf(coverageOf([link('cache', 'redis')], [policy('cache', 'redis-rdb', { lastSuccess: null, createdAt: NOW - HOUR })], NOW))).toEqual({ cache: 'waiting' });
  });

  it('leaves NATS servers to their cluster and groups without data out', () => {
    const nats = [link('bus', 'cluster', { config: { memberKind: 'nats' } }), link('bus-1', 'nats', { clusterId: 'bus' }), link('empty', 'stack', { config: { template: 'custom' } })];
    expect(coverageOf(nats, [], NOW).map((row) => row.id)).toEqual(['bus']);
    expect([...backupScope('bus-1', nats)].sort()).toEqual(['bus', 'bus-1']);
  });

  it('finds the policies that concern one resource, also those of its group', () => {
    const policies = [policy('stack', 'stack-set'), policy('cache', 'redis-rdb'), policy('db-1', 'postgres-dump')];
    const names = (id: string) => policiesIn(backupScope(id, project), policies, project).map((item) => item.resourceId);
    expect(names('auth')).toEqual(['stack', 'db-1']);
    expect(names('cache')).toEqual(['cache']);
    expect(names('stack')).toEqual(['stack', 'db-1']);
  });
});
