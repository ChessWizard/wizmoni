import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dockerAddress, draftName, draftsOf, kindChoices, recognizeService, spotsOf, watchedOn } from '@/core/remote/drafts';
import type { RemoteService, RemoteState } from '@/core/remote/model';
import { readState } from '@/core/remote/model';
import { convertConfig, convertible } from '@/core/resources/convert';
import { canSwitchKind, configSchemaFor } from '@/core/resources/kinds';
import { looksWrong, recognize } from '@/core/resources/recognize';
import { imagesFrom, remoteImages } from '@/services/remote/images';

const fakes = vi.hoisted(() => ({ find: vi.fn(), state: vi.fn(), machine: vi.fn(), session: vi.fn() }));

vi.mock('@/services/db/client', () => ({ prisma: { resource: { findFirst: fakes.find } } }));
vi.mock('@/services/live/views', () => ({ stateOf: fakes.state }));
vi.mock('@/services/machines/monitor', () => ({ readMachine: fakes.machine }));
vi.mock('@/services/remote/tunnel', () => ({ sessionForKey: fakes.session }));

const seen = (name: string) => recognize({ name });

describe('recognition by name', () => {
  it.each(['shop-healthcheck', 'nats-healthcheck', 'heartbeat', 'acme.sh', 'acme-companion', 'orders-exporter', 'shop-db-migrate-1'])('takes %s for a helper', (name) => {
    expect(seen(name)).toMatchObject({ kind: 'worker', helper: true, reason: 'helper' });
  });

  it.each(['orders-core-service', 'edge-api', 'public-api'])('takes %s for an API', (name) => {
    expect(seen(name)).toMatchObject({ kind: 'api', helper: false });
  });

  it.each(['admin-panel', 'web-panel'])('takes %s for a web app', (name) => {
    expect(seen(name)).toMatchObject({ kind: 'webapp', helper: false });
  });

  it.each([
    ['nginx', 'nginx'],
    ['traefik', 'traefik'],
    ['caddy', 'caddy'],
    ['haproxy', 'haproxy'],
    ['shop-nginx-1', 'nginx'],
  ])('takes %s for a proxy', (name, engine) => {
    expect(seen(name)).toMatchObject({ kind: 'proxy', engine });
  });

  it.each(['zitadel', 'acme-zitadel'])('takes %s for ZITADEL', (name) => {
    expect(seen(name)).toMatchObject({ kind: 'zitadel', product: 'zitadel' });
  });

  it.each(['user-sync', 'edge-worker', 'report-reconciliation', 'nginx-log-worker'])('takes %s for a worker', (name) => {
    expect(seen(name)).toMatchObject({ kind: 'worker', helper: false, reason: 'name' });
  });

  it('does not take a database named after ZITADEL for ZITADEL', () => {
    expect(seen('zitadel-db').kind).not.toBe('zitadel');
  });

  it.each(['zitadel-db', 'orders-postgres'])('takes %s running a postgres image for PostgreSQL', (name) => {
    expect(recognize({ name, image: 'registry.acme.test:5000/library/postgres:17-alpine' })).toMatchObject({ kind: 'postgres', reason: 'image' });
  });

  it('does not guess a database from its name alone, since a reading needs its image or its login', () => {
    expect(seen('orders-postgres')).toMatchObject({ kind: 'worker', sure: false });
  });
});

describe('recognition by image, settings and ports', () => {
  it('lets the image win over the name, with or without a digest', () => {
    expect(recognize({ name: 'edge-api', image: `nginx@sha256:${'a'.repeat(64)}` })).toMatchObject({ kind: 'proxy', engine: 'nginx' });
    expect(recognize({ name: 'x', image: 'ghcr.io/zitadel/zitadel-login:v4' })).toMatchObject({ kind: 'webapp', framework: 'nextjs' });
    expect(recognize({ name: 'x', image: 'ghcr.io/zitadel/zitadel:v4' })).toMatchObject({ kind: 'zitadel' });
  });

  it('does not take an image that only starts like a known one for it', () => {
    expect(recognize({ name: 'x', image: 'acme/nginx-reports:1' }).kind).toBe('worker');
  });

  it('keeps a helper image a helper', () => {
    expect(recognize({ name: 'orders-api', image: 'prom/redis-exporter:latest' })).toMatchObject({ helper: true, kind: 'worker' });
  });

  it('reads settings names', () => {
    expect(recognize({ name: 'x', env: ['PATH', 'NEXT_PUBLIC_API'] })).toMatchObject({ kind: 'webapp', framework: 'nextjs', reason: 'settings', clue: 'NEXT_PUBLIC_API' });
  });

  it('is unsure about a port alone and says when nothing tells', () => {
    expect(recognize({ name: 'thing', ports: [9999, 8080] })).toMatchObject({ kind: 'api', reason: 'port', clue: '8080', sure: false });
    expect(recognize({ name: 'thing' })).toMatchObject({ kind: 'worker', reason: 'none', sure: false });
  });

  it('only calls a kind wrong on a solid clue', () => {
    expect(looksWrong('worker', recognize({ name: 'thing', ports: [8080] }))).toBe(false);
    expect(looksWrong('worker', seen('edge-api'))).toBe(true);
    expect(looksWrong('api', seen('admin-panel'))).toBe(false);
    expect(looksWrong('api', seen('shop-nginx'))).toBe(true);
    expect(looksWrong('api', seen('user-sync'))).toBe(false);
  });
});

