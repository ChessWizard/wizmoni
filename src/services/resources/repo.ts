import type { ApiSecret, ClickHouseSecret, ClusterConfig, EndpointSecret, NatsSecret, PostgresSecret, ProxySecret, RedisSecret, ResourceConfig, ResourceKind, StackConfig, WorkerSecret, ZitadelSecret } from '@/core/resources/kinds';
import {
  apiSecretSchema,
  canSwitchKind,
  clickhouseSecretSchema,
  configIssue,
  effectiveKind,
  postgresSecretSchema,
  endpointSecretSchema,
  isResourceKind,
  mergeSecret,
  natsSecretSchema,
  parseConfig,
  proxySecretSchema,
  redisSecretSchema,
  relationKindsBetween,
  SECRET_FIELDS,
  UNSTACKABLE_KINDS,
  workerSecretSchema,
  zitadelSecretSchema,
} from '@/core/resources/kinds';
import { ruleByKey } from '@/core/rules/catalog';
import { fingerprintOf } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { invalidateProjectGraph } from '@/services/incidents/graph';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { forgetLive } from '@/services/live/cache';
import { deleteResourceMetrics } from '@/services/metrics/store';
import { completePlace } from '@/services/credentials/places';
import { foreignAddress } from '@/services/remote/addresses';

export interface ResourceRecord {
  id: string;
  projectId: string;
  kind: ResourceKind;
  name: string;
  description: string | null;
  config: ResourceConfig;
  hasSecret: boolean;
  secretFields: string[];
  credentialId: string | null;
  clusterId: string | null;
  stackId: string | null;
  kindKept: boolean;
  intervalSec: number;
  enabled: boolean;
}

type Row = Awaited<ReturnType<typeof prisma.resource.findFirst>>;

function storedSecret(secret: string | null | undefined): Record<string, string> {
  const value = decryptJson(secret);
  return value && typeof value === 'object' ? (value as Record<string, string>) : {};
}

export interface ResourceDraft extends Omit<ResourceRecord, 'config'> {
  config: Record<string, unknown>;
  configIssue: string | null;
}

export interface InvalidResource {
  id: string;
  name: string;
  kind: ResourceKind;
  issue: string;
}

function kindOf(row: NonNullable<Row>): ResourceKind {
  return isResourceKind(row.kind) ? row.kind : 'worker';
}

function draftOf(row: NonNullable<Row>): ResourceDraft {
  const kind = kindOf(row);
  const secret = storedSecret(row.secret);
  const raw = row.config && typeof row.config === 'object' && !Array.isArray(row.config) ? (row.config as Record<string, unknown>) : {};
  return {
    id: row.id,
    projectId: row.projectId,
    kind,
    name: row.name,
    description: row.description,
    config: raw,
    configIssue: configIssue(kind, row.config),
    hasSecret: Boolean(row.secret),
    secretFields: Object.keys(secret).filter((key) => secret[key]),
    credentialId: row.credentialId,
    clusterId: row.clusterId,
    stackId: row.stackId,
    kindKept: row.kindKept,
    intervalSec: row.intervalSec,
    enabled: row.enabled,
  };
}

function recordOf(row: NonNullable<Row>): ResourceRecord | null {
  const { configIssue: issue, ...draft } = draftOf(row);
  if (issue) return null;
  return { ...draft, config: parseConfig(draft.kind, row.config) };
}

function toRecord(row: NonNullable<Row>): ResourceRecord {
  const record = recordOf(row);
  if (!record) throw new Error('resource.error.config');
  return record;
}

function validRecords(rows: NonNullable<Row>[]): ResourceRecord[] {
  return rows.map(recordOf).filter((record): record is ResourceRecord => record !== null);
}

export async function listResources(projectId: string): Promise<ResourceRecord[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return validRecords(rows);
}

export async function invalidResources(projectId: string): Promise<InvalidResource[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return rows.map(draftOf).flatMap((draft) => (draft.configIssue ? [{ id: draft.id, name: draft.name, kind: draft.kind, issue: draft.configIssue }] : []));
}

export async function getResource(id: string): Promise<ResourceRecord | null> {
  const row = await prisma.resource.findUnique({ where: { id } });
  return row ? recordOf(row) : null;
}

export async function getResourceDraft(id: string): Promise<ResourceDraft | null> {
  const row = await prisma.resource.findUnique({ where: { id } });
  return row ? draftOf(row) : null;
}

