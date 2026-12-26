import type { MemberKind, ResourceKind } from '../resources/kinds';
import { withMembers } from '../stacks/members';
import type { BackupStrategy } from './types';
import { backupOverdue, backupSubject, STRATEGY_HOLDS, stackSetOptionsSchema, strategiesFor } from './types';

export interface CoverageLink {
  id: string;
  kind: string;
  clusterId: string | null;
  stackId: string | null;
}

export interface CoverageResource extends CoverageLink {
  name: string;
  kind: ResourceKind;
  config: unknown;
}

export interface PolicyScope {
  resourceId: string;
  strategy: string;
  options: unknown;
}

export interface CoveragePolicy extends PolicyScope {
  id: string;
  name: string;
  enabled: boolean;
  everyMinutes: number;
  createdAt: number;
  lastSuccess: number | null;
}

export const COVERAGE_STATES = ['none', 'definition', 'late', 'off', 'waiting', 'ok'] as const;
export type CoverageState = (typeof COVERAGE_STATES)[number];

export interface CoverageRow {
  id: string;
  name: string;
  kind: ResourceKind;
  memberKind: MemberKind | null;
  group: string | null;
  strategies: BackupStrategy[];
  holds: 'data' | 'settings' | 'group';
  members: { covered: number; total: number } | null;
  policies: { id: string; name: string; shared: boolean }[];
  lastSuccess: number | null;
  state: CoverageState;
}

export function savesData(strategy: string): boolean {
  return STRATEGY_HOLDS[strategy as BackupStrategy] !== 'settings';
}

function chosenMembers(policy: PolicyScope, resources: readonly CoverageLink[]): string[] {
  const parsed = stackSetOptionsSchema.safeParse(policy.options ?? {});
  const chosen = parsed.success ? parsed.data.members : [];
  const wanted = (id: string | null) => !chosen.length || (id !== null && chosen.includes(id));
  const inside = withMembers([policy.resourceId], resources);
  return resources.filter((resource) => resource.id !== policy.resourceId && inside.has(resource.id) && (wanted(resource.id) || (resource.clusterId !== null && inside.has(resource.clusterId) && wanted(resource.clusterId)))).map((resource) => resource.id);
}

export function coveredResources(policy: PolicyScope, resources: readonly CoverageLink[]): string[] {
  if (!savesData(policy.strategy)) return [];
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const stackOf = (resource: CoverageLink) => resource.stackId ?? (resource.clusterId ? (byId.get(resource.clusterId)?.stackId ?? null) : null);
  const covered = new Set(policy.strategy === 'stack-set' ? chosenMembers(policy, resources) : [policy.resourceId]);
  const databases = [...covered].flatMap((id) => {
    const resource = byId.get(id);
    return resource?.kind === 'postgres' ? [resource] : [];
  });
  for (const database of databases) {
    const stack = stackOf(database);
    for (const resource of resources) {
      if (resource.kind === 'postgres' && database.clusterId && resource.clusterId === database.clusterId) covered.add(resource.id);
      if (resource.kind === 'zitadel' && stack && stackOf(resource) === stack) covered.add(resource.id);
    }
  }
  covered.delete(policy.resourceId);
  return [...covered];
}

export function backupScope(resourceId: string, resources: readonly CoverageLink[]): Set<string> {
  const scope = withMembers([resourceId], resources);
  const own = resources.find((resource) => resource.id === resourceId);
  if (own?.kind === 'nats' && own.clusterId) scope.add(own.clusterId);
  return scope;
}

export function policiesIn<P extends PolicyScope>(scope: ReadonlySet<string>, policies: readonly P[], resources: readonly CoverageLink[]): P[] {
  return policies.filter((policy) => scope.has(policy.resourceId) || coveredResources(policy, resources).some((id) => scope.has(id)));
}

export function coverageState(policies: readonly CoveragePolicy[], holds: 'data' | 'settings', now: number): { state: CoverageState; lastSuccess: number | null } {
  const counted = holds === 'data' ? policies.filter((policy) => savesData(policy.strategy)) : policies;
  const lastSuccess = counted.reduce<number | null>((latest, policy) => (policy.lastSuccess !== null && policy.lastSuccess > (latest ?? 0) ? policy.lastSuccess : latest), null);
  const running = counted.filter((policy) => policy.enabled);
  if (!running.length) return { state: policies.some((policy) => policy.enabled) ? 'definition' : policies.length ? 'off' : 'none', lastSuccess };
  const overdue = (policy: CoveragePolicy) => backupOverdue(policy.lastSuccess, policy.createdAt, policy.everyMinutes, now);
  if (running.some((policy) => policy.lastSuccess !== null && !overdue(policy))) return { state: 'ok', lastSuccess };
  return { state: running.some(overdue) ? 'late' : 'waiting', lastSuccess };
}

const rank = (state: CoverageState) => COVERAGE_STATES.indexOf(state);

export function coverageOf(resources: readonly CoverageResource[], policies: readonly CoveragePolicy[], now: number): CoverageRow[] {
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const covering = new Map<string, { policy: CoveragePolicy; shared: boolean }[]>();
  const add = (id: string, policy: CoveragePolicy, shared: boolean) => covering.set(id, [...(covering.get(id) ?? []), { policy, shared }]);
  for (const policy of policies) {
    add(policy.resourceId, policy, false);
    for (const id of coveredResources(policy, resources)) add(id, policy, true);
  }
  const rowOf = (resource: CoverageResource): CoverageRow | null => {
    const subject = backupSubject(resource.kind, resource.config);
    const strategies = strategiesFor(subject);
    const cluster = resource.clusterId ? byId.get(resource.clusterId) : undefined;
    if (!strategies.length || (resource.kind === 'nats' && cluster)) return null;
    const own = covering.get(resource.id) ?? [];
    const holds = resource.kind === 'stack' ? 'group' : strategies.some(savesData) ? 'data' : 'settings';
    const group = cluster ?? (resource.stackId ? byId.get(resource.stackId) : undefined);
    return {
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      memberKind: subject.memberKind,
      group: group?.name ?? null,
      strategies,
      holds,
      members: null,
      policies: own.map(({ policy, shared }) => ({ id: policy.id, name: policy.name, shared })),
      ...coverageState(
        own.map((item) => item.policy),
        holds === 'settings' ? 'settings' : 'data',
        now,
      ),
    };
  };
  const rows = resources.flatMap((resource) => rowOf(resource) ?? []);
  const known = new Map(rows.map((row) => [row.id, row]));
  const out = rows.flatMap((row): CoverageRow[] => {
    if (row.holds !== 'group') return [row];
    const inside = [...withMembers([row.id], resources)].flatMap((id) => known.get(id) ?? []).filter((member) => member.holds === 'data');
    if (!inside.length && !row.policies.length) return [];
    const members = { covered: inside.filter((member) => member.state === 'ok').length, total: inside.length };
    if (row.policies.length) return [{ ...row, members }];
    const worst = inside.reduce((low, member) => (rank(member.state) < rank(low.state) ? member : low));
    const oldest = inside.every((member) => member.lastSuccess !== null) ? Math.min(...inside.map((member) => member.lastSuccess!)) : null;
    return [{ ...row, members, state: worst.state, lastSuccess: oldest }];
  });
  return out.sort((a, b) => Number(a.holds === 'settings') - Number(b.holds === 'settings') || rank(a.state) - rank(b.state) || a.name.localeCompare(b.name));
}
