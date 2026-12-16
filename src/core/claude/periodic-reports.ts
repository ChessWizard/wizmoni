import type { EntryProfile } from '@/core/planning/volume';
import { dateAfterWeeks, volumeAtFactor, weeksToVolume } from '@/core/planning/volume';
import type { SystemModel } from '@/core/system/model';
import { entryCandidates, flowBalance, flowNotes, pathsFrom, simulate, singlePoints } from '@/core/system/model';
import { dayOf, roughly } from './periodic';

export interface Digest {
  report: Record<string, unknown>;
  signature: unknown;
  rows: number;
}

type Scope = (resourceId: string) => boolean;

const WEEK_MS = 7 * 86_400_000;

function r(value: number | null | undefined): number | null {
  return roughly(value, 3);
}

function iso(at: number): string {
  return new Date(at).toISOString();
}

function weekOf(at: number | null | undefined): number | null {
  return at === null || at === undefined || !Number.isFinite(at) ? null : Math.floor(at / WEEK_MS);
}

export function systemDigest(model: SystemModel, inScope: Scope): Digest {
  const flows = flowBalance(model).filter((row) => inScope(row.hubId) || row.producers.some((item) => inScope(item.nodeId)) || row.consumers.some((item) => inScope(item.nodeId)));
  const spof = singlePoints(model).filter((item) => inScope(item.nodeId));
  const entries = entryCandidates(model)
    .filter((node) => inScope(node.id))
    .slice(0, 5);
  const paths = entries.map((entry) => ({ entry, routes: pathsFrom(model, entry.id).slice(0, 6) }));
  const report = {
    measuredAt: iso(model.at),
    targetUtilization: model.targetUtilization,
    flows: flows.map((row) => ({
      ref: `flow:${row.hub}/${row.channel}`,
      hub: row.hub,
      channel: row.channel,
      dlq: row.isDlq,
      inPerSec: r(row.inRate),
      maxInPerSec: r(row.maxInRate),
      verdict: row.verdict,
      producers: row.producers.map((item) => ({ name: item.name, perSec: r(item.rate) })),
      consumers: row.consumers.map((item) => ({
        name: item.name,
        consumer: item.label,
        arrivalPerSec: r(item.arrival),
        processedPerSec: r(item.processed),
        capacityNowPerSec: r(item.capacityNow),
        capacityAtMaxScalePerSec: r(item.capacityMax),
        rateSource: item.rateSource,
        backlog: item.backlog,
        backlogGrowthPerSec: r(item.backlogGrowth),
        drainEtaSec: r(item.drainEtaSec),
        headroom: r(item.headroom),
        verdict: item.verdict,
      })),
      storage: row.storage ? { bytes: row.storage.bytes, limitBytes: row.storage.limit, fillEtaSec: r(row.storage.fillEtaSec) } : null,
    })),
    notes: flowNotes(flows).map((note) => ({ severity: note.severity, key: note.key, ...note.params })),
    paths: paths.map(({ entry, routes }) => ({
      ref: `path:${entry.name}`,
      entry: entry.name,
      routes: routes.map((path) => ({
        route: path.hops.map((hop) => (hop.channel ? `${hop.name} [${hop.channel}]` : hop.name)).join(' → '),
        bottleneckHeadroom: r(path.bottleneck),
        latencyMs: r(path.latencyMs),
        complete: path.complete,
      })),
    })),
    singlePoints: spof.map((item) => ({ ref: `spof:${item.name}`, name: item.name, kind: item.kind, redundancy: item.redundancy.level, dependents: item.dependents, severity: item.severity })),
  };
  const signature = {
    flows: flows.map((row) => [row.hub, row.channel, row.verdict, row.consumers.map((item) => [item.name, item.verdict, roughly(item.headroom, 1)])]),
    paths: paths.map(({ entry, routes }) => [entry.name, routes.map((path) => roughly(path.bottleneck, 1))]),
    spof: spof.map((item) => [item.name, item.severity, item.dependents]),
  };
  return { report, signature, rows: flows.length + spof.length + paths.length };
}

export interface ForecastDigestCrossing {
  expectedAt: number | null;
  earliestAt: number | null;
  already: boolean;
}

export interface ForecastDigestRow {
  id: string;
  resourceId: string;
  resourceName: string;
  kind: string;
  key: string;
  unit: string;
  current: number | null;
  limit: number | null;
  limitSource: string | null;
  target: number | null;
  seasonality: string;
  confidence: string;
  error: number | null;
  spanDays: number;
  growthPerWeek: number;
  growthPct: number | null;
  toTarget: ForecastDigestCrossing | null;
  toLimit: ForecastDigestCrossing | null;
  status: string;
}

export interface ForecastDigestInput {
  at: number;
  targetUtilization: number;
  settings: { warnDays: number; critDays: number };
  rows: ForecastDigestRow[];
  short: { resourceId: string; name: string; key: string; days: number }[];
}

