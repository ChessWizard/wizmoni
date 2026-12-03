import { describe, expect, it } from 'vitest';
import { deriveNats } from '@/core/nats/derive';
import { compareVersions, parseGoDuration } from '@/core/nats/monitor';
import { snapshot } from './fixtures/nats';

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);

describe('parseGoDuration', () => {
  it('reads the durations NATS prints', () => {
    expect(parseGoDuration('1h2m3s')).toBe(3723);
    expect(parseGoDuration('2d')).toBe(172_800);
    expect(parseGoDuration('9.5ms')).toBeCloseTo(0.0095);
    expect(parseGoDuration('')).toBeNull();
  });

  it('compares versions numerically', () => {
    expect(compareVersions('2.10.11', '2.11.0')).toBeLessThan(0);
    expect(compareVersions('2.11.0', '2.11.0')).toBe(0);
    expect(compareVersions('2.12.1', '2.9.9')).toBeGreaterThan(0);
  });
});

describe('deriveNats', () => {
  const streams = (lastSeq: number, pending: number, acked: number) => [
    {
      name: 'ORDERS',
      subjects: ['orders.>'],
      messages: 1000,
      bytes: 250_000,
      lastSeq,
      consumers: [
        { name: 'fulfiller', pending, ackPending: 20, delivered: acked + 20, acked, deliverSubject: 'deliver.fulfiller', deliverGroup: 'fulfiller' },
        { name: 'worker', pending: 0, ackPending: 0, delivered: 500, acked: 500 },
      ],
    },
  ];

  it('has no rates on the first collection', () => {
    const { derived } = deriveNats(snapshot({ at: T0, streams: streams(1000, 100, 880) }), null);
    expect(derived.streams[0].pubRate).toBeNull();
    expect(derived.consumers[0].ackRate).toBeNull();
    expect(derived.server.inMsgsRate).toBeNull();
  });

  it('takes arrival from the stream and processing from the backlog for a whole-stream consumer', () => {
    const first = deriveNats(snapshot({ at: T0, inMsgs: 0, streams: streams(1000, 100, 880) }), null);
    const second = deriveNats(snapshot({ at: T0 + 10_000, inMsgs: 600, streams: streams(1600, 0, 1780) }), first.counters);
    const fulfiller = second.derived.consumers.find((consumer) => consumer.name === 'fulfiller');
    expect(second.derived.streams[0].pubRate).toBe(60);
    expect(fulfiller?.arrivalRate).toBe(60);
    expect(fulfiller?.backlogGrowth).toBe(-10);
    expect(fulfiller?.ackRate).toBe(70);
    expect(second.derived.server.inMsgsRate).toBe(60);
  });

  it('falls back to the ack floor for a filtered consumer', () => {
    const fixture = (lastSeq: number, acked: number, pending: number) =>
      snapshot({
        at: lastSeq === 1000 ? T0 : T0 + 10_000,
        streams: [
          {
            name: 'ORDERS',
            subjects: ['orders.>'],
            messages: 10,
            bytes: 1000,
            lastSeq,
            consumers: [{ name: 'billing', pending, ackPending: 0, delivered: acked, acked, filter: 'orders.billing.>' }],
          },
        ],
      });
    const first = deriveNats(fixture(1000, 100, 50), null);
    const second = deriveNats(fixture(1600, 300, 30), first.counters);
    const billing = second.derived.consumers[0];
    expect(billing.ackRate).toBe(20);
    expect(billing.backlogGrowth).toBe(-2);
    expect(billing.arrivalRate).toBe(18);
  });

  it('counts push consumer instances from subscriptions and leaves pull consumers unknown', () => {
    const { derived } = deriveNats(
      snapshot({
        at: T0,
        streams: streams(1000, 100, 880),
        connections: [
          { cid: 1, name: 'fulfiller-1', subs: ['deliver.fulfiller'] },
          { cid: 2, name: 'fulfiller-2', subs: ['deliver.fulfiller'] },
          { cid: 3, name: 'worker-1', subs: ['_INBOX.abc'] },
        ],
      }),
      null,
    );
    expect(derived.consumers.find((consumer) => consumer.name === 'fulfiller')?.instances).toBe(2);
    expect(derived.consumers.find((consumer) => consumer.name === 'worker')?.instances).toBeNull();
    expect(derived.connections.find((connection) => connection.cid === 1)?.consumers).toEqual(['ORDERS/fulfiller']);
  });

  it('does not call in-flight work "not draining"', () => {
    const first = deriveNats(snapshot({ at: T0, streams: streams(1000, 0, 880) }), null);
    const second = deriveNats(snapshot({ at: T0 + 10_000, streams: streams(1100, 0, 980) }), first.counters);
    expect(second.derived.consumers[0].drainEtaSec).toBe(0);
  });

  it('estimates the drain time from a shrinking queue', () => {
    const first = deriveNats(snapshot({ at: T0, streams: streams(1000, 1000, 0) }), null);
    const second = deriveNats(snapshot({ at: T0 + 10_000, streams: streams(1000, 900, 100) }), first.counters);
    expect(second.derived.consumers[0].drainEtaSec).toBe(92);
  });

  it('starts counting again after a restart', () => {
    const first = deriveNats(snapshot({ at: T0, inMsgs: 5000, streams: streams(1000, 0, 880) }), null);
    const second = deriveNats(
      snapshot({ at: T0 + 10_000, start: '2026-12-01T10:00:05Z', inMsgs: 10, streams: streams(10, 0, 0) }),
      first.counters,
    );
    expect(second.derived.server.restarted).toBe(true);
    expect(second.derived.server.inMsgsRate).toBeNull();
    expect(second.derived.streams[0].pubRate).toBeNull();
  });

  it('projects each stream from its rate, size and age', () => {
    const fixture = (at: number, lastSeq: number) =>
      snapshot({ at, streams: [{ name: 'LOGS', subjects: ['log.>'], messages: 100, bytes: 100_000, lastSeq, maxAgeSec: 3600 }] });
    const first = deriveNats(fixture(T0, 100), null);
    const second = deriveNats(fixture(T0 + 10_000, 200), first.counters);
    expect(second.derived.streams[0].projectedBytes).toBe(36_000_000);
  });
});
