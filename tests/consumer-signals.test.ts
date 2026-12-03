import { describe, expect, it } from 'vitest';
import type { NatsCounters, NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import { flattenNats } from '@/core/metrics/flatten';
import { natsConfigSchema } from '@/core/resources/kinds';
import { evaluateRules } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import type { ConsumerFixture } from './fixtures/nats';
import { snapshot } from './fixtures/nats';

/**
 * Consumer findings must tell a retry policy at work from a fault: a message waiting for a
 * delayed retry freezes the ack floor, and a quiet hour delivers nothing, yet neither means
 * the consumer stopped. Each case here replays a series of collections through the real
 * derive and frame code, the way the collector does.
 */
const T0 = Date.UTC(2026, 11, 3, 0, 0, 0);
const STEP = 10_000;
const iso = (at: number) => new Date(at).toISOString();

type Step = Omit<ConsumerFixture, 'name' | 'filter'> & { lastSeq?: number };

function replay(steps: Step[], consumer: Partial<ConsumerFixture> = {}) {
  let counters: NatsCounters | null = null;
  let derived: NatsDerived | null = null;
  const history: HistoryFrame[] = [];
  steps.forEach((step, index) => {
    const at = T0 + index * STEP;
    const result = deriveNats(
      snapshot({
        at,
        streams: [
          {
            name: 'EVENTS',
            subjects: ['event.>'],
            messages: 1000,
            bytes: 100_000,
            lastSeq: step.lastSeq ?? 1000,
            consumers: [{ name: 'dispatcher-group', filter: 'event.message.>', deliverSubject: 'deliver.d', pushBound: true, maxAckPending: 100, ...consumer, ...step }],
          },
        ],
      }),
      counters,
    );
    counters = result.counters as NatsCounters;
    derived = result.derived;
    history.push({ at, values: flattenNats(result.derived) });
  });
  const now = T0 + (steps.length - 1) * STEP;
  const hits = evaluateRules(
    { now, resource: { id: 'n', name: 'nats-prod', kind: 'nats', config: natsConfigSchema.parse({ monitorUrl: 'http://n:8222' }) }, derived: derived as unknown as NatsDerived, error: null, history },
    {},
  );
  return { hits, derived: derived as unknown as NatsDerived, at: now };
}

const keys = (hits: { ruleKey: string; severity: string }[]) => hits.filter((hit) => hit.ruleKey.startsWith('consumer.')).map((hit) => `${hit.ruleKey}:${hit.severity}`);

describe('a message waiting for a delayed retry', () => {
  /** One message nak'd with a delay holds the ack floor at 499 while 20 later ones are delivered and acked. */
  const steps: Step[] = Array.from({ length: 30 }, (_, index) => ({
    pending: 0,
    ackPending: 1,
    redelivered: index >= 1 ? 1 : 0,
    delivered: 500 + index,
    acked: 499,
    maxDeliver: 6,
    lastDelivered: iso(T0 + index * STEP),
    lastAcked: iso(T0 - 60_000),
  }));

  it('is counted as settled work, not as an ack rate of zero', () => {
    const { derived } = replay(steps);
    const consumer = derived.consumers[0];
    expect(consumer?.headHeld).toBe(true);
    expect(consumer?.ackRate).toBeGreaterThan(0);
  });

  it('is an informational retry, never a stall or a redelivery problem', () => {
    const found = keys(replay(steps).hits);
    expect(found).toContain('consumer.retrying:INFO');
    expect(found.some((key) => key.startsWith('consumer.stalled'))).toBe(false);
    expect(found.some((key) => key.startsWith('consumer.redelivery'))).toBe(false);
  });
});

describe('a quiet hour', () => {
  it('one message waiting for a retry and nothing new arriving is not a stall', () => {
    const steps: Step[] = Array.from({ length: 40 }, () => ({ pending: 0, ackPending: 1, redelivered: 1, delivered: 500, acked: 499, maxDeliver: 6, lastDelivered: iso(T0 - 30_000), lastAcked: iso(T0 - 600_000) }));
    const found = keys(replay(steps).hits);
    expect(found.some((key) => key.startsWith('consumer.stalled'))).toBe(false);
  });
});

describe('a real stall', () => {
  const stuck = (count: number, sinceMs: number, extra: Partial<Step> = {}): Step[] =>
    Array.from({ length: count }, () => ({ pending: 25, ackPending: 0, delivered: 500, acked: 500, maxDeliver: 6, lastDelivered: iso(T0 - sinceMs), lastAcked: iso(T0 - sinceMs), ...extra }));

  it('waits for the window before saying anything', () => {
    const found = keys(replay(stuck(10, 60_000)).hits);
    expect(found.some((key) => key.startsWith('consumer.stalled'))).toBe(false);
  });

  it('warns after five minutes without a single delivery, and is critical after fifteen', () => {
    const warn = replay(stuck(36, 360_000));
    expect(keys(warn.hits)).toContain('consumer.stalled:WARN');
    expect(warn.hits.find((hit) => hit.ruleKey === 'consumer.stalled')?.params.reason).toBe('msg:rule.consumer.stalled.reason.notDelivering');
    expect(keys(replay(stuck(36, 1_000_000)).hits)).toContain('consumer.stalled:CRIT');
  });

  it('names workers holding every slot without acknowledging', () => {
    const held = replay(stuck(36, 1_000_000, { ackPending: 100 }));
    expect(held.hits.find((hit) => hit.ruleKey === 'consumer.stalled')?.params.reason).toBe('msg:rule.consumer.stalled.reason.held');
  });

  it('is not a stall while the server still delivers, even with nothing acknowledged at the floor', () => {
    const delivering: Step[] = Array.from({ length: 36 }, (_, index) => ({ pending: 25, ackPending: 5, delivered: 500 + index, acked: 495, maxDeliver: 6, redelivered: 5, lastDelivered: iso(T0 + index * STEP), lastAcked: iso(T0 - 1_000_000) }));
    expect(keys(replay(delivering).hits).some((key) => key.startsWith('consumer.stalled'))).toBe(false);
  });
});

describe('redelivery that costs work', () => {
  it('flags a high share of redeliveries once there is enough traffic', () => {
    /** 10 deliveries per collection, only 5 settle: the other 5 are retries of the same 5 messages. */
    const steps: Step[] = Array.from({ length: 14 }, (_, index) => ({ pending: 0, ackPending: 5, redelivered: 5, delivered: 1000 + index * 10, deliveredStream: 1000 + index * 5, acked: 1000 + index * 5, maxDeliver: 6, lastDelivered: iso(T0 + index * STEP) }));
    const found = replay(steps).hits.find((hit) => hit.ruleKey === 'consumer.redelivery');
    expect(found?.severity).toBe('WARN');
    expect(found?.params.cause).toBe('msg:rule.consumer.redelivery.cause.share');
  });

  it('does not judge a share from a handful of deliveries', () => {
    const steps: Step[] = Array.from({ length: 14 }, (_, index) => ({ pending: 0, ackPending: 1, redelivered: index % 2, delivered: 100 + index, acked: 100 + Math.floor(index / 2), maxDeliver: 6, lastDelivered: iso(T0 + index * STEP) }));
    expect(keys(replay(steps).hits).some((key) => key.startsWith('consumer.redelivery'))).toBe(false);
  });

  it('is critical when nothing bounds a loop', () => {
    const steps: Step[] = Array.from({ length: 14 }, (_, index) => ({ pending: 0, ackPending: 12, redelivered: 12, delivered: 100 + index * 12, deliveredStream: 112, acked: 50, maxDeliver: -1, lastDelivered: iso(T0 + index * STEP) }));
    const found = replay(steps).hits.find((hit) => hit.ruleKey === 'consumer.redelivery');
    expect(found?.severity).toBe('CRIT');
    expect(found?.params.cause).toBe('msg:rule.consumer.redelivery.cause.loop');
  });
});
