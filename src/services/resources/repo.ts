import type { ApiSecret, EndpointSecret, NatsSecret, RedisSecret, ResourceConfig, ResourceKind, WorkerSecret } from '@/core/resources/kinds';
import { apiSecretSchema, canSwitchKind, endpointSecretSchema, isResourceKind, mergeSecret, natsSecretSchema, parseConfig, redisSecretSchema, SECRET_FIELDS, workerSecretSchema } from '@/core/resources/kinds';
import { ruleByKey } from '@/core/rules/catalog';
import { fingerprintOf } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { forgetLive } from '@/services/live/cache';
import { deleteResourceMetrics } from '@/services/metrics/store';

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
  intervalSec: number;
  enabled: boolean;
}

type Row = Awaited<ReturnType<typeof prisma.resource.findFirst>>;

function storedSecret(secret: string | null | undefined): Record<string, string> {
  const value = decryptJson(secret);
  return value && typeof value === 'object' ? (value as Record<string, string>) : {};
}

function toRecord(row: NonNullable<Row>): ResourceRecord {
  const kind = isResourceKind(row.kind) ? row.kind : 'worker';
  const secret = storedSecret(row.secret);
  return {
    id: row.id,
    projectId: row.projectId,
    kind,
    name: row.name,
    description: row.description,
    config: parseConfig(kind, row.config),
    hasSecret: Boolean(row.secret),
    secretFields: Object.keys(secret).filter((key) => secret[key]),
    credentialId: row.credentialId,
    intervalSec: row.intervalSec,
    enabled: row.enabled,
  };
}

export async function listResources(projectId: string): Promise<ResourceRecord[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return rows.map(toRecord);
}

export async function getResource(id: string): Promise<ResourceRecord | null> {
  const row = await prisma.resource.findUnique({ where: { id } });
  return row ? toRecord(row) : null;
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

function clampInterval(value: number): number {
  return Math.max(2, Math.min(3600, Math.round(value)));
}

export async function createResource(projectId: string, input: ResourceInput): Promise<ResourceRecord> {
  const row = await prisma.resource.create({
    data: {
      projectId,
      kind: input.kind,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      config: parseConfig(input.kind, input.config),
      secret: secretFor(input.kind, {}, input),
      credentialId: input.credentialId || null,
      intervalSec: clampInterval(input.intervalSec),
      enabled: input.enabled,
    },
  });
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

export async function updateResource(id: string, input: ResourceInput): Promise<ResourceRecord> {
  const current = await prisma.resource.findUnique({ where: { id }, select: { kind: true } });
  if (!current) throw new Error('resource.error.missing');
  const from = isResourceKind(current.kind) ? current.kind : input.kind;
  if (!canSwitchKind(from, input.kind)) throw new Error('resource.error.kind');
  const row = await prisma.resource.update({
    where: { id },
    data: {
      kind: input.kind,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      config: parseConfig(input.kind, input.config),
      secret: secretFor(input.kind, await secretRow(id), input),
      credentialId: input.credentialId || null,
      intervalSec: clampInterval(input.intervalSec),
      enabled: input.enabled,
    },
  });
  if (from !== input.kind) {
    await carryFindings(id, from, input.kind);
    forgetLive(id);
  }
  return toRecord(row);
}

export async function deleteResource(id: string): Promise<void> {
  await prisma.resource.delete({ where: { id } });
  forgetLive(id);
  await deleteResourceMetrics([id]);
}
