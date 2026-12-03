import { describe, expect, it } from 'vitest';
import type { AutoscaleInput } from '@/core/flows/evaluate';
import { autoscaleDecision, compare, cooldownActive, evaluateCondition, intervalDue, quietFor } from '@/core/flows/evaluate';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';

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

  const condition = conditionSchema.parse({ resourceId: 'r1', metric: 'total.backlog', op: '>', value: 100, forSec: 60 });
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
    const instant = conditionSchema.parse({ resourceId: 'r1', metric: 'total.backlog', op: '>', value: 100, forSec: 0 });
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
