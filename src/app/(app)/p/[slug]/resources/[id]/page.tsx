import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import type { ConsumesConfig, NatsConfig } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { resourceLive } from '@/services/live/views';
import { listRelations } from '@/services/relations/repo';
import { getResource, listResources } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { ApiScreen } from '@/features/apis/components/api-screen';
import { EndpointScreen } from '@/features/endpoints/components/endpoint-screen';
import { NatsScreen } from '@/features/nats/components/nats-screen';
import { RedisScreen } from '@/features/redis/components/redis-screen';
import { WorkerScreen } from '@/features/workers/components/worker-screen';

export default async function ResourcePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [user, project, resource] = await Promise.all([requireUser(), loadProject(slug), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const [live, relations, resources] = await Promise.all([resourceLive(id), listRelations(project.id), listResources(project.id)]);
  if (!live) notFound();
  const nameOf = Object.fromEntries(resources.map((item) => [item.id, item.name]));
  const shared = {
    project: { id: project.id, slug: project.slug, name: project.name },
    initial: live,
    canOperate: can(user.role, 'operate'),
    canConfigure: can(user.role, 'configure'),
  };

  if (resource.kind === 'nats') {
    const workerNames: Record<string, string> = {};
    for (const relation of relations) {
      if (relation.toId !== id || relation.kind !== 'consumes') continue;
      const config = relation.config as ConsumesConfig;
      if (config.mode === 'durable') workerNames[`${config.stream}/${config.consumer}`] = nameOf[relation.fromId] ?? '';
    }
    return <NatsScreen {...shared} hasClient={Boolean((resource.config as NatsConfig).serverUrl)} workerNames={workerNames} />;
  }
  if (resource.kind === 'redis') {
    const users = relations.filter((relation) => relation.toId === id && relation.kind === 'uses').map((relation) => nameOf[relation.fromId] ?? '');
    return <RedisScreen {...shared} users={users.filter(Boolean)} />;
  }
  if (resource.kind === 'endpoint') {
    const callers = relations.filter((relation) => relation.toId === id && relation.kind === 'calls').map((relation) => nameOf[relation.fromId] ?? '');
    return <EndpointScreen {...shared} callers={callers.filter(Boolean)} />;
  }
  const natsNames = Object.fromEntries(resources.filter((item) => item.kind === 'nats').map((item) => [item.id, item.name]));
  if (resource.kind === 'api') {
    const callers = relations.filter((relation) => relation.toId === id && relation.kind === 'calls').map((relation) => nameOf[relation.fromId] ?? '');
    return <ApiScreen {...shared} natsNames={natsNames} callers={callers.filter(Boolean)} />;
  }
  return <WorkerScreen {...shared} natsNames={natsNames} />;
}
