import type { Finding, Prisma, Severity } from '@prisma/client';
import { ruleByKey } from '@/core/rules/catalog';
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
  firstSeenAt: number;
  lastSeenAt: number;
  resolvedAt: number | null;
  occurrences: number;
  reopens: number;
  fixes: number;
  category: string;
  latestAnalysisId: string | null;
}

type Row = Finding & { resource: { name: string } | null; analyses: { id: string }[] };

const INCLUDE = { resource: { select: { name: true } }, analyses: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { id: true } } };

export function findingItem(row: Row): FindingItem {
  const rule = ruleByKey(row.ruleKey);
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
    firstSeenAt: row.firstSeenAt.getTime(),
    lastSeenAt: row.lastSeenAt.getTime(),
    resolvedAt: row.resolvedAt?.getTime() ?? null,
    occurrences: row.occurrences,
    reopens: row.reopens,
    fixes: rule?.fixes ?? 0,
    category: rule?.category ?? 'configuration',
    latestAnalysisId: row.analyses[0]?.id ?? null,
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

export async function findingCounts(projectId: string): Promise<{ active: number; resolved: number }> {
  const [active, resolved] = await Promise.all([
    prisma.finding.count({ where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } } }),
    prisma.finding.count({ where: { projectId, status: 'RESOLVED' } }),
  ]);
  return { active, resolved };
}
