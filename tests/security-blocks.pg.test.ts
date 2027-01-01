import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockingSettings } from '@/core/security/blocks';
import type { PlaceSetup } from '@/core/security/block-places';
import type { prisma as Client } from '@/services/db/client';
import type * as PlacesModule from '@/services/security/block-places';
import type * as BlocksModule from '@/services/security/blocks';
import type * as AuthModule from '@/services/gcp/auth';
import type { ArmorRule, FirewallRule } from '@/services/gcp/firewall';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  firewalls: new Map<string, unknown>(),
  policies: new Map<string, unknown[]>(),
  writes: [] as string[],
  broken: null as null | string,
  refused: null as null | string,
}));

vi.mock('@/services/gcp/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthModule>();
  return {
    ...actual,
    gcpFetch: vi.fn(async (_credentialId: string | null, address: string, init: { method?: string; body?: unknown } = {}) => {
      const method = init.method ?? 'GET';
      const target = new URL(address);
      const [, , project, , collection, name, action] = target.pathname.replace('/compute/v1', '').split('/');
      const body = init.body === undefined ? undefined : JSON.parse(JSON.stringify(init.body));
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (fake.broken) throw new actual.GcpError(403, fake.broken);
      if (method !== 'GET') {
        fake.writes.push(`${method} ${collection}${action ? `/${action}` : ''}`);
        if (fake.refused) return { status: 'DONE', error: { errors: [{ message: fake.refused }] } };
      }
      const missing = () => new actual.GcpError(404, 'not found');
      if (collection === 'firewalls') {
        const key = `${project}/${name ?? (body as { name: string }).name}`;
        const rule = fake.firewalls.get(key) as Record<string, unknown> | undefined;
        if (method === 'POST') {
          if (rule) throw new actual.GcpError(409, 'already exists');
          fake.firewalls.set(key, body);
        } else {
          if (!rule) throw missing();
          if (method === 'GET') return structuredClone(rule);
          if (method === 'PATCH') fake.firewalls.set(key, { ...rule, ...(body as object) });
          if (method === 'DELETE') fake.firewalls.delete(key);
        }
        return { status: 'DONE' };
      }
      const key = `${project}/${name}`;
      const rules = fake.policies.get(key) as { priority: number }[] | undefined;
      if (!rules) throw missing();
      const priority = Number(target.searchParams.get('priority'));
      if (method === 'GET') return { rules: structuredClone(rules) };
      if (action === 'addRule') {
        const added = body as { priority: number };
        if (rules.some((rule) => rule.priority === added.priority)) throw new actual.GcpError(400, 'priority already used');
        fake.policies.set(key, [...rules, added]);
      }
      if (action === 'patchRule') fake.policies.set(key, rules.map((rule) => (rule.priority === priority ? { ...rule, ...(body as object) } : rule)));
      if (action === 'removeRule') fake.policies.set(key, rules.filter((rule) => rule.priority !== priority));
      return { status: 'DONE' };
    }),
  };
});

const HOUR = 3_600_000;
const NOTE = 'Addresses blocked by wizmoni';
const FIREWALL: PlaceSetup = { kind: 'gcp_firewall', credentialId: null, account: 'demo-shop-test', network: 'default' };
const ARMOR: PlaceSetup = { kind: 'cloud_armor', credentialId: null, account: 'demo-shop-test', policy: 'edge-policy' };
const RULE = 'demo-shop-test/wizmoni-blocked-ipv4-default';

