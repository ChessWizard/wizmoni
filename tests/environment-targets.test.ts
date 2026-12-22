import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import nacl from 'tweetnacl';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockerInspect } from '@/core/environments/places';
import type * as GcpModule from '@/services/gcp/auth';
import type * as KubeModule from '@/services/kubernetes/api';
import type { OutValue, TargetRow } from '@/services/environments/targets/types';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const place = vi.hoisted(() => ({ current: null as unknown }));
const gcp = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: unknown }[], reply: null as null | ((path: string, method: string, body: unknown) => unknown) }));
const kube = vi.hoisted(() => ({ calls: [] as { path: string; method: string; body: unknown; dryRun: boolean; contentType: string | null }[], reply: null as null | ((path: string, method: string) => unknown) }));
const sftp = vi.hoisted(() => ({ files: new Map<string, { text: string; mode: string; uid: string; gid: string }>(), lines: [] as string[], me: '1000' }));

vi.mock('@/services/hosts/access', () => ({ reachable: async () => place.current }));
vi.mock('@/services/gcp/auth', async (original) => ({
  ...(await original<typeof GcpModule>()),
  gcpFetch: async (_credential: string | null, path: string, init: { method?: string; body?: unknown } = {}) => {
    gcp.calls.push({ path, method: init.method ?? 'GET', body: init.body });
    return gcp.reply?.(path, init.method ?? 'GET', init.body);
  },
}));
vi.mock('@/services/kubernetes/api', async (original) => ({
  ...(await original<typeof KubeModule>()),
  kubeJson: async (_target: unknown, _secret: unknown, path: string, init: { method?: string; body?: unknown; dryRun?: boolean; contentType?: string } = {}) => {
    kube.calls.push({ path, method: init.method ?? 'GET', body: init.body, dryRun: init.dryRun === true, contentType: init.contentType ?? null });
    return kube.reply?.(path, init.method ?? 'GET');
  },
}));
vi.mock('@/services/backups/sftp', () => ({
  sftpBatch: async (_target: unknown, _secret: unknown, lines: string[]) => {
    let out = '';
    for (const raw of lines) {
      sftp.lines.push(raw.replace(/"[^"]*\/tmp\/env-[^"]*"/g, '"<local>"'));
      const quiet = raw.startsWith('-');
      const [, command, rest] = /^-?(\S+)\s+(.*)$/.exec(raw) ?? [];
      const paths = [...rest.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
      const need = (path: string) => {
        const file = sftp.files.get(path);
        if (!file && !quiet) throw new Error(`No such file: ${path}`);
        return file;
      };
      if (command === 'ls') {
        const file = need(paths[0]);
        if (file) out += `-${file.mode}    1 ${file.uid} ${file.gid}  12 Dec 22 10:00 ${paths[0]}\n`;
      } else if (command === 'get') await writeFile(paths[1], need(paths[0])?.text ?? '');
      else if (command === 'put') {
        const old = sftp.files.get(paths[1]);
        sftp.files.set(paths[1], { text: await readFile(paths[0], 'utf8'), mode: old?.mode ?? 'rw-r--r--', uid: old?.uid ?? sftp.me, gid: old?.gid ?? sftp.me });
      } else if (command === 'chmod') {
        const file = need(paths[0]);
        const digits = rest.split(' ')[0];
        if (file) file.mode = [...digits].map((digit) => `${Number(digit) & 4 ? 'r' : '-'}${Number(digit) & 2 ? 'w' : '-'}${Number(digit) & 1 ? 'x' : '-'}`).join('');
      } else if (command === 'rename') {
        const file = need(paths[0]);
        if (file) sftp.files.set(paths[1], file);
        sftp.files.delete(paths[0]);
      } else if (command === 'rm') {
        need(paths[0]);
        sftp.files.delete(paths[0]);
      }
    }
    return out;
  },
}));

const { encryptSecret } = await import('@/services/auth/crypto');
const { adapterFor } = await import('@/services/environments/targets');
const { openSealedBox } = await import('@/services/environments/targets/sealed');
const { dockerTiming } = await import('@/services/environments/targets/docker');
const { fileFacts } = await import('@/services/environments/targets/env-file');

const row = (over: Record<string, unknown>) => ({ id: 't1', secret: null, environment: { key: 'production', project: { slug: 'shop' }, store: null }, repository: null, resource: { id: 'r1' }, ...over }) as unknown as TargetRow;
const out = (name: string, value: string, kind: 'variable' | 'secret' = 'variable', reference: string | null = null): OutValue => ({ name, value, kind, type: kind === 'secret' ? 'token' : 'config', reference });
const remoteNames = (state: { values: { name: string; kind: string | null; value: string | null }[] }) => state.values.map((item) => `${item.kind}:${item.name}=${item.value}`);
const json = (value: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  gcp.calls.length = 0;
  kube.calls.length = 0;
});

