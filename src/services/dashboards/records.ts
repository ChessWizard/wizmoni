import type { Severity } from '@prisma/client';
import type { CostBucket, CostGranularity, CostQuery, CostReport } from '@/core/costs/query';
import { dayAt, dayKey, daysBetween, rangeDays } from '@/core/costs/query';
import type { SettingsQuery } from '@/core/dashboards/model';
import { rowsAsked } from '@/core/dashboards/model';
import type { PipelineStats } from '@/core/delivery/model';
import type { CheckStatus } from '@/core/delivery/regression';
import { isCheckStatus } from '@/core/delivery/regression';
import type { DeployView } from '@/core/deploys/model';
import { scheduleViewOf, shiftsBetween } from '@/core/incidents/oncall';
import { withMembers } from '@/core/stacks/members';
import { listCertificates } from '@/services/certs/store';
import { costReport } from '@/services/costs/read';
import { prisma } from '@/services/db/client';
import type { RunView } from '@/services/delivery/pipelines';
import { deliveryStats, runsPage } from '@/services/delivery/pipelines';
import { deploysPage } from '@/services/deploys/record';
import { activeAttacks } from '@/services/security/attacks';
import { blockedCount } from '@/services/security/blocks';
import { securityRows } from '@/services/security/scan';
import { postureTrend, securityPosture } from '@/services/security/scans';

const DAY_MS = 86_400_000;
const SHIFT_LOOKAHEAD_DAYS = 28;
const TREND_DAYS = 30;
const COST_GROUPS_SHOWN = 12;

type Of<K extends SettingsQuery['kind']> = Extract<SettingsQuery, { kind: K }>;
type Span = { from: number; to: number } | null;

export interface OnCallData {
  kind: 'oncall';
  items: {
    id: string;
    name: string;
    /** `until` is empty when nobody else takes over within the days looked ahead. */
    now: { name: string; until: number | null; override: boolean } | null;
    next: { name: string; from: number } | null;
  }[];
}

export async function onCallData(projectId: string, query: Of<'oncall'>, now: number): Promise<OnCallData> {
  const rows = await prisma.onCallSchedule.findMany({ where: { projectId, ...(query.scheduleIds.length ? { id: { in: query.scheduleIds } } : {}) }, orderBy: { name: 'asc' } });
  const shifts = rows.map((row) => {
    const view = scheduleViewOf(row);
    if (!view) return { row, until: now, found: [] };
    const until = now + Math.max(SHIFT_LOOKAHEAD_DAYS, view.rotation.lengthDays * 2) * DAY_MS;
    return { row, until, found: shiftsBetween(view, now, until, 40) };
  });
  const people = [...new Set(shifts.flatMap(({ found }) => found.slice(0, 2).map((shift) => shift.userId)))];
  const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map((user) => [user.id, user.name]));
  return {
    kind: 'oncall',
    items: shifts.map(({ row, until, found }) => {
      const [current, next] = found;
      return {
        id: row.id,
        name: row.name,
        now: current ? { name: names.get(current.userId) ?? '—', until: current.to >= until ? null : current.to, override: current.override } : null,
        next: next ? { name: names.get(next.userId) ?? '—', from: next.from } : null,
      };
    }),
  };
}

export interface DeploysData {
  kind: 'deploys';
  items: (DeployView & { check: { status: CheckStatus; loadChangePct: number | null } | null })[];
}

export async function deploysData(projectId: string, query: Of<'deploys'>, period: Span): Promise<DeploysData> {
  const { items } = await deploysPage(projectId, null, query.resourceId, rowsAsked(query), period);
  const checks = items.length ? await prisma.deployCheck.findMany({ where: { projectId, deployId: { in: items.map((item) => item.id) } }, select: { deployId: true, status: true, loadChangePct: true } }) : [];
  const byDeploy = new Map(checks.map((check) => [check.deployId, check]));
  return {
    kind: 'deploys',
    items: items.map((item) => {
      const check = byDeploy.get(item.id);
      return { ...item, check: check && isCheckStatus(check.status) ? { status: check.status, loadChangePct: check.loadChangePct } : null };
    }),
  };
}

export type PipelineItem = Pick<RunView, 'id' | 'workflow' | 'number' | 'title' | 'branch' | 'state' | 'startedAt' | 'finishedAt' | 'durationMs' | 'deployed' | 'url'> & { repository: string };

export interface PipelinesData {
  kind: 'pipelines';
  items: PipelineItem[];
  /** The last seven days; not read for a picked period. */
  stats: PipelineStats | null;
}

export async function pipelinesData(projectId: string, query: Of<'pipelines'>, period: Span, now: number): Promise<PipelinesData> {
  const [{ items }, stats] = await Promise.all([runsPage(projectId, { filter: query.filter, take: rowsAsked(query), period }), period ? null : deliveryStats(projectId, 7, new Date(now))]);
  return {
    kind: 'pipelines',
    items: items.map((run) => ({
      id: run.id,
      workflow: run.workflow,
      number: run.number,
      title: run.title,
      branch: run.branch,
      state: run.state,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs: run.durationMs,
      deployed: run.deployed,
      url: run.url,
      repository: run.repository.fullName,
    })),
    stats,
  };
}

export interface SecurityData {
  kind: 'security';
  passed: number;
  failed: number;
  crit: number;
  warn: number;
  info: number;
  unread: number;
  accepted: number;
  checkedAt: number | null;
  attacks: { active: number; worst: Severity | null };
  /** Blocked addresses belong to the project, so a widget of one resource leaves them out. */
  blocked: number | null;
  trend: { at: number; failed: number; crit: number }[];
}

