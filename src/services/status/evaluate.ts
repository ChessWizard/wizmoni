import { Prisma } from '@prisma/client';
import { checkSeries } from '@/core/observe/rules';
import { apiView } from '@/core/apis/derive';
import type { ResourceKind } from '@/core/resources/kinds';
import { readAlerting, readIndicator } from '@/core/slo/model';
import type { ComponentSource, SourceRef, StatusComponent } from '@/core/status/model';
import { DAY_MS, DEFAULT_TARGET, componentSources, dayStart } from '@/core/status/model';
import type {
  Bucket,
  CheckFacts,
  DayUnits,
  HourPoint,
  LiveResourceStatus,
  Reading,
  ReadingKind,
  ResourceCause,
  Settled,
  SignalLevel,
  SloFacts,
  SloPoint,
  TimeSpan,
} from '@/core/status/signals';
import {
  LOOKBACK_MS,
  MINUTE_MS,
  SLO_CONTEXT_MS,
  UNREADABLE_RULES,
  causeInFrames,
  checkReadings,
  combineReadings,
  hourlyUnits,
  isSignal,
  minuteFloor,
  minuteGrid,
  rememberSince,
  resourceCause,
  resourceFrameKeys,
  resourceAvailabilityKeys,
  resourceLimits,
  resourceReadings,
  resourceUnits,
  runSince,
  seriesOf,
  settle,
  shownLevel,
  sloMeaningOf,
  sloReadings,
  spanAt,
} from '@/core/status/signals';
import { prisma } from '@/services/db/client';
import { stateOf } from '@/services/live/views';
import { readWindow } from '@/services/metrics/store';
import { sloDayUnits } from './history';
import { hourlyWeights } from './series';

export type SourceFacts =
  | ({ type: 'check' } & CheckFacts & { ownFailAfter: number })
  | ({ type: 'slo' } & SloFacts & { auto: boolean; enabled: boolean; alerts: string[]; ownFastBurn: number | null; ownSlowBurn: number | null })
  | {
      type: 'resource';
      kind: ResourceKind;
      status: LiveResourceStatus;
      cause: ResourceCause;
      enabled: boolean;
      collectedAt: number | null;
      error: string | null;
      slowMs: number | null;
      errorPct: number | null;
      latencyMs: number | null;
      errorShare: number | null;
      requestsPerMinute: number | null;
      health: boolean;
      firstSeen: number | null;
      unreadableSince: number | null;
    }
  | { type: 'missing' }
  | { type: 'failed' };

export interface SourceExplain {
  type: ComponentSource;
  id: string;
  name: string | null;
  found: boolean;
  primary: boolean;
  reading: ReadingKind;
  readingSince: number | null;
  shownAs: SignalLevel;
  measures: boolean;
  facts: SourceFacts;
}

export type AvailabilityHint = 'measured' | 'noSource' | 'healthCheck' | 'missing';

export interface Availability {
  source: SourceRef | null;
  sourceName: string | null;
  units: Map<string, DayUnits>;
  hourly: boolean;
  requests: boolean;
  target: number;
  hint: AvailabilityHint;
}

export interface Evaluation {
  settled: Settled;
  sources: SourceExplain[];
  availability: Availability;
  owners: string[];
}

interface Loaded {
  readings: Reading[];
  explain: SourceExplain;
  availability: Omit<Availability, 'hint'> | null;
  owner: string | null;
  healthMissing: boolean;
}

const store = globalThis as typeof globalThis & { __wizmoniStatusCauses?: Map<string, { cause: ResourceCause; since: number }> };
const causes: Map<string, { cause: ResourceCause; since: number }> = store.__wizmoniStatusCauses ?? new Map();
store.__wizmoniStatusCauses = causes;

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

async function hoursOf(seriesId: string, keys: string[], context: Context): Promise<HourPoint[]> {
  return hourlyWeights(seriesId, keys, { from: context.barsFrom, to: context.now }).catch(() => []);
}