describe('switching kinds', () => {
  it('allows services to change among themselves only', () => {
    expect(canSwitchKind('worker', 'zitadel')).toBe(true);
    expect(canSwitchKind('api', 'proxy')).toBe(true);
    for (const kind of ['postgres', 'redis', 'nats', 'cluster', 'stack', 'machine', 'endpoint'] as const) expect(canSwitchKind('api', kind)).toBe(false);
  });

  const docker = { host: 'tcp://10.0.0.5:2375', composeProject: 'shop', composeService: 'web' };

  it('keeps the platform, the connection name and the health check', () => {
    const api = configSchemaFor('api').parse({ platform: 'docker', docker, natsConnectionName: 'orders', latencyMs: 500, errorPct: 5, health: { target: 'https://shop.acme.test/health', timeoutMs: 900 } });
    const web = convertible('api', api, 'webapp');
    expect(web).toMatchObject({ platform: 'docker', docker, natsConnectionName: 'orders', latencyMs: 500, errorPct: 5, url: 'https://shop.acme.test', health: { target: 'https://shop.acme.test/health', timeoutMs: 900 } });
  });

  it('keeps the concurrency and rate per instance from a worker to an API', () => {
    const worker = configSchemaFor('worker').parse({ platform: 'docker', docker, concurrency: 8, perInstanceRate: 50 });
    expect(convertible('worker', worker, 'api')).toMatchObject({ concurrency: 8, perInstanceRate: 50 });
  });

  it('keeps the concurrency and rate per instance from an API to a worker', () => {
    const api = configSchemaFor('api').parse({ platform: 'docker', docker, concurrency: 8, perInstanceRate: 50 });
    expect(convertible('api', api, 'worker')).toMatchObject({ concurrency: 8, perInstanceRate: 50 });
  });

  it('keeps the latency and error limits from an API to a proxy', () => {
    const api = configSchemaFor('api').parse({ platform: 'docker', docker, latencyMs: 500, errorPct: 5 });
    expect(convertible('api', api, 'proxy')).toMatchObject({ host: 'docker', docker, latencyMs: 500, errorPct: 5 });
  });

  it('moves the address between a proxy site, a health check and an issuer', () => {
    const proxy = configSchemaFor('proxy').parse({ host: 'docker', docker, sites: [{ url: 'https://auth.acme.test/ui' }] });
    expect(convertible('proxy', proxy, 'zitadel')).toMatchObject({ url: 'https://auth.acme.test', host: 'docker', docker });
    expect(convertible('proxy', proxy, 'api')).toMatchObject({ platform: 'docker', health: { target: 'https://auth.acme.test/ui' } });
  });

  it('gives no config for ZITADEL without an address, and does not turn a cron job into an API one', () => {
    expect(convertible('worker', { platform: 'none' }, 'zitadel')).toBeNull();
    const cron = { platform: 'kubernetes', kubernetes: { workload: 'cronjob' } };
    expect(convertConfig('worker', cron, 'api')).toMatchObject({ platform: 'none', kubernetes: { workload: 'deployment' } });
    expect(convertConfig('worker', cron, 'proxy')).toMatchObject({ host: 'other' });
  });
});

const KEY = 'site1';

const service = (patch: Partial<RemoteService> & { name: string }): RemoteService => readState({ services: [{ type: 'app', container: patch.name, project: 'shop', ports: [], ...patch }] }).services[0];

