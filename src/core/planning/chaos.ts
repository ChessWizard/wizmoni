import { z } from 'zod';
import type { ResourceKind } from '@/core/resources/kinds';
import type { Sample } from './forecast';

export const FAULT_TYPES = ['manual', 'scale'] as const;
export type FaultType = (typeof FAULT_TYPES)[number];
export const CONDITION_OPS = ['lte', 'gte'] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];
export const RUN_STATUSES = ['running', 'recovering', 'completed'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const VERDICTS = ['passed', 'failed', 'aborted', 'inconclusive'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const END_REASONS = ['elapsed', 'stopped', 'guardrail', 'target-removed', 'inject-failed'] as const;
export type EndReason = (typeof END_REASONS)[number];

export const BASELINE_MIN = 15;
export const MAX_ROLLBACK_ATTEMPTS = 10;

export class ChaosError extends Error {}

export const faultSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual'), steps: z.string().trim().min(1, 'chaos.error.steps').max(2000), undo: z.string().trim().max(2000).default('') }),
  z.object({ type: z.literal('scale'), instances: z.number().int().min(0).max(1000) }),
]);
export type Fault = z.infer<typeof faultSchema>;

export const conditionSchema = z.object({
  resourceId: z.string().trim().min(1, 'chaos.error.condition'),
  key: z
    .string()
    .trim()
    .min(1, 'chaos.error.condition')
    .max(160)
    .regex(/^[A-Za-z][A-Za-z0-9_.:-]*$/, 'chaos.error.condition'),
  op: z.enum(CONDITION_OPS),
  value: z.number().finite(),
});
export type Condition = z.infer<typeof conditionSchema>;

export const chaosInputSchema = z.object({
  name: z.string().trim().min(1, 'chaos.error.name').max(120),
  targetId: z.string().trim().min(1, 'chaos.error.target'),
  hypothesis: z.string().trim().max(2000).default(''),
  fault: faultSchema,
  durationMin: z.number().int().min(1, 'chaos.error.duration').max(60, 'chaos.error.duration'),
  recoveryMin: z.number().int().min(1).max(120).default(15),
  expectations: z.array(conditionSchema).max(20).default([]),
  guardrails: z.array(conditionSchema).max(20).default([]),
  quietAlerts: z.boolean().default(true),
});
export type ChaosInput = z.infer<typeof chaosInputSchema>;

export const WATCH_KEYS: Record<ResourceKind, string[]> = {
  api: ['api.error_pct', 'api.latency_mean', 'api.request_rate'],
  worker: ['worker.backlog', 'worker.ack_rate'],
  nats: ['total.backlog', 'total.pub_rate'],
  cluster: ['cluster.up', 'cluster.load_in'],
  redis: ['redis.up', 'redis.latency_ms', 'redis.ops_rate'],
  postgres: ['pg.up', 'pg.latency_ms', 'pg.tps'],
  clickhouse: ['ch.up', 'ch.latency_ms', 'ch.insert_rate'],
  webapp: ['web.up', 'web.latency_ms', 'api.error_pct'],
  proxy: ['px.up', 'px.error_pct', 'px.request_rate'],
  zitadel: ['zt.up', 'zt.latency_ms', 'zt.error_pct'],
  stack: ['stack.ok', 'stack.down'],
  endpoint: ['endpoint.up', 'endpoint.latency_ms'],
  machine: ['machine.up', 'machine.cpu_pct', 'machine.mem_pct'],
};

export interface RunPlan {
  experimentName: string;
  hypothesis?: string;
  targetName: string;
  targetKind: ResourceKind;
  fault: Fault;
  durationMin: number;
  recoveryMin: number;
  expectations: Condition[];
  guardrails: Condition[];
  quietAlerts: boolean;
  affected: string[];
  watch: { resourceId: string; name: string; key: string }[];
}