async function minuteBuckets(resourceId: string, keys: string[], from: number, to: number): Promise<Map<number, Record<string, Bucket>>> {
  const out = new Map<number, Record<string, Bucket>>();
  if (!keys.length) return out;
  const read = await readWindow(resourceId, keys, { from, to, tier: 'raw', bucketSec: 60 }).catch(() => null);
  for (const key of keys) {
    for (const point of read?.series[key] ?? []) {
      if (!Number.isFinite(point.avg)) continue;
      const at = minuteFloor(point.at);
      const values = out.get(at) ?? {};
      values[key] = { avg: point.avg, min: point.min, max: point.max };
      out.set(at, values);
    }
  }
  return out;
}

function missing(ref: SourceRef, primary: boolean, grid: number[], failed = false): Loaded {
  return {
    readings: grid.map((at) => ({ at, kind: 'unknown' as const })),
    explain: { type: ref.type, id: ref.id, name: null, found: failed, primary, reading: 'unknown', readingSince: null, shownAs: 'operational', measures: false, facts: { type: failed ? 'failed' : 'missing' } },
    availability: null,
    owner: null,
    healthMissing: false,
  };
}

interface Context {
  projectId: string;
  now: number;
  grid: number[];
  barsFrom: number;
  checks: Map<string, Awaited<ReturnType<typeof loadChecks>>['checks'][number]>;
  runs: Map<string, { at: number; ok: boolean }[]>;
  slos: Map<string, Awaited<ReturnType<typeof loadSlos>>['slos'][number]>;
  samples: Map<string, SloPoint[]>;
  alerts: Map<string, string[]>;
  sloDays: Map<string, Map<string, DayUnits>>;
  resources: Map<string, Awaited<ReturnType<typeof loadResources>>[number]>;
  unreadable: Map<string, TimeSpan[]>;
}

async function unreadableSpans(projectId: string, resources: { id: string; kind: string }[], from: number, now: number): Promise<Map<string, TimeSpan[]>> {
  const out = new Map<string, TimeSpan[]>();
  const ruleOf = new Map(resources.flatMap((resource) => {
    const rule = UNREADABLE_RULES[resource.kind as ResourceKind]?.rule;
    return rule ? [[resource.id, rule] as const] : [];
  }));
  if (!ruleOf.size) return out;
  const rows = await prisma.finding.findMany({
    where: {
      projectId,
      resourceId: { in: [...ruleOf.keys()] },
      ruleKey: { in: unique([...ruleOf.values()]) },
      firstSeenAt: { lte: new Date(now) },
      OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(from) } }],
    },
    select: { resourceId: true, ruleKey: true, firstSeenAt: true, resolvedAt: true },
  });
  for (const row of rows) {
    if (!row.resourceId || ruleOf.get(row.resourceId) !== row.ruleKey) continue;
    out.set(row.resourceId, [...(out.get(row.resourceId) ?? []), { from: row.firstSeenAt.getTime(), to: row.resolvedAt?.getTime() ?? now }]);
  }
  return out;
}

async function loadChecks(projectId: string, ids: string[], gridStart: number) {
  if (!ids.length) return { checks: [], runs: [] };
  const [checks, runs] = await Promise.all([
    prisma.syntheticCheck.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, name: true, enabled: true, intervalSec: true, failAfter: true, failures: true, lastRunAt: true, lastOk: true, resourceId: true } }),
    prisma.checkRun.findMany({ where: { checkId: { in: ids }, at: { gte: new Date(gridStart - SLO_CONTEXT_MS) } }, select: { checkId: true, at: true, ok: true }, orderBy: { at: 'asc' } }),
  ]);
  return { checks, runs };
}

