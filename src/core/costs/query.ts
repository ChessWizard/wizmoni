export const COST_GRANULARITIES = ['day', 'week', 'month'] as const;
export type CostGranularity = (typeof COST_GRANULARITIES)[number];

export const COST_GROUPS = ['resource', 'service', 'sku', 'kind', 'region', 'account', 'source', 'none'] as const;
export type CostGroup = (typeof COST_GROUPS)[number];

export const COST_METRICS = ['net', 'gross'] as const;
export type CostMetric = (typeof COST_METRICS)[number];

export const COST_RANGES = ['7d', '30d', '90d', 'mtd', 'lastMonth', '6m', '12m', 'custom'] as const;
export type CostRange = (typeof COST_RANGES)[number];

export const UNASSIGNED = '__unassigned__';

export interface CostQuery {
  from: string;
  to: string;
  range: CostRange;
  granularity: CostGranularity;
  groupBy: CostGroup;
  metric: CostMetric;
  resources: string[];
  service: string;
  includeUnassigned: boolean;
}

export interface CostRow {
  day: string;
  cost: number;
  credits: number;
  currency: string;
  resourceId: string | null;
  resourceName: string;
  kind: string | null;
  service: string;
  sku: string;
  region: string;
  account: string;
  source: string;
  origin: 'billing' | 'rate';
  usage?: number | null;
  unit?: string | null;
  itemKey?: string;
}

export interface CostBucket {
  key: string;
  label: string;
  start: string;
  end: string;
  total: number;
  values: Record<string, number>;
  partial: boolean;
}

export interface CostGroupRow {
  key: string;
  label: string;
  resourceId: string | null;
  kind: string | null;
  total: number;
  gross: number;
  credits: number;
  previous: number;
  change: number | null;
  share: number;
  perDay: number;
  usage: number | null;
  unit: string | null;
  daily: number[];
}

export interface CostAnomaly {
  day: string;
  total: number;
  baseline: number;
  ratio: number;
}

export interface CostReport {
  query: CostQuery;
  currency: string;
  otherCurrencies: { currency: string; total: number }[];
  total: number;
  gross: number;
  credits: number;
  previousTotal: number;
  change: number | null;
  perDay: number;
  days: number;
  lastDataDay: string | null;
  buckets: CostBucket[];
  series: string[];
  groups: CostGroupRow[];
  unassigned: number;
  month: { label: string; toDate: number; forecast: number | null; lastMonth: number; daysLeft: number; runRate: number | null };
  anomalies: CostAnomaly[];
  origins: { billing: number; rate: number };
}

const DAY = 86_400_000;

