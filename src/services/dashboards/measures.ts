import type { SeriesRequest, SettingsQuery } from '@/core/dashboards/model';
import { MAX_CHOSEN, WINDOW_POINTS, aggregatePoints } from '@/core/dashboards/model';
import type { OutageEvent, OutageFinding, StateMark, Strip } from '@/core/dashboards/shapes';
import { checkStrip, downRuleOf, outageSpans, resourceStrip, stateKeys } from '@/core/dashboards/shapes';
import type { RangeKey, Tier } from '@/core/metrics/tiers';
import { RANGES, bucketFloor, retainedPlan } from '@/core/metrics/tiers';
import { checkSeries } from '@/core/observe/rules';
import type { ResourceDerived } from '@/core/resources/derived';
import type { ResourceKind } from '@/core/resources/kinds';
import type { Bucket } from '@/core/status/signals';
import { UNREADABLE_RULES, checkStaleMs, resourceLimits } from '@/core/status/signals';
import { prisma } from '@/services/db/client';
import type { ResourceSeries, SeriesPoint, SeriesResult } from '@/services/metrics/store';
import { readMany, readWindow } from '@/services/metrics/store';
import { retentionSettings } from '@/services/settings/settings';

const DAY_MS = 86_400_000;
const STRIP_BUCKETS = 72;
const EVENT_LOOKBACK_MS = 14 * DAY_MS;
const EVENTS_READ = 3_000;
const RANKED_RESOURCES = 200;
const RANKED_POINTS = 12_000;

export interface PeriodRead {
  from: number;
  to: number;
  tier: Tier;
  bucketSec: number;
}

export interface WidgetSeries extends SeriesResult {
  /** The same metrics over the stretch of the same length right before, when a widget compares with it. */
  previous?: { from: number; to: number; series: Record<string, SeriesPoint[]> };
}

/** The window a board shows: a range up to now, or the period someone picked. */
export async function boardWindow(range: RangeKey, period: { from: number; to: number } | null, now: number, points = WINDOW_POINTS): Promise<PeriodRead> {
  if (period) return { from: period.from, to: period.to, ...retainedPlan(period, points, await retentionSettings(), now) };
  const { seconds, tier, bucketSec } = RANGES[range];
  return { from: now - seconds * 1000, to: now, tier, bucketSec };
}

export async function widgetSeries(request: SeriesRequest, range: RangeKey, period: PeriodRead | null, now: number): Promise<WidgetSeries> {
  const { resourceId, keys, compare, days } = request;
  if (days !== null) {
    const to = period?.to ?? now;
    return { range, ...(await readWindow(resourceId, keys, { from: to - days * DAY_MS, to, tier: '1h', bucketSec: 3_600 })) };
  }
  const window = period ?? (await boardWindow(range, null, now));
  const read = await readWindow(resourceId, keys, window);
  if (!compare) return { range, ...read };
  const before = await readWindow(resourceId, keys, { ...window, from: window.from - (window.to - window.from), to: window.from });
  return { range, ...read, previous: { from: before.from, to: before.to, series: before.series } };
}

export interface RankingData {
  kind: 'ranking';
  rows: { id: string; name: string; value: number }[];
  /** Resources with a value beyond the ones listed. */
  more: number;
  /** Resources this metric was not recorded for in the window. */
  silent: number;
}

export async function rankingData(projectId: string, query: Extract<SettingsQuery, { kind: 'ranking' }>, range: RangeKey, period: PeriodRead | null, now: number): Promise<RankingData> {
  const resources = await prisma.resource.findMany({
    where: { projectId, kind: query.resourceKind, ...(query.resourceIds.length ? { id: { in: query.resourceIds } } : { enabled: true }) },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
    take: RANKED_RESOURCES,
  });
  const window = period ?? (await boardWindow(range, null, now));
  const points = Math.floor(RANKED_POINTS / Math.max(1, resources.length));
  const read = await readMany(
    resources.map((resource) => resource.id),
    [query.key],
    points < WINDOW_POINTS ? { ...window, ...retainedPlan(window, points, await retentionSettings(), now) } : window,
  );
  const measured = resources.flatMap(({ id, name }) => {
    const value = aggregatePoints(read.get(id)?.series[query.key] ?? [], query.aggregate);
    return value === null ? [] : [{ id, name, value }];
  });
  const rows = measured.sort((a, b) => (query.order === 'desc' ? b.value - a.value : a.value - b.value));
  return { kind: 'ranking', rows: rows.slice(0, query.limit), more: Math.max(0, rows.length - query.limit), silent: resources.length - rows.length };
}

export interface StateRow {
  id: string;
  source: 'resource' | 'check';
  kind: string;
  name: string;
  marks: StateMark[];
  up: number | null;
}