describe('GitHub', () => {
  const repository = { owner: 'acme', name: 'shop', externalId: '1', provider: 'github', credential: { kind: 'github', secret: encryptSecret('ghp_token-value-1234567890'), meta: {} } };
  const receiver = nacl.box.keyPair();
  const serve = (state: { exists: boolean; secrets: string[]; variables: Record<string, string> }) => {
    const calls: { method: string; path: string; body: Record<string, unknown> | undefined }[] = [];
    vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
      const { pathname } = new URL(String(input));
      const method = init.method ?? 'GET';
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, path: pathname, body });
      const base = '/repos/acme/shop/environments/prod%2Feu';
      if (pathname === base && method === 'GET') return state.exists ? json({ id: 1, name: 'prod/eu' }) : json({ message: 'Not Found' }, 404);
      if (pathname === base && method === 'PUT') {
        state.exists = true;
        return json({ id: 1, name: 'prod/eu' });
      }
      if (pathname === `${base}/secrets/public-key`) return json({ key_id: 'k1', key: Buffer.from(receiver.publicKey).toString('base64') });
      if (pathname === `${base}/secrets`) return json({ total_count: 1, secrets: state.secrets.map((name) => ({ name, updated_at: '2026-12-01T00:00:00Z' })) });
      if (pathname === `${base}/variables` && method === 'GET') return json({ total_count: 1, variables: Object.entries(state.variables).map(([name, value]) => ({ name, value, updated_at: '2026-12-01T00:00:00Z' })) });
      if (method === 'DELETE') return json({ message: 'Not Found' }, 404);
      return json({}, method === 'POST' ? 201 : 204);
    });
    return calls;
  };

  it('seals secrets for the environment key and writes variables beside them', async () => {
    const state = { exists: false, secrets: ['OLD'], variables: { LOG_LEVEL: 'info' } };
    const calls = serve(state);
    const target = row({ kind: 'github', repository, config: { scope: 'environment', environment: 'prod/eu' } });
    expect(await adapterFor('github').read(target)).toMatchObject({ exists: false, values: [] });
    const input = { set: [out('API_TOKEN', 'gizli değer', 'secret'), out('log_level', 'debug'), out('REGION', 'eu')], remove: [{ name: 'OLD', kind: 'secret' as const }], dryRun: false };
    expect(await adapterFor('github').apply(target, { ...input, dryRun: true })).toMatchObject({ detail: { created: true } });
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
    calls.length = 0;
    await adapterFor('github').apply(target, input);
    const writes = calls.filter((call) => call.method !== 'GET').map((call) => `${call.method} ${call.path.replace('/repos/acme/shop/environments/prod%2Feu', '')}`);
    expect(writes).toEqual(['PUT ', 'PUT /secrets/API_TOKEN', 'PATCH /variables/log_level', 'POST /variables', 'DELETE /secrets/OLD']);
    const secret = calls.find((call) => call.path.endsWith('/secrets/API_TOKEN'))?.body as { encrypted_value: string; key_id: string };
    expect(secret.key_id).toBe('k1');
    expect(openSealedBox(secret.encrypted_value, receiver.publicKey, receiver.secretKey)).toBe('gizli değer');
    expect(JSON.stringify(calls)).not.toContain('gizli değer');
    expect(remoteNames(await adapterFor('github').read(target))).toEqual(['secret:OLD=null', 'variable:LOG_LEVEL=info']);
  });

  it('never rewrites the rules of an environment that already exists', async () => {
    const calls = serve({ exists: true, secrets: [], variables: {} });
    await adapterFor('github').apply(row({ kind: 'github', repository, config: { scope: 'environment', environment: 'prod/eu' } }), { set: [out('A', '1')], remove: [], dryRun: false });
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });
});