export async function securityData(projectId: string, query: Of<'security'>, period: Span, now: number): Promise<SecurityData> {
  const links = query.resourceId ? await prisma.resource.findMany({ where: { projectId }, select: { id: true, clusterId: true, stackId: true } }) : [];
  const scope = query.resourceId ? [...withMembers([query.resourceId], links)] : null;
  const days = period ? Math.max(1, Math.ceil((period.to - period.from) / DAY_MS)) : TREND_DAYS;
  const [{ posture, checkedAt, accepted }, attacks, blocked, trend] = await Promise.all([
    securityPosture(projectId, scope, now),
    activeAttacks(projectId, scope),
    scope ? null : blockedCount(projectId),
    scope ? [] : postureTrend(projectId, days, period?.to ?? now),
  ]);
  return {
    kind: 'security',
    passed: posture.passed,
    failed: posture.failed,
    crit: posture.crit,
    warn: posture.warn,
    info: posture.info,
    unread: posture.unread,
    accepted,
    checkedAt,
    attacks: { active: attacks.length, worst: attacks[0]?.severity ?? null },
    blocked,
    trend: trend.filter((point) => !period || point.at <= period.to).map((point) => ({ at: point.at, failed: point.failed, crit: point.crit })),
  };
}

export interface ExpiryItem {
  id: string;
  source: 'certificate' | 'key';
  kind: string;
  name: string;
  resourceName: string | null;
  expiresAt: number;
  daysLeft: number;
}

export interface CertificatesData {
  kind: 'certificates';
  items: ExpiryItem[];
  /** Everything that ends within the chosen days, listed or not. */
  total: number;
  expired: number;
  /** Whether anything with an end date is known at all, so an empty list can say what it means. */
  known: number;
}

export async function certificatesData(projectId: string, query: Of<'certificates'>, keys: boolean, now: number): Promise<CertificatesData> {
  const [certificates, rows] = await Promise.all([listCertificates(projectId, now), keys ? securityRows(projectId, now) : []]);
  const named = new Map<string, string>();
  for (const { resourceId, resourceName } of certificates) if (resourceId && resourceName) named.set(resourceId, resourceName);
  const missing = [...new Set(rows.flatMap((row) => (row.resourceId && !named.has(row.resourceId) ? [row.resourceId] : [])))];
  if (missing.length) for (const resource of await prisma.resource.findMany({ where: { projectId, id: { in: missing } }, select: { id: true, name: true } })) named.set(resource.id, resource.name);
  const daysLeft = (at: number) => Math.floor((at - now) / DAY_MS);
  const all: ExpiryItem[] = [
    ...certificates.flatMap(({ id, kind, name, resourceName, notAfter }) => (notAfter === null ? [] : [{ id, source: 'certificate' as const, kind, name, resourceName, expiresAt: notAfter, daysLeft: daysLeft(notAfter) }])),
    ...rows.flatMap(({ id, kind, name, resourceId, expiresAt, accepted }) => (expiresAt === null || accepted ? [] : [{ id, source: 'key' as const, kind, name, resourceName: resourceId ? (named.get(resourceId) ?? null) : null, expiresAt, daysLeft: daysLeft(expiresAt) }])),
  ].sort((a, b) => a.expiresAt - b.expiresAt);
  const { days } = query;
  const due = days === null ? all : all.filter((item) => item.daysLeft < days);
  return { kind: 'certificates', items: due.slice(0, rowsAsked(query)), total: due.length, expired: due.filter((item) => item.expiresAt <= now).length, known: all.length };
}

export interface CostsData {
  kind: 'costs';
  /** False while no billing source or rate is set up, so nothing can be shown. */
  connected: boolean;
  from: string;
  to: string;
  currency: string;
  total: number;
  previous: number;
  change: number | null;
  buckets: CostBucket[];
  series: string[];
  groups: Pick<CostReport['groups'][number], 'key' | 'label' | 'kind' | 'total' | 'change' | 'share'>[];
  moreGroups: number;
  month: Pick<CostReport['month'], 'label' | 'toDate' | 'forecast'>;
}

function granularityOf(from: string, to: string): CostGranularity {
  const days = daysBetween(from, to);
  return days > 120 ? 'month' : days > 45 ? 'week' : 'day';
}

export async function costsData(projectId: string, query: Of<'costs'>, period: Span, now: number): Promise<CostsData> {
  const today = dayKey(now);
  const days = period ? { from: dayKey(period.from), to: dayKey(Math.max(period.from, period.to - 1)) } : (rangeDays(query.period, today) ?? { from: today, to: today });
  const asked: CostQuery = { ...days, range: period ? 'custom' : query.period, granularity: granularityOf(days.from, days.to), groupBy: query.groupBy, metric: query.metric, resources: [], service: '', includeUnassigned: true };
  const { report, sources, rates } = await costReport(projectId, asked, now);
  return {
    kind: 'costs',
    connected: sources.length > 0 || rates > 0 || report.groups.length > 0,
    ...days,
    currency: report.currency,
    total: report.total,
    previous: report.previousTotal,
    change: report.change,
    buckets: report.buckets.filter((bucket) => dayAt(bucket.start) <= now),
    series: report.series,
    groups: report.groups.slice(0, COST_GROUPS_SHOWN).map(({ key, label, kind, total, change, share }) => ({ key, label, kind, total, change, share })),
    moreGroups: Math.max(0, report.groups.length - COST_GROUPS_SHOWN),
    month: { label: report.month.label, toDate: report.month.toDate, forecast: report.month.forecast },
  };
}
