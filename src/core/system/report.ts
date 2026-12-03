import type { SystemModel } from './model';
import { blastRadius, flowBalance, flowNotes, nodeMap, pathsFrom, simulate, singlePoints } from './model';

/**
 * What Claude reads after the context when it interprets a system analysis: the computed
 * result in names and rounded numbers, never ids, and only for the question asked.
 */
export const SYSTEM_QUESTIONS = ['flow', 'path', 'blast', 'spof', 'scenario'] as const;
export type SystemQuestion = (typeof SYSTEM_QUESTIONS)[number];

export interface SystemAsk {
  type: SystemQuestion;
  entryId?: string | null;
  nodeId?: string | null;
  factor?: number;
  targetUtilization?: number;
}

function r(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return value === Number.POSITIVE_INFINITY ? null : (value ?? null);
  return Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 1000) / 1000;
}

export function systemReport(model: SystemModel, ask: SystemAsk): Record<string, unknown> {
  const nodes = nodeMap(model);
  const name = (id: string | null | undefined) => (id ? nodes.get(id)?.name ?? id : null);
  const base = { question: ask.type, targetUtilization: model.targetUtilization, measuredAt: new Date(model.at).toISOString() };
  if (ask.type === 'flow') {
    const rows = flowBalance(model);
    return {
      ...base,
      flows: rows.map((row) => ({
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
      notes: flowNotes(rows).map((note) => ({ severity: note.severity, key: note.key, ...note.params })),
    };
  }
  if (ask.type === 'path' && ask.entryId) {
    return {
      ...base,
      entry: name(ask.entryId),
      paths: pathsFrom(model, ask.entryId).map((path) => ({
        route: path.hops.map((hop) => (hop.channel ? `${hop.name} [${hop.channel}]` : hop.name)).join(' → '),
        bottleneckHeadroom: r(path.bottleneck),
        latencyMs: r(path.latencyMs),
        complete: path.complete,
        hops: path.hops.map((hop) => ({ name: hop.name, kind: hop.kind, via: hop.via, channel: hop.channel, perSec: r(hop.rate), capacityAtMaxScalePerSec: r(hop.capacityMax), headroom: r(hop.headroom), latencyMs: r(hop.latencyMs), waitSec: r(hop.waitSec) })),
      })),
    };
  }
  if (ask.type === 'blast' && ask.nodeId) {
    return { ...base, failing: name(ask.nodeId), impacted: blastRadius(model, ask.nodeId).map((item) => ({ name: item.name, kind: item.kind, impact: item.impact, depth: item.depth, via: item.via.join(' → '), perSec: r(item.rate) })) };
  }
  if (ask.type === 'spof') {
    return { ...base, singlePoints: singlePoints(model).map((item) => ({ name: item.name, kind: item.kind, redundancy: item.redundancy.level, note: item.redundancy.noteKey, dependents: item.dependents, severity: item.severity })) };
  }
  const simulation = simulate(model, { factor: ask.factor ?? 2, entryId: ask.entryId ?? null, targetUtilization: ask.targetUtilization });
  return {
    ...base,
    scenario: { factor: simulation.scenario.factor, targetUtilization: simulation.scenario.targetUtilization, scope: ask.entryId ? `traffic from ${name(ask.entryId)} and everything it feeds` : 'the whole system' },
    firstLimit: simulation.firstLimit ? { resource: simulation.firstLimit.node, dimension: simulation.firstLimit.labelKey, params: simulation.firstLimit.params, breaksAtFactor: simulation.firstLimit.atFactor } : null,
    projections: simulation.projections.map((item) => ({
      resource: item.node,
      kind: item.kind,
      dimension: item.key,
      unit: item.unit,
      scaled: item.scaled,
      now: r(item.current),
      projected: r(item.projected),
      limit: r(item.limit),
      requiredAtTarget: r(item.required),
      instancesNow: item.unitsNow,
      instancesRequired: item.unitsRequired,
      instancesMax: item.unitsMax,
      rateSource: item.rateSource,
      howToRaise: item.raise,
      outcome: item.outcome,
      assumption: item.assumptionKey,
    })),
    notMeasured: simulation.missing.map((item) => `${item.node}: ${item.key}`),
  };
}