describe('GitLab', () => {
  it('writes only inside its environment scope', async () => {
    const repository = { owner: 'acme', name: 'shop', externalId: '42', provider: 'gitlab', credential: { kind: 'gitlab', secret: encryptSecret('glpat-token-value-1234567890'), meta: { baseUrl: 'https://gitlab.example.com' } } };
    const calls: { method: string; url: URL; body: Record<string, unknown> | undefined }[] = [];
    vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push({ method: init.method ?? 'GET', url, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined });
      if ((init.method ?? 'GET') !== 'GET') return json({});
      return json([
        { key: 'LOG_LEVEL', value: 'info', environment_scope: 'production' },
        { key: 'LOG_LEVEL', value: 'debug', environment_scope: '*' },
        { key: 'HIDDEN', value: null, environment_scope: 'production', hidden: true },
      ]);
    });
    const target = row({ kind: 'gitlab', repository, config: { scope: 'production', protected: true } });
    expect(remoteNames(await adapterFor('gitlab').read(target))).toEqual(['null:LOG_LEVEL=info', 'null:HIDDEN=null']);
    calls.length = 0;
    await adapterFor('gitlab').apply(target, { set: [out('LOG_LEVEL', 'warn'), out('API_TOKEN', 'abcdefgh12345', 'secret'), out('SHORT', 'abc', 'secret')], remove: [{ name: 'HIDDEN', kind: 'secret' }, { name: 'MISSING', kind: 'secret' }], dryRun: false });
    const writes = calls.filter((call) => call.method !== 'GET');
    expect(writes.map((call) => `${call.method} ${call.url.pathname.split('/variables')[1]} ${call.url.searchParams.get('filter[environment_scope]')}`)).toEqual(['PUT /LOG_LEVEL production', 'POST  null', 'POST  null', 'DELETE /HIDDEN production']);
    expect(writes[1].body).toMatchObject({ key: 'API_TOKEN', masked: true, protected: true, raw: true, environment_scope: 'production', variable_type: 'env_var' });
    expect(writes[2].body).toMatchObject({ key: 'SHORT', masked: false });
  });
});

