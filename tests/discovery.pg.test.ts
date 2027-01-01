import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { Look } from '@/services/discovery/look';
import { thingOf } from '@/core/discovery/model';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const looks = vi.hoisted(() => ({ asked: [] as string[], things: [] as unknown[] }));
vi.mock('@/services/discovery/aws', () => ({
  lookInAws: async (credentialId: string, region: string): Promise<Look> => {
    looks.asked.push(`${credentialId}@${region}`);
    return { things: looks.things as Look['things'], problems: [] };
  },
}));

describe.skipIf(!url)('adding what a connection holds', () => {
  let prisma: typeof Client;
  let projectId = '';
  let aws = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= 'test-secret-test-secret-test-secret';
    ({ prisma } = await import('@/services/db/client'));
    projectId = (await prisma.project.create({ data: { slug: `discover-${Date.now()}`, name: 'discover' } })).id;
    aws = (await prisma.credential.create({ data: { projectId, kind: 'aws-access-key', name: 'aws', meta: { aws: { source: 'key', region: 'eu-central-1' } } } })).id;
    await prisma.resource.create({ data: { projectId, kind: 'worker', name: 'mailer', credentialId: aws, config: { platform: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop', name: 'mailer' } } } });
  });
  beforeEach(() => {
    const place = { region: 'eu-central-1', cluster: 'shop' };
    looks.asked = [];
    looks.things = [
      thingOf({ type: 'aws_ecs', ...place, name: 'mailer' }, { place: 'shop', image: 'shop/mailer:1' }),
      thingOf({ type: 'aws_ecs', ...place, name: 'api' }, { place: 'shop', image: 'shop/api:1', served: true }),
      thingOf({ type: 'aws_rds', region: 'eu-central-1', cluster: '', name: 'orders' }, { place: '', type: 'postgres', address: 'orders.example.com:5432', database: 'shop' }),
    ];
  });
  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.delete({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('marks what is watched already, adds the rest and never takes the place from the browser', async () => {
    const { addFound, discover } = await import('@/services/discovery');
    const view = await discover(projectId, aws, '');
    expect(view).toMatchObject({ source: 'aws', place: 'eu-central-1', problems: [] });
    expect(view.things.map((item) => [item.name, item.watched?.name ?? null])).toEqual([['mailer', 'mailer'], ['api', null], ['orders', null]]);
    expect(JSON.stringify(view)).not.toContain('"target"');
    const [mailer, api, orders] = view.things.map((item) => item.key);
    const outcome = await addFound(projectId, aws, '', [
      { key: mailer, kind: 'worker' },
      { key: api, kind: 'api', name: 'Shop API' },
      { key: orders, kind: 'postgres', fields: { username: 'reader', password: 'hunter2' } },
      { key: 'aws_ecs/eu-central-1/shop/ghost', kind: 'worker' },
    ]);
    expect(outcome).toMatchObject({ failed: [], added: [{ name: 'Shop API', kind: 'api' }, { name: 'orders', kind: 'postgres' }] });
    expect(looks.asked).toEqual([`${aws}@eu-central-1`]);
    const row = await prisma.resource.findFirstOrThrow({ where: { projectId, name: 'orders' } });
    expect(row).toMatchObject({ credentialId: aws, intervalSec: 120, config: { host: 'aws_rds', address: 'orders.example.com', username: 'reader' } });
    expect(JSON.stringify(row)).not.toContain('hunter2');
    const again = await discover(projectId, aws, '', false);
    expect(again.things.every((item) => item.watched)).toBe(true);
  });

  it('refuses a kind the place cannot hold and a connection of another project', async () => {
    const { addFound, discover } = await import('@/services/discovery');
    looks.things = [thingOf({ type: 'aws_lambda', region: 'eu-west-1', cluster: '', name: 'resize' }, { place: '' })];
    const view = await discover(projectId, aws, 'eu-west-1');
    expect(looks.asked).toEqual([`${aws}@eu-west-1`]);
    expect(await addFound(projectId, aws, 'eu-west-1', [{ key: view.things[0].key, kind: 'postgres' }])).toEqual({ added: [], failed: [{ name: 'resize', error: 'form.error.invalid' }] });
    await expect(discover('another-project', aws, '')).rejects.toThrow('discover.error.connection');
  });
});