describe('remote drafts', () => {
  it('drafts a kind from the image and gives each a config its schema accepts', () => {
    const list = [
      service({ name: 'edge', image: 'traefik:3', ports: [{ port: 80, guard: 'open' }] }),
      service({ name: 'auth', type: 'zitadel', address: 'https://auth.acme.test', ports: [{ port: 8080, guard: 'zitadel' }] }),
      service({ name: 'public-api', ports: [{ port: 8080, guard: 'http', paths: ['/health*'] }] }),
      service({ name: 'admin-panel', ports: [{ port: 3000, guard: 'open' }] }),
      service({ name: 'user-sync' }),
      service({ name: 'orders-db', type: 'postgres', database: 'orders', ports: [{ port: 6000, guard: 'postgres' }] }),
    ];
    const drafts = draftsOf({ services: list }, KEY);
    expect(drafts.map((draft) => draft.kind)).toEqual(['machine', 'proxy', 'zitadel', 'api', 'webapp', 'worker', 'postgres']);
    for (const draft of drafts) expect(configSchemaFor(draft.kind).safeParse(draft.config).error, draft.service).toBeUndefined();
    expect(drafts[2].config).toMatchObject({ url: 'https://auth.acme.test', internalUrl: 'http://auth.site1.agent.internal:8080' });
    expect(drafts[3].config).toMatchObject({ health: { target: 'http://public-api.site1.agent.internal:8080/health' } });
    expect(drafts[6].config).toMatchObject({ address: 'orders-db.site1.agent.internal', port: 6000, database: 'orders' });
  });

  it('uses the image found on the machine when the agent sends none', () => {
    const state = { services: [service({ name: 'gate' })] } as Pick<RemoteState, 'services'>;
    expect(draftsOf(state, KEY, new Map([['gate', 'haproxy:3']]))[1]).toMatchObject({ kind: 'proxy', config: { engine: 'haproxy' } });
    expect(recognizeService(state.services[0]).kind).toBe('worker');
  });

  it('offers a database service only its kind or a worker', () => {
    expect(kindChoices({ type: 'redis' })).toEqual(['redis', 'worker']);
    expect(kindChoices({ type: 'app' })).toContain('webapp');
    expect(spotsOf(service({ name: 'cache', type: 'redis' }), KEY)).toEqual(['redis://cache.site1.agent.internal:6379', 'http://docker.site1.agent.internal|shop|cache']);
  });

  it('knows what is already watched on this agent only', () => {
    const others = [
      { kind: 'api', config: { docker: { host: dockerAddress(KEY), composeService: 'web' } } },
      { kind: 'api', config: { docker: { host: dockerAddress('site2'), composeService: 'other' } } },
      { kind: 'worker', config: null },
    ];
    expect([...watchedOn(`x.${KEY}.agent.internal`, others)]).toEqual(['web']);
    expect([...watchedOn('db.acme.test', others)]).toEqual([]);
  });

  it('numbers a taken name within 80 characters', () => {
    expect(draftName('shop', 'web', new Set(['shop · web', 'shop · web (2)']))).toBe('shop · web (3)');
    const long = 'x'.repeat(100);
    expect(draftName('', long, new Set([long.slice(0, 80)]))).toHaveLength(80);
  });

  it('keys images by service and container name, the first one winning', () => {
    const images = imagesFrom([
      { name: 'Shop-Web-1', service: 'web', image: 'nginx:1' },
      { name: 'shop-web-2', service: 'web', image: 'caddy:2' },
      { name: 'empty', service: '', image: '' },
    ]);
    expect([...images]).toEqual([
      ['web', 'nginx:1'],
      ['shop-web-1', 'nginx:1'],
      ['shop-web-2', 'caddy:2'],
    ]);
  });
});

describe('remote images', () => {
  const state = (allow: string[] = ['observe']) => readState({ allow, services: [{ name: 'web', type: 'app' }] });
  const reading = { reading: { containers: [{ name: 'web-1', service: 'web', image: 'nginx:1' }] } };

  beforeEach(() => {
    for (const fake of Object.values(fakes)) fake.mockReset();
    fakes.find.mockResolvedValue(null);
    fakes.session.mockReturnValue({});
    fakes.machine.mockResolvedValue(reading);
  });
  afterEach(() => vi.useRealTimers());

  it('asks nothing when every app service names its image', async () => {
    const out = await remoteImages('p', 'k0', readState({ services: [{ name: 'web', type: 'app', image: 'nginx' }] }));
    expect(out.size).toBe(0);
    expect(fakes.find).not.toHaveBeenCalled();
  });

  it('does not read the machine without the observe grant', async () => {
    expect((await remoteImages('p', 'k1', state([]))).size).toBe(0);
    expect(fakes.machine).not.toHaveBeenCalled();
  });

  it('reads once and keeps the answer', async () => {
    expect((await remoteImages('p', 'k2', state())).get('web')).toBe('nginx:1');
    expect((await remoteImages('p', 'k2', state())).get('web')).toBe('nginx:1');
    expect(fakes.machine).toHaveBeenCalledTimes(1);
  });

  it('answers empty after a failed read and tries again next time', async () => {
    fakes.machine.mockRejectedValueOnce(new Error('gone'));
    expect((await remoteImages('p', 'k3', state())).size).toBe(0);
    expect((await remoteImages('p', 'k3', state())).get('web')).toBe('nginx:1');
  });

  it('does not wait more than a few seconds for a silent machine', async () => {
    vi.useFakeTimers();
    fakes.machine.mockReturnValue(new Promise(() => undefined));
    const out = remoteImages('p', 'k4', state());
    await vi.advanceTimersByTimeAsync(4_000);
    expect((await out).size).toBe(0);
  });
});