describe('Cloud Run', () => {
  const service = () => ({
    name: 'projects/acme-prod/locations/eu/services/web',
    etag: 'e1',
    traffic: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION' }],
    template: { revision: 'web-0001', serviceAccount: 'sa', containers: [{ name: 'web', image: 'web:1', env: [{ name: 'LOG_LEVEL', value: 'info' }, { name: 'API_TOKEN', valueSource: { secretKeyRef: { secret: 'shop-production-API_TOKEN', version: '3' } } }] }] },
  });
  beforeEach(() => {
    place.current = { credentialId: 'c1', host: { type: 'cloud_run_service', project: 'acme-prod', region: 'eu', name: 'web' } };
  });

  it('puts secrets behind Secret Manager and keeps the rest of the service as it is', async () => {
    gcp.reply = (path, method) => {
      if (method === 'GET') return service();
      if (path.endsWith(':addVersion')) return { name: 'projects/123456/secrets/shop-production-API_TOKEN/versions/4' };
      return { name: 'operations/op1' };
    };
    const target = row({ kind: 'cloud_run', config: { secretMode: 'reference' } });
    const read = await adapterFor('cloud_run').read(target);
    expect(read.warnings).toEqual(['env.warning.pinnedTraffic']);
    expect(read.values).toMatchObject([{ name: 'LOG_LEVEL', kind: 'variable', value: 'info' }, { name: 'API_TOKEN', kind: 'secret', value: null, reference: 'acme-prod/shop-production-API_TOKEN@3' }]);
    gcp.calls.length = 0;
    const applied = await adapterFor('cloud_run').apply(target, { set: [out('API_TOKEN', 'new-secret-value', 'secret'), out('REGION', 'eu')], remove: [{ name: 'LOG_LEVEL', kind: 'variable' }], dryRun: false });
    expect(applied.references?.get('API_TOKEN')).toBe('acme-prod/shop-production-API_TOKEN@4');
    const patch = gcp.calls.find((call) => call.method === 'PATCH');
    expect(patch?.path).toMatch(/services\/web\?updateMask=template$/);
    expect(patch?.body).toEqual({ etag: 'e1', template: { serviceAccount: 'sa', containers: [{ name: 'web', image: 'web:1', env: [{ name: 'API_TOKEN', valueSource: { secretKeyRef: { secret: 'shop-production-API_TOKEN', version: '4' } } }, { name: 'REGION', value: 'eu' }] }] } });
    expect(JSON.stringify(patch)).not.toContain('new-secret-value');
  });

  it('only validates in a dry run', async () => {
    gcp.reply = () => service();
    const target = row({ kind: 'cloud_run', config: {} });
    expect(await adapterFor('cloud_run').apply(target, { set: [out('REGION', 'eu')], remove: [], dryRun: true })).toMatchObject({ detail: { validated: true } });
    expect(gcp.calls.filter((call) => call.method !== 'GET').map((call) => call.path)).toEqual([expect.stringMatching(/validateOnly=true$/)]);
    gcp.calls.length = 0;
    expect(await adapterFor('cloud_run').apply(target, { set: [out('API_TOKEN', 'x', 'secret')], remove: [], dryRun: true })).toMatchObject({ detail: { validated: false }, warnings: ['env.warning.secretManager'] });
    expect(gcp.calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });
});

describe('Kubernetes', () => {
  it('writes a Secret and a ConfigMap, attaches them once and restarts the workload', async () => {
    const { HttpError } = await import('@/services/net/http');
    place.current = { platformSecret: {}, kube: { namespace: 'shop', workload: 'deployment', name: 'web', container: 'web' } };
    const encoded = (value: string) => Buffer.from(value).toString('base64');
    kube.reply = (path, method) => {
      if (path.endsWith('/configmaps/web-config') && method === 'GET') throw new HttpError('not found', 404, '');
      if (path.endsWith('/secrets/web-secrets')) return { data: { API_TOKEN: encoded('old') } };
      return { spec: { template: { spec: { containers: [{ name: 'web', env: [{ name: 'REGION', value: 'us' }], envFrom: [{ secretRef: { name: 'web-secrets' } }] }] } } } };
    };
    const target = row({ kind: 'kubernetes', config: { secretName: 'web-secrets', configName: 'web-config' } });
    expect(remoteNames(await adapterFor('kubernetes').read(target))).toEqual(['secret:API_TOKEN=old']);
    kube.calls.length = 0;
    const applied = await adapterFor('kubernetes').apply(target, { set: [out('API_TOKEN', 'new', 'secret'), out('REGION', 'eu')], remove: [{ name: 'GONE', kind: 'secret' }], dryRun: false });
    expect(applied.warnings).toEqual(['env.warning.shadowed']);
    const writes = kube.calls.filter((call) => call.method !== 'GET');
    expect(writes[0]).toMatchObject({ method: 'PATCH', path: '/api/v1/namespaces/shop/secrets/web-secrets', body: { data: { API_TOKEN: encoded('new'), GONE: null } } });
    expect(writes[1]).toMatchObject({ method: 'POST', path: '/api/v1/namespaces/shop/configmaps', body: { kind: 'ConfigMap', data: { REGION: 'eu' } } });
    expect(writes[2]).toMatchObject({ method: 'PATCH', contentType: 'application/strategic-merge-patch+json', body: { spec: { template: { spec: { containers: [{ name: 'web', envFrom: [{ secretRef: { name: 'web-secrets' } }, { configMapRef: { name: 'web-config' } }] }] } } } } });
    kube.calls.length = 0;
    await adapterFor('kubernetes').apply(target, { set: [out('REGION', 'eu')], remove: [], dryRun: true });
    expect(kube.calls.filter((call) => call.method !== 'GET').every((call) => call.dryRun)).toBe(true);
  });
});

describe('.env file on a server', () => {
  const config = { host: 'web-1.internal', port: 22, username: 'deploy', path: '/srv/shop/.env', hostKeys: 'web-1.internal ssh-ed25519 AAAA', format: 'dotenv' };
  const target = row({ kind: 'env_file', secret: encryptSecret('-----BEGIN KEY-----'), config });
  beforeEach(async () => {
    process.env.WIZMONI_HOME = await mkdtemp(join(tmpdir(), 'wizmoni-env-'));
    sftp.files.clear();
    sftp.lines.length = 0;
    sftp.me = '1000';
  });

  it('replaces the file in one step and keeps its mode, comments and other lines', async () => {
    sftp.files.set('/srv/shop/.env', { text: '# shop\nA=1\nB=2\nKEEP=yes\n', mode: 'rw-r-----', uid: '1000', gid: '1000' });
    expect(remoteNames(await adapterFor('env_file').read(target))).toEqual(['null:A=1', 'null:B=2', 'null:KEEP=yes']);
    await adapterFor('env_file').apply(target, { set: [out('A', 'it is $new')], remove: [{ name: 'B', kind: 'variable' }], dryRun: false });
    expect([...sftp.files.keys()]).toEqual(['/srv/shop/.env']);
    expect(sftp.files.get('/srv/shop/.env')).toEqual({ text: "# shop\nA='it is $new'\nKEEP=yes\n", mode: 'rw-r-----', uid: '1000', gid: '1000' });
    expect(sftp.lines.some((line) => line.startsWith('rename'))).toBe(true);
  });

  it('creates a file only its owner can read', async () => {
    expect(await adapterFor('env_file').read(target)).toMatchObject({ exists: false, values: [] });
    await adapterFor('env_file').apply(target, { set: [out('A', '1')], remove: [], dryRun: false });
    expect(sftp.files.get('/srv/shop/.env')).toMatchObject({ text: 'A=1\n', mode: 'rw-------' });
  });

  it('writes into the file of another owner instead of taking it over', async () => {
    sftp.files.set('/srv/shop/.env', { text: 'A=1\n', mode: 'rw-rw-r--', uid: '0', gid: '1000' });
    expect((await adapterFor('env_file').read(target)).warnings).toEqual(['env.warning.fileMode']);
    await adapterFor('env_file').apply(target, { set: [out('A', '2')], remove: [], dryRun: false });
    expect([...sftp.files]).toEqual([['/srv/shop/.env', { text: 'A=2\n', mode: 'rw-rw-r--', uid: '0', gid: '1000' }]]);
  });

  it('refuses a value that the format cannot hold and reads listings', async () => {
    await expect(adapterFor('env_file').apply(row({ kind: 'env_file', secret: encryptSecret('k'), config: { ...config, format: 'docker' } }), { set: [out('CERT', 'a\nb')], remove: [], dryRun: false })).rejects.toMatchObject({ key: 'env.error.fileMultiline' });
    expect(fileFacts('sftp> ls -ln "/srv/.env"\n-rw-------+   1 501      20       12 Dec 22 10:00 /srv/.env\n', '/srv/.env')).toEqual({ mode: '600', uid: '501', gid: '20' });
    expect(fileFacts('Can\'t ls: "/srv/.env" not found', '/srv/.env')).toBeNull();
  });
});

describe('Docker', () => {
  interface Box extends DockerInspect {
    running: boolean;
  }
  const engine = { boxes: new Map<string, Box>(), log: [] as string[], next: 'healthy' as 'healthy' | 'exits' | 'refused', count: 0 };
  let server: Server;

  beforeAll(async () => {
    Object.assign(dockerTiming, { readyMs: 200, settleMs: 40, pollMs: 10 });
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const target = new URL(request.url ?? '/', 'http://engine');
        const method = request.method ?? 'GET';
        const reply = (status: number, value?: unknown) => {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(value === undefined ? '' : JSON.stringify(value));
        };
        const [, group, id, action] = target.pathname.split('/').map(decodeURIComponent);
        if (method !== 'GET') engine.log.push(`${method} ${action ?? id}${target.searchParams.get('name') ? ` ${target.searchParams.get('name')?.replace(/\d{14}$/, '<time>')}` : ''}`);
        if (group === 'images') return reply(200, { Config: { Env: ['PATH=/bin'] } });
        if (group === 'networks') return reply(200);
        if (id === 'json') {
          const names = [...engine.boxes.values()].filter((box) => box.running && !box.Name.includes('-before-'));
          return reply(200, names.map((box) => ({ Id: box.Id, Names: [box.Name], State: 'running' })));
        }
        if (id === 'create') {
          if (engine.next === 'refused') return reply(409, { message: 'no such image' });
          const body = JSON.parse(Buffer.concat(chunks).toString()) as Box['Config'] & { HostConfig: Box['HostConfig'] };
          engine.count += 1;
          const made: Box = { Id: `new${engine.count}`, Name: `/${target.searchParams.get('name')}`, Image: 'sha256:1', Config: { Env: body.Env, Image: body.Image, Labels: body.Labels }, HostConfig: body.HostConfig, running: false };
          engine.boxes.set(made.Id, made);
          return reply(201, { Id: made.Id });
        }
        const box = engine.boxes.get(id) ?? [...engine.boxes.values()].find((item) => item.Name === `/${id}`);
        if (!box) return reply(404, { message: `No such container: ${id}` });
        if (action === 'json') return reply(200, { ...box, State: { Running: box.running, ExitCode: box.running ? 0 : 1, Health: box.running ? { Status: 'healthy' } : undefined } });
        if (action === 'rename') box.Name = `/${target.searchParams.get('name')}`;
        if (action === 'start') box.running = !(engine.next === 'exits' && box.Id.startsWith('new'));
        if (action === 'stop') {
          box.running = false;
          if (box.HostConfig.AutoRemove) engine.boxes.delete(box.Id);
        }
        if (method === 'DELETE') engine.boxes.delete(box.Id);
        return reply(204);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const start = (over: { HostConfig?: Partial<DockerInspect['HostConfig']>; Labels?: Record<string, string>; Id?: string } = {}) => {
    engine.boxes.clear();
    engine.log.length = 0;
    engine.next = 'healthy';
    const Id = over.Id ?? 'old1';
    engine.boxes.set(Id, { Id, Name: '/web', Image: 'sha256:1', Config: { Image: 'web:1', Env: ['PATH=/bin', 'A=1', 'B=2'], Labels: over.Labels ?? {} }, HostConfig: { NetworkMode: 'front', ...over.HostConfig }, NetworkSettings: { Networks: { front: { Aliases: ['web'] }, back: {} } }, running: true });
    place.current = { platformSecret: {}, docker: { host: `tcp://127.0.0.1:${(server.address() as AddressInfo).port}`, socketPath: '', container: 'web', composeProject: '', composeService: '', tls: {} } };
  };
  const change = { set: [out('A', '9'), out('C', 'x', 'secret')], remove: [{ name: 'B', kind: 'variable' as const }], dryRun: false };
  const names = () => [...engine.boxes.values()].map((box) => `${box.Name.replace(/\d{14}$/, '<time>')}:${box.running ? 'up' : 'down'}`);

  it('reads only what was added to the image', async () => {
    start();
    expect(remoteNames(await adapterFor('docker').read(row({ kind: 'docker', config: {} })))).toEqual(['null:A=1', 'null:B=2']);
  });

  it('starts the new container, then keeps the old one stopped', async () => {
    start();
    expect(await adapterFor('docker').apply(row({ kind: 'docker', config: {} }), { ...change, dryRun: true })).toMatchObject({ detail: { containers: ['web'] } });
    expect(engine.log).toEqual([]);
    const applied = await adapterFor('docker').apply(row({ kind: 'docker', config: {} }), change);
    expect(applied.detail).toMatchObject({ containers: ['web'], previous: [expect.stringMatching(/^web-before-\d{14}$/)] });
    expect(engine.log).toEqual(['POST rename web-before-<time>', 'POST create web', 'POST connect', 'POST stop', 'POST start']);
    expect(names()).toEqual(['/web-before-<time>:down', '/web:up']);
    expect(engine.boxes.get('new1')?.Config.Env).toEqual(['PATH=/bin', 'A=9', 'C=x']);
  });

  it('goes back to the old container when the new one does not stay up', async () => {
    start();
    engine.next = 'exits';
    await expect(adapterFor('docker').apply(row({ kind: 'docker', config: {} }), change)).rejects.toMatchObject({ key: 'env.error.dockerBack' });
    expect(names()).toEqual(['/web:up']);
    expect(engine.boxes.get('old1')?.Config.Env).toContain('A=1');
  });

  it('never stops the old container when the new one cannot be created', async () => {
    start();
    engine.next = 'refused';
    await expect(adapterFor('docker').apply(row({ kind: 'docker', config: {} }), change)).rejects.toMatchObject({ key: 'env.error.dockerBack' });
    expect(engine.log).not.toContain('POST stop');
    expect(names()).toEqual(['/web:up']);
  });

  it('leaves no second copy for compose, warns when there is no way back and never touches itself', async () => {
    start({ Labels: { 'com.docker.compose.project': 'shop' }, HostConfig: { AutoRemove: false } });
    expect((await adapterFor('docker').read(row({ kind: 'docker', config: {} }))).warnings).toEqual(['env.warning.compose']);
    await adapterFor('docker').apply(row({ kind: 'docker', config: { keepOld: true } }), change);
    expect(names()).toEqual(['/web:up']);
    start({ HostConfig: { AutoRemove: true } });
    expect((await adapterFor('docker').read(row({ kind: 'docker', config: {} }))).warnings).toEqual(['env.warning.autoRemove']);
    engine.next = 'exits';
    await expect(adapterFor('docker').apply(row({ kind: 'docker', config: {} }), change)).rejects.toMatchObject({ key: 'env.error.dockerLost' });
    start({ Id: `${hostname()}abcdef` });
    await expect(adapterFor('docker').apply(row({ kind: 'docker', config: {} }), change)).rejects.toMatchObject({ key: 'env.error.dockerSelf' });
    expect(engine.log).toEqual([]);
  });
});
