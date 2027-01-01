import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import { listVersion } from '@/core/security/block-lists';
import type { PlaceName, PlaceState } from '@/core/security/block-places';
import { FOUGHT_AFTER, UNREAD_MS, VERIFY_MS, addressStanding, blockStanding, fought, nextTry, placeDue, placeHealth, placeOfOldSettings, placeTitle, readPlaceState, recentOnes } from '@/core/security/block-places';
import { proxyConfigSchema } from '@/core/resources/kinds';
import { connect } from './helpers/api';
import type { FakeContainer } from './helpers/fake-proxies';
import { FakeDocker, nginxProgram } from './helpers/fake-proxies';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null; claims: object }, from: '192.0.2.44' }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => 'en') }));
vi.mock('next/headers', async (original) => ({ ...(await original<object>()), headers: vi.fn(async () => new Headers({ 'x-forwarded-for': `10.0.0.9, ${fake.from}` })) }));
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const OURS = '/etc/nginx/conf.d/00-wizmoni-blocked.conf';

describe('the rules of a place', () => {
  const state = (over: Partial<PlaceState> = {}): PlaceState => readPlaceState({ checkedAt: NOW, ...over });
  const problem = { key: 'security.place.problem.engine' };

  it('says how a place is doing, the worst first', () => {
    const health = (over: Partial<PlaceState>, open = 1, waiting = 0) => placeHealth({ kind: 'proxy', state: state(over), open, waiting }, NOW);
    expect([health({ paused: true, problem }), health({ problem }), health({}, 1, 1), health({}), health({}, 0)]).toEqual(['paused', 'failing', 'waiting', 'working', 'idle']);
    const list = (at: number | null, open = 1) => placeHealth({ kind: 'list', state: state({ read: at === null ? null : { at, from: '192.0.2.1', version: 'v' } }), open, waiting: 1 }, NOW);
    expect([list(null), list(NOW - UNREAD_MS - 1), list(NOW - MINUTE)]).toEqual(['unread', 'silent', 'waiting']);
  });

  it('does not call an address blocked while its place does not work or is no longer checked', () => {
    expect((['failing', 'paused', 'unread', 'silent', 'waiting', 'working', undefined] as const).map((health) => blockStanding('WAITING', health))).toEqual(['stuck', 'stuck', 'stuck', 'stuck', 'WAITING', 'WAITING', 'WAITING']);
    expect((['paused', 'failing', 'working', undefined] as const).map((health) => blockStanding('ACTIVE', health))).toEqual(['unsure', 'ACTIVE', 'ACTIVE', 'ACTIVE']);
    expect(blockStanding('REMOVED', 'paused')).toBe('REMOVED');
    expect([addressStanding(['ACTIVE', 'ACTIVE']), addressStanding(['ACTIVE', 'stuck']), addressStanding(['WAITING', 'ACTIVE']), addressStanding(['ACTIVE', 'unsure']), addressStanding(['unsure', 'WAITING']), addressStanding(['ENDING', 'ACTIVE']), addressStanding(['EXPIRED'])]).toEqual([
      'ACTIVE',
      'partly',
      'partly',
      'ACTIVE',
      'WAITING',
      'ACTIVE',
      'EXPIRED',
    ]);
  });

  it('looks after a place when something waits, when it is time to try again, and now and then while it holds something', () => {
    const due = (over: Partial<PlaceState>, open = 1, waiting = 0) => placeDue({ kind: 'proxy', state: state(over), open, waiting }, NOW);
    expect([due({}), due({ checkedAt: NOW - VERIFY_MS }), due({ checkedAt: NOW - VERIFY_MS }, 0), due({}, 1, 1), due({ pending: true })]).toEqual([false, true, false, true, true]);
    expect([due({ nextAt: NOW + 1 }, 1, 1), due({ nextAt: NOW }, 1, 1), due({ paused: true }, 1, 1)]).toEqual([false, true, false]);
    expect(placeDue({ kind: 'list', state: state(), open: 1, waiting: 1 }, NOW)).toBe(false);
  });

  it('waits longer after every failure, up to an hour', () => {
    expect([0, 1, 2, 3, 7, 50].map((tries) => (nextTry(tries, NOW) - NOW) / MINUTE)).toEqual([1, 1, 2, 5, 60, 60]);
  });

  it('gives up against something that keeps undoing it, but forgets old times', () => {
    const times = (minutes: number[]) => minutes.map((ago) => NOW - ago * MINUTE);
    expect([fought(times([25, 12, 1]), NOW), fought(times([31, 12, 1]), NOW), fought([], NOW)]).toEqual([true, false, false]);
    expect(recentOnes(times([90, 31, 12, 1]), NOW)).toEqual(times([12, 1]));
    expect(FOUGHT_AFTER).toBe(3);
  });

  it('calls a place by its name, or by what it stands for', () => {
    const place = (over: Partial<PlaceName>): PlaceName => ({ kind: 'proxy', name: '', resourceName: null, account: 'acme-shop', network: 'default', policy: 'edge', ...over });
    const say = (key: string) => key;
    expect([place({ name: 'Front door' }), place({ resourceName: 'edge-nginx' }), place({}), place({ kind: 'list' }), place({ kind: 'gcp_firewall' }), place({ kind: 'cloud_armor' })].map((item) => placeTitle(item, say))).toEqual([
      'Front door',
      'edge-nginx',
      'security.block.method.proxy',
      'security.block.method.list',
      'acme-shop · default',
      'acme-shop · edge',
    ]);
  });

  it('reads the one place earlier versions kept, and whatever state is left of a broken one', () => {
    expect(placeOfOldSettings({ method: 'gcp_firewall', account: 'acme-shop', network: 'default', hours: 9 })).toEqual({ kind: 'gcp_firewall', credentialId: null, account: 'acme-shop', network: 'default' });
    expect([placeOfOldSettings({ method: 'manual' }), placeOfOldSettings({ method: 'cloud_armor', account: 'acme-shop', policy: '' }), placeOfOldSettings(null), placeOfOldSettings({ method: 'gcp_firewall', account: '' })]).toEqual([null, null, null, null]);
    expect(readPlaceState('broken')).toMatchObject({ paused: false, tries: 0, putBack: [], read: null });
    expect(readPlaceState({ paused: true, tries: 'many', putBack: [1, 'x'] })).toMatchObject({ paused: true, tries: 0, putBack: [1] });
  });
});

