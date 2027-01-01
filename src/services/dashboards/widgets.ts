import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import type { DashboardRange, WidgetQuery } from '@/core/dashboards/model';
import type { BudgetLevel } from '@/core/costs/budgets';
import type { Severity } from '@prisma/client';
import { checkSeries } from '@/core/observe/rules';
import { checkRows } from '@/services/checks/manage';
import { budgetRows } from '@/services/costs/budgets';
import { prisma } from '@/services/db/client';
import { incidentsBetween, incidentsPage } from '@/services/incidents/read';
import { projectLive } from '@/services/live/views';
import type { PeriodRead, RankingData, StatesData } from '@/services/dashboards/measures';
import { rankingData, statesData } from '@/services/dashboards/measures';
import type { CertificatesData, CostsData, DeploysData, OnCallData, PipelinesData, SecurityData } from '@/services/dashboards/records';
import { certificatesData, costsData, deploysData, onCallData, pipelinesData, securityData } from '@/services/dashboards/records';
import { readWindow } from '@/services/metrics/store';
import { sloAt, sloRows } from '@/services/slo/manage';

export interface FindingsData {
  kind: 'findings';
  items: { id: string; ruleKey: string; params: Record<string, string | number>; severity: Severity; status: string; resourceName: string | null; since: number; resolvedAt: number | null }[];
  total: number;
}

export interface IncidentsData {
  kind: 'incidents';
  items: { id: string; number: number; title: string | null; leadRuleKey: string | null; leadParams: Record<string, string | number>; severity: Severity; status: string; startedAt: number; resolvedAt: number | null; owner: string | null }[];
  open: number;
  acknowledged: number;
  period?: { started: number; resolved: number };
}

export interface SloData {
  kind: 'slo';
  found: boolean;
  id: string;
  name: string;
  enabled: boolean;
  objective: number;
  windowDays: number;
  sli: number | null;
  remaining: number | null;
  hoursLeft: number | null;
  firing: string[];
  periodSli?: number | null;
}

export interface CheckData {
  kind: 'check';
  found: boolean;
  id: string;
  name: string;
  checkKind: string;
  target: string;
  enabled: boolean;
  lastOk: boolean | null;
  failures: number;
  failAfter: number;
  latencyMs: number | null;
  lastRunAt: number | null;
  lastError: string | null;
  uptime24h: number | null;
  period?: { uptime: number | null; latencyAvg: number | null; latencyMax: number | null };
}

export interface ResourcesData {
  kind: 'resources';
  items: { id: string; name: string; kind: string; status: string; enabled: boolean; error: string | null; collectedAt: number | null }[];
}

export interface BudgetData {
  kind: 'budget';
  found: boolean;
  id: string;
  name: string;
  amount: number;
  currency: string;
  spent: number;
  forecast: number | null;
  share: number;
  forecastShare: number | null;
  level: BudgetLevel | null;
  month: string;
}

export type WidgetData = FindingsData | IncidentsData | SloData | CheckData | ResourcesData | BudgetData | RankingData | StatesData | OnCallData | DeploysData | PipelinesData | SecurityData | CertificatesData | CostsData;

export interface WidgetScope {
  range: DashboardRange;
  period: PeriodRead | null;
  now: number;
  /** Whose rights decide what a widget may read beyond the board itself. */
  access: Access | null;
}

const SEVERITY_ORDER: Record<Severity, number> = { CRIT: 0, WARN: 1, INFO: 2 };

async function findings(projectId: string, query: Extract<WidgetQuery, { kind: 'findings' }>, period: PeriodRead | null): Promise<FindingsData> {
  const where = {
    projectId,
    ...(period
      ? { firstSeenAt: { lt: new Date(period.to) }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(period.from) } }] }
      : { status: { in: ['OPEN' as const, 'ACKNOWLEDGED' as const] } }),
    ...(query.resourceId ? { resourceId: query.resourceId } : {}),
    ...(query.severity === 'all' ? {} : { severity: query.severity }),
  };
  const [rows, total] = await Promise.all([
    prisma.finding.findMany({ where, include: { resource: { select: { name: true } } }, orderBy: period ? [{ firstSeenAt: 'desc' }] : [{ lastSeenAt: 'desc' }], take: 200 }),
    prisma.finding.count({ where }),
  ]);
  const items = rows
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.firstSeenAt.getTime() - a.firstSeenAt.getTime())
    .slice(0, query.limit)
    .map((row) => ({
      id: row.id,
      ruleKey: row.ruleKey,
      params: (row.params ?? {}) as Record<string, string | number>,
      severity: row.severity,
      status: row.status,
      resourceName: row.resource?.name ?? null,
      since: row.firstSeenAt.getTime(),
      resolvedAt: row.resolvedAt?.getTime() ?? null,
    }));
  return { kind: 'findings', items, total };
}

type IncidentItemData = IncidentsData['items'][number];

function incidentData(item: IncidentItemData): IncidentItemData {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    leadRuleKey: item.leadRuleKey,
    leadParams: item.leadParams,
    severity: item.severity,
    status: item.status,
    startedAt: item.startedAt,
    resolvedAt: item.resolvedAt,
    owner: item.owner,
  };
}

