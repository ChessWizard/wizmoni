import type { Finding, Prisma, Severity } from '@prisma/client';
import type { FindingLink } from '@/core/insights/links';
import { findingLinks } from '@/core/insights/links';
import type { ResourceKind } from '@/core/resources/kinds';
import { ruleMeta } from '@/core/rules/catalog';
import { SEVERITIES } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';

export type FindingStatusFilter = 'active' | 'resolved';

export interface FindingItem {
  id: string;
  ruleKey: string;
  subject: string;
  severity: Severity;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  params: Record<string, string | number>;
  evidence: unknown;
  resourceId: string | null;
  resourceName: string | null;
  resourceKind: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  resolvedAt: number | null;
  occurrences: number;
  reopens: number;
  fixes: number;
  category: string;
  latestAnalysisId: string | null;
  /** Where its evidence can be read: logs around it, the matching Explorer question, the page that fixes it. */
  links: FindingLink[];
  source: string;
  suppressedBy: string | null;
  announcePending: boolean;
  incident: { id: string; number: number; status: string } | null;
}

type Row = Finding & {
  project: { slug: string };
  resource: { name: string; kind: string; config: unknown; members: { kind: string; config: unknown }[] } | null;
  analyses: { id: string }[];
  incident: { id: string; number: number; status: string } | null;
};

const INCLUDE = {
  project: { select: { slug: true } },
  resource: { select: { name: true, kind: true, config: true, members: { select: { kind: true, config: true } } } },
  analyses: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { id: true } },
  incident: { select: { id: true, number: true, status: true } },
};

export function findingItem(row: Row): FindingItem {
  const rule = ruleMeta(row.ruleKey);
  const resource = row.resource && row.resourceId
    ? {
        id: row.resourceId,
        kind: row.resource.kind as ResourceKind,
        config: row.resource.config,
        members: row.resource.members.map((member) => ({ kind: member.kind as ResourceKind, config: member.config })),
      }
    : null;
  return {
    id: row.id,
    ruleKey: row.ruleKey,
    subject: row.subject,
    severity: row.severity,
    status: row.status,
    params: row.params as Record<string, string | number>,
    evidence: row.evidence,
    resourceId: row.resourceId,
    resourceName: row.resource?.name ?? null,
    resourceKind: row.resource?.kind ?? null,
    firstSeenAt: row.firstSeenAt.getTime(),
    lastSeenAt: row.lastSeenAt.getTime(),
    resolvedAt: row.resolvedAt?.getTime() ?? null,
    occurrences: row.occurrences,
    reopens: row.reopens,
    fixes: rule?.fixes ?? 0,
    category: rule?.category ?? 'configuration',
    latestAnalysisId: row.analyses[0]?.id ?? null,
    links: findingLinks(
      row.project.slug,
      { ruleKey: row.ruleKey, subject: row.subject, severity: row.severity, firstSeenAt: row.firstSeenAt.getTime(), lastSeenAt: row.lastSeenAt.getTime(), resolvedAt: row.resolvedAt?.getTime() ?? null },
      resource,
      Date.now(),
    ),
    source: row.source,
    suppressedBy: row.suppressedBy,
    announcePending: row.announcePending,
    incident: row.incident ? { id: row.incident.id, number: row.incident.number, status: row.incident.status } : null,
  };
}

function lowerThan(severity: Severity): Severity[] {
  return SEVERITIES.slice(0, SEVERITIES.indexOf(severity)) as Severity[];
}

/**
 * Findings one page at a time. Active ones sort by severity, then by when they opened, so a
 * finding that keeps hitting does not jump around between pages; resolved ones sort by
 * when they resolved.
 */
export async function findingsPage(projectId: string, status: FindingStatusFilter, cursor: string | null, size?: number): Promise<Page<FindingItem>> {
  const take = pageSize(size);
  if (status === 'active') {
    const after = decodeCursor(cursor, ['string', 'number', 'string']);
    const severity = after && (SEVERITIES as readonly string[]).includes(after[0] as string) ? (after[0] as Severity) : null;
    const at = after ? new Date(after[1] as number) : null;
    const keyset: Prisma.FindingWhereInput = severity && at && after
      ? {
          OR: [
            { severity: { in: lowerThan(severity) } },
            { severity, firstSeenAt: { lt: at } },
            { severity, firstSeenAt: at, id: { lt: after[2] as string } },
          ],
        }
      : {};
    const rows = await prisma.finding.findMany({
      where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ...keyset },
      orderBy: [{ severity: 'desc' }, { firstSeenAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: INCLUDE,
    });
    return pageOf(rows, take, (row) => [row.severity, row.firstSeenAt.getTime(), row.id], findingItem);
  }
  const after = decodeCursor(cursor, ['number', 'string']);
  const at = after ? new Date(after[0] as number) : null;
  const rows = await prisma.finding.findMany({
    where: {
      projectId,
      status: 'RESOLVED',
      ...(at && after ? { OR: [{ resolvedAt: { lt: at } }, { resolvedAt: at, id: { lt: after[1] as string } }] } : {}),
    },
    orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: INCLUDE,
  });
  return pageOf(rows, take, (row) => [row.resolvedAt?.getTime() ?? 0, row.id], findingItem);
}

export async function findingInProject(projectId: string, id: string): Promise<FindingItem | null> {
  const row = await prisma.finding.findFirst({ where: { id, projectId }, include: INCLUDE });
  return row ? findingItem(row) : null;
}

export interface FindingCounts {
  active: number;
  resolved: number;
  /** Active findings by severity and by rule category. */
  bySeverity: Record<Severity, number>;
  byCategory: Record<string, number>;
}

export async function findingCounts(projectId: string): Promise<FindingCounts> {
  const [groups, resolved] = await Promise.all([
    prisma.finding.groupBy({ by: ['ruleKey', 'severity'], where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, _count: { _all: true } }),
    prisma.finding.count({ where: { projectId, status: 'RESOLVED' } }),
  ]);
  const bySeverity: Record<Severity, number> = { CRIT: 0, WARN: 0, INFO: 0 };
  const byCategory: Record<string, number> = {};
  let active = 0;
  for (const group of groups) {
    const count = group._count._all;
    active += count;
    bySeverity[group.severity] += count;
    const category = ruleMeta(group.ruleKey)?.category ?? 'configuration';
    byCategory[category] = (byCategory[category] ?? 0) + count;
  }
  return { active, resolved, bySeverity, byCategory };
}