export interface Rollback {
  needed: boolean;
  previous: number | null;
  field: string | null;
  attempts: number;
  doneAt: number | null;
  error: string | null;
  lastAttemptAt: number | null;
}

export function conditionHolds(condition: Pick<Condition, 'op' | 'value'>, value: number): boolean {
  return condition.op === 'lte' ? value <= condition.value : value >= condition.value;
}

export function seriesKey(resourceId: string, key: string): string {
  return `${resourceId}|${key}`;
}

export function breachedGuardrail(guardrails: Condition[], latest: Map<string, number>): { condition: Condition; value: number } | null {
  for (const condition of guardrails) {
    const value = latest.get(seriesKey(condition.resourceId, condition.key));
    if (value !== undefined && Number.isFinite(value) && !conditionHolds(condition, value)) return { condition, value };
  }
  return null;
}

export function watchList(targetId: string, affected: { id: string; name: string; kind: ResourceKind }[], conditions: Condition[], names: Map<string, string>): RunPlan['watch'] {
  const out = new Map<string, RunPlan['watch'][number]>();
  for (const resource of affected) {
    for (const key of WATCH_KEYS[resource.kind] ?? []) out.set(seriesKey(resource.id, key), { resourceId: resource.id, name: resource.name, key });
  }
  for (const condition of conditions) out.set(seriesKey(condition.resourceId, condition.key), { resourceId: condition.resourceId, name: names.get(condition.resourceId) ?? condition.resourceId, key: condition.key });
  const ordered = [...out.values()];
  ordered.sort((a, b) => (a.resourceId === targetId ? -1 : 0) - (b.resourceId === targetId ? -1 : 0) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return ordered.slice(0, 60);
}

export interface Phases {
  baselineFrom: number;
  faultAt: number;
  endedAt: number;
  until: number;
}

export interface Observation {
  resourceId: string;
  name: string;
  key: string;
  baseline: number | null;
  baselineSpread: number | null;
  faultMean: number | null;
  faultMax: number | null;
  faultMin: number | null;
  change: number | null;
  affected: boolean;
  recoveredAt: number | null;
  recoverySec: number | null;
  points: number;
}

function stats(values: number[]): { mean: number; sd: number } | null {
  if (!values.length) return null;
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  const sd = Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length);
  return { mean, sd };
}

export function tolerance(baseline: { mean: number; sd: number }, scale: number): number {
  return Math.max(3 * baseline.sd, 0.1 * Math.abs(baseline.mean), 0.02 * scale, 1e-9);
}

export function observe(item: { resourceId: string; name: string; key: string }, points: Sample[], phases: Phases, final = false): Observation {
  const sorted = points.filter((point) => Number.isFinite(point.value)).sort((a, b) => a.at - b.at);
  const base = stats(sorted.filter((point) => point.at >= phases.baselineFrom && point.at < phases.faultAt).map((point) => point.value));
  const faultValues = sorted.filter((point) => point.at >= phases.faultAt && point.at < phases.endedAt).map((point) => point.value);
  const after = sorted.filter((point) => point.at >= phases.endedAt && point.at <= phases.until);
  const scale = Math.max(1e-9, ...sorted.map((point) => Math.abs(point.value)));
  const fault = stats(faultValues);
  const band = base ? tolerance(base, scale) : null;
  const faultMax = faultValues.length ? Math.max(...faultValues) : null;
  const faultMin = faultValues.length ? Math.min(...faultValues) : null;
  const affected = Boolean(base && band !== null && faultValues.length && ((faultMax as number) - base.mean > band || base.mean - (faultMin as number) > band));
  let recoveredAt: number | null = null;
  if (base && band !== null) {
    if (!affected) recoveredAt = phases.endedAt;
    else {
      const inside = (point: Sample) => Math.abs(point.value - base.mean) <= band;
      for (let index = 0; index < after.length; index++) {
        if (!inside(after[index])) continue;
        const next = after[index + 1];
        if (next ? inside(next) : final) {
          recoveredAt = after[index].at;
          break;
        }
      }
    }
  }
  return {
    resourceId: item.resourceId,
    name: item.name,
    key: item.key,
    baseline: base?.mean ?? null,
    baselineSpread: base?.sd ?? null,
    faultMean: fault?.mean ?? null,
    faultMax,
    faultMin,
    change: base && fault && Math.abs(base.mean) > 1e-9 ? (fault.mean - base.mean) / Math.abs(base.mean) : null,
    affected,
    recoveredAt,
    recoverySec: recoveredAt === null ? null : Math.max(0, Math.round((recoveredAt - phases.endedAt) / 1000)),
    points: sorted.length,
  };
}