async function secretRow(resourceId: string): Promise<Record<string, string>> {
  const row = await prisma.resource.findUnique({ where: { id: resourceId }, select: { secret: true } });
  return storedSecret(row?.secret);
}

export async function natsSecretOf(resourceId: string): Promise<NatsSecret> {
  return natsSecretSchema.parse(await secretRow(resourceId));
}

export async function workerSecretOf(resourceId: string): Promise<WorkerSecret> {
  return workerSecretSchema.parse(await secretRow(resourceId));
}

export async function redisSecretOf(resourceId: string): Promise<RedisSecret> {
  return redisSecretSchema.parse(await secretRow(resourceId));
}

export async function apiSecretOf(resourceId: string): Promise<ApiSecret> {
  return apiSecretSchema.parse(await secretRow(resourceId));
}

export async function endpointSecretOf(resourceId: string): Promise<EndpointSecret> {
  return endpointSecretSchema.parse(await secretRow(resourceId));
}

/** Every secret field of a resource, decrypted; for server code that reads a field by name, such as a client key for a TLS check. */
export async function rawSecretOf(resourceId: string): Promise<Record<string, string>> {
  return secretRow(resourceId);
}

export async function postgresSecretOf(resourceId: string): Promise<PostgresSecret> {
  return postgresSecretSchema.parse(await secretRow(resourceId));
}

export async function clickhouseSecretOf(resourceId: string): Promise<ClickHouseSecret> {
  return clickhouseSecretSchema.parse(await secretRow(resourceId));
}

export async function proxySecretOf(resourceId: string): Promise<ProxySecret> {
  return proxySecretSchema.parse(await secretRow(resourceId));
}

export async function zitadelSecretOf(resourceId: string): Promise<ZitadelSecret> {
  return zitadelSecretSchema.parse(await secretRow(resourceId));
}

export async function stackMembers(stackId: string): Promise<ResourceRecord[]> {
  const rows = await prisma.resource.findMany({ where: { stackId }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return validRecords(rows);
}

export async function setStackMembers(stackId: string, memberIds: string[]): Promise<void> {
  const stack = await prisma.resource.findUnique({ where: { id: stackId } });
  if (!stack || stack.kind !== 'stack') throw new Error('stack.error.missing');
  const wanted = [...new Set(memberIds)];
  const rows = await prisma.resource.findMany({ where: { id: { in: wanted } } });
  for (const row of rows) {
    if (row.projectId !== stack.projectId || (UNSTACKABLE_KINDS as readonly string[]).includes(row.kind)) throw new Error('stack.error.memberKind');
    if (row.stackId && row.stackId !== stackId) throw new Error('stack.error.otherStack');
    if (row.clusterId) throw new Error('stack.error.inCluster');
  }
  const kept = rows.map((row) => row.id);
  const config = parseConfig('stack', stack.config) as StackConfig;
  await prisma.$transaction([
    prisma.resource.updateMany({ where: { stackId, id: { notIn: kept } }, data: { stackId: null } }),
    prisma.resource.updateMany({ where: { id: { in: kept } }, data: { stackId } }),
    prisma.resource.update({ where: { id: stackId }, data: { config: { ...config, optional: config.optional.filter((id) => kept.includes(id)) } } }),
  ]);
  invalidateProjectGraph(stack.projectId);
}

/** The members of a cluster resource. */
export async function clusterMembers(clusterId: string): Promise<ResourceRecord[]> {
  const rows = await prisma.resource.findMany({ where: { clusterId }, orderBy: { name: 'asc' } });
  return validRecords(rows);
}

/**
 * Make these resources the cluster's members: each must be in the same project, of the
 * cluster's member kind and not in another cluster. Members left out are released.
 */
export async function setClusterMembers(clusterId: string, memberIds: string[]): Promise<void> {
  const cluster = await prisma.resource.findUnique({ where: { id: clusterId } });
  if (!cluster || cluster.kind !== 'cluster') throw new Error('cluster.error.missing');
  const config = parseConfig('cluster', cluster.config) as ClusterConfig;
  const wanted = [...new Set(memberIds)];
  const rows = await prisma.resource.findMany({ where: { id: { in: wanted } } });
  for (const row of rows) {
    if (row.projectId !== cluster.projectId || row.kind !== config.memberKind) throw new Error('cluster.error.memberKind');
    if (row.clusterId && row.clusterId !== clusterId) throw new Error('cluster.error.otherCluster');
  }
  const stacks = new Set([cluster.stackId, ...rows.map((row) => row.stackId)].filter((id) => id !== null));
  if (stacks.size > 1) throw new Error('cluster.error.otherStack');
  const stackId = [...stacks][0] ?? null;
  await prisma.$transaction([
    prisma.resource.updateMany({ where: { clusterId, id: { notIn: wanted } }, data: { clusterId: null } }),
    prisma.resource.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { clusterId, stackId: null } }),
    ...(stackId === cluster.stackId ? [] : [prisma.resource.update({ where: { id: clusterId }, data: { stackId } })]),
  ]);
  invalidateProjectGraph(cluster.projectId);
}