async function loadSlos(projectId: string, ids: string[], gridStart: number, gridEnd: number) {
  if (!ids.length) return { slos: [], samples: [], alerts: [] };
  const [slos, samples, alerts] = await Promise.all([
    prisma.slo.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, name: true, objective: true, windowDays: true, indicator: true, alerting: true, enabled: true, evaluatedUntil: true, resourceId: true } }),
    prisma.$queryRaw<{ sloId: string; at: Date; good: number; total: number }[]>(Prisma.sql`
      SELECT "sloId", at, good, total FROM "SloSample"
      WHERE "sloId" IN (${Prisma.join(ids)}) AND at >= ${new Date(gridStart - SLO_CONTEXT_MS)} AND at < ${new Date(gridEnd + MINUTE_MS)}
      ORDER BY at
    `),
    prisma.finding.findMany({ where: { projectId, source: 'slo', scopeKey: { in: ids.map((id) => `slo:${id}`) }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, select: { scopeKey: true, ruleKey: true } }),
  ]);
  return { slos, samples, alerts };
}

async function loadResources(projectId: string, ids: string[]) {
  if (!ids.length) return [];
  return prisma.resource.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, name: true, kind: true, enabled: true, intervalSec: true, config: true } });
}

async function evaluateCheck(ref: SourceRef, component: StatusComponent, primary: boolean, context: Context): Promise<Loaded> {
  const check = context.checks.get(ref.id);
  if (!check) return missing(ref, primary, context.grid);
  const failAfter = component.signals.failAfter ?? check.failAfter;
  const { readings, facts } = checkReadings({
    runs: context.runs.get(check.id) ?? [],
    grid: context.grid,
    check: { enabled: check.enabled, intervalSec: check.intervalSec, lastRunAt: check.lastRunAt?.getTime() ?? null, lastOk: check.lastOk, failures: check.failures },
    failAfter,
    now: context.now,
  });
  const units = hourlyUnits(seriesOf(await hoursOf(checkSeries(check.id), ['up'], context), 'up'), check.intervalSec);
  const reading = readings.at(-1)?.kind ?? 'unknown';
  return {
    readings,
    explain: {
      type: ref.type,
      id: ref.id,
      name: check.name,
      found: true,
      primary,
      reading,
      readingSince: runSince(readings),
      shownAs: shownLevel(reading, component.signals.show),
      measures: true,
      facts: { type: 'check', ...facts, ownFailAfter: check.failAfter },
    },
    availability: { source: ref, sourceName: check.name, units, hourly: true, requests: false, target: DEFAULT_TARGET },
    owner: check.resourceId,
    healthMissing: false,
  };
}

function evaluateSlo(ref: SourceRef, component: StatusComponent, primary: boolean, context: Context): Loaded {
  const slo = context.slos.get(ref.id);
  if (!slo) return missing(ref, primary, context.grid);
  const indicator = readIndicator(slo.indicator);
  const alerting = readAlerting(slo.alerting);
  const fastBurn = component.signals.fastBurn ?? alerting.fastBurn;
  const slowBurn = component.signals.slowBurn ?? alerting.slowBurn;
  const { readings, facts } = sloReadings({
    samples: context.samples.get(slo.id) ?? [],
    grid: context.grid,
    objective: slo.objective,
    meaning: sloMeaningOf(indicator, component.signals.meaning),
    fastBurn,
    slowBurn,
    downBelow: component.signals.downBelow,
    dataEnd: slo.enabled ? (slo.evaluatedUntil?.getTime() ?? null) : null,
  });
  const reading = readings.at(-1)?.kind ?? 'unknown';
  return {
    readings,
    explain: {
      type: ref.type,
      id: ref.id,
      name: slo.name,
      found: true,
      primary,
      reading,
      readingSince: runSince(readings),
      shownAs: shownLevel(reading, component.signals.show),
      measures: true,
      facts: { type: 'slo', ...facts, auto: component.signals.meaning === 'auto', enabled: slo.enabled, alerts: context.alerts.get(slo.id) ?? [], ownFastBurn: alerting.fastBurn, ownSlowBurn: alerting.slowBurn },
    },
    availability: { source: ref, sourceName: slo.name, units: context.sloDays.get(slo.id) ?? new Map(), hourly: false, requests: false, target: slo.objective / 100 },
    owner: slo.resourceId,
    healthMissing: false,
  };
}

