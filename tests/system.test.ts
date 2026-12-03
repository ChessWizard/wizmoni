import { describe, expect, it } from 'vitest';
import type { Dimension, SystemEdge, SystemModel, SystemNode } from '@/core/system/model';
import { blastRadius, consumerVerdict, entryCandidates, factorForRate, flowBalance, flowNotes, pathsFrom, reach, simulate, singlePoints, workSummary } from '@/core/system/model';
import { systemReport } from '@/core/system/report';

function node(input: Partial<SystemNode> & Pick<SystemNode, 'id' | 'kind'>): SystemNode {
  const role = input.kind === 'nats' ? 'hub' : input.kind === 'redis' ? 'store' : input.kind === 'endpoint' ? 'endpoint' : 'service';
  return {
    name: input.id,
    role,
    status: 'UP',
    enabled: true,
    platform: null,
    throughput: { rate: null, capacityNow: null, capacityMax: null, sourceKey: 'test' },
    latencyMs: null,
    errorShare: null,
    dimensions: [],
    channels: [],
    redundancy: { level: 'unknown', noteKey: 'test' },
    ...input,
  };
}

function edge(input: Partial<SystemEdge> & Pick<SystemEdge, 'id' | 'from' | 'to' | 'kind'>): SystemEdge {
  return {
    channel: null,
    label: input.id,
    rate: null,
    backlog: null,
    backlogGrowth: null,
    drainEtaSec: null,
    processed: null,
    capacityNow: null,
    capacityMax: null,
    rateSource: null,
    isDlq: false,
    ...input,
  };
}

const consume = (id: string, channel: string, perUnit: number, now: number, max: number, current: number, rateSource = 'measured'): Dimension => ({
  key: `consume:${id}`,
  labelKey: 'system.dim.consume',
  unit: 'rate',
  current,
  limit: null,
  scales: 'load',
  raise: 'max-instances',
  perUnit,
  unitsNow: now,
  unitsMax: max,
  rateSource,
  channel,
});

/** An API writes ORDERS and EVENTS; a worker reads each; the API calls an endpoint and uses a cache. */
function model(): SystemModel {
  return {
    at: 0,
    targetUtilization: 0.7,
    nodes: [
      node({ id: 'api', kind: 'api', throughput: { rate: 100, capacityNow: 200, capacityMax: 400, sourceKey: 'test' }, latencyMs: 40, redundancy: { level: 'full', noteKey: 'x' } }),
      node({
        id: 'bus',
        kind: 'nats',
        channels: [
          { name: 'ORDERS', inRate: 60, bytesRate: 6000, bytes: 1000, limitBytes: 1_000_000, maxAgeSec: 100, isDlq: false },
          { name: 'EVENTS', inRate: 40, bytesRate: 4000, bytes: 500, limitBytes: null, maxAgeSec: 100, isDlq: false },
          { name: 'IDLE', inRate: 5, bytesRate: 0, bytes: 0, limitBytes: null, maxAgeSec: 0, isDlq: false },
        ],
        dimensions: [
          { key: 'stream:ORDERS', labelKey: 'system.dim.stream', unit: 'bytes', current: 500_000, limit: 1_000_000, scales: 'load', raise: 'config', channel: 'ORDERS' },
          { key: 'stream:EVENTS', labelKey: 'system.dim.stream', unit: 'bytes', current: 400_000, limit: null, scales: 'load', raise: 'config', channel: 'EVENTS' },
          { key: 'storage', labelKey: 'system.dim.jetstream', unit: 'bytes', current: 1_000_000, limit: 4_000_000, scales: 'load', raise: 'size', parts: ['stream:ORDERS', 'stream:EVENTS'] },
        ],
        redundancy: { level: 'none', noteKey: 'system.redundancy.singleServer' },
      }),
      node({ id: 'orders-worker', kind: 'worker', dimensions: [consume('o', 'ORDERS', 10, 8, 10, 60)], redundancy: { level: 'full', noteKey: 'x' } }),
      node({ id: 'events-worker', kind: 'worker', dimensions: [consume('e', 'EVENTS', 50, 1, 1, 40, 'lower-bound')], redundancy: { level: 'none', noteKey: 'system.redundancy.oneInstanceMax' } }),
      node({ id: 'cache', kind: 'redis', throughput: { rate: 500, capacityNow: 5000, capacityMax: 5000, sourceKey: 'test' }, redundancy: { level: 'none', noteKey: 'system.redundancy.noReplica' } }),
      node({ id: 'partner', kind: 'endpoint' }),
    ],
    edges: [
      edge({ id: 'p1', from: 'api', to: 'bus', kind: 'produces', channel: 'ORDERS', rate: 60 }),
      edge({ id: 'p2', from: 'api', to: 'bus', kind: 'produces', channel: 'EVENTS', rate: 40 }),
      edge({ id: 'c1', from: 'orders-worker', to: 'bus', kind: 'consumes', channel: 'ORDERS', rate: 60, processed: 55, capacityNow: 80, capacityMax: 100, backlog: 500, backlogGrowth: 5, rateSource: 'measured' }),
      edge({ id: 'c2', from: 'events-worker', to: 'bus', kind: 'consumes', channel: 'EVENTS', rate: 40, processed: 40, capacityNow: 40, capacityMax: 40, backlog: 0, backlogGrowth: 0, rateSource: 'lower-bound' }),
      edge({ id: 'u1', from: 'api', to: 'cache', kind: 'uses' }),
      edge({ id: 'k1', from: 'events-worker', to: 'partner', kind: 'calls' }),
    ],
  };
}

