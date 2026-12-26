import { z } from 'zod';
import type { ResourceKind } from '@/core/resources/kinds';
import type { Impacted, Redundancy, SystemModel } from '@/core/system/model';
import { blastRadius, singlePoints } from '@/core/system/model';
import type { Verdict } from './chaos';

export const FAILURE_BEHAVIOURS = ['unknown', 'fails', 'degrades', 'queues', 'unaffected'] as const;
export type FailureBehaviour = (typeof FAILURE_BEHAVIOURS)[number];

export const resilienceSchema = z.object({
  behaviour: z.enum(FAILURE_BEHAVIOURS).default('unknown'),
  note: z.string().trim().max(500).default(''),
});
export type Resilience = z.infer<typeof resilienceSchema>;

export function readResilience(value: unknown): Resilience {
  const parsed = resilienceSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : { behaviour: 'unknown', note: '' };
}

export interface DependencyImpact extends Impacted {
  relationId: string | null;
  behaviour: FailureBehaviour | null;
  note: string;
}

export interface LastRun {
  id: string;
  at: number;
  verdict: Verdict | null;
}

export interface DependencyRow {
  nodeId: string;
  name: string;
  kind: ResourceKind;
  platform: string | null;
  variant: string | null;
  redundancy: Redundancy;
  spof: 'INFO' | 'WARN' | 'CRIT' | null;
  impacted: DependencyImpact[];
  direct: number;
  declared: number;
  hard: number;
  lastRun: LastRun | null;
  risk: number;
}

export interface Coverage {
  relations: number;
  declared: number;
  targets: number;
  verified: number;
  spofs: number;
  hard: number;
}

const HARD: FailureBehaviour[] = ['unknown', 'fails'];

export function dependencyRows(model: SystemModel, resilience: Map<string, Resilience>, lastRuns: Map<string, LastRun>): DependencyRow[] {
  const spofs = new Map(singlePoints(model).map((point) => [point.nodeId, point.severity]));
  const rows: DependencyRow[] = [];
  for (const node of model.nodes.filter((item) => item.enabled)) {
    const impacted = blastRadius(model, node.id).map((item): DependencyImpact => {
      const edge = item.depth === 1 ? model.edges.find((candidate) => candidate.from === item.nodeId && candidate.to === node.id) : undefined;
      const declared = edge ? (resilience.get(edge.id) ?? { behaviour: 'unknown' as const, note: '' }) : null;
      return { ...item, relationId: edge?.id ?? null, behaviour: declared?.behaviour ?? null, note: declared?.note ?? '' };
    });
    const direct = impacted.filter((item) => item.relationId !== null);
    const declared = direct.filter((item) => item.behaviour !== 'unknown').length;
    const hard = direct.filter((item) => item.behaviour !== null && HARD.includes(item.behaviour)).length;
    const spof = spofs.get(node.id) ?? null;
    const risk = hard * 2 + (impacted.length - hard) + (spof === 'CRIT' ? 3 : spof === 'WARN' ? 2 : 0);
    rows.push({ nodeId: node.id, name: node.name, kind: node.kind, platform: node.platform, variant: node.variant ?? null, redundancy: node.redundancy, spof, impacted, direct: direct.length, declared, hard, lastRun: lastRuns.get(node.id) ?? null, risk });
  }
  return rows.sort((a, b) => b.risk - a.risk || b.impacted.length - a.impacted.length || a.name.localeCompare(b.name));
}

export function coverageOf(rows: DependencyRow[]): Coverage {
  const targets = rows.filter((row) => row.impacted.length > 0);
  return {
    relations: rows.reduce((total, row) => total + row.direct, 0),
    declared: rows.reduce((total, row) => total + row.declared, 0),
    targets: targets.length,
    verified: targets.filter((row) => row.lastRun?.verdict === 'passed').length,
    spofs: rows.filter((row) => row.spof === 'WARN' || row.spof === 'CRIT').length,
    hard: rows.reduce((total, row) => total + row.hard, 0),
  };
}
