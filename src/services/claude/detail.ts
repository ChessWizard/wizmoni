import { isPeriodicAnalysis } from '@/core/claude/periodic';
import type { PeriodicAnalysis } from '@/core/claude/periodic';
import { ANALYSIS_KINDS } from '@/core/claude/prompts';
import type { FileView } from '@/core/files/model';
import { prisma } from '@/services/db/client';
import { filesOfAnalyses } from '@/services/files/store';

export type RetryMode = 'here' | 'periodic' | 'source' | 'none';

export interface AnalysisDetail {
  id: string;
  projectId: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  engine: string;
  model: string | null;
  kind: string;
  trigger: string;
  effort: string | null;
  label: string | null;
  language: string | null;
  reused: boolean;
  summary: string | null;
  actions: unknown;
  text: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
  by: string | null;
  finding: { id: string; ruleKey: string; params: Record<string, string | number> } | null;
  resourceName: string | null;
  question: string | null;
  parentId: string | null;
  rootId: string | null;
  files: FileView[];
  followUps: { id: string; question: string; status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'; createdAt: number }[];
  periodic: PeriodicAnalysis | null;
  window: { from: number; to: number } | null;
  measuredAt: string | null;
  retry: RetryMode;
  source: string | null;
}

interface StoredInput {
  effort?: unknown;
  label?: unknown;
  language?: unknown;
  periodic?: unknown;
  window?: { from?: unknown; to?: unknown };
  report?: { measuredAt?: unknown; computedAt?: unknown } | null;
  followUp?: { parentId?: unknown; rootId?: unknown; question?: unknown };
  repositoryId?: unknown;
  number?: unknown;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

const PERIODIC_SOURCE: Record<PeriodicAnalysis, string> = { system: 'insights?tab=system', forecast: 'planning', whatif: 'planning?tab=whatif' };

function sourceOf(kind: string, slug: string, periodic: PeriodicAnalysis | null = null, input: StoredInput = {}): string | null {
  if (periodic) return `/p/${slug}/${PERIODIC_SOURCE[periodic]}`;
  if (kind === 'dashboard') return `/p/${slug}/dashboards`;
  if (kind === 'help') return `/p/${slug}/help`;
  if ((kind === 'pull' || kind === 'pullReview') && typeof input.repositoryId === 'string' && typeof input.number === 'number') return `/p/${slug}/delivery/pull/${encodeURIComponent(input.repositoryId)}/${input.number}`;
  if (kind === 'pull' || kind === 'pullReview' || kind === 'run' || kind === 'workflow' || kind === 'conflict') return `/p/${slug}/delivery`;
  if (kind === 'postmortem') return `/p/${slug}/incidents`;
  return null;
}

export async function analysisDetail(id: string): Promise<AnalysisDetail | null> {
  const row = await prisma.analysis.findUnique({
    where: { id },
    include: { finding: { select: { id: true, ruleKey: true, params: true } }, project: { select: { slug: true } } },
  });
  if (!row) return null;
  const input = (row.input ?? {}) as StoredInput;
  const rootId = text(input.followUp?.rootId);
  const threadRoot = rootId ?? row.id;
  const [resource, user, files, followUps] = await Promise.all([
    row.resourceId ? prisma.resource.findUnique({ where: { id: row.resourceId }, select: { name: true } }) : Promise.resolve(null),
    row.createdById ? prisma.user.findUnique({ where: { id: row.createdById }, select: { name: true } }) : Promise.resolve(null),
    filesOfAnalyses([row.id]),
    prisma.analysis.findMany({
      where: { projectId: row.projectId, input: { path: ['followUp', 'rootId'], equals: threadRoot } },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { id: true, input: true, status: true, createdAt: true },
    }),
  ]);
  const periodic = isPeriodicAnalysis(input.periodic) ? input.periodic : null;
  const window = input.window && typeof input.window.from === 'number' && typeof input.window.to === 'number' ? { from: input.window.from, to: input.window.to } : null;
  const retry: RetryMode = row.reused ? 'none' : periodic ? 'periodic' : (ANALYSIS_KINDS as readonly string[]).includes(row.kind) ? 'here' : sourceOf(row.kind, row.project.slug) ? 'source' : 'none';
  return {
    id: row.id,
    projectId: row.projectId,
    status: row.status,
    engine: row.engine,
    model: row.model,
    kind: row.kind,
    trigger: row.trigger,
    effort: text(input.effort),
    label: text(input.label),
    language: text(input.language),
    reused: row.reused,
    summary: row.summary,
    actions: row.actions ?? null,
    text: row.text,
    error: row.error,
    createdAt: row.createdAt.getTime(),
    finishedAt: row.finishedAt?.getTime() ?? null,
    by: user?.name ?? null,
    finding: row.finding ? { id: row.finding.id, ruleKey: row.finding.ruleKey, params: row.finding.params as Record<string, string | number> } : null,
    resourceName: resource?.name ?? null,
    question: text(input.followUp?.question),
    parentId: text(input.followUp?.parentId),
    rootId,
    files: files.get(row.id) ?? [],
    followUps: followUps.map((item) => {
      const stored = (item.input ?? {}) as StoredInput;
      return { id: item.id, question: text(stored.followUp?.question) ?? '', status: item.status, createdAt: item.createdAt.getTime() };
    }),
    periodic,
    window,
    measuredAt: text(input.report?.measuredAt) ?? text(input.report?.computedAt),
    retry,
    source: sourceOf(row.kind, row.project.slug, periodic, input),
  };
}
