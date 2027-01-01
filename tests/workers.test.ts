import { describe, expect, it } from 'vitest';
import { deriveNats } from '@/core/nats/derive';
import { workerConfigSchema } from '@/core/resources/kinds';
import { estimateCapacity } from '@/core/workers/capacity';
import { connectionNameMatcher, deriveWorker, EMPTY_PLATFORM } from '@/core/workers/derive';
import { sameShape } from '@/core/workers/quantity';
import { scaleNotes } from '@/core/workers/scaling';
import { snapshot } from './fixtures/nats';

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);

describe('connectionNameMatcher', () => {
  it('matches exact names, wildcards and nothing when empty', () => {
    expect(connectionNameMatcher('')).toBeNull();
    const exact = connectionNameMatcher('OrderService');
    expect(exact?.('OrderService')).toBe(true);
    expect(exact?.('OrderService-2')).toBe(false);
    const wildcard = connectionNameMatcher('fulfiller-*');
    expect(wildcard?.('fulfiller-1')).toBe(true);
    expect(wildcard?.('fulfiller-')).toBe(true);
    expect(wildcard?.('router-1')).toBe(false);
    const dotted = connectionNameMatcher('svc.a*');
    expect(dotted?.('svc.abc')).toBe(true);
    expect(dotted?.('svcXabc')).toBe(false);
  });
});

/** Two collections of a LOGS stream drained by a pull consumer, ten seconds apart. */
function logsServer(pendingBefore: number, pendingAfter: number) {
  const fixture = (at: number, lastSeq: number, pending: number) =>
    snapshot({
      at,
      streams: [
        {
          name: 'LOGS',
          subjects: ['log.>'],
          messages: 1000,
          bytes: 100_000,
          lastSeq,
          consumers: [{ name: 'log-writer', pending, ackPending: 0, delivered: lastSeq - pending, acked: lastSeq - pending }],
        },
      ],
      connections: [
        { cid: 1, name: 'log-writer-1', subs: ['_INBOX.a'] },
        { cid: 2, name: 'log-writer-2', subs: ['_INBOX.b'] },
        { cid: 3, name: 'router-1', subs: ['_INBOX.c'] },
      ],
    });
  const first = deriveNats(fixture(T0, 1000, pendingBefore), null);
  return deriveNats(fixture(T0 + 10_000, 2000, pendingAfter), first.counters).derived;
}

const relation = {
  id: 'rel-1',
  kind: 'consumes' as const,
  natsResourceId: 'nats-1',
  config: { mode: 'durable' as const, stream: 'LOGS', consumer: 'log-writer', subject: '' },
};

describe('deriveWorker', () => {
  it('counts instances from matching connection names when no platform reports them', () => {
    const nats = logsServer(100, 100);
    const derived = deriveWorker({
      at: T0,
      config: workerConfigSchema.parse({ natsConnectionName: 'log-writer-*' }),
      platform: EMPTY_PLATFORM,
      relations: [relation],
      nats: { 'nats-1': nats },
      targetUtilization: 0.7,
    });
    expect(derived.instances).toBe(2);
    expect(derived.instancesSource).toBe('nats');
  });

  it('leaves the count unknown for a pull consumer without a connection name', () => {
    const derived = deriveWorker({
      at: T0,
      config: workerConfigSchema.parse({}),
      platform: EMPTY_PLATFORM,
      relations: [relation],
      nats: { 'nats-1': logsServer(100, 100) },
      targetUtilization: 0.7,
    });
    expect(derived.instances).toBeNull();
    expect(derived.instancesSource).toBe('unknown');
  });

  it('does not take a batch consumer for a saturated one', () => {
    const derived = deriveWorker({
      at: T0,
      config: workerConfigSchema.parse({ natsConnectionName: 'log-writer-*' }),
      platform: EMPTY_PLATFORM,
      relations: [relation],
      nats: { 'nats-1': logsServer(100, 100) },
      targetUtilization: 0.7,
    });
    expect(derived.consumes[0].capacity.rateSource).toBe('lower-bound');
    expect(derived.consumes[0].capacity.requiredIsUpperBound).toBe(true);
  });

  it('measures the per-instance rate while a real queue waits', () => {
    const derived = deriveWorker({
      at: T0,
      config: workerConfigSchema.parse({ natsConnectionName: 'log-writer-*' }),
      platform: EMPTY_PLATFORM,
      relations: [relation],
      nats: { 'nats-1': logsServer(900, 1000) },
      targetUtilization: 0.7,
    });
    const capacity = derived.consumes[0].capacity;
    expect(capacity.rateSource).toBe('measured');
    expect(capacity.perInstanceRate).toBe(45);
    expect(capacity.requiredInstances).toBe(4);
  });
});