export function forecastDigest(input: ForecastDigestInput, inScope: Scope): Digest {
  const rows = input.rows.filter((row) => inScope(row.resourceId));
  const report = {
    computedAt: iso(input.at),
    targetUtilization: input.targetUtilization,
    warnDays: input.settings.warnDays,
    critDays: input.settings.critDays,
    rows: rows.map((row) => ({
      ref: row.id,
      resource: row.resourceName,
      kind: row.kind,
      metric: row.key,
      unit: row.unit,
      current: r(row.current),
      limit: r(row.limit),
      limitSource: row.limitSource,
      target: r(row.target),
      growthPerWeek: r(row.growthPerWeek),
      growthPctPerWeek: row.growthPct === null ? null : roughly(row.growthPct * 100, 3),
      seasonality: row.seasonality,
      confidence: row.confidence,
      backtestError: roughly(row.error, 2),
      historyDays: row.spanDays,
      targetAt: dayOf(row.toTarget?.expectedAt),
      limitAt: dayOf(row.toLimit?.expectedAt),
      earliestLimitAt: dayOf(row.toLimit?.earliestAt),
      alreadyOverLimit: row.toLimit?.already ?? false,
      status: row.status,
    })),
    tooShort: input.short.filter((item) => inScope(item.resourceId)).map((item) => ({ resource: item.name, metric: item.key, historyDays: item.days })),
  };
  const signature = rows.map((row) => [row.id, row.status, row.confidence, weekOf(row.toTarget?.expectedAt), weekOf(row.toLimit?.expectedAt), row.toLimit?.already ?? false]);
  return { report, signature, rows: rows.length };
}

export const WHATIF_STEPS = [1.5, 2, 3, 5] as const;

export function whatifDigest(model: SystemModel, profiles: Record<string, EntryProfile>, now: number, inScope: Scope): Digest {
  const steps = WHATIF_STEPS.map((factor) => {
    const simulation = simulate(model, { factor, entryId: null, targetUtilization: model.targetUtilization });
    const rows = simulation.projections.filter((item) => inScope(item.nodeId));
    return {
      ref: `step:x${factor}`,
      factor,
      firstLimit: simulation.firstLimit ? { resource: simulation.firstLimit.node, dimension: simulation.firstLimit.labelKey, params: simulation.firstLimit.params, breaksAtFactor: simulation.firstLimit.atFactor } : null,
      mustRaise: rows
        .filter((item) => item.outcome === 'raise' || item.outcome === 'blocked')
        .map((item) => ({
          resource: item.node,
          kind: item.kind,
          dimension: item.key,
          unit: item.unit,
          now: r(item.current),
          projected: r(item.projected),
          limit: r(item.limit),
          requiredAtTarget: r(item.required),
          instancesNow: item.unitsNow,
          instancesRequired: item.unitsRequired,
          instancesMax: item.unitsMax,
          howToRaise: item.raise,
          outcome: item.outcome,
        })),
      tight: rows.filter((item) => item.outcome === 'tight' || item.outcome === 'check').map((item) => `${item.node}: ${item.key}`),
      notMeasured: simulation.missing.filter((item) => inScope(item.nodeId)).map((item) => `${item.node}: ${item.key}`),
    };
  });
  const entries = entryCandidates(model)
    .filter((node) => inScope(node.id))
    .map((node) => {
      const profile = profiles[node.id] ?? null;
      const rate = node.throughput.rate;
      return {
        ref: `entry:${node.name}`,
        name: node.name,
        kind: node.kind,
        perSecNow: r(rate),
        dailyVolume: r(profile?.dailyVolume),
        peakFactor: r(profile?.peakFactor),
        growthPerWeek: r(profile?.growthPerWeek),
        growthPctPerWeek: profile?.growthPct === null || profile?.growthPct === undefined ? null : roughly(profile.growthPct * 100, 3),
        measuredDays: profile?.days ?? 0,
        reaches: WHATIF_STEPS.map((factor) => {
          if (!profile) return { factor, at: null };
          const target = volumeAtFactor(rate, factor, profile.peakFactor ?? 1);
          return { factor, at: dayOf(dateAfterWeeks(now, weeksToVolume(profile, target))) };
        }),
      };
    });
  const report = { measuredAt: iso(model.at), targetUtilization: model.targetUtilization, steps, entries };
  const signature = {
    steps: steps.map((step) => [step.factor, step.firstLimit?.resource ?? null, roughly(step.firstLimit?.breaksAtFactor, 1), step.mustRaise.map((item) => `${item.resource}:${item.dimension}:${item.instancesRequired ?? roughly(item.requiredAtTarget, 1)}`)]),
    entries: entries.map((entry) => [entry.name, roughly(entry.growthPctPerWeek, 1)]),
  };
  return { report, signature, rows: steps.reduce((sum, step) => sum + step.mustRaise.length + step.tight.length, 0) + entries.length };
}