async function evaluateResource(ref: SourceRef, component: StatusComponent, primary: boolean, context: Context): Promise<Loaded> {
  const resource = context.resources.get(ref.id);
  if (!resource) return missing(ref, primary, context.grid);
  const kind = resource.kind as ResourceKind;
  const live = await stateOf(resource.id);
  const status: LiveResourceStatus = resource.enabled ? live.status : 'UNKNOWN';
  const derived = live.derived;
  const found = resourceCause({ kind, enabled: resource.enabled, status, error: live.error, derived, config: resource.config });
  const limits = resourceLimits(kind, resource.config, derived);
  let overlaySince: number | null = null;
  if (isSignal(found.kind)) {
    const remembered = rememberSince(causes.get(resource.id), found.cause, context.now, live.lastSuccessAt);
    causes.set(resource.id, remembered);
    overlaySince = remembered.since;
  } else {
    causes.delete(resource.id);
  }
  const firstSeen = overlaySince !== null && !causeInFrames(found.cause) ? overlaySince : null;
  const unreadable = context.unreadable.get(resource.id) ?? [];
  const keys = resourceFrameKeys(kind);
  const minutes = await minuteBuckets(resource.id, keys, context.grid[0] ?? context.now, context.now);
  const readings = resourceReadings({
    grid: context.grid,
    kind,
    limits,
    minutes,
    live: { kind: found.kind, cause: found.cause, collectedAt: live.collectedAt, intervalSec: resource.intervalSec },
    overlaySince,
    unreadable,
  });
  const availabilityKeys = resourceAvailabilityKeys(kind, limits);
  const measured = availabilityKeys.length ? resourceUnits(kind, limits, await hoursOf(resource.id, availabilityKeys, context), resource.intervalSec, unreadable) : null;
  const reading = readings.at(-1)?.kind ?? 'unknown';
  const api = apiView(derived);
  const web = derived?.kind === 'webapp' ? derived.web : null;
  const checked = derived?.kind === 'zitadel' ? derived.latencyMs : null;
  const endpoint = derived?.kind === 'endpoint' ? derived : null;
  return {
    readings,
    explain: {
      type: ref.type,
      id: ref.id,
      name: resource.name,
      found: true,
      primary,
      reading,
      readingSince: runSince(readings),
      shownAs: shownLevel(reading, component.signals.show),
      measures: measured !== null,
      facts: {
        type: 'resource',
        kind,
        status,
        cause: found.cause,
        enabled: resource.enabled,
        collectedAt: live.collectedAt,
        error: live.error ? live.error.slice(0, 300) : null,
        slowMs: limits.slowMs,
        errorPct: limits.errorPct,
        latencyMs: endpoint?.latencyMs ?? checked ?? web?.pages.find((page) => page.path === '/')?.latencyMs ?? api?.health?.latencyMs ?? null,
        errorShare: api?.errorShare ?? null,
        requestsPerMinute: api?.traffic ? api.traffic.requestRate * 60 : null,
        health: limits.health,
        firstSeen,
        unreadableSince: spanAt(context.now, unreadable)?.from ?? null,
      },
    },
    availability: measured ? { source: ref, sourceName: resource.name, units: measured.units, hourly: true, requests: measured.basis === 'requests', target: DEFAULT_TARGET } : null,
    owner: resource.id,
    healthMissing: kind === 'api' && measured === null,
  };
}

