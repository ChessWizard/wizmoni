import type { Prisma } from '@prisma/client';
import type { BudgetDefinition, BudgetScope, BudgetStatus, BudgetValue } from '@/core/costs/budgets';
import { budgetHits, evaluateBudget, readThresholds, scopedRows } from '@/core/costs/budgets';
import type { CostRow } from '@/core/costs/query';
import { addDays, anomaliesOf, dayKey, monthStart } from '@/core/costs/query';
import { readCostSettings } from '@/core/costs/settings';
import { lastCompleteCostDay } from '@/core/costs/unit';
import { prisma } from '@/services/db/client';
import { clearScope, reconcileScope } from '@/services/insights/findings';
import { costRows, membersOf } from './read';

export interface BudgetRow extends BudgetDefinition {
  resourceName: string | null;
  status: BudgetStatus;
}

export async function budgetServices(projectId: string): Promise<string[]> {
  const rows = await prisma.costLine.findMany({ where: { projectId }, distinct: ['service'], select: { service: true }, orderBy: { service: 'asc' }, take: 200 });
  return rows.map((row) => row.service).filter(Boolean);
}

export async function mainCurrency(projectId: string): Promise<string> {
  const [line, rate] = await Promise.all([
    prisma.costLine.findFirst({ where: { projectId }, select: { currency: true }, orderBy: { day: 'desc' } }),
    prisma.costRate.findFirst({ where: { projectId }, select: { currency: true }, orderBy: { name: 'asc' } }),
  ]);
  return line?.currency ?? rate?.currency ?? 'USD';
}

