'use client';

import type { NatsDerived } from '@/core/nats/derive';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { FlowEdge, FlowNode } from '@/shared/ui/flowmap';
import { FlowMap } from '@/shared/ui/flowmap';

const X = [16, 230, 500, 790];
const ROW = 72;
const TOP = 30;

/**
 * Inside one NATS server: what publishes into each stream, which consumers read from it,
 * and the connections that drain each consumer. Dot speed follows the measured rates.
 */
export function PipelineView({ derived, workerNames }: { derived: NatsDerived; workerNames: Record<string, string> }) {
  const t = useTranslator();
  const format = useFormat();
  const streams = derived.streams;
  const consumers = derived.consumers;

  const subscribers = new Map<string, { label: string; refs: string[]; consumers: Set<string>; rate: number; pull: boolean; waiting: number }>();
  for (const consumer of consumers) {
    const worker = workerNames[consumer.key];
    const connections = derived.connections.filter((connection) => consumer.instanceRefs.includes(connection.ref));
    const fallback = consumer.push ? t('pipeline.noSubscriber') : t('pipeline.pull');
    const label = worker ?? (connections[0] ? connections[0].name || connections[0].ip : fallback);
    const key = worker ? `w:${worker}` : connections.length ? `c:${label}` : `none:${consumer.key}`;
    const entry = subscribers.get(key) ?? { label, refs: [], consumers: new Set<string>(), rate: 0, pull: false, waiting: 0 };
    entry.refs.push(...connections.map((connection) => connection.ref));
    entry.consumers.add(consumer.key);
    entry.rate += consumer.ackRate ?? 0;
    if (!consumer.push) {
      entry.pull = true;
      entry.waiting += consumer.waiting;
    }
    subscribers.set(key, entry);
  }
  const subscriberSub = (entry: { refs: string[]; rate: number; pull: boolean; waiting: number }) => {
    if (entry.refs.length) return entry.rate > 0 ? t('pipeline.instancesRate', { count: new Set(entry.refs).size, rate: format.rate(entry.rate) }) : t('pipeline.instances', { count: new Set(entry.refs).size });
    if (entry.pull && entry.waiting > 0) return t('pipeline.pullWaiting', { count: entry.waiting });
    if (entry.pull && entry.rate > 0) return t('pipeline.pulling');
    return t('pipeline.idle');
  };

  const rows = Math.max(streams.length, consumers.length, subscribers.size, 1);
  const center = (count: number, index: number) => TOP + ((rows - count) * ROW) / 2 + index * ROW;

  const nodes: FlowNode[] = [
    {
      id: 'publishers',
      x: X[0],
      y: center(1, 0),
      w: 170,
      label: t('pipeline.publishers'),
      sub: format.rate(derived.totals.pubRate),
      status: derived.server.healthy ? 'UP' : 'DEGRADED',
      accent: 'var(--accent-3)',
    },
    ...streams.map((stream, index) => ({
      id: `s:${stream.name}`,
      x: X[1],
      y: center(streams.length, index),
      w: 220,
      label: stream.name,
      sub: `${format.compact(stream.messages)} · ${format.bytes(stream.bytes)}`,
      status: (stream.isDlq && stream.messages > 0 ? 'DEGRADED' : 'UP') as FlowNode['status'],
      accent: stream.isDlq ? 'var(--crit)' : 'var(--accent)',
    })),
    ...consumers.map((consumer, index) => ({
      id: `c:${consumer.key}`,
      x: X[2],
      y: center(consumers.length, index),
      w: 240,
      label: consumer.name,
      sub: t('pipeline.consumerSub', { backlog: format.compact(consumer.backlog), rate: format.rate(consumer.ackRate) }),
      status: (consumer.pushBound === false && consumer.backlog > 0
        ? 'DOWN'
        : consumer.saturation !== null && consumer.saturation >= 0.9
          ? 'DEGRADED'
          : 'UP') as FlowNode['status'],
      accent: 'var(--accent-2)',
      pulse: consumer.saturation !== null && consumer.saturation >= 0.9,
    })),
    ...[...subscribers.entries()].map(([key, entry], index) => ({
      id: `w:${key}`,
      x: X[3],
      y: center(subscribers.size, index),
      w: 200,
      label: entry.label,
      sub: subscriberSub(entry),
      status: (entry.refs.length || (entry.pull && (entry.rate > 0 || entry.waiting > 0)) ? 'UP' : entry.pull ? 'UNKNOWN' : 'DOWN') as FlowNode['status'],
      accent: 'var(--accent-2)',
    })),
  ];

  const edges: FlowEdge[] = [
    ...streams.map((stream) => ({
      id: `p-${stream.name}`,
      from: 'publishers',
      to: `s:${stream.name}`,
      rate: stream.pubRate,
      color: 'var(--accent-3)',
    })),
    ...consumers.map((consumer) => ({
      id: `sc-${consumer.key}`,
      from: `s:${consumer.stream}`,
      to: `c:${consumer.key}`,
      rate: consumer.deliverRate,
      stalled: consumer.backlog > 0 && consumer.ackRate === 0,
      label: format.rate(consumer.deliverRate),
    })),
    ...[...subscribers.entries()].flatMap(([key, entry]) =>
      [...entry.consumers].map((consumerKey) => {
        const consumer = consumers.find((item) => item.key === consumerKey);
        return {
          id: `cw-${consumerKey}-${key}`,
          from: `c:${consumerKey}`,
          to: `w:${key}`,
          rate: consumer?.ackRate ?? null,
          color: 'var(--accent-2)',
        };
      }),
    ),
  ];

  return (
    <FlowMap
      nodes={nodes}
      edges={edges}
      height={TOP + rows * ROW + 8}
      columns={[
        { x: X[0], title: t('pipeline.col.in') },
        { x: X[1], title: t('pipeline.col.streams') },
        { x: X[2], title: t('pipeline.col.consumers') },
        { x: X[3], title: t('pipeline.col.workers') },
      ]}
      empty={t('pipeline.empty')}
    />
  );
}