export interface ExpectationResult {
  condition: Condition;
  held: boolean | null;
  worst: number | null;
}

export function judgeExpectation(condition: Condition, faultPoints: Sample[]): ExpectationResult {
  const values = faultPoints.map((point) => point.value).filter((value) => Number.isFinite(value));
  if (!values.length) return { condition, held: null, worst: null };
  const worst = condition.op === 'lte' ? Math.max(...values) : Math.min(...values);
  return { condition, held: conditionHolds(condition, worst), worst };
}

export interface RunResult {
  observations: Observation[];
  expectations: ExpectationResult[];
  recoveredAt: number | null;
  recoverySec: number | null;
  verdict: Verdict;
  reasons: string[];
}

export function recoveryOf(observations: Observation[], endedAt: number): { recoveredAt: number | null; complete: boolean } {
  const affected = observations.filter((item) => item.affected);
  if (!affected.length) return { recoveredAt: observations.some((item) => item.baseline !== null) ? endedAt : null, complete: observations.some((item) => item.baseline !== null) };
  if (affected.some((item) => item.recoveredAt === null)) return { recoveredAt: null, complete: false };
  return { recoveredAt: Math.max(...affected.map((item) => item.recoveredAt as number)), complete: true };
}

export function verdictOf(input: { endReason: EndReason; expectations: ExpectationResult[]; recovered: boolean; recoveryTracked: boolean }): { verdict: Verdict; reasons: string[] } {
  if (input.endReason !== 'elapsed') return { verdict: 'aborted', reasons: [`chaos.reason.${input.endReason}`] };
  const reasons: string[] = [];
  if (input.expectations.some((item) => item.held === false)) reasons.push('chaos.reason.expectation');
  if (input.recoveryTracked && !input.recovered) reasons.push('chaos.reason.recovery');
  if (reasons.length) return { verdict: 'failed', reasons };
  if (input.expectations.some((item) => item.held === null) || !input.recoveryTracked) return { verdict: 'inconclusive', reasons: ['chaos.reason.noData'] };
  return { verdict: 'passed', reasons: [] };
}

export function readCondition(value: unknown): Condition[] {
  const parsed = z.array(conditionSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function readFault(value: unknown): Fault | null {
  const parsed = faultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function readRollback(value: unknown): Rollback {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    needed: raw.needed === true,
    previous: typeof raw.previous === 'number' ? raw.previous : null,
    field: typeof raw.field === 'string' ? raw.field : null,
    attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
    doneAt: typeof raw.doneAt === 'number' ? raw.doneAt : null,
    error: typeof raw.error === 'string' ? raw.error : null,
    lastAttemptAt: typeof raw.lastAttemptAt === 'number' ? raw.lastAttemptAt : null,
  };
}

export function retryDue(rollback: Rollback, now: number): boolean {
  if (!rollback.needed || rollback.doneAt !== null) return false;
  if (rollback.lastAttemptAt === null) return true;
  return now - rollback.lastAttemptAt >= Math.min(15_000 * 2 ** Math.max(0, rollback.attempts - 1), 600_000);
}

export function holdUntil(run: { status: RunStatus; endsAt: number; endedAt: number | null }, recoveryMin: number): number {
  return (run.endedAt ?? run.endsAt) + recoveryMin * 60_000;
}