describe('blocking from the panel', () => {
  let prisma: PrismaClient;
  const docker = new FakeDocker();
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    const { pauses } = await import('@/services/security/places/docker');
    pauses.reload = 0;
    await docker.start();
  });

  afterAll(() => docker.stop());

  beforeEach(() => {
    docker.containers.length = 0;
    docker.calls.length = 0;
    fake.user = null;
  });

  const actions = () => import('@/features/security/block-actions');

  async function setup(role: Role = 'ADMIN', files: Record<string, string> = {}): Promise<{ projectId: string; resourceId: string; container: FakeContainer }> {
    count += 1;
    const project = await prisma.project.create({ data: { slug: `block-panel-${count}`, name: `Acme ${count}` } });
    const email = `robin-${count}@acme.test`;
    const user = await prisma.user.create({ data: { email, name: 'Robin', role, passwordHash: 'none' } });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role } });
    fake.user = { id: user.id, email, name: user.name, role, locale: null, claims: {} };
    const container = docker.add({ name: `edge-${count}`, command: ['nginx'], files: { '/etc/nginx/nginx.conf': 'http {\n    include /etc/nginx/conf.d/*.conf;\n}\n', '/etc/nginx/conf.d/site.conf': 'server {\n    listen 80;\n}\n', ...files }, runs: nginxProgram });
    const config = proxyConfigSchema.parse({ engine: 'nginx', sites: [], host: 'docker', docker: { host: `tcp://127.0.0.1:${docker.port}`, container: container.name } });
    const resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'proxy', name: `edge ${count}`, config: config as object } });
    return { projectId: project.id, resourceId: resource.id, container };
  }

  const audits = async (projectId: string) => (await prisma.auditEvent.findMany({ where: { projectId }, orderBy: { at: 'asc' } })).map((event) => [event.kind, event.detail as Record<string, unknown>] as const);
  const block = { addresses: ['203.0.113.9'], hours: 6, reason: 'Probing', attackId: null };

  it('shows what will be written before a place is added, then blocks, extends and lifts in it, and notes who did', async () => {
    const { projectId, resourceId, container } = await setup();
    const { previewPlaceAction, savePlaceAction, blockAction, extendBlocksAction, liftBlocksAction, removePlaceAction } = await actions();
    const setupOf = { kind: 'proxy' as const, resourceId };
    expect(await previewPlaceAction(projectId, setupOf)).toMatchObject({ preview: { sample: true, look: { problem: null, changes: [{ path: OURS, fresh: true }] } } });
    const added = await savePlaceAction(projectId, null, { setup: setupOf, name: '', byDefault: true });
    expect(added).toMatchObject({ ok: 'security.place.added', place: { kind: 'proxy', createdBy: 'Robin' } });
    expect(container.files.has(OURS)).toBe(false);

    expect(await blockAction(projectId, block)).toMatchObject({ ok: 'security.block.done', params: { count: 1 }, refused: [], places: [{ health: 'working' }] });
    expect(container.live.get(OURS)).toContain('deny 203.0.113.9;');
    expect(await extendBlocksAction(projectId, ['203.0.113.9'], 0)).toEqual({ ok: 'security.block.extended' });
    expect(await liftBlocksAction(projectId, { addresses: ['203.0.113.9'] })).toEqual({ ok: 'security.block.lifted' });
    expect(await liftBlocksAction(projectId, { addresses: ['203.0.113.9'] })).toEqual({ error: 'security.error.missing' });
    expect(container.live.get(OURS)).not.toContain('203.0.113.9');
    const placeId = 'place' in added ? added.place.id : '';
    expect(await removePlaceAction(projectId, placeId, false)).toEqual({ ok: 'security.place.removed' });
    expect(container.live.has(OURS)).toBe(false);

    const noted = await audits(projectId);
    expect(noted.map(([kind]) => kind)).toEqual(['security.place.add', 'security.block.add', 'security.block.extend', 'security.block.remove', 'security.place.remove']);
    expect(noted[1][1]).toMatchObject({ addresses: ['203.0.113.9'], hours: 6, places: [expect.stringMatching(/^edge /)] });
  });

  it('never blocks the address the person is connected from, and blocks the others', async () => {
    const { projectId } = await setup();
    const { blockAction } = await actions();
    const outcome = await blockAction(projectId, { ...block, addresses: [fake.from, '203.0.113.9'] });
    expect(outcome).toMatchObject({ ok: 'security.block.done', params: { count: 1 }, refused: [{ address: fake.from, key: 'security.block.refusal.own' }] });
    expect(await blockAction(projectId, { ...block, addresses: [fake.from] })).toMatchObject({ error: 'security.block.refusal.own' });
    expect(await blockAction(projectId, { ...block, addresses: [] })).toMatchObject({ error: 'security.block.refusal.invalid' });
    expect(await blockAction(projectId, { ...block, addresses: Array.from({ length: 26 }, (_, index) => `203.0.113.${index}`) })).toMatchObject({ error: 'security.block.error.many' });
    expect(await blockAction(projectId, { ...block, placeIds: ['gone'] })).toMatchObject({ error: 'security.block.error.place' });
  });

  it('says why a place could not take it, and puts it in place when asked again', async () => {
    const { projectId, resourceId, container } = await setup('ADMIN', { '/etc/nginx/conf.d/broken.conf': 'not nginx' });
    const { savePlaceAction, blockAction, applyPlaceAction, liftBlocksAction } = await actions();
    const added = await savePlaceAction(projectId, null, { setup: { kind: 'proxy', resourceId }, name: 'Front door', byDefault: true });
    const placeId = 'place' in added ? added.place.id : '';
    expect(await blockAction(projectId, block)).toMatchObject({ ok: 'security.block.done', places: [{ health: 'failing', waiting: 1 }] });
    expect(await applyPlaceAction(projectId, placeId)).toMatchObject({ error: 'security.place.problem.refused', params: { said: expect.stringContaining('unknown directive') } });
    container.files.delete('/etc/nginx/conf.d/broken.conf');
    expect(await applyPlaceAction(projectId, placeId)).toMatchObject({ ok: 'security.place.applied', place: { health: 'working' } });
    container.files.set('/etc/nginx/conf.d/broken.conf', 'not nginx');
    expect(await liftBlocksAction(projectId, { addresses: ['203.0.113.9'] })).toEqual({ ok: 'security.block.lifting' });
    expect(await prisma.securityBlock.findMany({ where: { projectId } })).toMatchObject([{ status: 'ENDING' }]);
    expect(await applyPlaceAction(projectId, 'gone')).toEqual({ error: 'security.error.missing' });
  });

  it('asks again before it forgets a place it cannot reach', async () => {
    const { projectId, resourceId } = await setup();
    const { savePlaceAction, blockAction, removePlaceAction } = await actions();
    const added = await savePlaceAction(projectId, null, { setup: { kind: 'proxy', resourceId }, name: '', byDefault: true });
    const placeId = 'place' in added ? added.place.id : '';
    await blockAction(projectId, block);
    const config = proxyConfigSchema.parse({ engine: 'nginx', sites: [], host: 'docker', docker: { host: 'tcp://127.0.0.1:1', container: 'gone' } });
    await prisma.resource.update({ where: { id: resourceId }, data: { config: config as object } });
    expect(await removePlaceAction(projectId, placeId, false)).toMatchObject({ error: 'security.place.problem.said' });
    expect(await prisma.securityBlockPlace.count({ where: { id: placeId } })).toBe(1);
    expect(await removePlaceAction(projectId, placeId, true)).toEqual({ ok: 'security.place.forgotten' });
  });

  it('keeps every step for the people allowed to do it', async () => {
    const { projectId, resourceId } = await setup('VIEWER');
    const all = await actions();
    const setupOf = { kind: 'proxy' as const, resourceId };
    for (const work of [
      () => all.blockAction(projectId, block),
      () => all.liftBlocksAction(projectId, { addresses: ['203.0.113.9'] }),
      () => all.extendBlocksAction(projectId, ['203.0.113.9'], 1),
      () => all.applyPlaceAction(projectId, 'x'),
      () => all.previewPlaceAction(projectId, setupOf),
      () => all.savePlaceAction(projectId, null, { setup: setupOf, name: '', byDefault: true }),
      () => all.removePlaceAction(projectId, 'x', true),
      () => all.listAccessAction(projectId, 'x'),
      () => all.renewListKeyAction(projectId, 'x'),
      () => all.saveBlockingAction(projectId, { hours: 1, perHour: 1 }),
    ])
      await expect(work()).rejects.toThrow();
    expect(await prisma.securityBlock.count({ where: { projectId } })).toBe(0);
    expect(docker.calls).toEqual([]);
  });

  it('saves how long and how many, within their limits', async () => {
    const { projectId } = await setup();
    const { saveBlockingAction } = await actions();
    expect(await saveBlockingAction(projectId, { hours: 48, perHour: 5 })).toEqual({ ok: 'security.settings.saved' });
    expect(((await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).securitySettings as { blocking: object }).blocking).toEqual({ hours: 48, perHour: 5 });
    expect(await saveBlockingAction(projectId, { hours: -1, perHour: 5 })).toHaveProperty('error');
  });

  it('gives the list to whoever has its address, and to nobody else', async () => {
    const { projectId } = await setup();
    const { savePlaceAction, blockAction, listAccessAction, renewListKeyAction } = await actions();
    const added = await savePlaceAction(projectId, null, { setup: { kind: 'list', reader: 'nginx' }, name: '', byDefault: true });
    const placeId = 'place' in added ? added.place.id : '';
    await blockAction(projectId, block);
    const found = await listAccessAction(projectId, placeId);
    const url = 'access' in found ? found.access.url! : '';
    fake.user = null;

    const { GET } = await import('@/app/api/security/blocked/[id]/route');
    const get = (address: string, headers: Record<string, string> = {}, id = placeId) => GET(new Request(address, { headers }), { params: Promise.resolve({ id }) });
    const answer = await get(url, { 'x-forwarded-for': '203.0.113.50' });
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control'), answer.headers.get('x-robots-tag'), await answer.text()]).toEqual([200, 'text/plain; charset=utf-8', 'private, no-cache', 'noindex', '203.0.113.9\n']);
    expect(answer.headers.get('etag')).toContain(listVersion(['203.0.113.9']));
    const same = await get(url, { 'if-none-match': answer.headers.get('etag')! });
    expect([same.status, await same.text()]).toEqual([304, '']);
    expect((await get(url.replace(/key=[^&]+/, 'key=guess'))).status).toBe(404);
    expect((await get(url.replace(/key=[^&]+&/, ''))).status).toBe(404);
    expect((await get(url, {}, 'other')).status).toBe(404);
    expect((await get(`${url}x`)).status).toBe(400);
    expect(await prisma.securityBlock.findMany({ where: { projectId } })).toMatchObject([{ status: 'ACTIVE', method: 'list' }]);

    fake.user = { id: 'x', email: 'x@acme.test', name: 'X', role: 'ADMIN', locale: null, claims: {} };
    const owner = await prisma.projectMember.findFirstOrThrow({ where: { projectId } });
    fake.user = { id: owner.userId, email: 'robin@acme.test', name: 'Robin', role: 'ADMIN', locale: null, claims: {} };
    expect(await renewListKeyAction(projectId, placeId)).toMatchObject({ access: { read: null } });
    expect((await get(url)).status).toBe(404);
  });
});
