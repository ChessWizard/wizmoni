import { describe, expect, it } from 'vitest';
import type { AutoscaleInput } from '@/core/flows/evaluate';
import { adaptiveLimit, autoscaleDecision, compare, cooldownActive, evaluateCondition, intervalDue, quietFor } from '@/core/flows/evaluate';
import { actionSchema, conditionSchema, fillDeployValues, isSloCondition, metricConditionSchema, triggerSchema, usesDeployValues } from '@/core/flows/types';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

describe('conditions', () => {
  it('compares with every operator', () => {
    expect(compare(5, '>', 4)).toBe(true);
    expect(compare(5, '>=', 5)).toBe(true);
    expect(compare(5, '<', 4)).toBe(false);
    expect(compare(5, '<=', 5)).toBe(true);
    expect(compare(5, '==', 5)).toBe(true);
    expect(compare(5, '!=', 5)).toBe(false);
  });

  const condition = metricConditionSchema.parse({ resourceId: 'r1', metric: 'total.backlog', op: '>', value: 100, forSec: 60 });
  const frame = (secondsAgo: number, backlog: number) => ({ at: NOW - secondsAgo * 1000, values: { 'total.backlog': backlog } });

  it('holds only when every frame in the window agrees', () => {
    expect(evaluateCondition(condition, [frame(90, 50), frame(50, 150), frame(20, 160), frame(0, 170)], NOW).holds).toBe(true);
    expect(evaluateCondition(condition, [frame(50, 150), frame(20, 90), frame(0, 170)], NOW).holds).toBe(false);
  });

  it('never acts on a single fresh frame when a window is asked for', () => {
    expect(evaluateCondition(condition, [frame(0, 500)], NOW).holds).toBe(false);
  });

  it('never acts without data', () => {
    expect(evaluateCondition(condition, [], NOW)).toEqual({ holds: false, value: null, frames: 0 });
  });

  it('uses the latest frame when no window is asked for', () => {
    const instant = metricConditionSchema.parse({ resourceId: 'r1', metric: 'total.backlog', op: '>', value: 100, forSec: 0 });
    expect(evaluateCondition(instant, [frame(30, 10), frame(0, 101)], NOW).holds).toBe(true);
  });
});

describe('schedule and cooldown', () => {
  it('runs interval flows when due', () => {
    expect(intervalDue(null, 60, NOW)).toBe(true);
    expect(intervalDue(NOW - 59_000, 60, NOW)).toBe(false);
    expect(intervalDue(NOW - 60_000, 60, NOW)).toBe(true);
  });

  it('holds actions during the cooldown', () => {
    expect(cooldownActive(null, 300, NOW)).toBe(false);
    expect(cooldownActive(NOW - 299_000, 300, NOW)).toBe(true);
    expect(cooldownActive(NOW - 300_000, 300, NOW)).toBe(false);
  });

  it('measures how long a backlog has been empty', () => {
    const frames = [0, 0, 5, 0, 0].map((backlog, index) => ({ at: NOW - (4 - index) * 30_000, values: { 'rel.x.backlog': backlog } }));
    expect(quietFor(frames, 'rel.x.backlog', NOW)).toBe(30);
    expect(quietFor([...frames, { at: NOW, values: { 'rel.x.backlog': 3 } }], 'rel.x.backlog', NOW)).toBe(0);
  });
});

describe('autoscaleDecision', () => {
  const base: AutoscaleInput = {
    current: 2,
    arrivalRate: 100,
    perInstanceRate: 20,
    backlog: 0,
    backlogGrowth: 0,
    quietForSec: 0,
    min: 1,
    max: 10,
    maxStep: 2,
    targetUtilization: 0.7,
    drainSec: 300,
    scaleDownAfterSec: 600,
  };

  it('scales up toward the need, one step at a time', () => {
    const decision = autoscaleDecision(base);
    expect(decision).toMatchObject({ direction: 'up', desired: 4, reasonKey: 'flow.reason.scaleUp' });
    expect(decision.params.required).toBe(8);
  });

  it('adds capacity to drain a backlog', () => {
    const decision = autoscaleDecision({ ...base, current: 8, arrivalRate: 100, backlog: 12_000 });
    expect(decision.params.required).toBe(10);
    expect(decision.desired).toBe(10);
  });

  it('never goes above the maximum', () => {
    expect(autoscaleDecision({ ...base, current: 10, arrivalRate: 1000 }).desired).toBe(10);
  });

  it('waits for a quiet period before scaling down', () => {
    const busy = autoscaleDecision({ ...base, current: 8, arrivalRate: 20, quietForSec: 120 });
    expect(busy).toMatchObject({ direction: 'hold', reasonKey: 'flow.reason.waitDown' });
    const quiet = autoscaleDecision({ ...base, current: 8, arrivalRate: 20, quietForSec: 900 });
    expect(quiet).toMatchObject({ direction: 'down', desired: 6, reasonKey: 'flow.reason.scaleDown' });
  });

  it('holds when the size is right', () => {
    expect(autoscaleDecision({ ...base, current: 8 })).toMatchObject({ direction: 'hold', reasonKey: 'flow.reason.steady' });
  });

  it('steps up on a growing backlog even without a measured rate', () => {
    const decision = autoscaleDecision({ ...base, perInstanceRate: null, backlog: 500, backlogGrowth: 3 });
    expect(decision).toMatchObject({ direction: 'up', desired: 4, reasonKey: 'flow.reason.growingNoRate' });
    expect(autoscaleDecision({ ...base, perInstanceRate: null }).reasonKey).toBe('flow.reason.noRate');
  });

  it('does nothing without an instance count', () => {
    expect(autoscaleDecision({ ...base, current: null })).toMatchObject({ desired: null, reasonKey: 'flow.reason.noInstances' });
  });
});

