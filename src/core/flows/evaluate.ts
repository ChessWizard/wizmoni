import type { HistoryFrame } from '../rules/types';
import type { MetricCondition, Operator } from './types';

export function compare(left: number, op: Operator, right: number): boolean {
  switch (op) {
    case '>':
      return left > right;
    case '>=':
      return left >= right;
    case '<':
      return left < right;
    case '<=':
      return left <= right;
    case '==':
      return left === right;
    case '!=':
      return left !== right;
  }
}

export interface ConditionResult {
  holds: boolean;
  value: number | null;
  /** The frames the condition was checked against. */
  frames: number;
}

/**
 * True when every frame inside the last `forSec` seconds satisfies the comparison. With
 * `forSec` 0 only the latest frame counts. No frame in the window means "not known",
 * which never acts.
 */
export function evaluateCondition(condition: MetricCondition, frames: HistoryFrame[], now: number): ConditionResult {
  const withValue = frames.filter((frame) => typeof frame.values[condition.metric] === 'number');
  if (!withValue.length) return { holds: false, value: null, frames: 0 };
  const latest = withValue[withValue.length - 1];
  const value = latest.values[condition.metric];
  if (condition.forSec <= 0) {
    return { holds: compare(value, condition.op, condition.value), value, frames: 1 };
  }
  const window = withValue.filter((frame) => now - frame.at <= condition.forSec * 1000);
  const spansWindow = withValue.length > window.length || window.length >= 2;
  if (!window.length || !spansWindow) return { holds: false, value, frames: window.length };
  const holds = window.every((frame) => compare(frame.values[condition.metric], condition.op, condition.value));
  return { holds, value, frames: window.length };
}

export function intervalDue(lastRunAt: number | null, everySec: number, now: number): boolean {
  return lastRunAt === null || now - lastRunAt >= everySec * 1000;
}

export function cooldownActive(lastActedAt: number | null, cooldownSec: number, now: number): boolean {
  return lastActedAt !== null && now - lastActedAt < cooldownSec * 1000;
}

export interface AutoscaleInput {
  current: number | null;
  arrivalRate: number | null;
  perInstanceRate: number | null;
  backlog: number;
  backlogGrowth: number | null;
  /** How long the backlog has been empty, in seconds. */
  quietForSec: number;
  min: number;
  max: number;
  maxStep: number;
  targetUtilization: number;
  drainSec: number;
  scaleDownAfterSec: number;
}

export interface AutoscaleDecision {
  desired: number | null;
  direction: 'up' | 'down' | 'hold';
  reasonKey: string;
  params: Record<string, number>;
}

/**
 * The instance count a queue needs: enough to keep up with arrivals at the target
 * utilisation, plus enough to clear the backlog within `drainSec`. It moves at most
 * `maxStep` at a time and only scales down after the queue has been empty for a while,
 * so a lull between bursts does not shed instances it is about to need again.
 */
export function autoscaleDecision(input: AutoscaleInput): AutoscaleDecision {
  const { current } = input;
  if (current === null) return { desired: null, direction: 'hold', reasonKey: 'flow.reason.noInstances', params: {} };

  const clamp = (value: number) => Math.min(Math.max(value, input.min), input.max);
  const step = (target: number) => {
    const delta = target - current;
    const bounded = Math.max(-input.maxStep, Math.min(input.maxStep, delta));
    return clamp(current + bounded);
  };

  if (input.perInstanceRate === null || input.perInstanceRate <= 0) {
    if (input.backlog > 0 && (input.backlogGrowth ?? 0) > 0 && current < input.max) {
      const desired = step(current + input.maxStep);
      return {
        desired,
        direction: desired > current ? 'up' : 'hold',
        reasonKey: 'flow.reason.growingNoRate',
        params: { current, desired, backlog: input.backlog },
      };
    }
    return { desired: current, direction: 'hold', reasonKey: 'flow.reason.noRate', params: { current } };
  }

  const arrival = input.arrivalRate ?? 0;
  const drain = input.backlog > 0 ? input.backlog / input.drainSec : 0;
  const needed = Math.ceil((arrival + drain) / (input.perInstanceRate * input.targetUtilization));
  const required = clamp(Math.max(needed, input.min));

  if (required > current) {
    const desired = step(required);
    return {
      desired,
      direction: desired > current ? 'up' : 'hold',
      reasonKey: 'flow.reason.scaleUp',
      params: { current, desired, required, arrival: Math.round(arrival * 100) / 100, backlog: input.backlog },
    };
  }

  if (required < current) {
    if (input.backlog > 0 || input.quietForSec < input.scaleDownAfterSec) {
      return {
        desired: current,
        direction: 'hold',
        reasonKey: 'flow.reason.waitDown',
        params: { current, required, quietForSec: Math.round(input.quietForSec) },
      };
    }
    const desired = step(required);
    return {
      desired,
      direction: desired < current ? 'down' : 'hold',
      reasonKey: 'flow.reason.scaleDown',
      params: { current, desired, required },
    };
  }

  return { desired: current, direction: 'hold', reasonKey: 'flow.reason.steady', params: { current, required } };
}

/** How long a metric has stayed at zero, reading back from the newest frame. */
export function quietFor(frames: HistoryFrame[], key: string, now: number): number {
  let since = now;
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const value = frames[index].values[key];
    if (typeof value !== 'number') continue;
    if (value > 0) break;
    since = frames[index].at;
  }
  const latest = frames[frames.length - 1];
  if (!latest || (typeof latest.values[key] === 'number' && latest.values[key] > 0)) return 0;
  return Math.max(0, (now - since) / 1000);
}

export interface LimitInput {
  average: number | null;
  current: number;
  factor: number;
  min: number;
  max: number;
  minChangePct: number;
  fallback: number | null;
}

export interface LimitDecision {
  next: number | null;
  source: 'rate' | 'fallback' | 'none';
  changePct: number | null;
  change: boolean;
}

export function adaptiveLimit(input: LimitInput): LimitDecision {
  if (input.average === null || !Number.isFinite(input.average)) {
    if (input.fallback === null) return { next: null, source: 'none', changePct: null, change: false };
    return { next: input.fallback, source: 'fallback', changePct: changeOf(input.current, input.fallback), change: input.fallback !== input.current };
  }
  const next = Math.round(Math.min(input.max, Math.max(input.min, input.average * input.factor)));
  const changePct = changeOf(input.current, next);
  const change = next !== input.current && (changePct === null || changePct >= input.minChangePct);
  return { next, source: 'rate', changePct, change };
}

function changeOf(current: number, next: number): number | null {
  if (current === 0) return next === 0 ? 0 : null;
  return Math.round((Math.abs(next - current) / Math.abs(current)) * 1000) / 10;
}
