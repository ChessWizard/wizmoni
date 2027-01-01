import { allows } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { ownersOn } from '@/core/remote/drafts';
import { describesRemote } from '@/core/remote/model';
import type { ClusterConfig, ConsumesConfig, MachineConfig, NatsConfig } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { resourceLive } from '@/services/live/views';
import { listRelations } from '@/services/relations/repo';
import { getResource, listResources } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { ApiScreen } from '@/features/apis/components/api-screen';
import { ProxyScreen } from '@/features/proxies/components/proxy-screen';
import { StackScreen } from '@/features/stacks/components/stack-screen';
import { WebappScreen } from '@/features/webapps/components/webapp-screen';
import { ZitadelScreen } from '@/features/zitadel/components/zitadel-screen';
import { EndpointScreen } from '@/features/endpoints/components/endpoint-screen';
import { MachineScreen } from '@/features/machines/components/machine-screen';
import { NatsScreen } from '@/features/nats/components/nats-screen';
import { RedisScreen } from '@/features/redis/components/redis-screen';
import { WorkerScreen } from '@/features/workers/components/worker-screen';
import { ClickHouseScreen } from '@/features/clickhouse/components/clickhouse-screen';
import { PostgresScreen } from '@/features/postgres/components/postgres-screen';
import { ClusterScreen } from '@/features/clusters/components/cluster-screen';

export default async function ResourcePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const [live, relations, resources] = await Promise.all([resourceLive(id), listRelations(project.id), listResources(project.id)]);
  if (!live) notFound();
  const nameOf = Object.fromEntries(resources.map((item) => [item.id, item.name]));
  const shared = {
    project: { id: project.id, slug: project.slug, name: project.name },
    initial: live,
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
  if (resource.kind === 'cluster') {
    const memberIds = new Set(resources.filter((item) => item.clusterId === id).map((item) => item.id));
    const workerNames: Record<string, string> = {};
    for (const relation of relations) {
      if (relation.toId !== id || relation.kind !== 'consumes') continue;
      const config = relation.config as ConsumesConfig;
      if (config.mode === 'durable') workerNames[`${config.stream}/${config.consumer}`] = nameOf[relation.fromId] ?? '';
    }
    const relationsOnMembers = relations.filter((relation) => memberIds.has(relation.toId) && !memberIds.has(relation.fromId)).length;
    return <ClusterScreen {...shared} workerNames={workerNames} relationsOnMembers={relationsOnMembers} entryStreams={(resource.config as ClusterConfig).entryStreams ?? []} />;
  }
  if (resource.kind === 'clickhouse') {
    const users = relations.filter((relation) => relation.toId === id && (relation.kind === 'uses' || relation.kind === 'depends')).map((relation) => nameOf[relation.fromId] ?? '');
    return <ClickHouseScreen {...shared} users={users.filter(Boolean)} />;
  }
  if (resource.kind === 'postgres') {
    const users = relations.filter((relation) => relation.toId === id && (relation.kind === 'uses' || relation.kind === 'depends')).map((relation) => nameOf[relation.fromId] ?? '');
    return <PostgresScreen {...shared} users={users.filter(Boolean)} />;
  }
  if (resource.kind === 'redis') {
    const users = relations.filter((relation) => relation.toId === id && relation.kind === 'uses').map((relation) => nameOf[relation.fromId] ?? '');
    return <RedisScreen {...shared} users={users.filter(Boolean)} />;
  }
  if (resource.kind === 'machine') return <MachineScreen {...shared} owners={ownersOn((resource.config as MachineConfig).address, resources)} />;
  if (resource.kind === 'stack') return <StackScreen {...shared} />;
  if (resource.kind === 'zitadel') {
    const users = relations.filter((relation) => relation.toId === id).map((relation) => nameOf[relation.fromId] ?? '');
    const group = resources.find((item) => item.id === resource.stackId);
    const store = resources.find((item) => item.kind === 'postgres' && resource.stackId && item.stackId === resource.stackId);
    return <ZitadelScreen {...shared} users={users.filter(Boolean)} group={group ? { id: group.id, name: group.name } : null} store={store ? { id: store.id, name: store.name } : null} />;
  }
  if (resource.kind === 'proxy') {
    const callers = relations.filter((relation) => relation.toId === id).map((relation) => nameOf[relation.fromId] ?? '');
    const behind = relations.filter((relation) => relation.fromId === id).map((relation) => ({ id: relation.toId, name: nameOf[relation.toId] ?? '' }));
    return <ProxyScreen {...shared} callers={callers.filter(Boolean)} behind={behind.filter((item) => item.name)} />;
  }
  if (resource.kind === 'endpoint') {
    const callers = relations.filter((relation) => relation.toId === id && relation.kind === 'calls').map((relation) => nameOf[relation.fromId] ?? '');
    return <EndpointScreen {...shared} callers={callers.filter(Boolean)} />;
  }
  const natsNames = Object.fromEntries(resources.filter((item) => item.kind === 'nats' || (item.kind === 'cluster' && (item.config as { memberKind?: string }).memberKind === 'nats')).map((item) => [item.id, item.name]));
  const elsewhere = describesRemote((resource.config as { docker?: { host?: string } }).docker?.host) ? { href: allows(project.access, 'onprem.remote') ? `/p/${project.slug}/onprem?tab=remote` : null } : null;
  if (resource.kind === 'webapp') {
    const callers = relations.filter((relation) => relation.toId === id && relation.kind === 'calls').map((relation) => nameOf[relation.fromId] ?? '');
    return <WebappScreen {...shared} callers={callers.filter(Boolean)} elsewhere={elsewhere} />;
  }
  if (resource.kind === 'api') {
    const callers = relations.filter((relation) => relation.toId === id && relation.kind === 'calls').map((relation) => nameOf[relation.fromId] ?? '');
    return <ApiScreen {...shared} natsNames={natsNames} callers={callers.filter(Boolean)} elsewhere={elsewhere} />;
  }
  return <WorkerScreen {...shared} natsNames={natsNames} elsewhere={elsewhere} />;
}
