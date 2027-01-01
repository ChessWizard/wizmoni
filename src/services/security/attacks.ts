import type { Prisma, SecurityAttack } from '@prisma/client';
import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUP, ATTACK_GROUPS, ATTACK_OWASP, ATTACK_TYPES, findingOf } from '@/core/security/attacks';
import type { AttackStatus, Campaign } from '@/core/security/campaigns';
import type { ResourceKind } from '@/core/resources/kinds';
import { logsHref, logsReadable } from '@/core/logs/query';
import { ruleMeta } from '@/core/rules/catalog';
import type { Severity } from '@/core/rules/types';
import { SEVERITIES, severityRank } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { listResources } from '@/services/resources/repo';
import type { BlockRow } from './blocks';
import { listBlocks } from './blocks';
import { securitySettings } from './scan';
import type { ResourceScope } from './scans';
import { scopeIds } from './scans';
import type { WatchState } from './watch';
import { campaignOf, watchStateOf, watchable } from './watch';

export interface AttackRow extends Omit<Campaign, 'readUntil'> {
  group: AttackGroup;
  owasp: string | null;
  resourceId: string;
  resourceName: string;
  resourceKind: ResourceKind;
  memberKind: string | null;
  endedAt: number | null;
  closedBy: string | null;
  closedAt: number | null;
  note: string | null;
  blocked: number;
}

interface NamedAttack extends SecurityAttack {
  resource: { name: string; kind: string; config: unknown };
  blocks?: { address: string }[];
}

const WITH_RESOURCE = { resource: { select: { name: true, kind: true, config: true } }, blocks: { where: { status: { in: ['WAITING', 'ACTIVE'] } }, select: { address: true } } } satisfies Prisma.SecurityAttackInclude;

export function attackRow(row: NamedAttack): AttackRow {
  const campaign: Omit<Campaign, 'readUntil'> & { readUntil?: number } = campaignOf(row);
  delete campaign.readUntil;
  return {
    ...campaign,
    group: ATTACK_GROUP[campaign.type],
    owasp: ATTACK_OWASP[campaign.type],
    resourceId: row.resourceId,
    resourceName: row.resource.name,
    resourceKind: row.resource.kind as ResourceKind,
    memberKind: (row.resource.config as { memberKind?: string } | null)?.memberKind ?? null,
    endedAt: row.endedAt?.getTime() ?? null,
    closedBy: row.closedBy,
    closedAt: row.closedAt?.getTime() ?? null,
    note: row.note,
    blocked: new Set(row.blocks?.map((block) => block.address)).size,
  };
}

export async function attackById(projectId: string, id: string): Promise<AttackRow | null> {
  const row = await prisma.securityAttack.findFirst({ where: { id, projectId }, include: WITH_RESOURCE });
  return row ? attackRow(row) : null;
}

export const ATTACKS_PAGE = 30;

export interface AttackFilter {
  status?: AttackStatus | null;
  group?: AttackGroup | null;
  resourceId?: ResourceScope;
  minSeverity?: Severity | null;
  before?: number | null;
  limit?: number;
}

export async function listAttacks(projectId: string, filter: AttackFilter = {}): Promise<{ rows: AttackRow[]; more: boolean }> {
  const limit = filter.limit ?? ATTACKS_PAGE;
  const ids = scopeIds(filter.resourceId);
  const types = filter.group ? ATTACK_TYPES.filter((type) => ATTACK_GROUP[type] === filter.group) : null;
  const severities = filter.minSeverity ? SEVERITIES.filter((severity) => severityRank(severity) >= severityRank(filter.minSeverity!)) : null;
  const rows = await prisma.securityAttack.findMany({
    where: {
      projectId,
      ...(filter.status ? { status: filter.status } : {}),
      ...(types ? { type: { in: [...types] } } : {}),
      ...(severities ? { severity: { in: [...severities] } } : {}),
      ...(ids ? { resourceId: { in: ids } } : {}),
      ...(filter.before ? { lastSeenAt: { lt: new Date(filter.before) } } : {}),
    },
    include: WITH_RESOURCE,
    orderBy: { lastSeenAt: 'desc' },
    take: limit + 1,
  });
  return { rows: rows.slice(0, limit).map(attackRow), more: rows.length > limit };
}

