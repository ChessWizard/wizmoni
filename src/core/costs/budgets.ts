import { z } from 'zod';
import type { CostRow } from './query';
import { addDays, combinedOutlook, daysBetween, monthEnd, monthStart, splitTotals } from './query';

export const BUDGET_SCOPES = ['project', 'resource', 'service'] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];

export const BUDGET_LEVELS = ['crit', 'warn', 'ok', 'none'] as const;
export type BudgetLevel = (typeof BUDGET_LEVELS)[number];

export const DEFAULT_THRESHOLDS = [50, 90, 100];

export const budgetInputSchema = z
  .object({
    name: z.string().trim().min(1, 'costs.budget.error.name').max(80, 'costs.budget.error.name'),
    amount: z.number().positive('costs.budget.error.amount').max(1_000_000_000, 'costs.budget.error.amount'),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'costs.error.currency'),
    scope: z.enum(BUDGET_SCOPES),
    resourceId: z.string().max(64).nullable().optional(),
    service: z.string().trim().max(200).nullable().optional(),
    thresholds: z.array(z.number().int('costs.budget.error.thresholds').min(1, 'costs.budget.error.thresholds').max(500, 'costs.budget.error.thresholds')).min(1, 'costs.budget.error.thresholds').max(6, 'costs.budget.error.thresholds'),
    forecast: z.boolean().default(true),
    enabled: z.boolean().default(true),
  })
  .refine((value) => value.scope !== 'resource' || Boolean(value.resourceId), { message: 'costs.budget.error.resource', path: ['resourceId'] })
  .refine((value) => value.scope !== 'service' || Boolean(value.service), { message: 'costs.budget.error.service', path: ['service'] })
  .transform((value) => ({
    ...value,
    resourceId: value.scope === 'resource' ? (value.resourceId ?? null) : null,
    service: value.scope === 'service' ? (value.service ?? null) : null,
    thresholds: [...new Set(value.thresholds)].sort((a, b) => a - b),
  }));
export type BudgetInput = z.input<typeof budgetInputSchema>;
export type BudgetValue = z.output<typeof budgetInputSchema>;

export function readThresholds(value: unknown): number[] {
  if (!Array.isArray(value)) return [...DEFAULT_THRESHOLDS];
  const list = [...new Set(value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && item > 0))].sort((a, b) => a - b);
  return list.length ? list : [...DEFAULT_THRESHOLDS];
}

export interface BudgetDefinition {
  id: string;
  name: string;
  amount: number;
  currency: string;
  scope: BudgetScope;
  resourceId: string | null;
  service: string | null;
  thresholds: number[];
  forecast: boolean;
  enabled: boolean;
}

export interface BudgetStatus {
  month: string;
  spent: number;
  forecast: number | null;
  share: number;
  forecastShare: number | null;
  reached: number | null;
  next: number | null;
  level: BudgetLevel;
  forecastOver: boolean;
  remaining: number;
  perDayLeft: number | null;
  daysLeft: number;
  runRate: number | null;
  lastDataDay: string | null;
  lastMonth: number;
  otherCurrencies: string[];
  cumulative: { day: string; value: number }[];
}

export function scopedRows(rows: CostRow[], budget: Pick<BudgetDefinition, 'scope' | 'resourceId' | 'service'>, members: Set<string> | null): CostRow[] {
  if (budget.scope === 'resource') return rows.filter((row) => row.resourceId !== null && (members ? members.has(row.resourceId) : row.resourceId === budget.resourceId));
  if (budget.scope === 'service') return rows.filter((row) => row.service === budget.service);
  return rows;
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function evaluateBudget(budget: BudgetDefinition, rows: CostRow[], today: string): BudgetStatus {
  const matching = rows.filter((row) => row.currency === budget.currency);
  const otherCurrencies = [...new Set(rows.filter((row) => row.currency !== budget.currency).map((row) => row.currency))].sort();
  const amount = (row: CostRow) => row.cost + row.credits;
  const outlook = combinedOutlook(splitTotals(matching, amount, today), today);
  const start = monthStart(today);
  const end = monthEnd(today);
  const lastDataDay = matching.reduce<string | null>((last, row) => (row.day >= start && row.day <= today && (!last || row.day > last) ? row.day : last), null);
  const byDay = new Map<string, number>();
  for (const row of matching) if (row.day >= start && row.day <= today) byDay.set(row.day, (byDay.get(row.day) ?? 0) + amount(row));
  const cumulative: { day: string; value: number }[] = [];
  let running = 0;
  for (let day = start; day <= (lastDataDay ?? addDays(start, -1)); day = addDays(day, 1)) {
    running += byDay.get(day) ?? 0;
    cumulative.push({ day, value: round(running) });
  }
  const spent = outlook.toDate;
  const share = spent / budget.amount;
  const forecastShare = outlook.forecast === null ? null : outlook.forecast / budget.amount;
  const percent = share * 100;
  const reachedList = budget.thresholds.filter((threshold) => percent >= threshold);
  const reached = reachedList.length ? reachedList[reachedList.length - 1] : null;
  const next = budget.thresholds.find((threshold) => percent < threshold) ?? null;
  const forecastOver = budget.forecast && forecastShare !== null && forecastShare >= 1;
  const hasData = matching.some((row) => row.day >= addDays(start, -40));
  const level: BudgetLevel = !hasData ? 'none' : reached !== null && reached >= 100 ? 'crit' : reached !== null || forecastOver ? 'warn' : 'ok';
  const daysLeft = daysBetween(today, end) - 1;
  const remaining = round(budget.amount - spent);
  return {
    month: outlook.label,
    spent,
    forecast: outlook.forecast,
    share: round(share),
    forecastShare: forecastShare === null ? null : round(forecastShare),
    reached,
    next,
    level,
    forecastOver,
    remaining,
    perDayLeft: daysLeft + 1 > 0 && remaining > 0 ? round(remaining / (daysLeft + 1)) : null,
    daysLeft,
    runRate: outlook.runRate,
    lastDataDay,
    lastMonth: outlook.lastMonth,
    otherCurrencies,
    cumulative,
  };
}

export interface BudgetHit {
  ruleKey: 'cost.budget' | 'cost.budgetForecast';
  subject: string;
  severity: 'WARN' | 'CRIT';
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
}

export function budgetHits(budget: BudgetDefinition, status: BudgetStatus, money: (value: number) => string): BudgetHit[] {
  if (!budget.enabled || status.level === 'none') return [];
  const evidence = { month: status.month, spent: status.spent, amount: budget.amount, currency: budget.currency, forecast: status.forecast, lastDataDay: status.lastDataDay };
  const share = Math.round(status.share * 100);
  const percent = status.share * 100;
  const hits: BudgetHit[] = budget.thresholds
    .filter((threshold) => percent >= threshold)
    .map((threshold) => ({
      ruleKey: 'cost.budget',
      subject: `${budget.id}:${status.month}:${threshold}`,
      severity: threshold >= 100 ? 'CRIT' : 'WARN',
      params: { budget: budget.name, share, threshold, spent: money(status.spent), amount: money(budget.amount), month: status.month },
      evidence,
    }));
  if (status.forecastOver && status.forecast !== null && (status.reached === null || status.reached < 100)) {
    hits.push({
      ruleKey: 'cost.budgetForecast',
      subject: `${budget.id}:${status.month}`,
      severity: 'WARN',
      params: { budget: budget.name, forecast: money(status.forecast), amount: money(budget.amount), share: Math.round((status.forecastShare ?? 0) * 100), month: status.month },
      evidence,
    });
  }
  return hits;
}