describe('consumerVerdict', () => {
  const base = { processed: 10, capacityNow: 20, capacityMax: 40, backlog: 0, backlogGrowth: 0 };
  it('is behind when the backlog grows faster than noise', () => {
    expect(consumerVerdict({ ...base, arrival: 10, backlogGrowth: 2 }, 0.7)).toBe('behind');
  });
  it('is tight above the target utilisation', () => {
    expect(consumerVerdict({ ...base, arrival: 15 }, 0.7)).toBe('tight');
  });
  it('keeps up with room to spare', () => {
    expect(consumerVerdict({ ...base, arrival: 5 }, 0.7)).toBe('ok');
  });
  it('treats a lower-bound rate as keeping up while nothing piles up', () => {
    expect(consumerVerdict({ ...base, arrival: 20, capacityNow: 20, rateSource: 'lower-bound' }, 0.7)).toBe('ok');
  });
  it('is idle with nothing arriving and nothing waiting', () => {
    expect(consumerVerdict({ ...base, arrival: 0 }, 0.7)).toBe('idle');
  });
});

describe('flowBalance', () => {
  it('pairs producers and consumers per channel and puts the worst first', () => {
    const rows = flowBalance(model());
    expect(rows[0]?.channel).toBe('ORDERS');
    expect(rows[0]?.verdict).toBe('behind');
    expect(rows[0]?.producers.map((item) => item.name)).toEqual(['api']);
    const events = rows.find((row) => row.channel === 'EVENTS');
    expect(events?.verdict).toBe('ok');
    expect(rows.find((row) => row.channel === 'IDLE')?.verdict).toBe('no-consumer');
  });
  it('says how much a flow can carry before its slowest consumer falls behind', () => {
    const orders = flowBalance(model()).find((row) => row.channel === 'ORDERS');
    expect(orders?.maxInRate).toBeCloseTo(100);
  });
  it('writes one note per problem and folds lower-bound consumers into one', () => {
    const notes = flowNotes(flowBalance(model()));
    expect(notes.filter((note) => note.key === 'system.note.behind')).toHaveLength(1);
    expect(notes.filter((note) => note.key === 'system.note.noConsumer')).toHaveLength(1);
    expect(notes.filter((note) => note.key === 'system.note.lowerBound')).toHaveLength(1);
  });
});