describe('flow schemas', () => {
  it('accept the documented shapes and reject unsafe intervals', () => {
    expect(triggerSchema.safeParse({ type: 'interval', everySec: 30 }).success).toBe(true);
    expect(triggerSchema.safeParse({ type: 'interval', everySec: 1 }).success).toBe(false);
    expect(triggerSchema.safeParse({ type: 'external' }).success).toBe(true);
    expect(actionSchema.safeParse({ type: 'scale_auto', workerId: 'w', relationId: 'r' }).success).toBe(true);
    expect(actionSchema.safeParse({ type: 'webhook', url: 'not a url' }).success).toBe(false);
  });
});

describe('adaptive SLO limit', () => {
  const base = { current: 60, factor: 60, min: 10, max: 120, minChangePct: 20, fallback: 60 };

  it('follows the rate between the floor and the ceiling', () => {
    expect(adaptiveLimit({ ...base, average: 0.006 })).toEqual({ next: 10, source: 'rate', changePct: 83.3, change: true });
    expect(adaptiveLimit({ ...base, average: 0.3 })).toMatchObject({ next: 18, change: true });
    expect(adaptiveLimit({ ...base, average: 0.63 })).toMatchObject({ next: 38, change: true });
    expect(adaptiveLimit({ ...base, average: 20 })).toMatchObject({ next: 120, change: true });
  });

  it('holds when the new limit is within the minimum change', () => {
    expect(adaptiveLimit({ ...base, current: 18, average: 0.33 })).toEqual({ next: 20, source: 'rate', changePct: 11.1, change: false });
    expect(adaptiveLimit({ ...base, current: 18, average: 0.36 })).toMatchObject({ next: 22, change: true });
    expect(adaptiveLimit({ ...base, current: 0, average: 0.5 })).toMatchObject({ next: 30, changePct: null, change: true });
  });

  it('falls back when nothing was measured, once', () => {
    expect(adaptiveLimit({ ...base, current: 10, average: null })).toEqual({ next: 60, source: 'fallback', changePct: 500, change: true });
    expect(adaptiveLimit({ ...base, current: 60, average: null })).toMatchObject({ next: 60, source: 'fallback', change: false });
    expect(adaptiveLimit({ ...base, fallback: null, average: Number.NaN })).toEqual({ next: null, source: 'none', changePct: null, change: false });
  });
});

describe('deploy scenarios', () => {
  it('fills deploy values and leaves unknown placeholders alone', () => {
    const values = { version: 'v1.4.0', revision: 'abc123', image: 'repo/app:v1.4.0', resource: 'api' };
    expect(fillDeployValues('promote {{ deploy.version }} ({{deploy.revision}}) on {{deploy.resource}}', values)).toBe('promote v1.4.0 (abc123) on api');
    expect(fillDeployValues('{{deploy.secret}}', values)).toBe('{{deploy.secret}}');
    expect(usesDeployValues('{{deploy.image}}')).toBe(true);
    expect(usesDeployValues('plain')).toBe(false);
  });

  it('reads both condition kinds and the new trigger and action', () => {
    const legacy = conditionSchema.parse({ resourceId: 'r1', metric: 'm', op: '>', value: 1 });
    expect(isSloCondition(legacy)).toBe(false);
    const gate = conditionSchema.parse({ kind: 'slo', sloId: 's1', minRemainingPct: 30 });
    expect(isSloCondition(gate)).toBe(true);
    expect(triggerSchema.parse({ type: 'deploy' })).toEqual({ type: 'deploy', resourceIds: [] });
    expect(actionSchema.parse({ type: 'slo_limit', sloId: 's', sourceId: 'n', key: 'consumer.EVENTS/sender-group.ack_rate' })).toMatchObject({ windowSec: 900, factor: 60, min: 10, max: 120, minChangePct: 20, fallback: null });
    expect(actionSchema.safeParse({ type: 'slo_limit', sloId: 's', sourceId: 'n', key: 'k', min: 50, max: 10 }).success).toBe(false);
  });
});