describe('estimateCapacity', () => {
  const base = { arrivalRate: 100, ackRate: 80, backlog: 500, instances: 4, concurrency: 1, saturated: true, targetUtilization: 0.7 };

  it('measures while saturated', () => {
    const result = estimateCapacity(base);
    expect(result.rateSource).toBe('measured');
    expect(result.perInstanceRate).toBe(20);
    expect(result.requiredInstances).toBe(8);
    expect(result.utilization).toBeCloseTo(1.25);
  });

  it('prefers a configured rate over an idle measurement', () => {
    const result = estimateCapacity({ ...base, saturated: false, configuredRate: 50 });
    expect(result.rateSource).toBe('configured');
    expect(result.requiredInstances).toBe(3);
  });

  it('marks an idle measurement as a lower bound', () => {
    const result = estimateCapacity({ ...base, saturated: false });
    expect(result.rateSource).toBe('lower-bound');
    expect(result.requiredIsUpperBound).toBe(true);
  });

  it('flags a requirement above the platform maximum', () => {
    expect(estimateCapacity({ ...base, maxInstances: 5 }).exceedsMax).toBe(true);
    expect(estimateCapacity({ ...base, maxInstances: 10 }).exceedsMax).toBe(false);
  });

  it('knows nothing without instances or rates', () => {
    const result = estimateCapacity({ ...base, instances: null, ackRate: null, saturated: false });
    expect(result.rateSource).toBe('unknown');
    expect(result.requiredInstances).toBeNull();
  });
});

describe('two sizes', () => {
  it('are the same however they are written', () => {
    expect(sameShape({ cpu: '1000m', memory: '2048Mi' }, { cpu: '1', memory: '2Gi' })).toBe(true);
    expect(sameShape({ cpu: '0.7', memory: '512Mi' }, { cpu: '700m', memory: '512Mi' })).toBe(true);
    expect(sameShape({ cpu: '1', memory: '2Gi' }, { cpu: '1', memory: '2G' })).toBe(false);
    expect(sameShape({ cpu: '2', memory: '2Gi' }, { cpu: '1', memory: '2Gi' })).toBe(false);
  });

  it('are not the same when one of them is unknown', () => {
    expect(sameShape({ cpu: null, memory: '2Gi' }, { cpu: '1', memory: '2Gi' })).toBe(false);
    expect(sameShape({}, {})).toBe(false);
  });
});

describe('what else changes with the number of instances', () => {
  const automatic = { minInstances: 2, maxInstances: 6, scalingMode: 'AUTOMATIC' };
  const codes = (...input: Parameters<typeof scaleNotes>) => scaleNotes(...input).map((note) => note.code);

  it('tells of a limit only where wizmoni moves it', () => {
    expect(scaleNotes('aws_ecs', automatic, 9)).toEqual([{ code: 'limits', params: { min: 2, max: 6 } }]);
    expect(codes('aws_ecs', automatic, 1)).toEqual(['limits']);
    expect(codes('aws_ecs', automatic, 4)).toEqual([]);
    expect(codes('aws_ecs', { minInstances: 3, maxInstances: 3, scalingMode: 'MANUAL' }, 9)).toEqual([]);
    expect(codes('azure_container_app', automatic, 1)).toEqual([]);
    expect(codes('azure_container_app', automatic, 7)).toEqual(['limits']);
    expect(codes('kubernetes', automatic, 9)).toEqual([]);
  });

  it('names the other apps of an App Service plan', () => {
    const planned = { minInstances: 2, maxInstances: 30, scalingMode: 'MANUAL' };
    expect(scaleNotes('azure_app_service', { ...planned, shared: { plan: 'shop', apps: 3 } }, 4)).toEqual([{ code: 'plan', params: { plan: 'shop', apps: 3 } }]);
    expect(codes('azure_app_service', { ...planned, shared: { plan: 'shop', apps: 1 } }, 4)).toEqual([]);
  });
});
