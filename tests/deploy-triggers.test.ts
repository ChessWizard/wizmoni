import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryPrisma } from './helpers/memory-prisma';

const memory = new MemoryPrisma();
(globalThis as { __wizmoniPrisma?: unknown }).__wizmoniPrisma = memory.client();

const { prisma } = await import('@/services/db/client');
const { recordDeploy } = await import('@/services/deploys/record');
const { deployTriggerTick, flowsSettled } = await import('@/services/flows/runner');

const SECOND = 1_000;
const HOUR = 3_600_000;

let projectId = '';
let shopId = '';
let mailId = '';

async function flow(name: string, resourceIds: string[], more: Record<string, unknown> = {}): Promise<string> {
  const row = await prisma.flow.create({ data: { projectId, name, trigger: { type: 'deploy', resourceIds }, action: { type: 'notify', severity: 'INFO', message: '{{deploy.version}}' }, cooldownSec: 0, dryRun: false, enabled: true, token: Math.random().toString(36), ...more } as never });
  return row.id;
}

async function runsOf(flowId: string): Promise<unknown[]> {
  await flowsSettled();
  return (await prisma.flowRun.findMany({ where: { flowId }, orderBy: { at: 'asc' } })).map((run) => (run.detail as { params?: { message?: string } }).params?.message);
}

const deploy = (version: string, more: Partial<Parameters<typeof recordDeploy>[0]> = {}) => recordDeploy({ projectId, resourceId: shopId, source: 'api', version, ...more });
const soon = () => Date.now() + 5 * SECOND;

describe('flows that start with a deploy', () => {
  beforeAll(() => {
    vi.stubEnv('AUTH_SECRET', 'deploy-triggers-secret-0123456789');
  });

  beforeEach(async () => {
    const project = await prisma.project.create({ data: { slug: `acme-${Math.random().toString(36).slice(2)}`, name: 'Acme' } as never });
    projectId = project.id;
    shopId = (await prisma.resource.create({ data: { projectId, kind: 'service', name: 'shop', config: {} } as never })).id;
    mailId = (await prisma.resource.create({ data: { projectId, kind: 'service', name: 'mail', config: {} } as never })).id;
  });

  it('are started by the background jobs, whichever process recorded the deploy', async () => {
    const shop = await flow('shop', [shopId]);
    const any = await flow('any', []);
    const off = await flow('off', [], { enabled: false });
    await deploy('v1');
    expect(await runsOf(any)).toEqual([]);
    expect(await deployTriggerTick(soon())).toBe(1);
    expect(await runsOf(shop)).toEqual(['v1']);
    expect(await runsOf(any)).toEqual(['v1']);
    await deploy('v2', { resourceId: mailId });
    await deployTriggerTick(soon());
    expect(await runsOf(shop)).toEqual(['v1']);
    expect(await runsOf(any)).toEqual(['v1', 'v2']);
    expect(await runsOf(off)).toEqual([]);
  });

  it('start once for each deploy, also when several jobs look at the same time', async () => {
    const any = await flow('any', []);
    await deploy('v1');
    await deploy('v2');
    const now = soon();
    const taken = await Promise.all([deployTriggerTick(now), deployTriggerTick(now), deployTriggerTick(now)]);
    expect(taken.reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(await deployTriggerTick(now)).toBe(0);
    expect(await runsOf(any)).toEqual(['v1', 'v2']);
  });

  it('leave deploys of long ago and records that may still be taken back', async () => {
    const any = await flow('any', []);
    await deploy('old', { at: new Date(Date.now() - 4 * HOUR) });
    expect(await deployTriggerTick(soon())).toBe(0);
    await deploy('new');
    expect(await deployTriggerTick(Date.now())).toBe(0);
    expect(await deployTriggerTick(Date.now() + 4 * HOUR)).toBe(0);
    expect(await deployTriggerTick(soon())).toBe(1);
    expect(await runsOf(any)).toEqual(['new']);
  });
});
