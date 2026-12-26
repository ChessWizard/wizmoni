import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockingSettings } from '@/core/security/blocks';
import type { prisma as Client } from '@/services/db/client';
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

describe.skipIf(!url)('address blocking on PostgreSQL', () => {
  let prisma: typeof Client;
  let blocks: typeof BlocksModule;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;

  async function project(blocking: Partial<BlockingSettings> = {}, allow: string[] = []): Promise<string> {
    counter += 1;
    const created = await prisma.project.create({ data: { slug: `block-${counter}-${suffix}`, name: `demo-shop ${counter}`, securitySettings: { blocking: { account: 'demo-shop-test', ...blocking }, watch: { allow } } } });
    projects.push(created.id);
    return created.id;
  }

  const firewall = (projectBlocking: Partial<BlockingSettings> = {}) => project({ method: 'gcp_firewall', ...projectBlocking });
  const armor = () => project({ method: 'cloud_armor', policy: 'edge-policy' });
  const block = (projectId: string, address: string, extra: { origin?: 'user' | 'flow'; hours?: number | null; now?: number; attackId?: string } = {}) => blocks.blockSource(projectId, { address, reason: 'test', origin: extra.origin ?? 'user', by: 'ada', hours: extra.hours, attackId: extra.attackId }, extra.now);
  const rows = (projectId: string) => prisma.securityBlock.findMany({ where: { projectId }, orderBy: [{ createdAt: 'asc' }, { address: 'asc' }] });
  const rule4 = () => fake.firewalls.get('demo-shop-test/wizmoni-blocked-ipv4-default') as FirewallRule | undefined;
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
  });

  beforeEach(async () => {
    await prisma.securityBlock.deleteMany({});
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
  ])('refuses %s as %s and records nothing', async (address, refusal) => {
    const id = await project({ method: 'gcp_firewall' }, ['198.51.100.0/24']);
    await expect(block(id, address)).rejects.toMatchObject({ key: `security.block.refusal.${refusal}` });
    expect(await rows(id)).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it('refuses a private IPv4 address written as a hexadecimal mapped IPv6 address', async () => {
    const id = await project();
    expect((await blocks.planBlock(id, '::ffff:a00:1')).refusal).toBe('security.block.refusal.private');
  });

  it('plans the normalised address and says when the method is not set up', async () => {
    const id = await project();
    expect(await blocks.planBlock(id, ' 2001:DB8:0:0::1 ')).toMatchObject({ address: '2001:db8::1', refusal: null });
    const unready = await project({ method: 'cloud_armor', policy: '' });
    expect((await blocks.planBlock(unready, '203.0.113.5')).refusal).toBe('security.block.refusal.notReady');
  });

  it('records a manual block without calling the provider, once per address', async () => {
    const id = await project();
    const other = await project();
    const db = await prisma.resource.create({ data: { projectId: other, kind: 'redis', name: 'cache', config: { address: 'redis://192.0.2.10:6379' } } });
    const at = new Date();
    const foreign = await prisma.securityAttack.create({ data: { projectId: other, resourceId: db.id, type: 'database', severity: 'WARN', stage: 'attempt', status: 'ACTIVE', startedAt: at, lastSeenAt: at, sources: [], routes: [], answers: {}, detail: {}, readUntil: at } });
    const now = Date.now();
    const made = await block(id, '203.0.113.5', { now, attackId: foreign.id });
    expect(made).toMatchObject({ status: 'ACTIVE', method: 'manual', address: '203.0.113.5', attackId: null, expiresAt: now + 24 * HOUR });
    await expect(block(id, '203.0.113.5')).rejects.toMatchObject({ key: 'security.block.refusal.already' });
    expect((await block(id, '203.0.113.6', { hours: 0, now: now - HOUR })).expiresAt).toBeNull();
    await blocks.liftBlock(id, made.id, 'ada');
    expect((await blocks.listBlocks(id)).map((row) => [row.address, row.status])).toEqual([
      ['203.0.113.6', 'ACTIVE'],
      ['203.0.113.5', 'REMOVED'],
    ]);
    expect(fake.writes).toEqual([]);
  });

  it('creates, extends, shrinks and deletes the firewall deny rule', async () => {
    const id = await firewall();
    const first = await block(id, '203.0.113.5');
    expect(rule4()).toMatchObject({ direction: 'INGRESS', priority: 10, denied: [{ IPProtocol: 'all' }], sourceRanges: ['203.0.113.5/32'], network: 'projects/demo-shop-test/global/networks/default' });
    const second = await block(id, '198.51.100.0/24');
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.5/32', '198.51.100.0/24']);
    await block(id, '2001:db8::7');
    expect((fake.firewalls.get('demo-shop-test/wizmoni-blocked-ipv6-default') as FirewallRule).sourceRanges).toEqual(['2001:db8::7/128']);
    await blocks.liftBlock(id, first.id, 'ada');
    expect(rule4()?.sourceRanges).toEqual(['198.51.100.0/24']);
    expect(await blocks.liftBlock(id, second.id, 'ada')).toMatchObject({ status: 'REMOVED', removedBy: 'ada' });
    expect(rule4()).toBeUndefined();
    expect(await blocks.liftBlock(id, second.id, 'ada')).toBeNull();
  });

  it('does not lift a block through another project', async () => {
    const id = await firewall();
    const made = await block(id, '203.0.113.5');
    expect(await blocks.liftBlock(await project(), made.id, 'mallory')).toBeNull();
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.5/32']);
  });

  it('leaves a firewall rule it did not make alone and refuses when the rule is full', async () => {
    const id = await firewall();
    const key = 'demo-shop-test/wizmoni-blocked-ipv4-default';
    fake.firewalls.set(key, { direction: 'INGRESS', allowed: [{ IPProtocol: 'tcp' }], sourceRanges: ['192.0.2.1/32'] });
    await expect(block(id, '203.0.113.5')).rejects.toMatchObject({ key: 'security.block.error.foreignRule' });
    fake.firewalls.set(key, { direction: 'INGRESS', denied: [{ IPProtocol: 'all' }], sourceRanges: Array.from({ length: 256 }, (_, index) => `192.0.2.${index}/32`) });
    await expect(block(id, '203.0.113.5')).rejects.toMatchObject({ key: 'security.block.error.full' });
    expect(fake.writes).toEqual([]);
    expect((await rows(id)).map((row) => row.status)).toEqual(['FAILED', 'FAILED']);
  });

  it('does not report an address as blocked while the deny rule is disabled', async () => {
    const id = await firewall();
    await block(id, '203.0.113.5');
    fake.firewalls.set('demo-shop-test/wizmoni-blocked-ipv4-default', { ...rule4(), disabled: true });
    const result = await block(id, '203.0.113.6').then(
      (row) => row.status,
      () => 'refused',
    );
    expect(result === 'refused' || rule4()?.disabled === false).toBe(true);
  });

  it('puts the eleventh address into another Cloud Armor rule and frees rules as blocks are lifted', async () => {
    const id = await armor();
    const made = [];
    for (let index = 1; index <= 11; index += 1) made.push(await block(id, `203.0.113.${index}`));
    expect(armorRules().map((rule) => [rule.priority, rule.action, rule.match!.config!.srcIpRanges!.length])).toEqual([
      [100, 'deny(403)', 10],
      [101, 'deny(403)', 1],
    ]);
    expect(made[10].target.priority).toBe(101);
    await blocks.liftBlock(id, made[10].id, 'ada');
    expect(armorRules().map((rule) => rule.priority)).toEqual([100]);
    await blocks.liftBlock(id, made[0].id, 'ada');
    expect(blockedByArmor()).toHaveLength(9);
    expect(blockedByArmor()).not.toContain('203.0.113.1/32');
  });

  it('does not touch a Cloud Armor rule made by someone else and takes a free priority', async () => {
    const id = await armor();
    const theirs = { priority: 100, action: 'allow', description: 'office', match: { versionedExpr: 'SRC_IPS_V1', config: { srcIpRanges: ['192.0.2.0/24'] } } };
    fake.policies.set('demo-shop-test/edge-policy', [theirs]);
    const made = await block(id, '203.0.113.5');
    expect(made.target.priority).toBe(101);
    await blocks.liftBlock(id, made.id, 'ada');
    expect(armorRules()).toEqual([theirs]);
  });

  it('does not report an address as blocked when it only joins a preview Cloud Armor rule', async () => {
    const id = await armor();
    await block(id, '203.0.113.5');
    fake.policies.set('demo-shop-test/edge-policy', armorRules().map((rule) => ({ ...rule, preview: true })));
    const result = await block(id, '203.0.113.6').then(
      (row) => row.status,
      () => 'refused',
    );
    const enforced = armorRules().some((rule) => !rule.preview && rule.match!.config!.srcIpRanges!.includes('203.0.113.6/32'));
    expect(result === 'refused' || enforced).toBe(true);
  });

  it.each(['gcp_firewall', 'cloud_armor'] as const)('records a failure and claims nothing when %s cannot be changed', async (method) => {
    const id = await project({ method, policy: 'edge-policy' });
    fake.broken = 'compute permission denied';
    await expect(block(id, '203.0.113.5')).rejects.toThrow('permission denied');
    fake.broken = null;
    fake.refused = 'quota exceeded';
    await expect(block(id, '203.0.113.6')).rejects.toThrow('quota exceeded');
    expect((await rows(id)).map((row) => [row.status, row.error])).toEqual([
      ['FAILED', 'compute permission denied'],
      ['FAILED', 'quota exceeded'],
    ]);
  });

  it('lifts expired blocks, and keeps one active with its error until the provider accepts the removal', async () => {
    const id = await firewall();
    const now = Date.now();
    await block(id, '203.0.113.5', { hours: 1, now });
    await block(id, '203.0.113.6', { hours: 48, now });
    await blocks.blockTick(now + HOUR - 1);
    expect((await rows(id)).map((row) => row.status)).toEqual(['ACTIVE', 'ACTIVE']);
    fake.broken = 'backend error';
    await blocks.blockTick(now + 2 * HOUR);
    expect((await rows(id))[0]).toMatchObject({ status: 'ACTIVE', error: 'backend error', removedAt: null });
    fake.broken = null;
    await blocks.blockTick(now + 2 * HOUR);
    expect((await rows(id))[0]).toMatchObject({ status: 'EXPIRED', error: null, removedBy: null });
    expect(rule4()?.sourceRanges).toEqual(['203.0.113.6/32']);
  });

  it('limits automatic blocks per hour but not the ones a person makes', async () => {
    const id = await project({ perHour: 2 });
    const now = Date.now();
    await block(id, '203.0.113.1', { origin: 'flow', now });
    await block(id, '203.0.113.2', { origin: 'flow', now });
    await expect(block(id, '203.0.113.3', { origin: 'flow', now })).rejects.toMatchObject({ key: 'security.block.refusal.tooMany' });
    await expect(block(id, '203.0.113.3', { now })).resolves.toMatchObject({ status: 'ACTIVE' });
    await expect(block(id, '203.0.113.4', { origin: 'flow', now: now + HOUR + 1 })).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it.each(['gcp_firewall', 'cloud_armor'] as const)('loses no address when many %s blocks arrive at the same moment', async (method) => {
    const id = await project({ method, policy: 'edge-policy' });
    const addresses = Array.from({ length: 12 }, (_, index) => `203.0.113.${index + 1}`);
    await Promise.all(addresses.map((address) => block(id, address)));
    const held = method === 'gcp_firewall' ? [...rule4()!.sourceRanges!].sort() : blockedByArmor();
    expect(held).toEqual(addresses.map((address) => `${address}/32`).sort());
  });

  it('records one active block when the same address is asked for twice at once', async () => {
    const id = await firewall();
    const results = await Promise.allSettled([block(id, '203.0.113.5'), block(id, '203.0.113.5')]);
    expect(results.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await rows(id)).toHaveLength(1);
  });

  it('loses no address when two projects share one firewall rule and block at the same moment', async () => {
    const one = await firewall();
    const two = await firewall();
    await block(one, '192.0.2.1');
    const results = await Promise.allSettled([block(one, '203.0.113.5'), block(two, '198.51.100.5')]);
    const claimed = results.flatMap((item) => (item.status === 'fulfilled' ? [`${item.value.address}/32`] : []));
    expect(rule4()?.sourceRanges).toEqual(expect.arrayContaining(claimed));
  });

  it('keeps an address blocked while another project sharing the rule still blocks it', async () => {
    const one = await firewall();
    const two = await firewall();
    const made = await block(one, '203.0.113.5');
    await block(two, '203.0.113.5');
    await blocks.liftBlock(one, made.id, 'ada');
    expect((await rows(two))[0].status).toBe('ACTIVE');
    expect(rule4()?.sourceRanges ?? []).toContain('203.0.113.5/32');
  });
});
