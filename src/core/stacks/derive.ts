import type { MemberKind, StackConfig, StackTemplate } from '../resources/kinds';
import type { ResourceDerived } from '../resources/derived';

export type StackMemberStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export const STACK_ROLES = ['auth', 'login', 'database', 'cache', 'proxy', 'broker', 'worker', 'service', 'other'] as const;
export type StackRole = (typeof STACK_ROLES)[number];

export interface StackMemberReading {
  id: string;
  name: string;
  kind: MemberKind | 'cluster';
  memberKind: MemberKind | null;
  status: StackMemberStatus;
  enabled: boolean;
  collectedAt: number | null;
  intervalSec: number;
  error: string | null;
  derived: ResourceDerived | null;
}

export interface StackMember {
  id: string;
  name: string;
  kind: MemberKind | 'cluster';
  role: StackRole;
  status: StackMemberStatus;
  enabled: boolean;
  required: boolean;
  fresh: boolean;
  collectedAt: number | null;
  error: string | null;
  facts: StackFact[];
}

export type StackFact = { id: 'version' | 'latency' | 'connections' | 'size' | 'requests' | 'users' | 'events' | 'memory' | 'lag' | 'instances' | 'sites'; value: number | string; unit: 'text' | 'ms' | 'count' | 'bytes' | 'rate' | 'sec' };

export interface StackDerived {
  kind: 'stack';
  at: number;
  template: StackTemplate;
  note: string;
  members: StackMember[];
  health: { total: number; up: number; degraded: number; down: number; unknown: number; requiredDown: number };
  missing: StackRole[];
}

const STALE_ROUNDS = 5;
const STALE_MIN_MS = 180_000;

export const STACK_NEEDS: Record<StackTemplate, readonly StackRole[]> = {
  zitadel: ['auth', 'database'],
  keycloak: ['auth', 'database'],
  custom: [],
};

export function stackRole(template: StackTemplate, member: { kind: MemberKind | 'cluster'; memberKind: MemberKind | null; name: string }): StackRole {
  const kind = member.kind === 'cluster' ? (member.memberKind ?? 'nats') : member.kind;
  switch (kind) {
    case 'zitadel':
      return 'auth';
    case 'postgres':
    case 'clickhouse':
      return 'database';
    case 'redis':
      return 'cache';
    case 'proxy':
      return 'proxy';
    case 'nats':
      return 'broker';
    case 'worker':
      return 'worker';
    case 'webapp':
      return template === 'zitadel' || /login/i.test(member.name) ? 'login' : 'service';
    case 'api':
      return template === 'keycloak' && /keycloak|auth|sso|identity/i.test(member.name) ? 'auth' : 'service';
    default:
      return 'other';
  }
}

function factsOf(derived: ResourceDerived | null): StackFact[] {
  if (!derived) return [];
  const out: StackFact[] = [];
  const add = (id: StackFact['id'], value: number | string | null | undefined, unit: StackFact['unit']) => {
    if (value !== null && value !== undefined && value !== '') out.push({ id, value, unit });
  };
  switch (derived.kind) {
    case 'zitadel':
      add('version', derived.version, 'text');
      add('latency', derived.latencyMs, 'ms');
      add('users', derived.counts.users, 'count');
      add('events', derived.events?.rate, 'rate');
      add('lag', derived.projections.maxLagSec, 'sec');
      break;
    case 'postgres':
      add('version', derived.server.version, 'text');
      add('connections', derived.connections.total, 'count');
      add('size', derived.storage.bytes, 'bytes');
      break;
    case 'redis':
      add('version', derived.version, 'text');
      add('memory', derived.memory.used, 'bytes');
      break;
    case 'clickhouse':
      add('version', derived.server.version, 'text');
      break;
    case 'nats':
      add('version', derived.server.version, 'text');
      add('connections', derived.server.connections, 'count');
      break;
    case 'proxy':
      add('version', derived.version, 'text');
      add('requests', derived.traffic.requestRate, 'rate');
      add('sites', derived.sites.length || null, 'count');
      break;
    case 'api':
    case 'webapp':
      add('latency', derived.health?.latencyMs, 'ms');
      add('requests', derived.traffic?.requestRate, 'rate');
      add('instances', derived.instances, 'count');
      break;
    case 'worker':
      add('instances', derived.instances, 'count');
      break;
    default:
      break;
  }
  return out;
}

export function deriveStack(input: { at: number; config: StackConfig; members: readonly StackMemberReading[] }): StackDerived {
  const members = input.members.map((member): StackMember => {
    const fresh = member.collectedAt !== null && input.at - member.collectedAt <= Math.max(STALE_MIN_MS, member.intervalSec * STALE_ROUNDS * 1000);
    return {
      id: member.id,
      name: member.name,
      kind: member.kind,
      role: stackRole(input.config.template, member),
      status: member.enabled && !fresh && member.status !== 'DOWN' ? 'UNKNOWN' : member.status,
      enabled: member.enabled,
      required: !input.config.optional.includes(member.id),
      fresh,
      collectedAt: member.collectedAt,
      error: member.error,
      facts: factsOf(member.derived),
    };
  });
  const counted = members.filter((member) => member.enabled);
  const count = (status: StackMemberStatus) => counted.filter((member) => member.status === status).length;
  const roles = new Set(members.map((member) => member.role));
  return {
    kind: 'stack',
    at: input.at,
    template: input.config.template,
    note: input.config.note,
    members,
    health: { total: counted.length, up: count('UP'), degraded: count('DEGRADED'), down: count('DOWN'), unknown: count('UNKNOWN'), requiredDown: counted.filter((member) => member.required && member.status === 'DOWN').length },
    missing: STACK_NEEDS[input.config.template].filter((role) => !roles.has(role)),
  };
}

export function stackStatus(derived: StackDerived): StackMemberStatus {
  const { health } = derived;
  if (!health.total) return 'UNKNOWN';
  if (health.requiredDown > 0) return 'DOWN';
  if (health.down > 0 || health.degraded > 0) return 'DEGRADED';
  if (health.up === 0) return 'UNKNOWN';
  return health.unknown > 0 ? 'DEGRADED' : 'UP';
}