export async function evaluateComponents(projectId: string, components: StatusComponent[], options: { now: number; uptimeDays: number }): Promise<Map<string, Evaluation>> {
  const { now } = options;
  const gridEnd = minuteFloor(now);
  const grid = minuteGrid(gridEnd - LOOKBACK_MS, gridEnd);
  const barsFrom = dayStart(now) - (options.uptimeDays - 1) * DAY_MS;
  const refs = components.flatMap((component) => componentSources(component));
  const idsOf = (type: ComponentSource) => unique(refs.filter((ref) => ref.type === type).map((ref) => ref.id));
  const [checkData, sloData, resourceRows] = await Promise.all([loadChecks(projectId, idsOf('check'), grid[0]), loadSlos(projectId, idsOf('slo'), grid[0], gridEnd), loadResources(projectId, idsOf('resource'))]);
  const unreadable = await unreadableSpans(projectId, resourceRows, barsFrom, now).catch(() => new Map<string, TimeSpan[]>());
  const runs = new Map<string, { at: number; ok: boolean }[]>();
  for (const run of checkData.runs) runs.set(run.checkId, [...(runs.get(run.checkId) ?? []), { at: run.at.getTime(), ok: run.ok }]);
  const samples = new Map<string, SloPoint[]>();
  for (const sample of sloData.samples) samples.set(sample.sloId, [...(samples.get(sample.sloId) ?? []), { at: sample.at.getTime(), good: Number(sample.good), total: Number(sample.total) }]);
  const alerts = new Map<string, string[]>();
  for (const finding of sloData.alerts) {
    const id = (finding.scopeKey ?? '').slice(4);
    alerts.set(id, unique([...(alerts.get(id) ?? []), finding.ruleKey]));
  }
  const sloDays = await sloDayUnits(
    sloData.slos.map((slo) => ({ id: slo.id, windowDays: slo.windowDays, evaluatedUntil: slo.evaluatedUntil?.getTime() ?? null })),
    { from: barsFrom, to: now },
    now,
  ).catch(() => new Map<string, Map<string, DayUnits>>());
  const context: Context = {
    projectId,
    now,
    grid,
    barsFrom,
    checks: new Map(checkData.checks.map((check) => [check.id, check])),
    runs,
    slos: new Map(sloData.slos.map((slo) => [slo.id, slo])),
    samples,
    alerts,
    sloDays,
    resources: new Map(resourceRows.map((resource) => [resource.id, resource])),
    unreadable,
  };
  const out = new Map<string, Evaluation>();
  for (const component of components) {
    const loaded = await Promise.all(
      componentSources(component).map((ref, index) => {
        const primary = index === 0;
        const run = ref.type === 'check' ? evaluateCheck(ref, component, primary, context) : ref.type === 'slo' ? Promise.resolve().then(() => evaluateSlo(ref, component, primary, context)) : evaluateResource(ref, component, primary, context);
        return run.catch((error: unknown) => {
          console.error('[wizmoni] status page source could not be evaluated', error instanceof Error ? error.message : error);
          return missing(ref, primary, grid, true);
        });
      }),
    );
    const show = component.signals.show;
    const settled = settle(combineReadings(loaded.map((item) => item.readings), show), { show, graceMs: component.signals.graceMin * MINUTE_MS, recoveryMs: component.signals.recoveryMin * MINUTE_MS });
    const measured = loaded.find((item) => item.availability !== null)?.availability ?? null;
    const hint: AvailabilityHint = measured ? 'measured' : loaded.some((item) => item.healthMissing) ? 'healthCheck' : loaded.every((item) => !item.explain.found) ? 'missing' : 'noSource';
    out.set(component.id, {
      settled,
      sources: loaded.map((item) => item.explain),
      availability: measured ? { ...measured, hint } : { source: null, sourceName: null, units: new Map(), hourly: false, requests: false, target: DEFAULT_TARGET, hint },
      owners: unique(loaded.map((item) => item.owner).filter((owner): owner is string => owner !== null)),
    });
  }
  return out;
}