describe('pathsFrom', () => {
  it('follows produces into consumers, and calls and uses outwards', () => {
    const paths = pathsFrom(model(), 'api');
    const routes = paths.map((path) => path.hops.map((hop) => hop.name).join(' > '));
    expect(routes).toContain('api > bus > orders-worker');
    expect(routes).toContain('api > bus > events-worker > partner');
    expect(routes).toContain('api > cache');
  });
  it('names the weakest step and adds the time spent waiting in backlogs', () => {
    const orders = pathsFrom(model(), 'api').find((path) => path.hops.some((hop) => hop.name === 'orders-worker'));
    expect(orders?.bottleneck).toBeCloseTo(100 / 60);
    const wait = orders?.hops.find((hop) => hop.name === 'orders-worker')?.waitSec;
    expect(wait).toBeCloseTo(500 / 55);
  });
  it('offers services nothing feeds as entries first', () => {
    expect(entryCandidates(model())[0]?.id).toBe('api');
  });
});

describe('blastRadius', () => {
  it('a hub going down stops its producers and starves every consumer', () => {
    const impacted = blastRadius(model(), 'bus');
    expect(impacted.find((item) => item.nodeId === 'api')?.impact).toBe('publish-fails');
    expect(impacted.find((item) => item.nodeId === 'orders-worker')?.impact).toBe('input-stops');
    expect(impacted.find((item) => item.nodeId === 'events-worker')?.impact).toBe('input-stops');
  });
  it('a store going down reaches the services that use it', () => {
    expect(blastRadius(model(), 'cache').map((item) => [item.nodeId, item.impact])).toEqual([['api', 'store-unavailable']]);
  });
  it('a service going down starves what consumes its output', () => {
    expect(blastRadius(model(), 'api').map((item) => item.nodeId).sort()).toEqual(['events-worker', 'orders-worker']);
  });
});

describe('singlePoints', () => {
  it('ranks resources without redundancy by how many depend on them', () => {
    const points = singlePoints(model());
    expect(points[0]?.nodeId).toBe('bus');
    expect(points[0]?.severity).toBe('CRIT');
    expect(points.find((item) => item.nodeId === 'cache')?.severity).toBe('WARN');
  });
});

describe('simulate', () => {
  it('turns a factor into instances needed and flags the ones past their cap', () => {
    const result = simulate(model(), { factor: 2 });
    const orders = result.projections.find((item) => item.key === 'consume:o');
    expect(orders?.projected).toBe(120);
    expect(orders?.unitsRequired).toBe(Math.ceil(120 / (10 * 0.7)));
    expect(orders?.outcome).toBe('blocked');
  });
  it('marks a need measured from a lower-bound rate as one to verify', () => {
    const events = simulate(model(), { factor: 2 }).projections.find((item) => item.key === 'consume:e');
    expect(events?.outcome).toBe('check');
  });
  it('caps each stream at its limit when it sums storage', () => {
    const storage = simulate(model(), { factor: 3 }).projections.find((item) => item.key === 'storage');
    expect(storage?.projected).toBe(1_000_000 + 1_200_000);
    expect(storage?.outcome).toBe('ok');
  });
  it('scales only what an entry reaches', () => {
    const scoped = reach(model(), 'events-worker');
    expect(scoped.nodes.has('partner')).toBe(true);
    expect(scoped.nodes.has('orders-worker')).toBe(false);
    const result = simulate(model(), { factor: 2, entryId: 'events-worker' });
    expect(result.projections.find((item) => item.key === 'consume:o')?.scaled).toBe(false);
  });
  it('names the first limit and the factor it breaks at', () => {
    const first = simulate(model(), { factor: 1 }).firstLimit;
    expect(first?.node).toBe('orders-worker');
    expect(first?.atFactor).toBeCloseTo(100 / 60, 1);
  });
  it('turns a target rate into a factor of today', () => {
    expect(factorForRate(model(), 'api', 250)).toBe(2.5);
    expect(factorForRate(model(), 'partner', 10)).toBeNull();
  });
});

