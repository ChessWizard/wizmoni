import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVER_PREFIX } from '@/core/onprem/model';
import { FRAME } from '@/core/remote/model';
import type * as NotifyModule from '@/services/notifications/notify';
import { newPair } from '@/services/remote/wire';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const sent = vi.hoisted(() => ({ notices: [] as { kind: string; titleKey: string }[] }));

vi.mock('@/services/notifications/notify', async (original) => ({
  ...(await original<typeof NotifyModule>()),
  notify: async (input: { kind: string; titleKey: string }) => void sent.notices.push({ kind: input.kind, titleKey: input.titleKey }),
}));

const ROUTES = ['enroll', 'hello', 'pull', 'push', 'leave', 'close'] as const;

describe.skipIf(!url)('remote access on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const PREFIX = 'remote-test';

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    crypto: await import('@/services/onprem/crypto'),
    installations: await import('@/services/onprem/installations'),
    links: await import('@/services/remote/links'),
    addresses: await import('@/services/remote/addresses'),
    repo: await import('@/services/resources/repo'),
    http: await import('@/services/net/http'),
    visible: await import('@/services/claude/visible'),
    live: await import('@/services/live/cache'),
    context: await import('@/services/remote/context'),
    view: await import('@/services/remote/view'),
    resources: await import('@/services/remote/resources'),
    agent: await import('@/services/remote/agent'),
    target: await import('@/services/environments/targets/customer-server'),
    prints: await import('@/services/environments/prints'),
  });

  const handler = async (route: string) => {
    if (route === 'enroll') return (await import('@/app/api/onprem/access/enroll/route')).POST;
    if (route === 'hello') return (await import('@/app/api/onprem/access/hello/route')).POST;
    if (route === 'pull') return (await import('@/app/api/onprem/access/pull/route')).POST;
    if (route === 'push') return (await import('@/app/api/onprem/access/push/route')).POST;
    if (route === 'leave') return (await import('@/app/api/onprem/access/leave/route')).POST;
    return (await import('@/app/api/onprem/access/close/route')).POST;
  };

  const door = createServer((message, response) => {
    const parts: Buffer[] = [];
    message.on('data', (part: Buffer) => parts.push(part));
    message.on('end', () => {
      void (async () => {
        const route = message.url?.split('/').pop() ?? '';
        if (!(ROUTES as readonly string[]).includes(route)) throw new Error(route);
        const stop = new AbortController();
        response.once('close', () => stop.abort());
        const answer = await (await handler(route))(new Request(`http://console.example.com${message.url}`, { method: 'POST', headers: Object.entries(message.headers).map(([name, value]) => [name, String(value)] as [string, string]), body: new Uint8Array(Buffer.concat(parts)), signal: stop.signal }));
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        response.end(Buffer.from(await answer.arrayBuffer()));
      })().catch(() => response.destroy());
    });
  });
  const address = () => `http://127.0.0.1:${(door.address() as AddressInfo).port}`;

  const clean = async () => {
    const { prisma } = await load();
    await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.auditEvent.deleteMany({ where: { kind: { startsWith: 'onprem.remote' } } });
  };

  beforeEach(async () => {
    sent.notices.length = 0;
    if (!door.listening) await new Promise<void>((resolve) => door.listen(0, '127.0.0.1', resolve));
    await clean();
  });

  afterAll(async () => {
    door.closeAllConnections();
    door.close();
    await clean();
  });

  const call = async (route: string, token: string | null, body: unknown = {}, headers: Record<string, string> = {}) => {
    const response = await fetch(`${address()}/api/onprem/access/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  const setUp = async (name: string, access = 'connected') => {
    const { prisma, crypto } = await load();
    const product = await prisma.product.upsert({ where: { slug: `${PREFIX}-suite` }, update: {}, create: { slug: `${PREFIX}-suite`, name: 'Orders Suite' } });
    const project = await prisma.project.create({ data: { slug: `${PREFIX}-${name}`, name, environment: 'ONPREM' } });
    const installation = await prisma.installation.create({ data: { projectId: project.id, productId: product.id, customer: name, access } });
    const issued = crypto.newToken(SERVER_PREFIX);
    const server = await prisma.installationServer.create({ data: { installationId: installation.id, name: 'core-1', role: 'core', tokenHash: crypto.digestOf(issued), prefix: issued.slice(0, 12), connectedAt: new Date() } });
    return { project, installation, server, token: issued };
  };

  type State = Record<string, unknown>;
  type Handler = (method: string, path: string, body: string) => { status?: number; body: unknown };
  type AgentChannel = { accept(): void; end(data: string): void; on(event: 'data', listener: (part: Buffer) => void): void };

  const answerWith = (channel: AgentChannel, handler: Handler) => {
    let held = Buffer.alloc(0);
    channel.accept();
    channel.on('data', (part) => {
      held = Buffer.concat([held, part]);
      const end = held.indexOf('\r\n\r\n');
      if (end === -1) return;
      const head = held.toString('latin1', 0, end);
      const length = Number(/content-length: (\d+)/i.exec(head)?.[1] ?? 0);
      if (held.length < end + 4 + length) return;
      const [method, path] = head.split(' ');
      const { status = 200, body } = handler(method, path, held.toString('utf8', end + 4));
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      channel.end(`HTTP/1.1 ${status} OK\r\ncontent-length: ${Buffer.byteLength(text)}\r\nconnection: close\r\n\r\n${text}`);
    });
  };

  const connect = async (token: string, state: State, pair = newPair(), handler: Handler = () => ({ body: 'ok' })) => {
    const enrolled = await call('enroll', token, { key: pair.publicKey.toString('base64') });
    expect(enrolled.status).toBe(200);
    const { Link, Transport } = agent as unknown as { Link: new (options: object) => { start(state: State): Promise<void>; send(type: number, stream: number, payload: Buffer): void; close(reason: string): void; done: Promise<string>; session: string }; Transport: new (address: string, proxy: string) => object };
    const open = async (given = state) => {
      const link = new Link({
        transport: new Transport(address(), ''),
        id: enrolled.body.id,
        identity: pair,
        peer: Buffer.from(String(enrolled.body.key), 'base64'),
        onOpen: (channel: AgentChannel) => answerWith(channel, handler),
        speed: () => 0,
      });
      await link.start(given);
      return link;
    };
    return { code: String(enrolled.body.code), id: String(enrolled.body.id), pair, peer: Buffer.from(String(enrolled.body.key), 'base64'), open };
  };

  const tell = (link: { send(type: number, stream: number, payload: Buffer): void }, state: State) => link.send(FRAME.state, 0, Buffer.from(JSON.stringify(state)));
  const rowOf = async (serverId: string) => (await load()).prisma.remoteLink.findUniqueOrThrow({ where: { serverId } });

  it('opens only with the token of a connected server', async () => {
    const { token } = await setUp('one');
    expect((await call('enroll', null, { key: 'x' })).status).toBe(401);
    expect((await call('enroll', `${SERVER_PREFIX}wrong`, { key: 'x' })).status).toBe(401);
    expect((await call('enroll', token, { key: 'short' })).body).toMatchObject({ code: expect.anything() });
    expect((await call('enroll', token, { key: 'short' })).status).toBe(409);
    const closed = await setUp('two', 'offline');
    expect((await call('enroll', closed.token, { key: newPair().publicKey.toString('base64') })).status).toBe(409);
  });

  it('keeps the private key encrypted and shows the same check code', async () => {
    const { server, token } = await setUp('one');
    const made = await connect(token, {});
    const row = await rowOf(server.id);
    expect(row.bridgeSecret).toMatch(/^v\d|^enc|:/);
    expect(agent.checkCode(made.pair.publicKey, made.peer)).toBe(made.code);
    expect((await load()).links.codeOfLink(row)).toBe(made.code);
    expect(sent.notices).toEqual([{ kind: 'remote.opened', titleKey: 'notif.remote.opened.title' }]);
  });

  it('answers nothing until a person confirms the code', async () => {
    const { project, server, token } = await setUp('one');
    const { links, http } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    const row = await rowOf(server.id);
    const target = `http://web.${row.key}.agent.internal/`;
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    await expect(http.httpCall(target)).rejects.toThrow(/check code/);
    await expect(links.confirmLink(project.id, server.id, 'AAAA-BBBB-CCCC-DDDD', 'Wizard')).rejects.toThrow('remote.error.code');
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    expect((await http.httpCall(target)).body).toBe('ok');
    link.close('done');
  });

  it('records what the customer allows and tells when it changes', async () => {
    const { project, server, token } = await setUp('one');
    const { prisma, links } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    await vi.waitFor(async () => expect((await rowOf(server.id)).state).toMatchObject({ allow: ['observe'] }));
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    sent.notices.length = 0;
    tell(link, { allow: ['observe', 'logs'] });
    await vi.waitFor(() => expect(sent.notices).toEqual([{ kind: 'remote.changed', titleKey: 'notif.remote.changed.title' }]));
    tell(link, { allow: ['observe', 'logs'], paused: true });
    await vi.waitFor(() => expect(sent.notices[1]).toEqual({ kind: 'remote.changed', titleKey: 'notif.remote.paused.title' }));
    const events = await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: 'onprem.remote.policy' } });
    expect(events.length).toBe(3);
    link.close('done');
  });

  it('ends for good from either side', async () => {
    const { project, server, token } = await setUp('one');
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    const { links } = await load();
    const { localInventory } = await import('@/services/security/inventory');
    const listed = async () => (await localInventory(project.id)).filter((item) => item.detail.format === 'remote').map((item) => item.name);
    expect(await listed()).toEqual(['core-1']);
    expect(await links.endLink(server.id, 'Wizard')).not.toBeNull();
    expect(await listed()).toEqual([]);
    await expect(link.done).resolves.toBeTruthy();
    await expect(made.open()).rejects.toMatchObject({ code: 'ended' });
    const again = await connect(token, { allow: ['observe'] });
    const second = await again.open();
    expect(again.id).toBe(made.id);
    expect(again.code).not.toBe(made.code);
    expect((await rowOf(server.id)).confirmedAt).toBeNull();
    sent.notices.length = 0;
    expect((await call('close', token)).body).toEqual({ closed: true });
    await expect(second.done).resolves.toBeTruthy();
    expect(sent.notices).toEqual([{ kind: 'remote.changed', titleKey: 'notif.remote.closed.title' }]);
    expect((await call('close', token)).body).toEqual({ closed: false });
  });

  it('refuses a stranger who knows only the link', async () => {
    const { token } = await setUp('one');
    const made = await connect(token, { allow: ['observe'] });
    const shake = agent.startHandshake(newPair(), made.peer, `onprem-access/1|${made.id}`, '{}');
    expect(await call('hello', null, { protocol: 1, link: made.id, message: shake.message.toString('base64') })).toMatchObject({ status: 403, body: { code: 'keys' } });
    expect(await call('hello', null, { protocol: 1, link: 'nothing', message: 'AA==' })).toMatchObject({ status: 404 });
    expect(await call('hello', null, { protocol: 9, link: made.id, message: 'AA==' })).toMatchObject({ status: 426 });
    expect(await call('pull', null, { after: 0 }, { 'x-session': 'nothing' })).toMatchObject({ status: 410 });
    expect(await call('push', null, {}, { 'x-session': 'nothing' })).toMatchObject({ status: 410 });
  });

  it('closes with the installation and with the server', async () => {
    const { project, server, token, installation } = await setUp('one');
    const { installations, prisma } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    const input = { productId: installation.productId, customer: 'one', contacts: [], language: 'en' as const, access: 'offline' as const, mode: 'customer' as const, channel: 'stable' as const, autoMail: false, notes: '', version: '' };
    await installations.updateInstallation(project.id, input);
    await expect(link.done).resolves.toBeTruthy();
    await expect(made.open()).rejects.toMatchObject({ code: 'ended' });
    await installations.updateInstallation(project.id, { ...input, access: 'connected' });
    const back = await made.open();
    await installations.closeConnection(project.id, server.id);
    await expect(back.done).resolves.toBeTruthy();
    expect((await rowOf(server.id)).endedAt).not.toBeNull();
    await installations.removeServer(project.id, server.id);
    expect(await prisma.remoteLink.count({ where: { serverId: server.id } })).toBe(0);
  });

  it('reads what could not be read again as soon as the agent is back', async () => {
    const { project, server, token } = await setUp('one');
    const { links, repo, live } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const { key } = await rowOf(server.id);
    const [theirs, ours] = [
      await repo.createResource(project.id, { kind: 'endpoint', name: 'web', config: { target: `http://web.${key}.agent.internal/health` }, intervalSec: 30, enabled: true }),
      await repo.createResource(project.id, { kind: 'endpoint', name: 'ours', config: { target: 'https://example.com' }, intervalSec: 30, enabled: true }),
    ];
    const entries = [theirs, ours].map(({ id, name }) => Object.assign(live.liveEntry({ id, projectId: project.id, kind: 'endpoint', name }), { error: 'not connected', collectedAt: 5 }));
    const first = await made.open();
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    expect(entries.map((item) => item.collectedAt)).toEqual([5, 5]);
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    expect(entries.map((item) => item.collectedAt)).toEqual([null, 5]);
    first.close('done');
    entries[0].collectedAt = 6;
    const link = await made.open();
    await vi.waitFor(() => expect(entries.map((item) => item.collectedAt)).toEqual([null, 5]));
    link.close('done');
  });

  it('tells once when the agent has been away', async () => {
    const { server, token } = await setUp('one');
    const { links } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    link.close('gone');
    await call('leave', null, {}, { 'x-session': link.session });
    sent.notices.length = 0;
    const later = Date.now() + 20 * 60_000;
    expect(await links.noticeAway()).toBe(0);
    expect(await links.noticeAway(later)).toBe(1);
    expect(await links.noticeAway(later)).toBe(0);
    expect(sent.notices).toEqual([{ kind: 'remote.away', titleKey: 'notif.remote.away.title' }]);
  });

  it('knows nothing of a server that is away, instead of calling it down', async () => {
    const { project, server, token } = await setUp('one');
    const { prisma, links, repo } = await load();
    const { collectResource } = await import('@/services/collectors/collect');
    const { runCheck } = await import('@/services/checks/runner');
    const { recentFrames } = await import('@/services/metrics/store');
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    link.close('gone');
    await call('leave', null, {}, { 'x-session': link.session });
    const { key } = await rowOf(server.id);
    const docker = { host: `http://docker.${key}.agent.internal`, composeProject: 'suite', composeService: 'web' };
    const health = { target: `http://web.${key}.agent.internal/health` };
    const resources = [
      await repo.createResource(project.id, { kind: 'api', name: 'web', config: { platform: 'docker', docker, health }, intervalSec: 60, enabled: true }),
      await repo.createResource(project.id, { kind: 'worker', name: 'jobs', config: { platform: 'docker', docker }, intervalSec: 60, enabled: true }),
      await repo.createResource(project.id, { kind: 'endpoint', name: 'page', config: { target: health.target }, intervalSec: 60, enabled: true }),
    ];
    for (const { id } of resources) {
      await collectResource(id);
      await collectResource(id);
      expect(await prisma.resourceState.findUniqueOrThrow({ where: { resourceId: id } })).toMatchObject({ status: 'UNKNOWN', lastError: expect.stringContaining('is not connected') });
      expect(await recentFrames(id, 5)).toEqual([]);
    }
    const check = await prisma.syntheticCheck.create({ data: { projectId: project.id, name: 'Web answers', kind: 'http', config: { steps: [{ name: 'home', url: health.target }] }, lastOk: true, failAfter: 1 } });
    expect((await runCheck(check)).ok).toBe(false);
    expect(await prisma.syntheticCheck.findUniqueOrThrow({ where: { id: check.id } })).toMatchObject({ lastOk: null, failures: 0, lastError: expect.stringContaining('is not connected') });
    expect(await prisma.checkRun.count({ where: { checkId: check.id } })).toBe(0);
    expect(await prisma.finding.count({ where: { projectId: project.id } })).toBe(0);
  });

  const services = [
    { name: 'orders-db', type: 'postgres', container: 'orders-db', project: 'suite', state: 'running', ports: [{ port: 5432, guard: 'postgres' }], database: 'orders' },
    { name: 'worker', title: 'Order worker', type: 'app', container: 'worker', project: 'suite', state: 'running', ports: [] },
  ];

  it('turns the services of a server into resources, each of them once', async () => {
    const { project, installation, server, token } = await setUp('one');
    const { links, view, resources, prisma } = await load();
    const made = await connect(token, { allow: ['observe'], services });
    const link = await made.open();
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    const shown = async () => (await view.remoteView(installation.id, project.id))[0].link;
    expect(await shown()).toMatchObject({ standing: 'connected', code: made.code, missing: ['agent', 'orders-db', 'worker'], machineResource: null });
    await expect(resources.addRemoteResources(project.id, server.id, [{ service: 'agent' }])).rejects.toThrow('remote.error.unconfirmed');
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    const first = await resources.addRemoteResources(project.id, server.id, [{ service: 'agent' }, { service: 'orders-db' }, { service: 'something-else' }]);
    expect(first.added.map((item) => [item.name, item.kind])).toEqual([['core-1', 'machine'], ['core-1 · orders-db', 'postgres']]);
    const second = await resources.addRemoteResources(project.id, server.id, [{ service: 'agent' }, { service: 'orders-db' }, { service: 'worker' }]);
    expect(second.added.map((item) => [item.name, item.kind])).toEqual([['core-1 · Order worker', 'worker']]);
    expect(await shown()).toMatchObject({ code: null, confirmedBy: 'Wizard', missing: [], machineResource: { name: 'core-1' }, services: [{ resource: { name: 'core-1 · orders-db' } }, { resource: { name: 'core-1 · Order worker' } }] });
    expect(JSON.stringify(await prisma.resource.findMany({ where: { projectId: project.id }, select: { config: true } }))).not.toMatch(/password"?:"[^"]/i);
    const other = await setUp('two');
    await expect(resources.addRemoteResources(other.project.id, server.id, [{ service: 'agent' }])).rejects.toThrow('remote.error.none');
    await links.endLink(server.id, 'Wizard');
    await expect(resources.addRemoteResources(project.id, server.id, [{ service: 'agent' }])).rejects.toThrow('remote.error.ended');
    expect(await shown()).toMatchObject({ standing: 'closed', endedBy: 'Wizard' });
    link.close('done');
  });

  it('adds a service as the kind that was chosen for it, and refuses one that lacks its address', async () => {
    const { project, server, token } = await setUp('one');
    const { links, resources, prisma } = await load();
    const seen = [
      { name: 'edge', type: 'app', image: 'registry.example.com/shop/edge:3', exposes: [80, 443], container: 'edge', project: 'suite', state: 'running', ports: [] },
      { name: 'auth', type: 'app', image: 'registry.example.com/shop/auth:4', exposes: [8080], container: 'auth', project: 'suite', state: 'running', ports: [] },
      { name: 'jobs', type: 'app', image: 'registry.example.com/shop/jobs:2', exposes: [], container: 'jobs', project: 'suite', state: 'running', ports: [] },
    ];
    const made = await connect(token, { allow: ['observe'], services: seen });
    await made.open();
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    await expect(resources.addRemoteResources(project.id, server.id, [{ service: 'auth', kind: 'zitadel' }])).rejects.toMatchObject({ key: 'remote.error.address' });
    expect(await prisma.resource.count({ where: { projectId: project.id } })).toBe(0);
    const { added } = await resources.addRemoteResources(project.id, server.id, [{ service: 'edge', kind: 'proxy' }, { service: 'auth', kind: 'zitadel', url: 'https://auth.example.com' }, { service: 'jobs' }]);
    expect(added.map((item) => [item.name, item.kind])).toEqual([['core-1 · edge', 'proxy'], ['core-1 · auth', 'zitadel'], ['core-1 · jobs', 'worker']]);
    expect(await prisma.resource.findFirstOrThrow({ where: { projectId: project.id, kind: 'zitadel' } })).toMatchObject({ config: { url: 'https://auth.example.com', hosting: 'self_hosted' } });
    expect((await resources.addRemoteResources(project.id, server.id, [{ service: 'edge', kind: 'webapp' }])).added).toEqual([]);
  });

  it('restarts every container of a service and none of another', async () => {
    const { project, server, token } = await setUp('one');
    const { links, agent: remote } = await load();
    const asked: string[] = [];
    const Labels = { 'com.docker.compose.service': 'worker', 'com.docker.compose.project': 'suite' };
    const list = [
      { Id: 'a'.repeat(64), Names: ['/suite-worker-1'], State: 'running', Created: 2, Labels },
      { Id: 'b'.repeat(64), Names: ['/suite-worker-2'], State: 'exited', Created: 1, Labels },
    ];
    const made = await connect(token, { allow: ['observe', 'operate'], services }, newPair(), (method, path) => {
      asked.push(`${method} ${decodeURIComponent(path)}`);
      return { body: path.startsWith('/containers/json') ? list : {} };
    });
    const link = await made.open();
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    await remote.agentContainer(project.id, server.id, 'worker', 'restart');
    expect(asked[0]).toContain('com.docker.compose.service=worker');
    expect(asked.slice(1)).toEqual([`POST /containers/${'a'.repeat(64)}/restart`]);
    asked.length = 0;
    await remote.agentContainer(project.id, server.id, 'worker', 'start');
    expect(asked.slice(1)).toEqual([`POST /containers/${'b'.repeat(64)}/start`]);
    await expect(remote.agentContainer(project.id, server.id, 'nothing', 'restart')).rejects.toMatchObject({ key: 'remote.error.service' });
    link.close('done');
  });

  it('writes settings and learns only whether a value is still its own', async () => {
    const { project, server, token } = await setUp('one');
    const { links, resources, target, prints, prisma } = await load();
    const given: string[] = [];
    const tag = prints.printOf('first');
    const made = await connect(token, { allow: ['observe', 'settings'], services }, newPair(), (method, path, body) => {
      if (method === 'GET' && path === '/settings') return { body: { names: { MODE: { tag, same: true }, LEVEL: { tag, same: false }, SECRET: {} }, at: '2027-01-10T10:00:00Z', fixed: ['IMAGE_TAG'] } };
      if (method === 'POST' && path === '/settings') {
        given.push(body);
        return { status: 202, body: { id: '0123456789abcdef01234567' } };
      }
      return { body: { state: given.length > 1 ? 'failed' : 'done', code: given.length - 1, output: given.length > 1 ? 'Not healthy with the new settings: web, worker.\n' : '' } };
    });
    const link = await made.open();
    await links.confirmLink(project.id, server.id, made.code, 'Wizard');
    const { added } = await resources.addRemoteResources(project.id, server.id, [{ service: 'agent' }]);
    const row = { projectId: project.id, config: {}, resource: await prisma.resource.findUniqueOrThrow({ where: { id: added[0].id } }) } as unknown as Parameters<typeof target.customerServerTarget.read>[0];
    const read = await target.customerServerTarget.read(row);
    expect(read.values.map((item) => [item.name, item.value, item.print])).toEqual([['MODE', null, tag], ['LEVEL', null, 'changed'], ['SECRET', null, null]]);
    const change = (name: string, dryRun: boolean) => target.customerServerTarget.apply(row, { set: [{ name, value: 'second' }], remove: [], dryRun } as unknown as Parameters<typeof target.customerServerTarget.apply>[1]);
    await expect(change('IMAGE_TAG', true)).rejects.toMatchObject({ key: 'env.error.customerServerFixed', detail: 'IMAGE_TAG' });
    await change('MODE', true);
    expect(given).toEqual([]);
    await change('MODE', false);
    expect(JSON.parse(given[0])).toEqual({ set: [{ name: 'MODE', value: 'second', tag: prints.printOf('second') }], remove: [] });
    for (const key of ['customerServerFailed', 'customerServerReturned', 'customerServerIll', 'customerServerCut']) await expect(change('MODE', false)).rejects.toMatchObject({ key: `env.error.${key}`, detail: 'web, worker' });
    link.close('done');
  }, 30_000);

  it('lets no other project use the addresses of a server', async () => {
    const one = await setUp('one');
    const two = await setUp('two');
    const { repo, addresses } = await load();
    await connect(one.token, { allow: ['observe'] });
    const { key } = await rowOf(one.server.id);
    const input = { kind: 'endpoint' as const, name: 'web', config: { target: `http://web.${key}.agent.internal/health` }, intervalSec: 30, enabled: true };
    expect(await addresses.foreignAddress(one.project.id, input.config)).toBe(false);
    await expect(repo.createResource(two.project.id, input)).rejects.toThrow('remote.error.otherProject');
    await expect(repo.createResource(one.project.id, input)).resolves.toMatchObject({ name: 'web' });
  });

  it('keeps a server out of the assistant until the customer allows it', async () => {
    const { project, server, token } = await setUp('one');
    const { prisma, repo, visible } = await load();
    const made = await connect(token, { allow: ['observe'] });
    const link = await made.open();
    const { key } = await rowOf(server.id);
    await repo.createResource(project.id, { kind: 'endpoint', name: 'web', config: { target: `http://web.${key}.agent.internal/health` }, intervalSec: 30, enabled: true });
    await repo.createResource(project.id, { kind: 'endpoint', name: 'ours', config: { target: 'https://example.com' }, intervalSec: 30, enabled: true });
    await vi.waitFor(async () => expect((await rowOf(server.id)).connectedAt).not.toBeNull());
    expect((await visible.visibleResources(project.id)).map((item) => item.name)).toEqual(['ours']);
    tell(link, { allow: ['observe', 'assistant'] });
    await vi.waitFor(async () => expect((await visible.visibleResources(project.id)).map((item) => item.name).sort()).toEqual(['ours', 'web']));
    await prisma.remoteLink.update({ where: { serverId: server.id }, data: { state: {} } });
    expect((await visible.visibleResources(project.id)).map((item) => item.name)).toEqual(['ours']);
    link.close('done');
  });
});
