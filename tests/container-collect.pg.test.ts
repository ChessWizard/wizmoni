import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { redisConfigSchema, workerConfigSchema } from '@/core/resources/kinds';
import type { WorkerDerived } from '@/core/workers/derive';
import type * as MetricStore from '@/services/metrics/store';

vi.mock('@/services/metrics/store', async (original) => ({ ...(await original<typeof MetricStore>()), writeFrame: async () => undefined }));

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MB = 1024 ** 2;

interface Box {
  name: string;
  service: string;
  state?: string;
  status?: string;
  code?: number;
}

const BOXES: Box[] = [
  { name: 'shop-worker-1', service: 'worker' },
  { name: 'shop-worker-2', service: 'worker' },
  { name: 'shop-worker-3', service: 'worker', state: 'restarting', status: 'Restarting (137) 5 seconds ago', code: 137 },
  { name: 'shop-cache-1', service: 'cache' },
];

const idOf = (box: Box) => Buffer.from(box.name.padEnd(32, '.')).toString('hex');

const engine = createServer((request, response) => {
  const at = (request.url ?? '').replace(/^\/v[\d.]+/, '');
  const json = (value: unknown, status = 200) => void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (at.startsWith('/containers/json')) {
    return json(BOXES.map((box) => ({ Id: idOf(box), Names: [`/${box.name}`], Image: `${box.service}:1`, State: box.state ?? 'running', Status: box.status ?? 'Up 2 hours', Created: 1, Ports: [], Labels: { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': box.service } })));
  }
  const box = BOXES.find((item) => at.startsWith(`/containers/${idOf(item)}/`));
  if (box && at.includes('/stats')) return json({ cpu_stats: { online_cpus: 2, cpu_usage: { total_usage: 1e9 }, system_cpu_usage: 1e10 }, memory_stats: { usage: 128 * MB, limit: 512 * MB } });
  if (box && at.endsWith('/json')) return json({ RestartCount: box.code ? 9 : 0, State: { Status: box.state ?? 'running', StartedAt: '2026-12-30T08:00:00Z', ExitCode: box.code ?? 0, OOMKilled: Boolean(box.code) }, HostConfig: { Memory: 512 * MB, RestartPolicy: { Name: 'always' } } });
  return json(at.startsWith('/info') ? { NCPU: 2, MemTotal: 4096 * MB } : { message: 'no' }, at.startsWith('/info') ? 200 : 404);
});

describe.skipIf(!url)('containers read by the collector', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const slug = 'container-collect-test';
  let projectId = '';
  let credentialId = '';

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    collect: (await import('@/services/collectors/collect')).collectResource,
    views: await import('@/services/live/views'),
    offer: (await import('@/services/explorer/run')).explorerOffer,
  });

  const add = async (kind: string, config: object) => {
    const { prisma } = await load();
    return (await prisma.resource.create({ data: { projectId, name: `test-${kind}`, kind, credentialId, enabled: true, config: config as never } })).id;
  };

  beforeAll(async () => {
    await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  });

  beforeEach(async () => {
    const { prisma } = await load();
    await prisma.project.deleteMany({ where: { slug } });
    projectId = (await prisma.project.create({ data: { slug, name: 'Containers', environment: 'ONPREM' } })).id;
    credentialId = (await prisma.credential.create({ data: { projectId, kind: 'docker-engine', name: 'Engine', meta: { docker: { mode: 'tcp', host: `tcp://127.0.0.1:${(engine.address() as AddressInfo).port}` } } } })).id;
  });

  afterAll(async () => {
    const { prisma } = await load();
    await prisma.project.deleteMany({ where: { slug } });
    await new Promise((resolve) => engine.close(resolve));
  });

  it('calls a service degraded while one of its copies keeps falling over', async () => {
    const { collect, views, offer } = await load();
    const id = await add('worker', workerConfigSchema.parse({ platform: 'docker', docker: { composeProject: 'shop', composeService: 'worker' } }));
    await collect(id);
    const live = await views.resourceLive(id);
    const derived = live?.derived as WorkerDerived;
    expect(live).toMatchObject({ status: 'DEGRADED', error: null, place: null });
    expect(derived).toMatchObject({ instances: 2, platformInfo: { ready: false, restarts: 9, note: { code: 'partly', detail: 'shop-worker-3' } } });
    expect((await offer(id))?.instances).toEqual({ [id]: ['shop-worker-3', 'shop-worker-1', 'shop-worker-2'] });
  });

  it('shows the container of a server which never answered, beside the reason', async () => {
    const { collect, views, offer } = await load();
    const id = await add('redis', redisConfigSchema.parse({ address: 'redis://127.0.0.1:1', host: 'docker', docker: { composeProject: 'shop', composeService: 'cache' } }));
    await collect(id);
    const live = await views.resourceLive(id);
    expect(live).toMatchObject({ status: 'DOWN', derived: null });
    expect(live?.error).toContain('ECONNREFUSED');
    expect(live?.place?.instanceList).toMatchObject([{ name: 'shop-cache-1', state: 'running', memory: 128 * MB, memoryLimit: 512 * MB }]);
    expect((await offer(id))?.instances).toEqual({ [id]: ['shop-cache-1'] });
  });

  it('says which names look like the one it could not find', async () => {
    const { collect, views } = await load();
    const id = await add('worker', workerConfigSchema.parse({ platform: 'docker', docker: { container: 'orders-worker' } }));
    await collect(id);
    const live = await views.resourceLive(id);
    expect(live?.status).toBe('DOWN');
    expect((live?.derived as WorkerDerived).platformInfo.note).toMatchObject({ code: 'missing', detail: expect.stringContaining('shop-worker-1') });
  });
});
