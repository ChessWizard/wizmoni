import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ResourceKind } from '@/core/resources/kinds';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('stack members and resource kinds on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  const slugs = ['resource-kinds-one', 'resource-kinds-two'];

  const load = async () => ({
    prisma: (await import('@/services/db/client')).prisma,
    repo: await import('@/services/resources/repo'),
    recognition: await import('@/services/resources/recognition'),
  });

  const clean = async () => {
    const { prisma } = await load();
    await prisma.project.deleteMany({ where: { slug: { in: slugs } } });
  };
  beforeEach(clean);
  afterAll(clean);

  const project = async (slug = slugs[0]) => (await load()).prisma.project.create({ data: { slug, name: slug } });

  const add = async (projectId: string, kind: ResourceKind, name: string, config: Record<string, unknown> = {}, secret?: Record<string, string>) => {
    const { repo } = await load();
    return repo.createResource(projectId, { kind, name, config, secret, intervalSec: 60, enabled: true });
  };
  const redis = (projectId: string, name: string) => add(projectId, 'redis', name, { address: `redis://${name}.acme.test:6379` });
  const rowOf = async (id: string) => (await load()).prisma.resource.findUniqueOrThrow({ where: { id } });
  const configOf = async (id: string) => (await rowOf(id)).config as Record<string, unknown>;
  const docker = (composeService: string) => ({ platform: 'docker', docker: { host: 'tcp://10.0.0.5:2375', composeProject: 'shop', composeService } });

  describe('stack members', () => {
    it('adds and releases members and forgets the optional mark of a released one', async () => {
      const { repo } = await load();
      const one = await project();
      const [a, b] = [await add(one.id, 'worker', 'a'), await add(one.id, 'worker', 'b')];
      const stack = await add(one.id, 'stack', 'shop');
      await repo.setStackMembers(stack.id, [a.id, b.id, a.id, 'missing']);
      expect((await repo.stackMembers(stack.id)).map((item) => item.name)).toEqual(['a', 'b']);
      const { prisma } = await load();
      await prisma.resource.update({ where: { id: stack.id }, data: { config: { ...(await configOf(stack.id)), optional: [a.id, b.id] } } });
      await repo.setStackMembers(stack.id, [a.id]);
      expect((await rowOf(b.id)).stackId).toBeNull();
      expect((await configOf(stack.id)).optional).toEqual([a.id]);
    });

    it('refuses another project, a machine, another stack and a cluster’s own server, changing nothing', async () => {
      const { repo, prisma } = await load();
      const one = await project();
      const two = await project(slugs[1]);
      const own = await add(one.id, 'worker', 'own');
      const foreign = await add(two.id, 'worker', 'foreign');
      const stack = await add(one.id, 'stack', 'shop');
      const other = await add(one.id, 'stack', 'other');
      const taken = await add(one.id, 'worker', 'taken');
      await repo.setStackMembers(other.id, [taken.id]);
      const machine = await prisma.resource.create({ data: { projectId: one.id, kind: 'machine', name: 'box', config: { address: 'agent.k.agent.internal' } } });
      const cluster = await add(one.id, 'cluster', 'cache', { memberKind: 'redis' });
      const node = await redis(one.id, 'node');
      await repo.setClusterMembers(cluster.id, [node.id]);
      await expect(repo.setStackMembers(stack.id, [own.id, foreign.id])).rejects.toThrow('stack.error.memberKind');
      await expect(repo.setStackMembers(stack.id, [own.id, machine.id])).rejects.toThrow('stack.error.memberKind');
      await expect(repo.setStackMembers(stack.id, [own.id, other.id])).rejects.toThrow('stack.error.memberKind');
      await expect(repo.setStackMembers(stack.id, [own.id, taken.id])).rejects.toThrow('stack.error.otherStack');
      await expect(repo.setStackMembers(stack.id, [own.id, node.id])).rejects.toThrow('stack.error.inCluster');
      await expect(repo.setStackMembers(own.id, [])).rejects.toThrow('stack.error.missing');
      expect((await rowOf(own.id)).stackId).toBeNull();
      expect((await rowOf(taken.id)).stackId).toBe(other.id);
    });

    it('takes a cluster as a member', async () => {
      const { repo } = await load();
      const one = await project();
      const stack = await add(one.id, 'stack', 'shop');
      const cluster = await add(one.id, 'cluster', 'cache', { memberKind: 'redis' });
      await repo.setStackMembers(stack.id, [cluster.id]);
      expect((await rowOf(cluster.id)).stackId).toBe(stack.id);
    });

    it('moves a member’s place in the stack to the cluster it joins', async () => {
      const { repo } = await load();
      const one = await project();
      const stack = await add(one.id, 'stack', 'shop');
      const [first, second] = [await redis(one.id, 'n1'), await redis(one.id, 'n2')];
      await repo.setStackMembers(stack.id, [first.id]);
      const cluster = await add(one.id, 'cluster', 'cache', { memberKind: 'redis' });
      await repo.setClusterMembers(cluster.id, [first.id, second.id]);
      expect((await rowOf(cluster.id)).stackId).toBe(stack.id);
      expect([(await rowOf(first.id)).stackId, (await rowOf(second.id)).stackId]).toEqual([null, null]);
      expect((await repo.stackMembers(stack.id)).map((item) => item.name)).toEqual(['cache']);
    });

    it('keeps the cluster in its own stack when a new server comes from another one', async () => {
      const { repo } = await load();
      const one = await project();
      const stack = await add(one.id, 'stack', 'shop');
      const cluster = await add(one.id, 'cluster', 'cache', { memberKind: 'redis' });
      await repo.setStackMembers(stack.id, [cluster.id]);
      const node = await redis(one.id, 'n1');
      await repo.setClusterMembers(cluster.id, [node.id]);
      expect((await rowOf(cluster.id)).stackId).toBe(stack.id);
    });
  });

  describe('kind suggestions', () => {
    it('suggests from the place name and leaves kept, connected and already right resources alone', async () => {
      const { recognition, prisma } = await load();
      const one = await project();
      const panel = await add(one.id, 'worker', 'box · one', docker('admin-panel'));
      const edge = await add(one.id, 'worker', 'box · edge-api', {});
      await add(one.id, 'worker', 'user-sync');
      await add(one.id, 'worker', 'public-api', { natsConnectionName: 'public-api' });
      const reader = await add(one.id, 'worker', 'orders-api');
      const broker = await add(one.id, 'nats', 'broker', { monitorUrl: 'http://broker.acme.test:8222' });
      await prisma.relation.create({ data: { projectId: one.id, fromId: reader.id, toId: broker.id, kind: 'consumes', config: { stream: 'ORDERS' } } });
      const found = await recognition.kindSuggestions(one.id);
      expect(found.map((item) => [item.id, item.suggested, item.clue]).sort()).toEqual(
        [
          [panel.id, 'webapp', 'panel'],
          [edge.id, 'api', 'api'],
        ].sort(),
      );
      expect(await recognition.keepKinds(one.id, [panel.id])).toBe(1);
      expect((await recognition.kindSuggestions(one.id)).map((item) => item.id)).toEqual([edge.id]);
    });

    it('keeps kinds only inside the asked project', async () => {
      const { recognition } = await load();
      const one = await project();
      const two = await project(slugs[1]);
      const foreign = await add(two.id, 'worker', 'edge-api');
      expect(await recognition.keepKinds(one.id, [foreign.id])).toBe(0);
      expect((await rowOf(foreign.id)).kindKept).toBe(false);
    });
  });

  describe('correcting a kind', () => {
    it('keeps the place, the stored key and the stack, and marks the choice kept', async () => {
      const { recognition, repo } = await load();
      const one = await project();
      const stack = await add(one.id, 'stack', 'shop');
      const resource = await add(one.id, 'worker', 'public-api', docker('public-api'), { dockerKey: 'key-material' });
      await repo.setStackMembers(stack.id, [resource.id]);
      expect(await recognition.correctKind(one.id, { id: resource.id, kind: 'api' })).toEqual({ id: resource.id, name: 'public-api', from: 'worker', to: 'api' });
      const row = await rowOf(resource.id);
      expect(row).toMatchObject({ kind: 'api', kindKept: true, stackId: stack.id });
      expect(row.config).toMatchObject(docker('public-api'));
      expect((await repo.apiSecretOf(resource.id)).dockerKey).toBe('key-material');
      expect(JSON.stringify(row)).not.toContain('key-material');
    });

    it('takes the engine from the name for a proxy, even after the suggestion was dismissed', async () => {
      const { recognition } = await load();
      const one = await project();
      const resource = await add(one.id, 'worker', 'traefik', docker('traefik'));
      await recognition.keepKinds(one.id, [resource.id]);
      await recognition.correctKind(one.id, { id: resource.id, kind: 'proxy' });
      expect(await configOf(resource.id)).toMatchObject({ engine: 'traefik', host: 'docker' });
    });

    it('asks for an address for ZITADEL and takes the given one', async () => {
      const { recognition } = await load();
      const one = await project();
      const resource = await add(one.id, 'worker', 'acme-zitadel', docker('zitadel'));
      await expect(recognition.correctKind(one.id, { id: resource.id, kind: 'zitadel' })).rejects.toThrow('remote.error.address');
      await expect(recognition.correctKind(one.id, { id: resource.id, kind: 'zitadel', address: 'auth.acme.test' })).rejects.toThrow('remote.error.address');
      expect((await rowOf(resource.id)).kind).toBe('worker');
      await recognition.correctKind(one.id, { id: resource.id, kind: 'zitadel', address: 'https://auth.acme.test' });
      expect(await configOf(resource.id)).toMatchObject({ url: 'https://auth.acme.test', host: 'docker' });
    });

    it('refuses a resource of another project and a kind its relations do not allow', async () => {
      const { recognition, prisma } = await load();
      const one = await project();
      const two = await project(slugs[1]);
      const foreign = await add(two.id, 'worker', 'edge-api');
      await expect(recognition.correctKind(one.id, { id: foreign.id, kind: 'api' })).rejects.toThrow('resource.error.missing');
      const reader = await add(one.id, 'worker', 'orders-api');
      const broker = await add(one.id, 'nats', 'broker', { monitorUrl: 'http://broker.acme.test:8222' });
      await prisma.relation.create({ data: { projectId: one.id, fromId: reader.id, toId: broker.id, kind: 'consumes', config: { stream: 'ORDERS' } } });
      await expect(recognition.correctKind(one.id, { id: reader.id, kind: 'proxy' })).rejects.toThrow('resource.error.kindRelations');
      await expect(recognition.correctKind(one.id, { id: broker.id, kind: 'api' })).rejects.toThrow();
      expect((await rowOf(broker.id)).kind).toBe('nats');
    });

    it('carries an open finding over to the rule of the new kind', async () => {
      const { recognition, prisma } = await load();
      const one = await project();
      const resource = await add(one.id, 'worker', 'edge-api');
      const finding = await prisma.finding.create({ data: { projectId: one.id, resourceId: resource.id, ruleKey: 'worker.cpu.high', subject: 'cpu', fingerprint: `${resource.id}:kinds`, severity: 'WARN', status: 'OPEN', params: {}, evidence: {} } });
      await recognition.correctKind(one.id, { id: resource.id, kind: 'api' });
      expect((await prisma.finding.findUniqueOrThrow({ where: { id: finding.id } })).ruleKey).toBe('api.cpu.high');
    });
  });
});
