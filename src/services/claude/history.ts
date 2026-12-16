import type { Analysis, Prisma } from '@prisma/client';
import type { PeriodicAnalysis } from '@/core/claude/periodic';
import { isPeriodicAnalysis } from '@/core/claude/periodic';
import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';

/**
 * Everything Claude was asked, in wizmoni or by wizmoni, and every stored playbook: one
 * page at a time, newest first, so the record can grow without the screen slowing down.
 */
export type AnalysisFilter = 'all' | 'finding' | 'resource' | 'project' | 'capacity' | 'system' | 'postmortem' | 'auto' | 'review' | 'reused' | 'forecast';

export const ANALYSIS_FILTERS: readonly AnalysisFilter[] = ['all', 'finding', 'resource', 'project', 'capacity', 'system', 'forecast', 'postmortem', 'auto', 'review', 'reused'];

export function isAnalysisFilter(value: unknown): value is AnalysisFilter {
  return typeof value === 'string' && (ANALYSIS_FILTERS as readonly string[]).includes(value);
}

export interface AnalysisItem {
  id: string;
  kind: string;
  trigger: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  engine: string;
  model: string | null;
  effort: string | null;
  label: string | null;
  question: string | null;
  periodic: PeriodicAnalysis | null;
  reused: boolean;
  summary: string | null;
  risk: string | null;
  error: string | null;
  resourceName: string | null;
  finding: { id: string; ruleKey: string; subject: string; params: Record<string, string | number> } | null;
  by: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface PlaybookItem {
  id: string;
  ruleKey: string;
  resourceId: string | null;
  resourceName: string | null;
  status: 'active' | 'approved' | 'retired';
  uses: number;
  model: string | null;
  summary: string;
  risk: string;
  steps: number;
  sourceAnalysisId: string | null;
  language: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
}

function whereFor(projectId: string, filter: AnalysisFilter): Prisma.AnalysisWhereInput {
  if (filter === 'auto' || filter === 'review') return { projectId, trigger: filter };
  if (filter === 'reused') return { projectId, reused: true };
  if (filter === 'all') return { projectId };
  return { projectId, kind: filter };
}

type Row = Analysis & { finding: { id: string; ruleKey: string; subject: string; params: Prisma.JsonValue } | null };

export async function analysesPage(projectId: string, filter: AnalysisFilter, cursor: string | null, size?: number): Promise<Page<AnalysisItem>> {
  const take = pageSize(size);
  const after = decodeCursor(cursor, ['number', 'string']);
  const at = after ? new Date(after[0] as number) : null;
  const rows: Row[] = await prisma.analysis.findMany({
    where: { ...whereFor(projectId, filter), ...(at && after ? { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after[1] as string } }] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    include: { finding: { select: { id: true, ruleKey: true, subject: true, params: true } } },
  });
  const resourceIds = [...new Set(rows.map((row) => row.resourceId).filter((id): id is string => Boolean(id)))];
  const userIds = [...new Set(rows.map((row) => row.createdById).filter((id): id is string => Boolean(id)))];
  const [resources, users] = await Promise.all([
    resourceIds.length ? prisma.resource.findMany({ where: { id: { in: resourceIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const resourceName = new Map(resources.map((row) => [row.id, row.name]));
  const userName = new Map(users.map((row) => [row.id, row.name]));
  return pageOf(rows, take, (row) => [row.createdAt.getTime(), row.id], (row) => {
    const input = (row.input ?? {}) as { effort?: string; label?: string; followUp?: { question?: unknown }; periodic?: unknown };
    const actions = row.actions as { risk?: unknown } | null;
    return {
      id: row.id,
      kind: row.kind,
      trigger: row.trigger,
      status: row.status,
      engine: row.engine,
      model: row.model,
      effort: input.effort ?? null,
      label: input.label ?? null,
      question: typeof input.followUp?.question === 'string' ? input.followUp.question : null,
      periodic: isPeriodicAnalysis(input.periodic) ? input.periodic : null,
      reused: row.reused,
      summary: row.summary,
      risk: actions && typeof actions.risk === 'string' ? actions.risk : null,
      error: row.error,
      resourceName: row.resourceId ? resourceName.get(row.resourceId) ?? null : null,
      finding: row.finding ? { id: row.finding.id, ruleKey: row.finding.ruleKey, subject: row.finding.subject, params: row.finding.params as Record<string, string | number> } : null,
      by: row.createdById ? userName.get(row.createdById) ?? null : null,
      createdAt: row.createdAt.getTime(),
      finishedAt: row.finishedAt?.getTime() ?? null,
    };
  });
}

export async function analysisCounts(projectId: string): Promise<{ all: number; reused: number; running: number; playbooks: number; today: number }> {
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const [all, reused, running, playbooks, today] = await Promise.all([
    prisma.analysis.count({ where: { projectId } }),
    prisma.analysis.count({ where: { projectId, reused: true } }),
    prisma.analysis.count({ where: { projectId, status: 'RUNNING' } }),
    prisma.playbook.count({ where: { projectId, status: { not: 'retired' } } }),
    prisma.analysis.count({ where: { projectId, reused: false, createdAt: { gte: midnight } } }),
  ]);
  return { all, reused, running, playbooks, today };
}

export async function playbooksPage(projectId: string, cursor: string | null, size?: number): Promise<Page<PlaybookItem>> {
  const take = pageSize(size);
  const after = decodeCursor(cursor, ['number', 'string']);
  const at = after ? new Date(after[0] as number) : null;
  const rows = await prisma.playbook.findMany({
    where: { projectId, ...(at && after ? { OR: [{ updatedAt: { lt: at } }, { updatedAt: at, id: { lt: after[1] as string } }] } : {}) },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
  });
  const ids = [...new Set(rows.map((row) => row.resourceId).filter((id): id is string => Boolean(id)))];
  const names = new Map((ids.length ? await prisma.resource.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((row) => [row.id, row.name]));
  return pageOf(rows, take, (row) => [row.updatedAt.getTime(), row.id], (row) => ({
    id: row.id,
    ruleKey: row.ruleKey,
    resourceId: row.resourceId,
    resourceName: row.resourceId ? names.get(row.resourceId) ?? null : null,
    status: (['active', 'approved', 'retired'].includes(row.status) ? row.status : 'active') as PlaybookItem['status'],
    uses: row.uses,
    model: row.model,
    summary: row.summary,
    risk: row.risk,
    steps: Array.isArray(row.actions) ? row.actions.length : 0,
    sourceAnalysisId: row.sourceAnalysisId,
    language: row.language,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,
  }));
}