export function formatMoney(value: number, currency: string): string {
  return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function definition(row: { id: string; name: string; amount: number; currency: string; scope: string; resourceId: string | null; service: string | null; thresholds: Prisma.JsonValue; forecast: boolean; enabled: boolean }): BudgetDefinition {
  return {
    id: row.id,
    name: row.name,
    amount: row.amount,
    currency: row.currency,
    scope: row.scope as BudgetScope,
    resourceId: row.resourceId,
    service: row.service,
    thresholds: readThresholds(row.thresholds),
    forecast: row.forecast,
    enabled: row.enabled,
  };
}

export function budgetWindow(today: string): { from: string; to: string } {
  const previous = monthStart(addDays(monthStart(today), -1));
  const back = addDays(today, -45);
  return { from: previous < back ? previous : back, to: today };
}

export async function budgetRows(projectId: string, now = Date.now()): Promise<BudgetRow[]> {
  const today = dayKey(now);
  const budgets = await prisma.costBudget.findMany({ where: { projectId }, orderBy: { name: 'asc' }, include: { resource: { select: { name: true } } } });
  if (!budgets.length) return [];
  const window = budgetWindow(today);
  const { rows, resources } = await costRows(projectId, window.from, window.to, today);
  return budgets.map((budget) => {
    const value = definition(budget);
    const members = value.scope === 'resource' && value.resourceId ? membersOf(resources, [value.resourceId]) : null;
    return { ...value, resourceName: budget.resource?.name ?? null, status: evaluateBudget(value, scopedRows(rows, value, members), today) };
  });
}

export async function saveBudget(projectId: string, id: string | null, value: BudgetValue): Promise<{ id: string } | { error: string }> {
  if (value.scope === 'resource' && !(await prisma.resource.findFirst({ where: { id: value.resourceId ?? '', projectId }, select: { id: true } }))) return { error: 'costs.budget.error.resource' };
  const clash = await prisma.costBudget.findFirst({ where: { projectId, name: value.name, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
  if (clash) return { error: 'costs.budget.error.taken' };
  const data = {
    name: value.name,
    amount: value.amount,
    currency: value.currency,
    scope: value.scope,
    resourceId: value.resourceId,
    service: value.service,
    thresholds: value.thresholds,
    forecast: value.forecast,
    enabled: value.enabled,
  };
  if (id) {
    const existing = await prisma.costBudget.findFirst({ where: { id, projectId }, select: { id: true } });
    if (!existing) return { error: 'costs.error.missing' };
    await prisma.costBudget.update({ where: { id }, data });
    return { id };
  }
  const created = await prisma.costBudget.create({ data: { ...data, projectId } });
  return { id: created.id };
}

export async function deleteBudget(projectId: string, id: string): Promise<{ name: string } | null> {
  const budget = await prisma.costBudget.findFirst({ where: { id, projectId }, include: { project: { select: { slug: true } } } });
  if (!budget) return null;
  await prisma.costBudget.delete({ where: { id } });
  await clearScope({ projectId, projectSlug: budget.project.slug, source: 'cost', scopeKey: `budget:${id}`, resourceId: null, resourceName: budget.name });
  return { name: budget.name };
}

export interface SpendAnomaly {
  day: string;
  total: number;
  baseline: number;
  ratio: number;
  currency: string;
}

export function latestAnomaly(rows: CostRow[], today: string): SpendAnomaly | null {
  const billing = rows.filter((row) => row.origin === 'billing');
  if (!billing.length) return null;
  const currencies = new Map<string, number>();
  for (const row of billing) currencies.set(row.currency, (currencies.get(row.currency) ?? 0) + Math.abs(row.cost));
  const currency = [...currencies.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const totals = new Map<string, number>();
  let lastBilling: string | null = null;
  for (const row of billing) {
    if (row.currency !== currency) continue;
    totals.set(row.day, (totals.get(row.day) ?? 0) + row.cost + row.credits);
    if (!lastBilling || row.day > lastBilling) lastBilling = row.day;
  }
  const day = lastCompleteCostDay(lastBilling, today);
  const hit = anomaliesOf(totals, addDays(day, -21), day).find((item) => item.day === day);
  return hit ? { ...hit, currency } : null;
}

export async function costAlertTick(now = Date.now()): Promise<void> {
  const today = dayKey(now);
  const projects = await prisma.project.findMany({ select: { id: true, slug: true, costSettings: true, costBudgets: { select: { id: true } } } });
  for (const project of projects) {
    const settings = readCostSettings(project.costSettings);
    const lines = await prisma.costLine.count({ where: { projectId: project.id } });
    const rates = await prisma.costRate.count({ where: { projectId: project.id } });
    if (!lines && !rates) continue;
    const budgets = project.costBudgets.length ? await budgetRows(project.id, now).catch(() => []) : [];
    for (const budget of budgets) {
      const hits = budgetHits(budget, budget.status, (value) => formatMoney(value, budget.currency));
      await reconcileScope({ projectId: project.id, projectSlug: project.slug, source: 'cost', scopeKey: `budget:${budget.id}`, resourceId: budget.scope === 'resource' ? budget.resourceId : null, resourceName: budget.resourceName ?? budget.name, hits });
    }
    const scopeKey = 'anomaly:project';
    const source = await prisma.costSource.findFirst({ where: { projectId: project.id }, orderBy: { name: 'asc' }, select: { name: true } });
    const resourceName = source?.name ?? 'billing';
    if (!settings.anomalyAlerts || !lines) {
      await clearScope({ projectId: project.id, projectSlug: project.slug, source: 'cost', scopeKey, resourceId: null, resourceName });
      continue;
    }
    const { rows } = await costRows(project.id, addDays(today, -30), today, today);
    const anomaly = latestAnomaly(rows, today);
    const hits = anomaly
      ? [
          {
            ruleKey: 'cost.anomaly',
            subject: 'daily',
            severity: 'WARN' as const,
            params: { day: anomaly.day, total: formatMoney(anomaly.total, anomaly.currency), baseline: formatMoney(anomaly.baseline, anomaly.currency), ratio: Math.round(anomaly.ratio * 10) / 10 },
            evidence: { ...anomaly },
          },
        ]
      : [];
    await reconcileScope({ projectId: project.id, projectSlug: project.slug, source: 'cost', scopeKey, resourceId: null, resourceName, hits });
  }
}