/**
 * Point the relations that end on a member at the cluster instead. The relations keep their
 * ids, so the history stored under them (`rel.<id>.*` on the service) carries on; a relation the
 * cluster already has (same service, kind and channel) is left where it is and reported. Open
 * stream and consumer findings of the members move to the cluster, where those rules now run.
 */
export async function moveRelationsToCluster(clusterId: string): Promise<{ moved: number; kept: number; findings: number }> {
  const members = await prisma.resource.findMany({ where: { clusterId }, select: { id: true } });
  const memberIds = members.map((member) => member.id);
  if (!memberIds.length) return { moved: 0, kept: 0, findings: 0 };
  const [relations, existing] = await Promise.all([
    prisma.relation.findMany({ where: { toId: { in: memberIds } }, orderBy: { createdAt: 'asc' } }),
    prisma.relation.findMany({ where: { toId: clusterId } }),
  ]);
  const signature = (relation: { fromId: string; kind: string; config: unknown }) => {
    const config = (relation.config ?? {}) as Record<string, unknown>;
    return [relation.fromId, relation.kind, config.stream ?? '', config.consumer ?? '', config.subject ?? '', config.note ?? ''].join('|');
  };
  const taken = new Set(existing.map(signature));
  let moved = 0;
  let kept = 0;
  for (const relation of relations) {
    const key = signature(relation);
    if (taken.has(key)) {
      kept += 1;
      continue;
    }
    taken.add(key);
    await prisma.relation.update({ where: { id: relation.id }, data: { toId: clusterId } });
    moved += 1;
  }
  if (moved) invalidateProjectGraph(relations[0].projectId);
  const open = await prisma.finding.findMany({
    where: { resourceId: { in: memberIds }, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, OR: [{ subject: { startsWith: 'stream:' } }, { subject: { startsWith: 'consumer:' } }] },
    orderBy: { lastSeenAt: 'desc' },
  });
  const carried = new Set<string>();
  let findings = 0;
  for (const finding of open) {
    const fingerprint = fingerprintOf(clusterId, finding.ruleKey, finding.subject);
    if (carried.has(fingerprint) || (await prisma.finding.count({ where: { fingerprint, status: { in: ['OPEN', 'ACKNOWLEDGED'] } } }))) {
      await prisma.finding.update({ where: { id: finding.id }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      continue;
    }
    carried.add(fingerprint);
    await prisma.finding.update({ where: { id: finding.id }, data: { resourceId: clusterId, fingerprint } });
    findings += 1;
  }
  return { moved, kept, findings };
}

export interface ResourceInput {
  kind: ResourceKind;
  name: string;
  description?: string;
  config: unknown;
  /** New secret values; an empty value keeps what is stored. */
  secret?: Record<string, string | undefined>;
  /** Secret fields to remove. */
  clearSecrets?: string[];
  credentialId?: string | null;
  intervalSec: number;
  enabled: boolean;
}

function secretFor(kind: ResourceKind, stored: Record<string, string>, input: ResourceInput): string | null {
  const allowed = new Set(SECRET_FIELDS[kind]);
  const patch = Object.fromEntries(Object.entries(input.secret ?? {}).filter(([key]) => allowed.has(key)));
  const merged = mergeSecret(
    Object.fromEntries(Object.entries(stored).filter(([key]) => allowed.has(key))),
    patch,
    input.clearSecrets ?? [],
  );
  return Object.keys(merged).length ? encryptJson(merged) : null;
}

function secretChanged(kind: ResourceKind, stored: Record<string, string>, input: ResourceInput): boolean {
  const allowed = new Set(SECRET_FIELDS[kind]);
  const before = Object.fromEntries(Object.entries(stored).filter(([key, value]) => allowed.has(key) && value));
  const patch = Object.fromEntries(Object.entries(input.secret ?? {}).filter(([key]) => allowed.has(key)));
  const after = mergeSecret(before, patch, input.clearSecrets ?? []);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].some((key) => before[key] !== after[key]);
}

function clampInterval(value: number): number {
  return Math.max(2, Math.min(3600, Math.round(value)));
}

export async function createResource(projectId: string, input: ResourceInput): Promise<ResourceRecord> {
  if (await foreignAddress(projectId, input.config)) throw new Error('remote.error.otherProject');
  const config = await completePlace(input.kind, parseConfig(input.kind, input.config), input.credentialId, projectId);
  const row = await prisma.resource.create({
    data: {
      projectId,
      kind: input.kind,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      config: parseConfig(input.kind, config),
      secret: secretFor(input.kind, {}, input),
      credentialId: input.credentialId || null,
      intervalSec: clampInterval(input.intervalSec),
      enabled: input.enabled,
    },
  });
  invalidateProjectGraph(projectId);
  return toRecord(row);
}

/**
 * Open findings follow a resource that changes kind: a rule the new kind has under the same
 * name (`worker.cpu.high` → `api.cpu.high`) takes the finding over, so what is still true is
 * not announced again; the others resolve on their own once their rule stops firing.
 */
async function carryFindings(resourceId: string, from: ResourceKind, to: ResourceKind): Promise<void> {
  const open = await prisma.finding.findMany({ where: { resourceId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ruleKey: { startsWith: `${from}.` } } });
  for (const finding of open) {
    const ruleKey = `${to}.${finding.ruleKey.slice(from.length + 1)}`;
    if (!ruleByKey(ruleKey)) continue;
    await prisma.finding.update({ where: { id: finding.id }, data: { ruleKey, fingerprint: fingerprintOf(resourceId, ruleKey, finding.subject) } });
  }
}

async function relationsFit(id: string, to: ResourceKind): Promise<boolean> {
  const end = { select: { kind: true, config: true } } as const;
  const relations = await prisma.relation.findMany({ where: { OR: [{ fromId: id }, { toId: id }] }, select: { kind: true, fromId: true, toId: true, from: end, to: end } });
  const kindAt = (own: boolean, row: { kind: string; config: unknown }) => effectiveKind(own ? to : (row.kind as ResourceKind), (row.config as { memberKind?: string } | null)?.memberKind);
  return relations.every((relation) => (relationKindsBetween(kindAt(relation.fromId === id, relation.from), kindAt(relation.toId === id, relation.to)) as string[]).includes(relation.kind));
}

export async function updateResource(id: string, input: ResourceInput): Promise<ResourceRecord> {
  const current = await prisma.resource.findUnique({ where: { id }, select: { kind: true, projectId: true } });
  if (!current) throw new Error('resource.error.missing');
  if (await foreignAddress(current.projectId, input.config)) throw new Error('remote.error.otherProject');
  const from = isResourceKind(current.kind) ? current.kind : input.kind;
  if (!canSwitchKind(from, input.kind)) throw new Error('resource.error.kind');
  if (from !== input.kind && !(await relationsFit(id, input.kind))) throw new Error('resource.error.kindRelations');
  const config = await completePlace(input.kind, parseConfig(input.kind, input.config), input.credentialId, current.projectId);
  const stored = await secretRow(id);
  const row = await prisma.resource.update({
    where: { id },
    data: {
      kind: input.kind,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      config: parseConfig(input.kind, config),
      secret: secretFor(input.kind, stored, input),
      ...(secretChanged(input.kind, stored, input) ? { secretChangedAt: new Date() } : {}),
      credentialId: input.credentialId || null,
      intervalSec: clampInterval(input.intervalSec),
      enabled: input.enabled,
      ...(from === input.kind ? {} : { kindKept: true }),
    },
  });
  if (from !== input.kind) {
    await carryFindings(id, from, input.kind);
    forgetLive(id);
  }
  return toRecord(row);
}

export async function setClusterEntryStreams(id: string, streams: string[]): Promise<string[]> {
  const row = await prisma.resource.findUnique({ where: { id }, select: { kind: true, config: true } });
  if (!row || row.kind !== 'cluster') throw new Error('cluster.error.missing');
  const config = parseConfig('cluster', { ...(row.config as object), entryStreams: streams }) as ClusterConfig;
  await prisma.resource.update({ where: { id }, data: { config } });
  return config.entryStreams;
}

export async function deleteResource(id: string): Promise<void> {
  const row = await prisma.resource.delete({ where: { id } });
  invalidateProjectGraph(row.projectId);
  forgetLive(id);
  await deleteResourceMetrics([id]);
}