describe('systemReport', () => {
  it('sends names and rounded figures, never ids', () => {
    const report = systemReport(model(), { type: 'scenario', factor: 2, entryId: 'api' });
    const text = JSON.stringify(report);
    expect(text).toContain('traffic from api');
    expect(report.projections).toBeInstanceOf(Array);
  });
  it('answers only the question asked', () => {
    expect(Object.keys(systemReport(model(), { type: 'spof' }))).toContain('singlePoints');
    expect(Object.keys(systemReport(model(), { type: 'flow' }))).toContain('flows');
  });
});

describe('workSummary', () => {
  it('counts work once, where it enters: requests to an API nothing calls and messages into a queue nothing watched writes', () => {
    const summary = workSummary(model());
    expect(summary.incoming).toBe(100 + 5);
    expect(summary.up).toBe(6);
    expect(summary.total).toBe(6);
  });

  it('names the measured dimension closest to its limit, whatever kind owns it', () => {
    const busiest = workSummary(model()).busiest;
    expect(busiest?.name).toBe('bus');
    expect(busiest?.labelKey).toBe('system.dim.stream');
    expect(busiest?.ratio).toBeCloseTo(0.5);
  });

  it('adds what services finish and what queues hold, and leaves unknowns unknown', () => {
    const base = model();
    expect(workSummary(base).processed).toBeNull();
    expect(workSummary(base).waiting).toBeNull();
    const withWork: SystemModel = {
      ...base,
      nodes: base.nodes.map((item) => {
        if (item.id === 'orders-worker') return { ...item, throughput: { ...item.throughput, completed: 55 } };
        if (item.id === 'events-worker') return { ...item, throughput: { ...item.throughput, completed: 40 } };
        if (item.id === 'api') return { ...item, throughput: { ...item.throughput, completed: 100 } };
        if (item.id === 'bus') return { ...item, throughput: { ...item.throughput, waiting: 500 } };
        return item;
      }),
    };
    const summary = workSummary(withWork);
    expect(summary.processed).toBe(195);
    expect(summary.waiting).toBe(500);
  });

  it('counts the output of a producer nothing feeds, never dead letters, and nothing from a disabled resource', () => {
    const base = model();
    const producer = node({ id: 'importer', kind: 'worker' });
    const withProducer: SystemModel = {
      ...base,
      nodes: [
        ...base.nodes.map((item) =>
          item.id === 'bus'
            ? { ...item, channels: [...item.channels, { name: 'IMPORT', inRate: 30, bytesRate: 0, bytes: 0, limitBytes: null, maxAgeSec: 0, isDlq: false }, { name: 'DLQ', inRate: 9, bytesRate: 0, bytes: 0, limitBytes: null, maxAgeSec: 0, isDlq: true }] }
            : item.id === 'partner'
              ? { ...item, enabled: false }
              : item,
        ),
        producer,
      ],
      edges: [...base.edges, edge({ id: 'p3', from: 'importer', to: 'bus', kind: 'produces', channel: 'IMPORT', rate: 30 })],
    };
    const summary = workSummary(withProducer);
    expect(summary.incoming).toBe(100 + 5 + 30);
    expect(summary.total).toBe(6);
  });
});

describe('workSummary limits', () => {
  it('uses a measured fill over a projection, so a stream full by message count is the busiest', () => {
    const base = model();
    const full: SystemModel = {
      ...base,
      nodes: base.nodes.map((item) =>
        item.id === 'bus'
          ? { ...item, dimensions: item.dimensions.map((dimension) => (dimension.key === 'stream:EVENTS' ? { ...dimension, assumptionKey: 'system.assume.window', fill: 1 } : dimension)) }
          : item,
      ),
    };
    const busiest = workSummary(full).busiest;
    expect(busiest?.ratio).toBe(1);
    expect(busiest?.labelKey).toBe('system.dim.stream');
  });
});