describe.skipIf(!url)('address blocking on PostgreSQL', () => {
  let prisma: typeof Client;
  let blocks: typeof BlocksModule;
  let places: typeof PlacesModule;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;

  async function project(blocking: Partial<BlockingSettings> = {}, allow: string[] = []): Promise<string> {
    counter += 1;
    const created = await prisma.project.create({ data: { slug: `block-${counter}-${suffix}`, name: `demo-shop ${counter}`, securitySettings: { blocking, watch: { allow } } } });
    projects.push(created.id);
    return created.id;
  }

  async function projectWith(setup: PlaceSetup, blocking: Partial<BlockingSettings> = {}, allow: string[] = []): Promise<string> {
    const id = await project(blocking, allow);
    await places.addPlace(id, { setup, name: '', byDefault: true }, 'wizard');
    return id;
  }

  const firewall = () => projectWith(FIREWALL);
  const armor = () => projectWith(ARMOR);
  const block = (projectId: string, addresses: string | string[], extra: { origin?: 'user' | 'flow'; hours?: number | null; now?: number; attackId?: string } = {}) =>
    blocks.blockAddresses(projectId, { addresses: [addresses].flat(), reason: 'test', origin: extra.origin ?? 'user', by: 'wizard', hours: extra.hours, attackId: extra.attackId }, extra.now);
  const lift = (projectId: string, address: string, now?: number) => blocks.liftBlocks(projectId, { addresses: [address] }, 'wizard', now);
  const rows = (projectId: string) => prisma.securityBlock.findMany({ where: { projectId }, orderBy: [{ createdAt: 'asc' }, { address: 'asc' }] });
  const rule4 = () => fake.firewalls.get(RULE) as FirewallRule | undefined;
  const armorRules = () => (fake.policies.get('demo-shop-test/edge-policy') as ArmorRule[]).filter((rule) => rule.priority < 1000);
  const blockedByArmor = () =>
    armorRules()
      .filter((rule) => rule.description === NOTE)
      .flatMap((rule) => rule.match!.config!.srcIpRanges!)
      .sort();

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'security-blocks-test-secret-long-enough';
    ({ prisma } = await import('@/services/db/client'));
    blocks = await import('@/services/security/blocks');
    places = await import('@/services/security/block-places');
  });

  beforeEach(async () => {
    await prisma.securityBlock.deleteMany({});
    await prisma.securityBlockPlace.deleteMany({});
    fake.firewalls.clear();
    fake.policies.clear();
    fake.policies.set('demo-shop-test/edge-policy', [{ priority: 2147483647, action: 'allow', match: { versionedExpr: 'SRC_IPS_V1', config: { srcIpRanges: ['*'] } } }]);
    fake.writes.length = 0;
    fake.broken = null;
    fake.refused = null;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  it.each([
    ['not-an-address', 'invalid'],
    ['203.0.113.300', 'invalid'],
    ['10.1.2.3', 'private'],
    ['172.20.0.1', 'private'],
    ['192.168.1.1', 'private'],
    ['127.0.0.1', 'private'],
    ['169.254.169.254', 'private'],
    ['100.64.0.1', 'private'],
    ['224.0.0.1', 'private'],
    ['240.0.0.1', 'private'],
    ['::1', 'private'],
    ['fc00::5', 'private'],
    ['fe80::1', 'private'],
    ['::ffff:10.0.0.1', 'private'],
    ['203.0.0.0/8', 'wide'],
    ['0.0.0.0/0', 'wide'],
    ['198.51.100.7', 'allowed'],
    ['198.51.100.0/22', 'allowed'],
    ['104.16.5.5', 'front'],
  ])('refuses %s as %s and records nothing', async (address, refusal) => {
    const id = await projectWith(FIREWALL, {}, ['198.51.100.0/24']);
    const outcome = await block(id, address);
    expect([outcome.added, outcome.refused.map((item) => item.key)]).toEqual([[], [`security.block.refusal.${refusal}`]]);
    expect(await rows(id)).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it('refuses a private IPv4 address written as a hexadecimal mapped IPv6 address', async () => {
    const id = await project();
    expect((await blocks.planBlocks(id, ['::ffff:a00:1'])).blocks[0].refusal?.key).toBe('security.block.refusal.private');
  });

  it('plans the normalised address, once, with the places it goes to', async () => {
    const id = await firewall();
    const plan = await blocks.planBlocks(id, [' 2001:DB8:0:0::1 ', '2001:db8::1']);
    expect(plan.blocks).toMatchObject([{ address: '2001:db8::1', refusal: null, known: [] }]);
    expect(plan.places.map((place) => place.kind)).toEqual(['gcp_firewall']);
  });

  it('records a block without a place without calling the provider, and leaves out an attack of another project', async () => {
    const id = await project();
    const other = await project();
    const db = await prisma.resource.create({ data: { projectId: other, kind: 'redis', name: 'cache', config: { address: 'redis://192.0.2.10:6379' } } });
    const at = new Date();
    const foreign = await prisma.securityAttack.create({ data: { projectId: other, resourceId: db.id, type: 'database', severity: 'WARN', stage: 'attempt', status: 'ACTIVE', startedAt: at, lastSeenAt: at, sources: [], routes: [], answers: {}, detail: {}, readUntil: at } });
    const now = Date.now();
    const made = await block(id, '203.0.113.5', { now, attackId: foreign.id });
    expect(made.blocks[0]).toMatchObject({ status: 'ACTIVE', method: 'manual', address: '203.0.113.5', attackId: null, expiresAt: now + 24 * HOUR });
    expect((await block(id, '203.0.113.5', { now })).refused[0].key).toBe('security.block.refusal.already');
    expect((await block(id, '203.0.113.6', { hours: 0, now: now - HOUR })).blocks[0].expiresAt).toBeNull();
    await lift(id, '203.0.113.5');
    expect((await blocks.listBlocks(id)).map((row) => [row.address, row.status])).toEqual([
      ['203.0.113.6', 'ACTIVE'],
      ['203.0.113.5', 'REMOVED'],
    ]);
    expect(fake.writes).toEqual([]);
  });

  it('creates, extends, shrinks and deletes the firewall deny rule', async () => {
    const id = await firewall();
    await block(id, '203.0.113.5');
    expect(rule4()).toMatchObject({ direction: 'INGRESS', priority: 10, denied: [{ IPProtocol: 'all' }], sourceRanges: ['203.0.113.5/32'], network: 'projects/demo-shop-test/global/networks/default' });
    await block(id, ['198.51.100.0/24', '2001:db8::7']);
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.5/32', '198.51.100.0/24']);
    expect((fake.firewalls.get('demo-shop-test/wizmoni-blocked-ipv6-default') as FirewallRule).sourceRanges).toEqual(['2001:db8::7/128']);
    await lift(id, '203.0.113.5');
    expect(rule4()?.sourceRanges).toEqual(['198.51.100.0/24']);
    expect(await lift(id, '198.51.100.0/24')).toEqual({ lifted: ['198.51.100.0/24'], left: [] });
    expect(rule4()).toBeUndefined();
    expect(await lift(id, '198.51.100.0/24')).toEqual({ lifted: [], left: [] });
    expect((await rows(id)).filter((row) => row.status === 'REMOVED').map((row) => row.removedBy)).toEqual(['wizard', 'wizard']);
  });

  it('does not lift a block through another project', async () => {
    const id = await firewall();
    const made = await block(id, '203.0.113.5');
    expect(await blocks.liftBlocks(await project(), { ids: [made.blocks[0].id] }, 'mallory')).toEqual({ lifted: [], left: [] });
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.5/32']);
  });

  it('keeps the addresses somebody else put into the rule', async () => {
    const id = await firewall();
    await block(id, '203.0.113.5');
    fake.firewalls.set(RULE, { ...rule4(), sourceRanges: ['203.0.113.5/32', '192.0.2.1/32'] });
    await block(id, '203.0.113.6');
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.5/32', '192.0.2.1/32', '203.0.113.6/32']);
    await blocks.liftBlocks(id, { addresses: ['203.0.113.5', '203.0.113.6'] }, 'wizard');
    expect(rule4()?.sourceRanges).toEqual(['192.0.2.1/32']);
  });

  it('leaves a firewall rule it did not make alone and says so when the rule is full', async () => {
    const id = await firewall();
    fake.firewalls.set(RULE, { direction: 'INGRESS', allowed: [{ IPProtocol: 'tcp' }], sourceRanges: ['192.0.2.1/32'] });
    const foreign = await block(id, '203.0.113.5');
    expect(foreign.places[0]).toMatchObject({ health: 'failing', state: { problem: { key: 'security.place.problem.foreignRule', params: { name: 'wizmoni-blocked-ipv4-default' } } } });
    fake.firewalls.set(RULE, { direction: 'INGRESS', denied: [{ IPProtocol: 'all' }], sourceRanges: Array.from({ length: 256 }, (_, index) => `192.0.2.${index}/32`) });
    const full = await block(id, '203.0.113.6');
    expect(full.places[0].state.problem?.key).toBe('security.place.problem.full');
    expect(fake.writes).toEqual([]);
    expect((await rows(id)).map((row) => row.status)).toEqual(['WAITING', 'WAITING']);
  });

  it('does not report an address as blocked while the deny rule is disabled', async () => {
    const id = await firewall();
    await block(id, '203.0.113.5');
    fake.firewalls.set(RULE, { ...rule4(), disabled: true });
    const outcome = await block(id, '203.0.113.6');
    expect(outcome.places[0].state.problem?.key).toBe('security.place.problem.disabledRule');
    expect((await rows(id)).map((row) => row.status)).toEqual(['ACTIVE', 'WAITING']);
  });

  it('puts the eleventh address into another Cloud Armor rule and frees rules as blocks are lifted', async () => {
    const id = await armor();
    await block(id, Array.from({ length: 11 }, (_, index) => `203.0.113.${index + 1}`));
    expect(armorRules().map((rule) => [rule.priority, rule.action, rule.match!.config!.srcIpRanges!.length])).toEqual([
      [100, 'deny(403)', 10],
      [101, 'deny(403)', 1],
    ]);
    const alone = armorRules()[1].match!.config!.srcIpRanges![0].replace('/32', '');
    await lift(id, alone);
    expect(armorRules().map((rule) => rule.priority)).toEqual([100]);
    const next = alone === '203.0.113.1' ? '203.0.113.2' : '203.0.113.1';
    await lift(id, next);
    expect(blockedByArmor()).toHaveLength(9);
    expect(blockedByArmor()).not.toContain(`${next}/32`);
  });

  it('does not touch a Cloud Armor rule made by someone else and takes a free priority', async () => {
    const id = await armor();
    const theirs = { priority: 100, action: 'allow', description: 'office', match: { versionedExpr: 'SRC_IPS_V1', config: { srcIpRanges: ['192.0.2.0/24'] } } };
    fake.policies.set('demo-shop-test/edge-policy', [theirs]);
    await block(id, '203.0.113.5');
    expect(armorRules().map((rule) => rule.priority)).toEqual([100, 101]);
    await lift(id, '203.0.113.5');
    expect(armorRules()).toEqual([theirs]);
  });

  it('does not count a Cloud Armor rule that is only a preview', async () => {
    const id = await armor();
    await block(id, '203.0.113.5');
    fake.policies.set('demo-shop-test/edge-policy', armorRules().map((rule) => ({ ...rule, preview: true })));
    await block(id, '203.0.113.6');
    const enforced = armorRules().filter((rule) => !rule.preview).flatMap((rule) => rule.match!.config!.srcIpRanges!);
    expect(enforced.sort()).toEqual(['203.0.113.5/32', '203.0.113.6/32']);
  });

  it.each([FIREWALL, ARMOR])('claims nothing while $kind cannot be changed, and blocks as soon as it can', async (setup) => {
    const id = await projectWith(setup);
    const now = Date.now();
    fake.broken = 'compute permission denied';
    const first = await block(id, '203.0.113.5', { now });
    expect(first.places[0]).toMatchObject({ health: 'failing', waiting: 1, state: { tries: 1 } });
    expect(JSON.stringify(first.places[0].state.problem)).toContain('compute permission denied');
    fake.broken = null;
    fake.refused = 'quota exceeded';
    const second = await block(id, '203.0.113.6', { now });
    expect(JSON.stringify(second.places[0].state.problem)).toContain('quota exceeded');
    expect((await rows(id)).map((row) => row.status)).toEqual(['WAITING', 'WAITING']);
    fake.refused = null;
    await places.blockTick(now + 5 * 60_000);
    expect((await rows(id)).map((row) => row.status)).toEqual(['ACTIVE', 'ACTIVE']);
    expect((await places.blockPlaces(id))[0]).toMatchObject({ health: 'working', state: { problem: null, tries: 0 } });
  });

  it('ends blocks when their time is up, and only once the provider has taken them out', async () => {
    const id = await firewall();
    const now = Date.now();
    await block(id, '203.0.113.5', { hours: 1, now });
    await block(id, '203.0.113.6', { hours: 48, now });
    await places.blockTick(now + HOUR - 1);
    expect((await rows(id)).map((row) => row.status)).toEqual(['ACTIVE', 'ACTIVE']);
    fake.broken = 'backend error';
    await places.blockTick(now + 2 * HOUR);
    expect((await rows(id))[0]).toMatchObject({ status: 'ENDING', removedAt: null });
    fake.broken = null;
    await places.blockTick(now + 2 * HOUR + 60_000);
    expect((await rows(id))[0]).toMatchObject({ status: 'EXPIRED', removedBy: null });
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.6/32']);
  });

  it('limits automatic blocks per hour but not the ones a person makes', async () => {
    const id = await project({ perHour: 2 });
    const now = Date.now();
    await block(id, ['203.0.113.1', '203.0.113.2'], { origin: 'flow', now });
    expect((await block(id, '203.0.113.3', { origin: 'flow', now })).refused[0].key).toBe('security.block.refusal.tooMany');
    expect((await block(id, '203.0.113.3', { now })).added).toEqual(['203.0.113.3']);
    expect((await block(id, '203.0.113.4', { origin: 'flow', now: now + HOUR + 1 })).added).toEqual(['203.0.113.4']);
  });

  it('keeps that limit when many flows ask at the same moment', async () => {
    const id = await project({ perHour: 5 });
    const outcomes = await Promise.all(Array.from({ length: 12 }, (_, index) => block(id, `203.0.113.${index + 1}`, { origin: 'flow' })));
    expect(outcomes.flatMap((outcome) => outcome.added)).toHaveLength(5);
    expect(await rows(id)).toHaveLength(5);
  });

  it.each([FIREWALL, ARMOR])('loses no address when many $kind blocks arrive at the same moment', async (setup) => {
    const id = await projectWith(setup);
    const addresses = Array.from({ length: 12 }, (_, index) => `203.0.113.${index + 1}`);
    await Promise.all(addresses.map((address) => block(id, address)));
    const held = setup.kind === 'gcp_firewall' ? [...rule4()!.sourceRanges!].sort() : blockedByArmor();
    expect(held).toEqual(addresses.map((address) => `${address}/32`).sort());
    expect((await rows(id)).every((row) => row.status === 'ACTIVE')).toBe(true);
  });

  it('records one block when the same address is asked for twice at once', async () => {
    const id = await firewall();
    const results = await Promise.all([block(id, '203.0.113.5'), block(id, '203.0.113.5')]);
    expect(results.map((item) => item.added.length).sort()).toEqual([0, 1]);
    expect(await rows(id)).toHaveLength(1);
  });

  it('loses no address when two projects share one firewall rule and block at the same moment', async () => {
    const one = await firewall();
    const two = await firewall();
    await block(one, '192.0.2.1');
    await Promise.all([block(one, '203.0.113.5'), block(two, '198.51.100.5')]);
    expect([...rule4()!.sourceRanges!].sort()).toEqual(['192.0.2.1/32', '198.51.100.5/32', '203.0.113.5/32']);
  });

  it('keeps an address blocked while another project sharing the rule still blocks it', async () => {
    const one = await firewall();
    const two = await firewall();
    await block(one, '203.0.113.5');
    await block(two, '203.0.113.5');
    await lift(one, '203.0.113.5');
    expect((await rows(two))[0].status).toBe('ACTIVE');
    expect(rule4()?.sourceRanges ?? []).toContain('203.0.113.5/32');
  });
});