export interface StatesData {
  kind: 'states';
  from: number;
  to: number;
  bucketSec: number;
  rows: StateRow[];
  more: number;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

async function outagesOf(projectId: string, resources: { id: string; kind: string }[], from: number, to: number): Promise<{ down: ReturnType<typeof outageSpans>; unreadable: ReturnType<typeof outageSpans> }> {
  const kinds = [...new Set(resources.map((resource) => resource.kind as ResourceKind))];
  const down = new Set(kinds.map(downRuleOf));
  const unreadable = new Set(kinds.flatMap((kind) => UNREADABLE_RULES[kind]?.rule ?? []));
  const ids = new Set(resources.map((resource) => resource.id));
  const [rows, entries] = await Promise.all([
    prisma.finding.findMany({
      where: { projectId, source: 'collector', resourceId: { in: [...ids] }, ruleKey: { in: [...down, ...unreadable] }, firstSeenAt: { lte: new Date(to) }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(from) } }] },
      select: { resourceId: true, ruleKey: true, firstSeenAt: true, resolvedAt: true },
    }),
    prisma.incidentEvent.findMany({
      where: { kind: { in: ['created', 'finding.joined', 'finding.resolved'] }, at: { gte: new Date(from - EVENT_LOOKBACK_MS), lte: new Date(to) }, incident: { projectId } },
      select: { incidentId: true, kind: true, at: true, detail: true, incident: { select: { startedAt: true } } },
      orderBy: { at: 'desc' },
      take: EVENTS_READ,
    }),
  ]);
  const findings: OutageFinding[] = rows.flatMap((row) => (row.resourceId ? [{ resourceId: row.resourceId, ruleKey: row.ruleKey, from: row.firstSeenAt.getTime(), to: row.resolvedAt?.getTime() ?? null }] : []));
  const events: OutageEvent[] = entries.flatMap((entry) => {
    const detail = (entry.detail ?? {}) as Record<string, unknown>;
    const resourceId = textOf(detail.resourceId);
    if (!ids.has(resourceId)) return [];
    const at = entry.kind === 'created' ? Math.min(entry.at.getTime(), entry.incident.startedAt.getTime()) : entry.at.getTime();
    return [{ incidentId: entry.incidentId, kind: entry.kind, at, findingId: textOf(detail.findingId), resourceId, ruleKey: textOf(detail.ruleKey) }];
  });
  return { down: outageSpans(findings, events, down, from, to), unreadable: outageSpans(findings, events, unreadable, from, to) };
}

function bucketsOf(read: ResourceSeries | undefined, starts: readonly number[]): (Record<string, Bucket> | null)[] {
  const values = new Map<number, Record<string, Bucket>>();
  for (const at of read?.read ?? []) values.set(at, {});
  for (const [key, points] of Object.entries(read?.series ?? {})) {
    for (const { at, avg, min, max } of points) {
      if (!Number.isFinite(avg)) continue;
      values.set(at, { ...values.get(at), [key]: { avg, min, max } });
    }
  }
  return starts.map((at) => values.get(at) ?? null);
}

export async function statesData(projectId: string, query: Extract<SettingsQuery, { kind: 'states' }>, range: RangeKey, period: PeriodRead | null, now: number): Promise<StatesData> {
  const chosen = query.scope === 'chosen';
  const [resources, checks] = await Promise.all([
    query.scope === 'checks'
      ? []
      : prisma.resource.findMany({
          where: { projectId, ...(chosen ? { id: { in: query.resourceIds } } : { enabled: true }) },
          select: { id: true, name: true, kind: true, config: true, intervalSec: true, state: { select: { derived: true } } },
          orderBy: { name: 'asc' },
        }),
    query.scope === 'resources'
      ? []
      : prisma.syntheticCheck.findMany({ where: { projectId, ...(chosen ? { id: { in: query.checkIds } } : { enabled: true }) }, select: { id: true, name: true, kind: true, intervalSec: true }, orderBy: { name: 'asc' } }),
  ]);
  const span = period ?? { from: now - RANGES[range].seconds * 1000, to: now };
  const plan = retainedPlan(span, STRIP_BUCKETS, await retentionSettings(), now);
  const bucketMs = plan.bucketSec * 1000;
  const from = bucketFloor(span.from, plan.bucketSec);
  const starts = Array.from({ length: Math.max(1, Math.ceil((span.to - from) / bucketMs)) }, (_, index) => from + index * bucketMs);
  const window = { from, to: span.to, ...plan };

  const shown = resources.slice(0, MAX_CHOSEN);
  const listed = checks.slice(0, MAX_CHOSEN);
  const byKind = new Map<ResourceKind, string[]>();
  for (const resource of shown) byKind.set(resource.kind as ResourceKind, [...(byKind.get(resource.kind as ResourceKind) ?? []), resource.id]);
  const [groups, checked, outages] = await Promise.all([
    Promise.all([...byKind].map(([kind, ids]) => readMany(ids, stateKeys(kind), window, true))),
    readMany(listed.map((check) => checkSeries(check.id)), ['up'], window),
    outagesOf(projectId, shown, from, span.to),
  ]);
  const frames = new Map(groups.flatMap((group) => [...group]));
  const row = (id: string, source: StateRow['source'], kind: string, name: string, strip: Strip): StateRow => ({ id, source, kind, name, marks: strip.marks, up: strip.up });
  return {
    kind: 'states',
    from,
    to: span.to,
    bucketSec: plan.bucketSec,
    rows: [
      ...shown.map((resource) => {
        const kind = resource.kind as ResourceKind;
        const strip = resourceStrip({
          kind,
          limits: resourceLimits(kind, resource.config, (resource.state?.derived ?? null) as ResourceDerived | null),
          from,
          bucketMs,
          carryMs: checkStaleMs(resource.intervalSec),
          buckets: bucketsOf(frames.get(resource.id), starts),
          down: outages.down.get(resource.id) ?? [],
          unreadable: outages.unreadable.get(resource.id) ?? [],
        });
        return row(resource.id, 'resource', kind, resource.name, strip);
      }),
      ...listed.map((check) => {
        const up = new Map((checked.get(checkSeries(check.id))?.series.up ?? []).map((point) => [point.at, point]));
        return row(check.id, 'check', check.kind, check.name, checkStrip(starts.map((at) => up.get(at) ?? null), bucketMs, checkStaleMs(check.intervalSec)));
      }),
    ],
    more: resources.length - shown.length + (checks.length - listed.length),
  };
}
