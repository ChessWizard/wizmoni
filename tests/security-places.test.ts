import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { proxyConfigSchema } from '@/core/resources/kinds';
import type { PlaceSetup } from '@/core/security/block-places';
import type * as PlacesModule from '@/services/security/block-places';
import type * as BlocksModule from '@/services/security/blocks';
import { connect, until } from './helpers/api';
import type { Answer, FakeContainer } from './helpers/fake-proxies';
import { FakeCaddy, FakeDocker, FakeKube, FakeServer, nginxProgram } from './helpers/fake-proxies';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const OURS = '/etc/nginx/conf.d/00-wizmoni-blocked.conf';
const MAIN = 'events {}\nhttp {\n    include /etc/nginx/conf.d/*.conf;\n}\n';
const SITE = 'server {\n    listen 80;\n}\n';

class FakeTraefik extends FakeServer {
  constructor(private readonly container: () => FakeContainer) {
    super();
  }

  said: string[] = [];

  protected answer(_method: string, url: URL): Answer {
    this.calls.push(decodeURIComponent(url.pathname));
    const file = [...this.container().files.entries()].find(([path]) => path.endsWith('/wizmoni-blocked.yml'))?.[1] ?? '';
    if (!file.includes('ClientIP')) return { status: 404, json: { message: 'router not found' } };
    return { json: this.said.length ? { status: 'disabled', error: this.said } : { status: 'enabled' } };
  }
}

