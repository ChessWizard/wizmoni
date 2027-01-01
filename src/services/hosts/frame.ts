import type { HostAbilities, HostTarget } from '@/core/hosts/target';
import { consoleLinks, hostAbilities, hostCloud, hostReady } from '@/core/hosts/target';
import { backupSubject, strategiesFor } from '@/core/backups/types';
import { certificateTargets } from '@/core/certs/targets';
import type { ResourceConfig, ResourceKind } from '@/core/resources/kinds';
import { isGroup } from '@/core/resources/kinds';
import { checksForKind } from '@/core/security/checks';
import { explorerContext, offers } from '@/services/explorer/run';
import type { RemotePlace } from '@/services/remote/view';
import { remotePlaceOf } from '@/services/remote/view';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource, stackMembers } from '@/services/resources/repo';
import { reachableTargets } from './access';

/**
 * What the pages of one resource can show beyond its overview: which tabs it has, where it
 * runs, the console links of its host, and the cluster it belongs to.
 */
export interface ResourceFrame {
  host: HostTarget;
  hostReady: boolean;
  abilities: HostAbilities;
  consoleLinks: { key: string; url: string }[];
  tabs: { explorer: boolean; logs: boolean; certificates: boolean; revisions: boolean; executions: boolean; backups: boolean; security: boolean };
  cluster: { id: string; name: string } | null;
  stack: { id: string; name: string } | null;
  members: { id: string; name: string; kind: ResourceKind; host: HostTarget['type'] }[];
  remote: RemotePlace | null;
}

export async function resourceFrame(resource: ResourceRecord): Promise<ResourceFrame> {
  const [targets, remote] = await Promise.all([reachableTargets(resource), remotePlaceOf(resource.projectId, resource.config)]);
  const own = targets.length === 1 && !isGroup(resource.kind) ? targets[0].host : { type: 'none' as const };
  const abilities = hostAbilities(own);
  const parent = resource.clusterId ? await getResource(resource.clusterId) : null;
  const stackId = resource.stackId ?? parent?.stackId ?? null;
  const [stack, inStack] = await Promise.all([stackId ? getResource(stackId) : null, resource.kind === 'stack' ? stackMembers(resource.id) : []]);
  const certificates = isGroup(resource.kind) ? targets.some((target) => certificateTargets(target.kind, target.config as ResourceConfig).length > 0) : certificateTargets(resource.kind, resource.config as ResourceConfig).length > 0;
  return {
    host: own,
    hostReady: hostReady(own),
    abilities,
    consoleLinks: consoleLinks(own),
    tabs: {
      explorer: offers(explorerContext(resource, targets)).length > 0,
      logs: targets.some((target) => hostAbilities(target.host).logs !== null || target.kind === 'clickhouse' || target.kind === 'postgres'),
      certificates,
      revisions: abilities.revisions !== null,
      executions: abilities.executions !== null,
      backups: [resource, ...targets].some((item) => strategiesFor(backupSubject(item.kind, item.config)).length > 0),
      security: targets.some((target) => checksForKind(target.kind).length > 0 && (target.kind !== 'machine' || hostCloud(target.host) !== null)),
    },
    cluster: parent ? { id: parent.id, name: parent.name } : null,
    stack: stack ? { id: stack.id, name: stack.name } : null,
    members: resource.kind === 'cluster' ? targets.map((target) => ({ id: target.id, name: target.name, kind: target.kind, host: target.host.type })) : inStack.map((member) => ({ id: member.id, name: member.name, kind: member.kind, host: 'none' as const })),
    remote,
  };
}