export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function dayAt(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

export function addDays(day: string, days: number): string {
  return dayKey(dayAt(day) + days * DAY);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((dayAt(to) - dayAt(from)) / DAY) + 1;
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function monthEnd(day: string): string {
  const date = new Date(dayAt(monthStart(day)));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return dayKey(date.getTime() - DAY);
}

export function weekStart(day: string): string {
  const weekday = (new Date(dayAt(day)).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

export function rangeDays(range: CostRange, today: string): { from: string; to: string } | null {
  switch (range) {
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
    case 'mtd':
      return { from: monthStart(today), to: today };
    case 'lastMonth': {
      const end = addDays(monthStart(today), -1);
      return { from: monthStart(end), to: end };
    }
    case '6m': {
      const date = new Date(dayAt(monthStart(today)));
      date.setUTCMonth(date.getUTCMonth() - 5);
      return { from: dayKey(date.getTime()), to: today };
    }
    case '12m': {
      const date = new Date(dayAt(monthStart(today)));
      date.setUTCMonth(date.getUTCMonth() - 11);
      return { from: dayKey(date.getTime()), to: today };
    }
    default:
      return null;
  }
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function pick<T extends string>(values: readonly T[], value: string | undefined, fallback: T): T {
  return (values as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
}

export function parseCostQuery(params: Record<string, string | undefined>, today: string): CostQuery {
  const range = pick(COST_RANGES, params.range, '30d');
  let span = rangeDays(range, today);
  if (!span) {
    const from = DAY_PATTERN.test(params.from ?? '') ? (params.from as string) : addDays(today, -29);
    const to = DAY_PATTERN.test(params.to ?? '') ? (params.to as string) : today;
    span = from <= to ? { from, to } : { from: to, to: from };
  }
  if (daysBetween(span.from, span.to) > 731) span = { from: addDays(span.to, -730), to: span.to };
  const days = daysBetween(span.from, span.to);
  const fallbackGranularity: CostGranularity = days > 120 ? 'month' : days > 45 ? 'week' : 'day';
  return {
    ...span,
    range,
    granularity: pick(COST_GRANULARITIES, params.granularity, fallbackGranularity),
    groupBy: pick(COST_GROUPS, params.group, 'resource'),
    metric: pick(COST_METRICS, params.metric, 'net'),
    resources: (params.r ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 200),
    service: (params.service ?? '').trim().slice(0, 200),
    includeUnassigned: params.unassigned !== '0',
  };
}

export function costQueryParams(query: Partial<CostQuery>): URLSearchParams {
  const params = new URLSearchParams();
  if (query.range) params.set('range', query.range);
  if (query.range === 'custom') {
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
  }
  if (query.granularity) params.set('granularity', query.granularity);
  if (query.groupBy) params.set('group', query.groupBy);
  if (query.metric && query.metric !== 'net') params.set('metric', query.metric);
  if (query.resources?.length) params.set('r', query.resources.join(','));
  if (query.service) params.set('service', query.service);
  if (query.includeUnassigned === false) params.set('unassigned', '0');
  return params;
}

export function bucketOf(day: string, granularity: CostGranularity): string {
  if (granularity === 'month') return monthStart(day);
  if (granularity === 'week') return weekStart(day);
  return day;
}

function bucketEnd(start: string, granularity: CostGranularity): string {
  if (granularity === 'month') return monthEnd(start);
  if (granularity === 'week') return addDays(start, 6);
  return start;
}

function amountOf(row: CostRow, metric: CostMetric): number {
  return metric === 'gross' ? row.cost : row.cost + row.credits;
}

export function groupKeyOf(row: CostRow, group: CostGroup): { key: string; label: string } {
  switch (group) {
    case 'resource':
      return row.resourceId ? { key: row.resourceId, label: row.resourceName } : { key: UNASSIGNED, label: UNASSIGNED };
    case 'service':
      return { key: row.service || '—', label: row.service || '—' };
    case 'sku':
      return { key: `${row.service}|${row.sku}`, label: row.sku ? `${row.sku}` : row.service };
    case 'kind':
      return { key: row.kind ?? UNASSIGNED, label: row.kind ?? UNASSIGNED };
    case 'region':
      return { key: row.region || '—', label: row.region || '—' };
    case 'account':
      return { key: row.account || '—', label: row.account || '—' };
    case 'source':
      return { key: row.source, label: row.source };
    default:
      return { key: 'total', label: 'total' };
  }
}

export function inQuery(row: CostRow, query: CostQuery, members: Set<string> | null): boolean {
  if (query.service && row.service !== query.service) return false;
  if (members) return row.resourceId !== null && members.has(row.resourceId);
  if (!query.includeUnassigned && !row.resourceId) return false;
  return true;
}

function mainCurrency(rows: CostRow[]): string {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + Math.abs(row.cost));
  return [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
}

export const SERIES_LIMIT = 8;
export const OTHER = '__other__';

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function anomaliesOf(totals: Map<string, number>, from: string, to: string): CostAnomaly[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  const out: CostAnomaly[] = [];
  days.forEach((day, index) => {
    if (index < 7) return;
    const window = days.slice(Math.max(0, index - 14), index).map((item) => totals.get(item) ?? 0);
    const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
    const deviation = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / window.length);
    const total = totals.get(day) ?? 0;
    if (mean > 0 && total > mean * 1.5 && total > mean + 3 * Math.max(deviation, mean * 0.05)) out.push({ day, total: round(total), baseline: round(mean), ratio: round(total / mean) });
  });
  return out.slice(-10);
}

export function monthOutlook(totals: Map<string, number>, today: string, lastDataDay: string | null): CostReport['month'] {
  const start = monthStart(today);
  const end = monthEnd(today);
  let toDate = 0;
  for (const [day, value] of totals) if (day >= start && day <= today) toDate += value;
  const previousStart = monthStart(addDays(start, -1));
  let lastMonth = 0;
  for (const [day, value] of totals) if (day >= previousStart && day < start) lastMonth += value;
  const complete = lastDataDay && lastDataDay < today ? lastDataDay : addDays(today, -1);
  const recent: number[] = [];
  for (let index = 0; index < 7; index += 1) {
    const day = addDays(complete, -index);
    if (totals.has(day)) recent.push(totals.get(day) as number);
  }
  const runRate = recent.length >= 3 ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null;
  const covered = lastDataDay && lastDataDay >= start ? (lastDataDay < today ? lastDataDay : today) : null;
  const remaining = covered ? daysBetween(covered, end) - 1 : daysBetween(start, end);
  return {
    label: start.slice(0, 7),
    toDate: round(toDate),
    forecast: runRate === null ? null : round(toDate + runRate * Math.max(0, remaining)),
    lastMonth: round(lastMonth),
    daysLeft: daysBetween(today, end) - 1,
    runRate: runRate === null ? null : round(runRate),
  };
}

export interface OutlookPart {
  totals: Map<string, number>;
  lastDay: string | null;
}

export function combinedOutlook(parts: OutlookPart[], today: string): CostReport['month'] {
  const outs = parts.filter((part) => part.totals.size > 0).map((part) => monthOutlook(part.totals, today, part.lastDay));
  const end = monthEnd(today);
  if (!outs.length) return { label: monthStart(today).slice(0, 7), toDate: 0, forecast: null, lastMonth: 0, daysLeft: daysBetween(today, end) - 1, runRate: null };
  const projected = outs.some((out) => out.forecast !== null);
  const rated = outs.some((out) => out.runRate !== null);
  return {
    label: monthStart(today).slice(0, 7),
    toDate: round(outs.reduce((sum, out) => sum + out.toDate, 0)),
    forecast: projected ? round(outs.reduce((sum, out) => sum + (out.forecast ?? out.toDate), 0)) : null,
    lastMonth: round(outs.reduce((sum, out) => sum + out.lastMonth, 0)),
    daysLeft: daysBetween(today, end) - 1,
    runRate: rated ? round(outs.reduce((sum, out) => sum + (out.runRate ?? 0), 0)) : null,
  };
}

export function splitTotals(rows: CostRow[], amount: (row: CostRow) => number, today: string): OutlookPart[] {
  const billing = new Map<string, number>();
  const rates = new Map<string, number>();
  let lastBilling: string | null = null;
  for (const row of rows) {
    const target = row.origin === 'rate' ? rates : billing;
    target.set(row.day, (target.get(row.day) ?? 0) + amount(row));
    if (row.origin === 'billing' && (!lastBilling || row.day > lastBilling)) lastBilling = row.day;
  }
  return [
    { totals: billing, lastDay: lastBilling },
    { totals: rates, lastDay: rates.size ? today : null },
  ];
}

export function buildReport(rows: CostRow[], query: CostQuery, today: string, members: Set<string> | null = null): CostReport {
  const scoped = rows.filter((row) => inQuery(row, query, members));
  const currency = mainCurrency(scoped);
  const others = new Map<string, number>();
  const main = scoped.filter((row) => {
    if (row.currency === currency) return true;
    others.set(row.currency, (others.get(row.currency) ?? 0) + amountOf(row, query.metric));
    return false;
  });
  const days = daysBetween(query.from, query.to);
  const previousFrom = addDays(query.from, -days);
  const previousTo = addDays(query.from, -1);

  const dailyTotals = new Map<string, number>();
  for (const row of main) dailyTotals.set(row.day, (dailyTotals.get(row.day) ?? 0) + amountOf(row, query.metric));
  const lastDataDay = main.length ? main.filter((row) => row.origin === 'billing').reduce<string | null>((last, row) => (!last || row.day > last ? row.day : last), null) : null;

  const current = main.filter((row) => row.day >= query.from && row.day <= query.to);
  const previous = main.filter((row) => row.day >= previousFrom && row.day <= previousTo);

  const groups = new Map<string, CostGroupRow>();
  const dayIndex = (day: string) => Math.round((dayAt(day) - dayAt(query.from)) / DAY);
  for (const row of current) {
    const { key, label } = groupKeyOf(row, query.groupBy);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label,
        resourceId: query.groupBy === 'resource' ? row.resourceId : null,
        kind: query.groupBy === 'resource' || query.groupBy === 'kind' ? row.kind : null,
        total: 0,
        gross: 0,
        credits: 0,
        previous: 0,
        change: null,
        share: 0,
        perDay: 0,
        usage: null,
        unit: null,
        daily: Array.from({ length: days }, () => 0),
      };
      groups.set(key, group);
    }
    const amount = amountOf(row, query.metric);
    group.total += amount;
    group.gross += row.cost;
    group.credits += row.credits;
    group.daily[dayIndex(row.day)] += amount;
    if (query.groupBy === 'sku' && row.usage !== null && row.usage !== undefined) {
      group.usage = (group.usage ?? 0) + row.usage;
      group.unit = row.unit ?? group.unit;
    }
  }
  for (const row of previous) {
    const { key } = groupKeyOf(row, query.groupBy);
    const group = groups.get(key);
    if (group) group.previous += amountOf(row, query.metric);
  }
  const total = current.reduce((sum, row) => sum + amountOf(row, query.metric), 0);
  const previousTotal = previous.reduce((sum, row) => sum + amountOf(row, query.metric), 0);
  const ordered = [...groups.values()]
    .map((group) => ({
      ...group,
      total: round(group.total),
      gross: round(group.gross),
      credits: round(group.credits),
      previous: round(group.previous),
      change: group.previous > 0 ? round((group.total - group.previous) / group.previous) : null,
      share: total > 0 ? round(group.total / total) : 0,
      perDay: round(group.total / days),
      daily: group.daily.map(round),
    }))
    .sort((a, b) => b.total - a.total);

  const series = ordered.slice(0, SERIES_LIMIT).map((group) => group.key);
  const inSeries = new Set(series);
  const buckets = new Map<string, CostBucket>();
  for (let day = query.from; day <= query.to; day = addDays(day, 1)) {
    const start = bucketOf(day, query.granularity);
    if (!buckets.has(start)) {
      const end = bucketEnd(start, query.granularity);
      buckets.set(start, { key: start, label: start, start, end, total: 0, values: {}, partial: start < query.from || end > query.to || end > today });
    }
  }
  for (const row of current) {
    const bucket = buckets.get(bucketOf(row.day, query.granularity));
    if (!bucket) continue;
    const { key } = groupKeyOf(row, query.groupBy);
    const series = inSeries.has(key) ? key : OTHER;
    const amount = amountOf(row, query.metric);
    bucket.values[series] = round((bucket.values[series] ?? 0) + amount);
    bucket.total = round(bucket.total + amount);
  }
  if (ordered.length > SERIES_LIMIT) series.push(OTHER);

  const unassigned = current.filter((row) => !row.resourceId).reduce((sum, row) => sum + amountOf(row, query.metric), 0);
  return {
    query,
    currency,
    otherCurrencies: [...others.entries()].map(([code, value]) => ({ currency: code, total: round(value) })),
    total: round(total),
    gross: round(current.reduce((sum, row) => sum + row.cost, 0)),
    credits: round(current.reduce((sum, row) => sum + row.credits, 0)),
    previousTotal: round(previousTotal),
    change: previousTotal > 0 ? round((total - previousTotal) / previousTotal) : null,
    perDay: round(total / days),
    days,
    lastDataDay,
    buckets: [...buckets.values()],
    series,
    groups: ordered,
    unassigned: round(unassigned),
    month: combinedOutlook(splitTotals(main, (row) => amountOf(row, query.metric), today), today),
    anomalies: anomaliesOf(dailyTotals, query.from, query.to < today ? query.to : today),
    origins: {
      billing: round(current.filter((row) => row.origin === 'billing').reduce((sum, row) => sum + amountOf(row, query.metric), 0)),
      rate: round(current.filter((row) => row.origin === 'rate').reduce((sum, row) => sum + amountOf(row, query.metric), 0)),
    },
  };
}

export function fetchWindow(query: CostQuery, today: string): { from: string; to: string } {
  const days = daysBetween(query.from, query.to);
  const previousFrom = addDays(query.from, -days);
  const monthFrom = monthStart(addDays(monthStart(today), -1));
  return { from: previousFrom < monthFrom ? previousFrom : monthFrom, to: query.to > today ? query.to : today };
}