describe('blocking in the proxies of a project', () => {
  let prisma: PrismaClient;
  let places: typeof PlacesModule;
  let blocks: typeof BlocksModule;
  const docker = new FakeDocker();
  const caddy = new FakeCaddy();
  const kube = new FakeKube();
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    places = await import('@/services/security/block-places');
    blocks = await import('@/services/security/blocks');
    const { pauses } = await import('@/services/security/places/docker');
    pauses.reload = 0;
    pauses.traefik = 0;
    await Promise.all([docker.start(), caddy.start(), kube.start()]);
  });

  afterAll(async () => {
    await Promise.all([docker.stop(), caddy.stop(), kube.stop()]);
  });

  beforeEach(async () => {
    await prisma.securityBlock.deleteMany({});
    await prisma.securityBlockPlace.deleteMany({});
    docker.containers.length = 0;
    docker.calls.length = 0;
    caddy.calls.length = 0;
    caddy.servers = {};
    caddy.refuses = '';
    kube.calls.length = 0;
    kube.objects.clear();
    kube.forbidden = '';
  });

  async function project(settings: object = {}): Promise<string> {
    count += 1;
    const row = await prisma.project.create({ data: { slug: `places-${count}-${process.pid}`, name: `Acme ${count}`, securitySettings: settings } });
    return row.id;
  }

  const onDocker = (container: string, more: object = {}) => ({ host: 'docker', docker: { host: `tcp://127.0.0.1:${docker.port}`, container, ...more } });
  const onKube = (name: string, container = '') => ({ host: 'kubernetes', kubernetes: { apiUrl: kube.url, namespace: 'edge', workload: 'deployment', name, container } });

  async function proxy(projectId: string, engine: string, config: object): Promise<string> {
    const parsed = proxyConfigSchema.parse({ engine, sites: [], ...config });
    const row = await prisma.resource.create({ data: { projectId, kind: 'proxy', name: `front ${(count += 1)}`, config: parsed as object } });
    return row.id;
  }

  const place = (projectId: string, setup: PlaceSetup, more: { byDefault?: boolean; name?: string; alsoNow?: boolean } = {}) => places.addPlace(projectId, { setup, name: '', ...more }, 'wizard', NOW);
  const block = (projectId: string, addresses: string[], more: Partial<Parameters<typeof BlocksModule.blockAddresses>[1]> = {}, now = NOW) => blocks.blockAddresses(projectId, { addresses, reason: 'Probing', origin: 'user', by: 'wizard', ...more }, now);
  const told = async (projectId: string, count: number) => {
    const rows = () => prisma.notification.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
    const found = await until(rows, (list) => list.length >= count);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await rows()).length).toBe(count);
    return found.map((row) => ({ kind: row.kind, severity: row.severity, bodyKey: row.bodyKey, params: row.params as Record<string, unknown>, link: row.link }));
  };
  const statuses = async (projectId: string) => (await prisma.securityBlock.findMany({ where: { projectId }, orderBy: [{ address: 'asc' }] })).map((row) => [row.address, row.status]);

  function nginx(name = 'edge-nginx', files: Record<string, string> = {}, more: Partial<FakeContainer> = {}): FakeContainer {
    return docker.add({ name, command: ['nginx', '-g', 'daemon off;'], files: { '/etc/nginx/nginx.conf': MAIN, '/etc/nginx/conf.d/default.conf': SITE, ...files }, runs: nginxProgram, ...more } as Parameters<FakeDocker['add']>[0]);
  }

  async function nginxPlace(projectId: string, name = 'edge-nginx') {
    return place(projectId, { kind: 'proxy', resourceId: await proxy(projectId, 'nginx', onDocker(name)) });
  }

  describe('nginx in a container', () => {
    it('writes the rule, lets nginx test it, loads it, and takes it out again', async () => {
      const id = await project();
      const container = nginx();
      const made = await nginxPlace(id);
      expect(made).toMatchObject({ kind: 'proxy', engine: 'nginx', health: 'idle', byDefault: true });
      expect(docker.calls).toEqual([]);

      const outcome = await block(id, ['203.0.113.9', '2001:db8::7']);
      expect(outcome.added).toEqual(['203.0.113.9', '2001:db8::7']);
      expect(outcome.places[0]).toMatchObject({ health: 'working', open: 2, waiting: 0 });
      expect(outcome.blocks.map((row) => [row.status, row.appliedAt])).toEqual([['ACTIVE', NOW], ['ACTIVE', NOW]]);
      expect(container.live.get(OURS)).toContain('deny 203.0.113.9;\ndeny 2001:db8::7;');
      expect(docker.calls).toEqual(['put /etc/nginx/conf.d', 'nginx -T', 'nginx -s reload']);

      const lifted = await blocks.liftBlocks(id, { addresses: ['203.0.113.9'] }, 'wizard', NOW + MINUTE);
      expect(lifted).toEqual({ lifted: ['203.0.113.9'], left: [] });
      expect(container.live.get(OURS)).not.toContain('203.0.113.9');
      expect(await statuses(id)).toEqual([['2001:db8::7', 'ACTIVE'], ['203.0.113.9', 'REMOVED']]);

      expect(await places.removePlace(id, made.id, 'wizard', { now: NOW + 2 * MINUTE })).toEqual({ cleared: true });
      expect([...container.files.keys()].sort()).toEqual(['/etc/nginx/conf.d/default.conf', '/etc/nginx/nginx.conf']);
      expect(container.live.has(OURS)).toBe(false);
      expect(await prisma.securityBlock.count({ where: { projectId: id, status: 'ACTIVE' } })).toBe(0);
    });

    it('does nothing on a tick while everything is in place, and looks again every five minutes', async () => {
      const id = await project();
      nginx();
      await nginxPlace(id);
      await block(id, ['203.0.113.9'], { hours: 0 });
      docker.calls.length = 0;
      await places.blockTick(NOW + MINUTE);
      const early = await prisma.securityBlockPlace.findFirstOrThrow({ where: { projectId: id } });
      await places.blockTick(NOW + 6 * MINUTE);
      const later = await prisma.securityBlockPlace.findFirstOrThrow({ where: { projectId: id } });
      expect([(early.state as { checkedAt: number }).checkedAt, (later.state as { checkedAt: number }).checkedAt]).toEqual([NOW, NOW + 6 * MINUTE]);
      expect(docker.calls).toEqual([]);
    });

    it('puts everything back when nginx refuses the configuration, says why, and tries again by itself', async () => {
      const id = await project();
      const container = nginx('edge-nginx', { '/etc/nginx/conf.d/shop.conf': 'not nginx\n' });
      await nginxPlace(id);
      const outcome = await block(id, ['203.0.113.9']);
      expect(outcome.places[0]).toMatchObject({ health: 'failing', waiting: 1, state: { tries: 1, nextAt: NOW + MINUTE, problem: { key: 'security.place.problem.refused', params: { command: 'nginx -T', said: 'nginx: [emerg] unknown directive "not" in /etc/nginx/conf.d/shop.conf:1\nnginx: configuration file /etc/nginx/nginx.conf test failed' } } } });
      expect(container.files.has(OURS)).toBe(false);
      expect(docker.calls).not.toContain('nginx -s reload');
      expect(await statuses(id)).toEqual([['203.0.113.9', 'WAITING']]);

      container.files.delete('/etc/nginx/conf.d/shop.conf');
      await places.blockTick(NOW + MINUTE - 1);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'WAITING']]);
      await places.blockTick(NOW + MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ACTIVE']]);
      expect(container.live.get(OURS)).toContain('deny 203.0.113.9;');
    });

    it('tells the team once when it keeps failing, and once more when it works again', async () => {
      const id = await project();
      const container = nginx('edge-nginx', { '/etc/nginx/conf.d/shop.conf': 'not nginx\n' });
      const made = await nginxPlace(id);
      await block(id, ['203.0.113.9', '203.0.113.10']);
      await places.blockTick(NOW + MINUTE);
      expect((await places.blockPlace(id, made.id, NOW + MINUTE))?.state).toMatchObject({ tries: 2, told: false });
      await told(id, 0);
      await places.blockTick(NOW + 3 * MINUTE);
      const [broken] = await told(id, 1);
      expect(broken).toMatchObject({ kind: 'blocking.failed', severity: 'WARN', bodyKey: 'notif.blocking.failed.body', params: { place: made.resourceName, resource: made.resourceName, count: 2 }, link: expect.stringMatching(/^\/p\/places-\d+-\d+\/security\?tab=settings$/) });
      expect(broken.params.problem).toMatch(/^security\.place\.problem\.refused \{.*unknown directive/);
      await places.blockTick(NOW + 8 * MINUTE);
      expect((await places.blockPlace(id, made.id, NOW + 8 * MINUTE))?.state).toMatchObject({ tries: 4, told: true });
      await told(id, 1);

      container.files.delete('/etc/nginx/conf.d/shop.conf');
      await places.blockTick(NOW + 18 * MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.10', 'ACTIVE'], ['203.0.113.9', 'ACTIVE']]);
      expect((await told(id, 2))[1]).toMatchObject({ kind: 'blocking.restored', bodyKey: 'notif.blocking.restored.body', params: { count: 2 } });
      await places.blockTick(NOW + 24 * MINUTE);
      await told(id, 2);
    });

    it('tells the team when an address cannot be let in again', async () => {
      const id = await project();
      const container = nginx();
      await nginxPlace(id);
      await block(id, ['203.0.113.9'], { hours: 1 });
      container.files.set('/etc/nginx/conf.d/shop.conf', 'not nginx\n');
      for (const minutes of [60, 61, 63]) await places.blockTick(NOW + minutes * MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ENDING']]);
      expect(await told(id, 1)).toMatchObject([{ kind: 'blocking.failed', bodyKey: 'notif.blocking.failed.stuck', params: { count: 0 } }]);
    });

    it('does not call an address blocked when nginx never reads the file', async () => {
      const id = await project();
      const container = nginx('edge-nginx', {}, { runs: (command, self) => (command.includes('-T') ? { code: 0, output: 'nginx: the configuration file syntax is ok\n# configuration file /etc/nginx/nginx.conf:\n' } : nginxProgram(command, self)) });
      await nginxPlace(id);
      expect((await block(id, ['203.0.113.9'])).places[0].state.problem).toEqual({ key: 'security.place.problem.notRead', params: { file: OURS } });
      expect(container.files.has(OURS)).toBe(false);
    });

    it('works through a folder that is mounted for writing, and explains one that is not', async () => {
      const id = await project();
      nginx('open', {}, { sealed: true, mounts: [{ Type: 'bind', Destination: '/etc/nginx/conf.d', RW: true }] });
      nginx('shut', {}, { sealed: true, mounts: [{ Type: 'bind', Destination: '/etc/nginx/conf.d', RW: false }] });
      const open = await places.previewPlace(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onDocker('open')) });
      expect(open).toMatchObject({ sample: true, addresses: 0, twice: null, look: { where: ['open'], problem: null, test: 'nginx -T', reload: 'nginx -s reload', changes: [{ where: 'open', path: OURS, fresh: true, gone: false }] } });
      expect(open.look.notes.map((note) => note.key)).not.toContain('security.place.note.inside');
      const shut = await places.previewPlace(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onDocker('shut')) });
      expect(shut.look.problem).toEqual({ key: 'security.place.problem.readOnly', params: { place: '/etc/nginx/conf.d', file: OURS } });
      expect(docker.calls).toEqual([]);
    });

    it('writes to every container of a service and says that a file inside a container goes with it', async () => {
      const id = await project();
      const pair = [nginx('web-1', {}, { service: 'web' }), nginx('web-2', {}, { service: 'web' })];
      const resourceId = await proxy(id, 'nginx', onDocker('', { composeService: 'web' }));
      const preview = await places.previewPlace(id, { kind: 'proxy', resourceId });
      expect(preview.look.where).toEqual(['web-1', 'web-2']);
      expect(preview.look.notes.map((note) => note.key)).toContain('security.place.note.inside');
      await place(id, { kind: 'proxy', resourceId });
      await block(id, ['203.0.113.9']);
      expect(pair.map((container) => container.live.get(OURS)?.includes('deny 203.0.113.9;'))).toEqual([true, true]);
    });

    it('puts lines back that somebody took out, and stops after the third time in half an hour', async () => {
      const id = await project();
      const container = nginx();
      const made = await nginxPlace(id);
      await block(id, ['203.0.113.9'], { hours: 0 });
      const health: string[] = [];
      for (let round = 1; round <= 3; round += 1) {
        container.files.delete(OURS);
        await places.blockTick(NOW + round * 6 * MINUTE);
        expect(container.live.has(OURS)).toBe(true);
        health.push((await places.blockPlace(id, made.id, NOW + round * 6 * MINUTE))!.health);
      }
      expect(health).toEqual(['working', 'working', 'paused']);
      expect((await prisma.auditEvent.findMany({ where: { projectId: id, kind: 'security.block.restored' } })).map((event) => (event.detail as { paused: boolean }).paused)).toEqual([false, false, true]);
      expect((await told(id, 1))[0]).toMatchObject({ kind: 'blocking.failed', params: { count: 1, problem: 'msg:security.place.problem.fought' } });
      container.files.delete(OURS);
      await places.blockTick(NOW + 40 * MINUTE);
      expect(container.files.has(OURS)).toBe(false);
      const again = await places.syncPlace(made.id, { force: true, now: NOW + 41 * MINUTE });
      expect(again).toMatchObject({ paused: false, problem: null, told: false });
      expect(container.live.has(OURS)).toBe(true);
      expect((await told(id, 2))[1].kind).toBe('blocking.restored');
    });

    it('ends blocks on time in the proxy too', async () => {
      const id = await project();
      const container = nginx();
      await nginxPlace(id);
      await block(id, ['203.0.113.9'], { hours: 1 });
      await block(id, ['203.0.113.10'], { hours: 5 });
      await places.blockTick(NOW + HOUR);
      expect(await statuses(id)).toEqual([['203.0.113.10', 'ACTIVE'], ['203.0.113.9', 'EXPIRED']]);
      expect(container.live.get(OURS)).not.toContain('203.0.113.9;');
      expect(container.live.get(OURS)).toContain('deny 203.0.113.10;');
    });

    it('keeps the addresses of another project that shares the proxy', async () => {
      const [one, two] = [await project(), await project()];
      const container = nginx();
      const [first, second] = [await nginxPlace(one), await nginxPlace(two)];
      await block(one, ['203.0.113.9', '203.0.113.20']);
      await block(two, ['203.0.113.9']);
      await blocks.liftBlocks(one, { addresses: ['203.0.113.9'] }, 'wizard', NOW);
      expect(container.live.get(OURS)).toContain('deny 203.0.113.9;');
      await places.removePlace(one, first.id, 'wizard', { now: NOW });
      expect(container.live.get(OURS)?.match(/^deny .*;$/gm)).toEqual(['deny 203.0.113.9;']);
      await places.removePlace(two, second.id, 'wizard', { now: NOW });
      expect(container.live.has(OURS)).toBe(false);
    });
  });

  describe('HAProxy in a container', () => {
    const CONFIG = '/usr/local/etc/haproxy/haproxy.cfg';
    const TEXT = 'defaults\n  mode http\nfrontend web\n  bind :80\n  default_backend shop\nbackend shop\n  server one shop:8080\n';
    const program = (command: string[]) => (command[0] === 'haproxy' ? { code: 0, output: 'Configuration file is valid\n' } : null);

    it('writes the list, tests the configuration and reloads by signal', async () => {
      const id = await project();
      const container = docker.add({ name: 'edge-haproxy', command: ['docker-entrypoint.sh', 'haproxy', '-f', CONFIG], files: { [CONFIG]: TEXT }, runs: program });
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'haproxy', onDocker('edge-haproxy')) });
      await block(id, ['203.0.113.9']);
      expect(docker.calls).toContain(`haproxy -c -f ${CONFIG}`);
      expect(docker.calls[docker.calls.length - 1]).toBe('signal HUP');
      expect(container.live.get('/usr/local/etc/haproxy/wizmoni-blocked.lst')).toContain('203.0.113.9\n');
      expect(container.live.get(CONFIG)).toContain('tcp-request connection reject if { src -f /usr/local/etc/haproxy/wizmoni-blocked.lst } # wizmoni');
      expect([...container.files.keys()].some((path) => path.includes('draft'))).toBe(false);
      docker.calls.length = 0;
      await block(id, ['203.0.113.10'], {}, NOW + MINUTE);
      expect(docker.calls.filter((call) => call.startsWith('cp'))).toEqual([]);
    });

    it('starts a container that stopped with its old files and leaves the place alone after that', async () => {
      const id = await project();
      const container = docker.add({
        name: 'edge-haproxy',
        command: ['docker-entrypoint.sh', 'haproxy', '-f', CONFIG],
        files: { [CONFIG]: TEXT },
        runs: program,
        signalled: (_signal, self) => {
          self.running = false;
        },
      });
      const made = await place(id, { kind: 'proxy', resourceId: await proxy(id, 'haproxy', onDocker('edge-haproxy')) });
      const outcome = await block(id, ['203.0.113.9']);
      expect(outcome.places[0]).toMatchObject({ health: 'paused', state: { nextAt: null, problem: { key: 'security.place.problem.stopped', params: { name: 'edge-haproxy' } } } });
      expect(container.running).toBe(true);
      expect(Object.fromEntries(container.live)).toEqual({ [CONFIG]: TEXT });
      docker.calls.length = 0;
      await places.blockTick(NOW + 3 * HOUR);
      expect(docker.calls).toEqual([]);
      expect((await places.blockPlace(id, made.id, NOW))?.health).toBe('paused');
    });
  });

  describe('Traefik in a container', () => {
    async function traefik(id: string) {
      const container = docker.add({ name: 'edge-traefik', image: 'traefik:v3.3.0', command: ['traefik', '--providers.file.directory=/rules'], files: {}, folders: ['/rules'], mounts: [{ Type: 'bind', Destination: '/rules', RW: true }] });
      const api = new FakeTraefik(() => container);
      await api.start();
      const resourceId = await proxy(id, 'traefik', { ...onDocker('edge-traefik'), statusUrl: `${api.url}/metrics` });
      return { container, api, resourceId };
    }

    it('counts an address as blocked once Traefik shows the router', async () => {
      const id = await project();
      const { container, api, resourceId } = await traefik(id);
      await place(id, { kind: 'proxy', resourceId });
      expect((await block(id, ['203.0.113.9'])).places[0].health).toBe('working');
      expect(api.calls).toEqual(['/api/http/routers/wizmoni-blocked@file']);
      expect(container.files.get('/rules/wizmoni-blocked.yml')).toContain('ClientIP(`203.0.113.9`)');
      await blocks.liftBlocks(id, { addresses: ['203.0.113.9'] }, 'wizard', NOW);
      expect(container.files.get('/rules/wizmoni-blocked.yml')).toContain('No address is blocked now');
      await api.stop();
    });

    it('takes the file away again when Traefik refuses the router', async () => {
      const id = await project();
      const { container, api, resourceId } = await traefik(id);
      api.said = ['error while adding rule ClientIP'];
      await place(id, { kind: 'proxy', resourceId });
      expect((await block(id, ['203.0.113.9'])).places[0].state.problem).toEqual({ key: 'security.place.problem.refused', params: { command: 'Traefik', said: 'error while adding rule ClientIP' } });
      expect([...container.files.keys()]).toEqual([]);
      await api.stop();
    });
  });

  describe('Caddy', () => {
    const route = { match: [{ host: ['shop.acme.test'] }], handle: [{ handler: 'reverse_proxy' }] };

    it('puts its route first, again and again on the newest configuration', async () => {
      const id = await project();
      caddy.servers = { srv0: { listen: [':443'], routes: [route] }, srv1: { listen: [':80'] } };
      caddy.meanwhile = () => {
        caddy.servers!.srv0.routes!.push({ '@id': 'added-by-somebody-else' });
      };
      const made = await place(id, { kind: 'proxy', resourceId: await proxy(id, 'caddy', { statusUrl: `${caddy.url}/metrics` }) });
      const outcome = await block(id, ['203.0.113.9']);
      expect(outcome.places[0].health).toBe('working');
      expect(caddy.servers.srv0.routes!.map((item) => item['@id'] ?? 'own')).toEqual(['wizmoni-blocked-srv0', 'own', 'added-by-somebody-else']);
      expect(caddy.servers.srv1.routes).toHaveLength(1);
      expect(caddy.calls).toHaveLength(3);
      await places.removePlace(id, made.id, 'wizard', { now: NOW });
      expect(caddy.servers.srv0.routes!.map((item) => item['@id'] ?? 'own')).toEqual(['own', 'added-by-somebody-else']);
    });

    it('repeats what Caddy says when it refuses, and asks for its API when there is none', async () => {
      const id = await project();
      caddy.servers = { srv0: { routes: [] } };
      caddy.refuses = 'loading new config: bad matcher';
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'caddy', { statusUrl: caddy.url }) });
      expect((await block(id, ['203.0.113.9'])).places[0].state.problem).toEqual({ key: 'security.place.problem.refused', params: { command: 'Caddy', said: 'loading new config: bad matcher' } });
      const without = await places.previewPlace(id, { kind: 'proxy', resourceId: await proxy(id, 'caddy', {}) });
      expect(without.look.problem).toMatchObject({ key: 'security.place.problem.caddyApi', code: { lang: 'caddy' } });
    });
  });

  describe('Kubernetes', () => {
    it('adds to the list ingress-nginx reads without a restart, and leaves what others wrote', async () => {
      const id = await project();
      const map = kube.config('edge', 'ingress-controller', { 'block-cidrs': '192.0.2.0/24', 'proxy-body-size': '8m' });
      kube.workload('edge', 'ingress', { name: 'controller', image: 'registry.k8s.io/ingress-nginx/controller:v1.14.0', args: ['/nginx-ingress-controller', '--configmap=$(POD_NAMESPACE)/ingress-controller'] });
      const made = await place(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onKube('ingress')) });
      expect((await block(id, ['203.0.113.9'])).places[0].health).toBe('working');
      expect(kube.data(map)).toEqual({ 'block-cidrs': '192.0.2.0/24,203.0.113.9', 'proxy-body-size': '8m' });
      expect(kube.calls).toEqual([`PATCH ${map}`]);
      await places.removePlace(id, made.id, 'wizard', { now: NOW });
      expect(kube.data(map)).toEqual({ 'block-cidrs': '192.0.2.0/24', 'proxy-body-size': '8m' });
    });

    const sites = () => {
      const map = kube.config('edge', 'web-sites', { 'default.conf': SITE });
      const workload = kube.workload('edge', 'web', { name: 'web', image: 'nginx:1.29', volumeMounts: [{ name: 'sites', mountPath: '/etc/nginx/conf.d' }] }, [{ name: 'sites', configMap: { name: 'web-sites' } }]);
      return { map, workload };
    };

    it('starts the pods anew after writing a ConfigMap and waits until they are up', async () => {
      const id = await project();
      const { map, workload } = sites();
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onKube('web')) });
      const outcome = await block(id, ['203.0.113.9'], { hours: 0 });
      expect(outcome.places[0]).toMatchObject({ health: 'waiting', state: { pending: true, problem: null } });
      expect(kube.data(map)?.['00-wizmoni-blocked.conf']).toContain('deny 203.0.113.9;');
      expect(kube.calls).toEqual([`PATCH ${map}`, `PATCH ${workload}`]);
      kube.roll(workload, { updated: 1, available: 2 });
      await places.blockTick(NOW + MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'WAITING']]);
      kube.roll(workload, { updated: 2, available: 2 });
      await places.blockTick(NOW + 2 * MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ACTIVE']]);
      expect(kube.calls).toHaveLength(2);
    });

    it('takes the lines out again when the new pods do not come up', async () => {
      const id = await project();
      const { map, workload } = sites();
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onKube('web')) });
      await block(id, ['203.0.113.9'], { hours: 0 });
      kube.roll(workload, { updated: 1, available: 1 });
      await places.blockTick(NOW + 5 * MINUTE);
      expect(kube.data(map)).toHaveProperty(['00-wizmoni-blocked.conf']);
      await places.blockTick(NOW + 11 * MINUTE);
      expect(kube.data(map)).toEqual({ 'default.conf': SITE });
      const [row] = await places.blockPlaces(id, NOW + 11 * MINUTE);
      expect(row).toMatchObject({ health: 'paused', state: { problem: { key: 'security.place.problem.rollout', params: { name: 'edge/web' } } } });
    });

    it('creates, changes and deletes the objects Traefik watches', async () => {
      const id = await project();
      kube.workload('edge', 'traefik', { name: 'traefik', image: 'traefik:v3.3', args: ['--providers.kubernetescrd'] });
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'traefik', onKube('traefik')) });
      await block(id, ['203.0.113.9']);
      const base = '/apis/traefik.io/v1alpha1/namespaces/edge';
      const objects = () => [...kube.objects.keys()].filter((path) => path.startsWith(base)).sort();
      expect(objects()).toEqual([`${base}/ingressroutes/wizmoni-blocked`, `${base}/ingressroutes/wizmoni-blocked-tls`, `${base}/middlewares/wizmoni-blocked`]);
      kube.calls.length = 0;
      await block(id, ['203.0.113.10'], {}, NOW + MINUTE);
      expect(kube.calls).toEqual([`PATCH ${base}/ingressroutes/wizmoni-blocked`, `PATCH ${base}/ingressroutes/wizmoni-blocked-tls`]);
      await blocks.liftBlocks(id, { addresses: ['203.0.113.9', '203.0.113.10'] }, 'wizard', NOW + MINUTE);
      expect(objects()).toEqual([]);
    });

    it('names a missing right in the words of the cluster', async () => {
      const id = await project();
      sites();
      kube.forbidden = 'configmaps "web-sites" is forbidden: User "wizmoni" cannot patch resource "configmaps"';
      await place(id, { kind: 'proxy', resourceId: await proxy(id, 'nginx', onKube('web')) });
      const { problem } = (await block(id, ['203.0.113.9'])).places[0].state;
      expect(problem?.key).toBe('security.place.problem.forbidden');
      expect(String(problem?.params?.said)).toContain('cannot patch resource');
    });
  });

  describe('choosing places', () => {
    const list = (reader: 'nginx' | 'other' = 'other'): PlaceSetup => ({ kind: 'list', reader });

    it('blocks in the places marked for it, or in the ones named', async () => {
      const id = await project();
      const always = await place(id, list(), { name: 'Always' });
      const seldom = await place(id, list(), { name: 'Seldom', byDefault: false });
      const where = async (address: string) => (await prisma.securityBlock.findMany({ where: { projectId: id, address } })).map((row) => row.placeId);
      await block(id, ['203.0.113.1']);
      await block(id, ['203.0.113.2'], { placeIds: [seldom.id] });
      await block(id, ['203.0.113.3'], { placeIds: [] });
      expect([await where('203.0.113.1'), await where('203.0.113.2'), await where('203.0.113.3')]).toEqual([[always.id], [seldom.id], [null]]);
      await expect(block(id, ['203.0.113.4'], { placeIds: ['gone'] })).rejects.toMatchObject({ key: 'security.block.error.place' });
      const both = await block(id, ['203.0.113.1'], { placeIds: [always.id, seldom.id] });
      expect(both.added).toEqual(['203.0.113.1']);
      expect((await where('203.0.113.1')).sort()).toEqual([always.id, seldom.id].sort());
      expect(await blocks.blockedCount(id)).toBe(3);
    });

    it('keeps a record without a place, extends it, and says what it refuses', async () => {
      const id = await project({ watch: { allow: ['198.51.100.0/24'] } });
      const first = await block(id, ['203.0.113.9', ' 203.0.113.9/32 ', '10.0.0.8', '198.51.100.7', '104.16.0.1', '203.0.113.77'], { own: '203.0.113.77', hours: 1 });
      expect(first.added).toEqual(['203.0.113.9']);
      expect(first.refused.map((item) => [item.address, item.key.split('.').pop(), item.params.front])).toEqual([['10.0.0.8', 'private', undefined], ['198.51.100.7', 'allowed', undefined], ['104.16.0.1', 'front', 'Cloudflare'], ['203.0.113.77', 'own', undefined]]);
      expect(first.blocks[0]).toMatchObject({ method: 'manual', status: 'ACTIVE', placeId: null });
      expect((await block(id, ['203.0.113.9'], { hours: 1 })).refused[0].key).toBe('security.block.refusal.already');
      expect((await block(id, ['203.0.113.9'], { hours: 48 })).extended).toEqual(['203.0.113.9']);
      expect(await blocks.extendBlocks(id, ['203.0.113.9'], 0, NOW)).toEqual(['203.0.113.9']);
      expect((await blocks.listBlocks(id))[0].expiresAt).toBeNull();
      await blocks.liftBlocks(id, { addresses: ['203.0.113.9'] }, 'wizard', NOW);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'REMOVED']]);
    });

    it('limits what is blocked by itself, not what a person blocks', async () => {
      const id = await project({ blocking: { hours: 24, perHour: 2 } });
      const auto = await block(id, ['203.0.113.1', '203.0.113.2', '203.0.113.3'], { origin: 'flow' });
      expect([auto.added.length, auto.refused.map((item) => item.key)]).toEqual([2, ['security.block.refusal.tooMany']]);
      expect((await block(id, ['203.0.113.3'])).added).toHaveLength(1);
      expect((await block(id, ['203.0.113.4'], { origin: 'flow' }, NOW + HOUR + 1)).added).toHaveLength(1);
    });

    it('adds a place with what is blocked already, once per target, and only for proxies of the project', async () => {
      const id = await project();
      const container = nginx();
      await block(id, ['203.0.113.9'], { hours: 2 });
      const resourceId = await proxy(id, 'nginx', onDocker('edge-nginx'));
      const made = await place(id, { kind: 'proxy', resourceId }, { alsoNow: true });
      expect(made).toMatchObject({ health: 'working', open: 1 });
      expect(container.live.get(OURS)).toContain('deny 203.0.113.9;');
      expect((await blocks.listBlocks(id)).map((row) => [row.method, row.expiresAt]).sort()).toEqual([['manual', NOW + 2 * HOUR], ['proxy', NOW + 2 * HOUR]]);
      await expect(place(id, { kind: 'proxy', resourceId })).rejects.toMatchObject({ key: 'security.place.error.twice' });
      expect((await places.previewPlace(id, { kind: 'proxy', resourceId })).twice).toBe(made.id);
      await expect(place(await project(), { kind: 'proxy', resourceId })).rejects.toMatchObject({ key: 'security.place.error.resource' });
      const cache = await prisma.resource.create({ data: { projectId: id, kind: 'redis', name: 'cache', config: {} } });
      await expect(place(id, { kind: 'proxy', resourceId: cache.id })).rejects.toMatchObject({ key: 'security.place.error.resource' });
      expect((await places.proxyOptions(id)).map((item) => item.engine)).toEqual(['nginx']);
    });

    it('renames a place but does not turn it into another one', async () => {
      const id = await project();
      nginx();
      const resourceId = await proxy(id, 'nginx', onDocker('edge-nginx'));
      const made = await place(id, { kind: 'proxy', resourceId });
      expect(await places.editPlace(id, made.id, { setup: { kind: 'proxy', resourceId }, name: 'Front door', byDefault: false })).toMatchObject({ name: 'Front door', byDefault: false });
      const other = await proxy(id, 'nginx', onDocker('other'));
      await expect(places.editPlace(id, made.id, { setup: { kind: 'proxy', resourceId: other }, name: '', byDefault: true })).rejects.toMatchObject({ key: 'security.place.error.other' });
      expect(await places.editPlace(await project(), made.id, { setup: { kind: 'proxy', resourceId }, name: '', byDefault: true })).toBeNull();
    });

    it('forgets a place it cannot reach only when asked to, and says so', async () => {
      const id = await project();
      const made = await nginxPlace(id, 'gone');
      const broken = await prisma.resource.findFirstOrThrow({ where: { projectId: id } });
      await prisma.resource.update({ where: { id: broken.id }, data: { config: proxyConfigSchema.parse({ engine: 'nginx', sites: [], host: 'docker', docker: { host: 'tcp://127.0.0.1:1', container: 'gone' } }) as object } });
      await block(id, ['203.0.113.9']);
      await expect(places.removePlace(id, made.id, 'wizard', { now: NOW })).rejects.toMatchObject({ problem: { key: 'security.place.problem.said' } });
      expect(await places.removePlace(id, made.id, 'wizard', { anyway: true, now: NOW })).toEqual({ cleared: false });
      expect(await statuses(id)).toEqual([['203.0.113.9', 'REMOVED']]);
    });

    it('cleans the proxies of a resource or a project before it goes', async () => {
      const id = await project();
      const container = nginx();
      const made = await nginxPlace(id);
      await block(id, ['203.0.113.9']);
      expect(await places.leavePlaces({ resourceId: made.resourceId! }, 'wizard')).toEqual({ left: 0 });
      expect(container.live.has(OURS)).toBe(false);
      expect(await places.blockPlaces(id)).toEqual([]);
    });
  });

  describe('a list servers read', () => {
    const read = (id: string, url: string, more: { confirm?: boolean; seen?: string | null; format?: 'text' | 'json' | 'traefik'; key?: string } = {}, now = NOW) => places.readBlockedList(id, { key: more.key ?? new URL(url).searchParams.get('key')!, format: more.format ?? 'text', confirm: more.confirm ?? false, seen: more.seen ?? null, from: '203.0.113.50' }, now);

    it('is given out with its key only, and is in place once a server says that it has it', async () => {
      const id = await project();
      const made = await place(id, { kind: 'list', reader: 'nginx' });
      expect(made.health).toBe('unread');
      const counts = async () => {
        const row = await places.blockPlace(id, made.id, NOW);
        return [row?.blocked, row?.waiting, row?.open];
      };
      await block(id, ['203.0.113.9']);
      expect(await counts()).toEqual([0, 1, 1]);
      const access = (await places.listAccess(id, made.id))!;
      expect(access.url).toMatch(new RegExp(`^https://console\\.acme\\.test/api/security/blocked/${made.id}\\?key=[\\w-]{43}&format=text$`));
      expect(access.setup[0]).toMatchObject({ lang: 'bash' });
      expect(access.removal).toBeTruthy();
      expect(await read(made.id, access.url!, { key: 'x'.repeat(43) })).toBeNull();
      expect(await read('nope', access.url!)).toBeNull();

      const first = (await read(made.id, access.url!, { confirm: true }))!;
      expect([first.status, first.body]).toEqual([200, '203.0.113.9\n']);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'WAITING']]);
      const second = (await read(made.id, access.url!, { confirm: true, seen: first.tag }, NOW + MINUTE))!;
      expect([second.status, second.body]).toEqual([304, '']);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ACTIVE']]);
      expect(await counts()).toEqual([1, 0, 1]);
      expect((await places.blockPlace(id, made.id, NOW + MINUTE))?.health).toBe('working');
      expect((await places.blockPlace(id, made.id, NOW + 20 * MINUTE))?.health).toBe('silent');

      await blocks.liftBlocks(id, { addresses: ['203.0.113.9'] }, 'wizard', NOW + 2 * MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ENDING']]);
      expect(await counts()).toEqual([1, 1, 0]);
      const third = (await read(made.id, access.url!, { confirm: true, seen: first.tag }, NOW + 3 * MINUTE))!;
      expect([third.status, third.body]).toEqual([200, '']);
      await read(made.id, access.url!, { confirm: true, seen: third.tag }, NOW + 4 * MINUTE);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'REMOVED']]);
      expect(await counts()).toEqual([0, 0, 0]);
    });

    it('is missed once no server reads it any more, but only while it holds something', async () => {
      const id = await project();
      const made = await place(id, { kind: 'list', reader: 'other' });
      const { url } = (await places.listAccess(id, made.id))!;
      await read(made.id, url!);
      await places.blockTick(NOW + 20 * MINUTE);
      await told(id, 0);
      await block(id, ['203.0.113.9'], { hours: 0 }, NOW + 20 * MINUTE);
      await read(made.id, url!, {}, NOW + 21 * MINUTE);
      await places.blockTick(NOW + 30 * MINUTE);
      await told(id, 0);
      await places.blockTick(NOW + 32 * MINUTE);
      await places.blockTick(NOW + 33 * MINUTE);
      expect(await told(id, 1)).toMatchObject([{ kind: 'blocking.failed', params: { place: 'msg:security.block.method.list', count: 1, problem: 'msg:security.place.healthHint.silent' } }]);
      await read(made.id, url!, {}, NOW + 34 * MINUTE);
      await read(made.id, url!, {}, NOW + 34 * MINUTE + 1);
      expect((await told(id, 2))[1]).toMatchObject({ kind: 'blocking.restored', params: { count: 1 } });
      expect((await places.blockPlace(id, made.id, NOW + 34 * MINUTE))?.health).toBe('working');
    });

    it('counts as in place when it is given out to a reader that cannot answer back', async () => {
      const id = await project();
      const made = await place(id, { kind: 'list', reader: 'other' });
      await block(id, ['203.0.113.9'], { hours: 1 });
      const { url } = (await places.listAccess(id, made.id))!;
      const answer = (await read(made.id, url!, { format: 'json' }))!;
      expect([answer.type, JSON.parse(answer.body)]).toEqual([expect.stringContaining('application/json'), expect.objectContaining({ addresses: ['203.0.113.9'] })]);
      expect(await statuses(id)).toEqual([['203.0.113.9', 'ACTIVE']]);
      expect(JSON.parse((await read(made.id, url!, { format: 'traefik' }))!.body)).toHaveProperty('http.routers');
      expect((await read(made.id, url!, {}, NOW + HOUR))?.body).toBe('');
    });

    it('stops answering to the old address after a new one is made', async () => {
      const id = await project();
      const made = await place(id, { kind: 'list', reader: 'other' });
      const before = (await places.listAccess(id, made.id))!.url!;
      expect(await places.renewListKey(id, made.id)).toBe(true);
      const after = (await places.listAccess(id, made.id))!.url!;
      expect(after).not.toBe(before);
      expect(await read(made.id, before)).toBeNull();
      expect((await read(made.id, after))?.status).toBe(200);
      expect(await places.renewListKey(await project(), made.id)).toBe(false);
    });
  });

  describe('settings of earlier versions', () => {
    it('become places of their own, once, with the blocks they hold', async () => {
      const id = await project({ blocking: { method: 'gcp_firewall', account: 'acme-shop', network: 'default', policy: '', credentialId: null, hours: 12, perHour: 5 } });
      const old = { projectId: id, reason: 'old', origin: 'user', createdBy: 'wizard', status: 'ACTIVE' };
      await prisma.securityBlock.createMany({
        data: [
          { ...old, address: '203.0.113.9', method: 'gcp_firewall', target: { account: 'acme-shop', network: 'default' } },
          { ...old, address: '203.0.113.10', method: 'cloud_armor', target: { account: 'acme-shop', policy: 'edge', priority: 100 } },
          { ...old, address: '203.0.113.11', method: 'manual', target: {} },
        ],
      });
      const rows = await places.blockPlaces(id);
      expect(rows.map((row) => [row.kind, row.account, row.network || row.policy, row.byDefault, row.open]).sort()).toEqual([['cloud_armor', 'acme-shop', 'edge', false, 1], ['gcp_firewall', 'acme-shop', 'default', true, 1]]);
      expect((await places.blockPlaces(id)).map((row) => row.id).sort()).toEqual(rows.map((row) => row.id).sort());
      const { securitySettings } = await prisma.project.findUniqueOrThrow({ where: { id } });
      expect((securitySettings as { blocking: object }).blocking).toEqual({ hours: 12, perHour: 5 });
      expect(await prisma.securityBlock.count({ where: { projectId: id, placeId: null } })).toBe(1);
    });
  });
});
