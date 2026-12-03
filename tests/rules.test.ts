import { describe, expect, it } from 'vitest';
import type { NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import { natsConfigSchema } from '@/core/resources/kinds';
import { evaluateRules, RULES } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import { fingerprintOf } from '@/core/rules/types';
import type { WorkerDerived } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { workerConfigSchema } from '@/core/resources/kinds';
import type { SnapshotFixture } from './fixtures/nats';
import { snapshot } from './fixtures/nats';

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const GB = 1024 ** 3;

function run(derived: NatsDerived, overrides: Parameters<typeof evaluateRules>[1] = {}, monitorUrl = 'http://10.0.0.5:8222') {
  return evaluateRules(
    {
      now: T0,
      resource: { id: 'nats-1', name: 'nats-dev', kind: 'nats', config: natsConfigSchema.parse({ monitorUrl }) },
      derived,
      error: null,
      history: [],
    },
    overrides,
  );
}

function derivedFrom(input: Omit<SnapshotFixture, 'at'>): NatsDerived {
  return deriveNats(snapshot({ at: T0, ...input }), null).derived;
}

const keys = (hits: { ruleKey: string }[]) => hits.map((hit) => hit.ruleKey);

describe('NATS rules', () => {
  it('stay quiet on a healthy, well-configured server', () => {
    const hits = run(
      derivedFrom({
        storage: 1 * GB,
        maxStorage: 10 * GB,
        streams: [{ name: 'ORDERS', subjects: ['orders.>'], messages: 10, bytes: 1000, lastSeq: 10, maxBytes: GB }],
      }),
    );
    expect(hits).toEqual([]);
  });

  it('warns and then escalates as storage fills', () => {
    const warn = run(derivedFrom({ storage: 7.5 * GB, maxStorage: 10 * GB }));
    const crit = run(derivedFrom({ storage: 9 * GB, maxStorage: 10 * GB }));
    expect(warn.find((hit) => hit.ruleKey === 'nats.storage.usage')?.severity).toBe('WARN');
    expect(crit.find((hit) => hit.ruleKey === 'nats.storage.usage')?.severity).toBe('CRIT');
  });

  it('honours a project override of the thresholds and of the rule itself', () => {
    const derived = derivedFrom({ storage: 7.5 * GB, maxStorage: 10 * GB });
    const raised = run(derived, { 'nats.storage.usage': { enabled: true, params: { warnPct: 80, critPct: 95 } } });
    expect(keys(raised)).not.toContain('nats.storage.usage');
    const off = run(derivedFrom({ storage: 9.5 * GB, maxStorage: 10 * GB }), { 'nats.storage.usage': { enabled: false, params: {} } });
    expect(keys(off)).not.toContain('nats.storage.usage');
  });

  it('flags a JetStream store under /tmp', () => {
    const hits = run(derivedFrom({ storeDir: '/tmp/nats/jetstream' }));
    expect(hits.find((hit) => hit.ruleKey === 'nats.store.volatile')?.params.dir).toBe('/tmp/nats/jetstream');
  });

  it('flags an old server version', () => {
    const hits = run(derivedFrom({ version: '2.10.11' }));
    expect(hits.find((hit) => hit.ruleKey === 'nats.version.min')?.params).toMatchObject({ version: '2.10.11', minVersion: '2.11.0' });
  });

  it('flags a public monitoring endpoint and plaintext clients on it', () => {
    const hits = run(derivedFrom({ monitorPublic: true }), {}, 'http://203.0.113.10:8222');
    expect(keys(hits)).toEqual(expect.arrayContaining(['nats.monitor.public', 'nats.client.plaintext']));
  });

  it('flags streams limited only by age', () => {
    const hits = run(derivedFrom({ streams: [{ name: 'INTAKE', subjects: ['intake.>'], messages: 10, bytes: 1000, lastSeq: 10 }] }));
    const hit = hits.find((item) => item.ruleKey === 'stream.no_byte_limit');
    expect(hit?.subject).toBe('stream:INTAKE');
    expect(hit?.params.stream).toBe('INTAKE');
  });

  it('calls a push consumer without subscribers critical while messages wait', () => {
    const hits = run(
      derivedFrom({
        streams: [
          {
            name: 'ORDERS',
            subjects: ['orders.>'],
            messages: 10,
            bytes: 1000,
            lastSeq: 10,
            maxBytes: GB,
            consumers: [{ name: 'fulfiller', pending: 40, ackPending: 0, delivered: 0, acked: 0, deliverSubject: 'deliver.x', pushBound: false }],
          },
        ],
      }),
    );
    const hit = hits.find((item) => item.ruleKey === 'consumer.unbound');
    expect(hit?.severity).toBe('CRIT');
    expect(hit?.params).toMatchObject({ consumer: 'ORDERS/fulfiller', backlog: 40 });
  });

  it('marks dead-letter streams with messages', () => {
    const hits = run(derivedFrom({ streams: [{ name: 'ORDERS_DLQ', subjects: ['dlq.>'], messages: 7, bytes: 700, lastSeq: 7, maxBytes: GB }] }));
    expect(hits.find((hit) => hit.ruleKey === 'stream.dlq.activity')?.params.messages).toBe(7);
  });
});

function frames(key: string, values: number[]): HistoryFrame[] {
  return values.map((value, index) => ({ at: T0 - (values.length - 1 - index) * 10_000, values: { [key]: value } }));
}

function runWith(derived: NatsDerived | WorkerDerived, history: HistoryFrame[]) {
  const kind = derived.kind;
  const config = kind === 'nats' ? natsConfigSchema.parse({ monitorUrl: 'http://10.0.0.5:8222' }) : workerConfigSchema.parse({});
  return evaluateRules({ now: T0, resource: { id: 'r-1', name: 'r', kind, config }, derived, error: null, history }, {});
}

const hitOf = (hits: ReturnType<typeof run>, key: string) => hits.find((hit) => hit.ruleKey === key);

describe('NATS rules for deeper trouble', () => {
  const stream = { name: 'ORDERS', subjects: ['orders.>'], messages: 900, bytes: 900, lastSeq: 900, maxBytes: 1000 };

  it('flags a stream close to its limit, critical when it refuses new messages', () => {
    expect(hitOf(run(derivedFrom({ streams: [stream] })), 'stream.near_limit')?.severity).toBe('WARN');
    expect(hitOf(run(derivedFrom({ streams: [{ ...stream, discard: 'new' }] })), 'stream.near_limit')?.severity).toBe('CRIT');
    expect(hitOf(run(derivedFrom({ streams: [{ ...stream, bytes: 100 }] })), 'stream.near_limit')).toBeUndefined();
  });

  it('flags a memory stream and consumers that redeliver for ever, once per server', () => {
    const consumers = [1, 2, 3].map((n) => ({ name: `c${n}`, pending: 0, ackPending: 0, delivered: 0, acked: 0 }));
    const hits = run(derivedFrom({ streams: [{ ...stream, bytes: 10, storage: 'memory', consumers }] }));
    expect(hitOf(hits, 'stream.memory_storage')?.params.stream).toBe('ORDERS');
    expect(hits.filter((hit) => hit.ruleKey === 'consumer.max_deliver.unlimited')).toHaveLength(1);
    expect(hitOf(hits, 'consumer.max_deliver.unlimited')?.params.count).toBe(3);
    const limited = run(derivedFrom({ streams: [{ ...stream, bytes: 10, consumers: consumers.map((item) => ({ ...item, maxDeliver: 5 })) }] }));
    expect(hitOf(limited, 'consumer.max_deliver.unlimited')).toBeUndefined();
  });

  it('warns when a backlog drains slowly and turns critical when messages would expire first', () => {
    const derived = derivedFrom({ streams: [{ ...stream, bytes: 10, maxAgeSec: 3600, consumers: [{ name: 'billing', pending: 500, ackPending: 0, delivered: 0, acked: 0, maxDeliver: 5 }] }] });
    derived.consumers[0].backlog = 500;
    derived.consumers[0].drainEtaSec = 20 * 60;
    expect(hitOf(run(derived), 'consumer.drain.slow')?.severity).toBe('WARN');
    expect(hitOf(run(derived), 'consumer.expiry_risk')).toBeUndefined();
    derived.consumers[0].drainEtaSec = 2 * 3600;
    expect(hitOf(run(derived), 'consumer.drain.slow')?.severity).toBe('CRIT');
    expect(hitOf(run(derived), 'consumer.expiry_risk')).toMatchObject({ severity: 'CRIT', params: { etaMin: 120, maxAgeMin: 60 } });
  });

  it('flags sustained CPU per core, steady JetStream API errors and a restart', () => {
    const derived = derivedFrom({});
    derived.server.gomaxprocs = 2;
    expect(hitOf(runWith(derived, frames('server.cpu', [185, 190, 182, 188, 190, 186])), 'nats.cpu.high')?.severity).toBe('CRIT');
    expect(hitOf(runWith(derived, frames('server.cpu', [185, 40, 182, 188, 190, 186])), 'nats.cpu.high')).toBeUndefined();
    expect(hitOf(runWith(derived, frames('js.api_errors_rate', [0.05, 0.05, 0.05, 0.05, 0.05, 0.05])), 'nats.jetstream.api_errors')?.params.perMinute).toBe(3);
    derived.server.restarted = true;
    expect(hitOf(run(derived), 'nats.restarted')?.severity).toBe('WARN');
  });

  it('flags a stream that keeps receiving with no consumer', () => {
    const derived = derivedFrom({ streams: [{ ...stream, bytes: 10 }] });
    expect(hitOf(runWith(derived, frames('stream.ORDERS.pub_rate', [2, 2, 2, 2, 2, 2])), 'stream.no_consumers')?.params.rate).toBe(2);
    expect(hitOf(runWith(derived, frames('stream.ORDERS.pub_rate', [0, 0, 0, 0, 0, 0])), 'stream.no_consumers')).toBeUndefined();
  });
});

function workerDerived(overrides: Partial<WorkerDerived> = {}, platform: Partial<WorkerDerived['platformInfo']> = {}): WorkerDerived {
  return {
    kind: 'worker',
    at: T0,
    platform: 'cloud_run_service',
    platformInfo: { ...EMPTY_PLATFORM, reachable: true, ...platform },
    instances: 4,
    instancesSource: 'platform',
    consumes: [],
    produces: [],
    throughput: { ackRate: 10, arrivalRate: 10, backlog: 0 },
    ...overrides,
  };
}

describe('worker rules for deeper trouble', () => {
  it('flags sustained memory and CPU pressure', () => {
    expect(hitOf(runWith(workerDerived({}, { memoryLimit: '512Mi' }), frames('platform.memory', [96, 97, 98])), 'worker.memory.high')?.severity).toBe('CRIT');
    expect(hitOf(runWith(workerDerived(), frames('platform.cpu', [88, 90, 87, 89, 91, 90])), 'worker.cpu.high')?.severity).toBe('WARN');
    expect(hitOf(runWith(workerDerived(), frames('platform.cpu', [88, 20, 87, 89, 91, 90])), 'worker.cpu.high')).toBeUndefined();
  });

  it('flags restarts, a worker that is not ready, and one stuck at its maximum', () => {
    expect(hitOf(runWith(workerDerived(), frames('platform.restarts', [3, 3, 9])), 'worker.restarts')).toMatchObject({ severity: 'CRIT', params: { count: 6 } });
    expect(hitOf(runWith(workerDerived({}, { ready: false }), frames('platform.ready', [0, 0])), 'worker.not_ready')?.severity).toBe('CRIT');
    expect(hitOf(runWith(workerDerived({}, { ready: false }), frames('platform.ready', [1, 0])), 'worker.not_ready')).toBeUndefined();
    const busy = workerDerived({ instances: 10, throughput: { ackRate: 10, arrivalRate: 12, backlog: 300 } }, { maxInstances: 10 });
    expect(hitOf(runWith(busy, []), 'worker.at_max')?.params).toMatchObject({ instances: 10, max: 10, backlog: 300 });
  });

  it('flags output gone silent, but not for a dead-letter stream or thin input', () => {
    const consume = { relationId: 'in-1', natsResourceId: 'n', mode: 'durable', stream: 'INTAKE', consumer: 'router', subject: '' } as WorkerDerived['consumes'][number];
    const produce = (stream: string, isDlq: boolean) => ({ relationId: `out-${stream}`, natsResourceId: 'n', stream, subjects: [], found: true, isDlq, pubRate: 0, bytesRate: 0 });
    const derived = workerDerived({ consumes: [consume], produces: [produce('ORDERS', false), produce('ORDERS_DLQ', true)] });
    const window = (arrival: number) =>
      Array.from({ length: 6 }, (_, index) => ({ at: T0 - (5 - index) * 30_000, values: { 'worker.arrival_rate': arrival, 'out.out-ORDERS.pub_rate': 0, 'out.out-ORDERS_DLQ.pub_rate': 0 } }));
    const hits = runWith(derived, window(2)).filter((hit) => hit.ruleKey === 'worker.output.silent');
    expect(hits.map((hit) => hit.params.stream)).toEqual(['ORDERS']);
    expect(hitOf(runWith(derived, window(0.05)), 'worker.output.silent')).toBeUndefined();
  });

  it('flags a relation that points at nothing', () => {
    const missing = workerDerived({ produces: [{ relationId: 'rel-1', natsResourceId: 'n', stream: 'GONE', subjects: [], found: false, isDlq: false, pubRate: null, bytesRate: null }] });
    expect(hitOf(runWith(missing, []), 'worker.relation.missing')?.params.target).toBe('GONE');
  });
});

describe('rule catalogue', () => {
  it('gives every rule a unique key, a fix count and defaults', () => {
    const seen = new Set<string>();
    for (const rule of RULES) {
      expect(seen.has(rule.key)).toBe(false);
      seen.add(rule.key);
      expect(rule.fixes).toBeGreaterThan(0);
      expect(Object.keys(rule.defaults).length).toBeGreaterThan(0);
    }
  });

  it('builds stable fingerprints', () => {
    expect(fingerprintOf('r1', 'consumer.stalled', 'consumer:ORDERS/x')).toBe('r1:consumer.stalled:consumer:ORDERS/x');
  });
});