async function incidents(projectId: string, query: Extract<WidgetQuery, { kind: 'incidents' }>, period: PeriodRead | null): Promise<IncidentsData> {
  if (period) {
    const between = await incidentsBetween(projectId, period, query.limit);
    return { kind: 'incidents', items: between.items.map(incidentData), open: 0, acknowledged: 0, period: { started: between.started, resolved: between.resolved } };
  }
  const page = await incidentsPage(projectId, query.scope === 'active' ? 'active' : 'all', null, query.limit);
  const grouped = await prisma.incident.groupBy({ by: ['status'], where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, _count: { _all: true } });
  const count = (status: string) => grouped.find((row) => row.status === status)?._count._all ?? 0;
  return {
    kind: 'incidents',
    items: page.items.map(incidentData),
    open: count('OPEN'),
    acknowledged: count('ACKNOWLEDGED'),
  };
}

async function slo(projectId: string, id: string, now: number, period: PeriodRead | null): Promise<SloData> {
  const at = period ? await sloAt(projectId, id, period) : null;
  const row = period ? at : (await sloRows(projectId, now)).find((item) => item.id === id);
  if (!row) return { kind: 'slo', found: false, id, name: '', enabled: false, objective: 0, windowDays: 0, sli: null, remaining: null, hoursLeft: null, firing: [] };
  return { kind: 'slo', found: true, id, name: row.name, enabled: row.enabled, objective: row.objective, windowDays: row.windowDays, sli: row.sli, remaining: row.remaining, hoursLeft: row.hoursLeft, firing: row.firing, ...(at ? { periodSli: at.periodSli } : {}) };
}

async function checkPeriod(id: string, period: PeriodRead): Promise<NonNullable<CheckData['period']>> {
  const read = await readWindow(checkSeries(id), ['up', 'ms'], period);
  const up = read.series.up ?? [];
  const ms = read.series.ms ?? [];
  return {
    uptime: up.length ? up.reduce((sum, point) => sum + point.avg, 0) / up.length : null,
    latencyAvg: ms.length ? ms.reduce((sum, point) => sum + point.avg, 0) / ms.length : null,
    latencyMax: ms.length ? Math.max(...ms.map((point) => point.max)) : null,
  };
}

async function check(projectId: string, id: string, now: number, period: PeriodRead | null): Promise<CheckData> {
  const row = (await checkRows(projectId, now)).find((item) => item.id === id);
  if (!row) return { kind: 'check', found: false, id, name: '', checkKind: '', target: '', enabled: false, lastOk: null, failures: 0, failAfter: 0, latencyMs: null, lastRunAt: null, lastError: null, uptime24h: null };
  return {
    kind: 'check',
    found: true,
    id,
    name: row.name,
    checkKind: row.kind,
    target: row.target,
    enabled: row.enabled,
    lastOk: row.lastOk,
    failures: row.failures,
    failAfter: row.failAfter,
    latencyMs: row.lastLatencyMs,
    lastRunAt: row.lastRunAt,
    lastError: row.lastError,
    uptime24h: row.uptime24h,
    ...(period ? { period: await checkPeriod(id, period) } : {}),
  };
}

async function resources(projectId: string, ids: string[]): Promise<ResourcesData> {
  const live = await projectLive(projectId);
  const chosen = ids.length ? ids.map((id) => live.resources.find((resource) => resource.id === id)).filter((resource) => resource !== undefined) : live.resources.filter((resource) => !resource.clusterId);
  return {
    kind: 'resources',
    items: chosen.map((resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, status: resource.status, enabled: resource.enabled, error: resource.error, collectedAt: resource.collectedAt })),
  };
}

async function budget(projectId: string, id: string, now: number): Promise<BudgetData> {
  const row = (await budgetRows(projectId, now)).find((item) => item.id === id);
  if (!row) return { kind: 'budget', found: false, id, name: '', amount: 0, currency: 'USD', spent: 0, forecast: null, share: 0, forecastShare: null, level: null, month: '' };
  return {
    kind: 'budget',
    found: true,
    id,
    name: row.name,
    amount: row.amount,
    currency: row.currency,
    spent: row.status.spent,
    forecast: row.status.forecast,
    share: row.status.share,
    forecastShare: row.status.forecastShare,
    level: row.status.level,
    month: row.status.month,
  };
}

export async function widgetData(projectId: string, query: WidgetQuery, scope: Partial<WidgetScope> = {}): Promise<WidgetData> {
  const { range = '6h', period = null, now = Date.now(), access = null } = scope;
  switch (query.kind) {
    case 'findings':
      return findings(projectId, query, period);
    case 'incidents':
      return incidents(projectId, query, period);
    case 'slo':
      return slo(projectId, query.id, now, period);
    case 'check':
      return check(projectId, query.id, now, period);
    case 'resources':
      return resources(projectId, query.ids);
    case 'budget':
      return budget(projectId, query.id, period ? period.to - 1 : now);
    case 'ranking':
      return rankingData(projectId, query, range, period, now);
    case 'states':
      return statesData(projectId, query, range, period, now);
    case 'oncall':
      return onCallData(projectId, query, now);
    case 'deploys':
      return deploysData(projectId, query, period);
    case 'pipelines':
      return pipelinesData(projectId, query, period, now);
    case 'security':
      return securityData(projectId, query, period, now);
    case 'certificates':
      return certificatesData(projectId, query, access !== null && allows(access, 'security.keys'), now);
    case 'costs':
      return costsData(projectId, query, period, now);
  }
}