/** What was going on in a period, the worst first; attacks somebody dismissed are left out. */
export async function attacksBetween(projectId: string, period: { from: number; until: number }, scope?: ResourceScope, limit = 100): Promise<AttackRow[]> {
  const ids = scopeIds(scope);
  const rows = await prisma.securityAttack.findMany({
    where: { projectId, status: { not: 'DISMISSED' }, lastSeenAt: { gte: new Date(period.from) }, startedAt: { lte: new Date(period.until) }, ...(ids ? { resourceId: { in: ids } } : {}) },
    include: WITH_RESOURCE,
    orderBy: { lastSeenAt: 'desc' },
    take: 500,
  });
  return rows
    .map(attackRow)
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.lastSeenAt - a.lastSeenAt)
    .slice(0, limit);
}

export async function activeAttacks(projectId: string, scope?: ResourceScope): Promise<AttackRow[]> {
  const ids = scopeIds(scope);
  const rows = await prisma.securityAttack.findMany({ where: { projectId, status: 'ACTIVE', ...(ids ? { resourceId: { in: ids } } : {}) }, include: WITH_RESOURCE, orderBy: { lastSeenAt: 'desc' }, take: 100 });
  return rows.map(attackRow).sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.lastSeenAt - a.lastSeenAt);
}

export interface AttackDetail {
  attack: AttackRow;
  blocks: BlockRow[];
  allow: string[];
  finding: string | null;
  rule: string;
  fixes: number;
  logs: string | null;
  related: AttackRow[];
}

export async function attackDetail(projectId: string, slug: string, id: string): Promise<AttackDetail | null> {
  const row = await prisma.securityAttack.findFirst({ where: { id, projectId }, include: WITH_RESOURCE });
  if (!row) return null;
  const attack = attackRow(row);
  const addresses = attack.sources.map((source) => source.address);
  const rule = findingOf(attack.type, attack.stage);
  const [blocks, settings, finding, near] = await Promise.all([
    listBlocks(projectId, { attackId: id, addresses, limit: 500 }),
    securitySettings(projectId),
    prisma.finding.findFirst({ where: { projectId, resourceId: row.resourceId, ruleKey: rule, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, select: { id: true } }),
    prisma.securityAttack.findMany({ where: { projectId, id: { not: id }, lastSeenAt: { gte: new Date(row.startedAt.getTime() - 86_400_000) }, startedAt: { lte: new Date(row.lastSeenAt.getTime() + 86_400_000) } }, include: WITH_RESOURCE, orderBy: { lastSeenAt: 'desc' }, take: 60 }),
  ]);
  const own = new Set(addresses);
  const target = { kind: row.resource.kind as ResourceKind, config: row.resource.config };
  return {
    attack,
    blocks,
    allow: settings.watch.allow,
    finding: finding?.id ?? null,
    rule,
    fixes: ruleMeta(rule)?.fixes ?? 0,
    logs: logsReadable(target) ? logsHref(slug, row.resourceId, { from: attack.startedAt - 5 * 60_000, to: attack.lastSeenAt + 5 * 60_000, level: 'all', text: attack.sources[0]?.address ?? '' }) : null,
    related: near.map(attackRow).filter((item) => item.sources.some((source) => own.has(source.address))).slice(0, 8),
  };
}

export interface AttackDay {
  at: number;
  group: AttackGroup;
  severity: Severity;
}

export async function attackHistory(projectId: string, days: number, now = Date.now()): Promise<AttackDay[]> {
  const rows = await prisma.securityAttack.findMany({ where: { projectId, status: { not: 'DISMISSED' }, startedAt: { gte: new Date(now - days * 86_400_000) } }, select: { startedAt: true, type: true, severity: true }, take: 5_000, orderBy: { startedAt: 'desc' } });
  return rows
    .map((row) => ({ at: row.startedAt.getTime(), group: ATTACK_GROUP[row.type as keyof typeof ATTACK_GROUP], severity: row.severity as Severity }))
    .filter((row) => ATTACK_GROUPS.includes(row.group));
}

export interface WatchedResource {
  id: string;
  name: string;
  kind: ResourceKind;
  memberKind: string | null;
  enabled: boolean;
  watched: boolean;
  state: WatchState | null;
}

export async function watchedList(projectId: string): Promise<WatchedResource[]> {
  const [resources, settings] = await Promise.all([listResources(projectId), securitySettings(projectId)]);
  return resources
    .filter((resource) => watchable(resource))
    .map((resource) => ({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      memberKind: (resource.config as { memberKind?: string } | null)?.memberKind ?? null,
      enabled: resource.enabled,
      watched: settings.watch.enabled && resource.enabled && !settings.watch.leftOut.includes(resource.id),
      state: watchStateOf(resource.id),
    }));
}
