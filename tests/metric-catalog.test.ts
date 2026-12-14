import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { niceScale } from '@/core/format/scale';
import { METRIC_FAMILIES, METRIC_IDS, describeMetric, groupMetrics, relationName } from '@/core/metrics/catalog';

const en = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/messages/en.json'), 'utf8')) as Record<string, string>;
const tr = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/messages/tr.json'), 'utf8')) as Record<string, string>;
const flatten = readFileSync(join(process.cwd(), 'src/core/metrics/flatten.ts'), 'utf8');

describe('metric catalog', () => {
  it('describes every literal key the collectors write', () => {
    const keys = [...flatten.matchAll(/put\(frame, '([^']+)'/g)].map((match) => match[1]);
    expect(keys.length).toBeGreaterThan(150);
    expect(keys.filter((key) => describeMetric(key).id === null)).toEqual([]);
  });

  it('reads the name out of templated keys', () => {
    expect(describeMetric('consumer.EVENTS/fulfiller-group.ack_pending')).toEqual({ key: 'consumer.EVENTS/fulfiller-group.ack_pending', id: 'consumer.ack_pending', family: 'consumer', name: 'EVENTS/fulfiller-group' });
    expect(describeMetric('consumer.ORDERS/fulfiller.backlog_growth').id).toBe('consumer.backlog_growth');
    expect(describeMetric('consumer.ORDERS/fulfiller.backlog').id).toBe('consumer.backlog');
    expect(describeMetric('stream.ORDERS.pub_rate')).toMatchObject({ id: 'stream.pub_rate', family: 'stream', name: 'ORDERS' });
    expect(describeMetric('redis.cmd.GET.p99')).toMatchObject({ id: 'redis.cmd.p99', family: 'redisCmd', name: 'GET' });
    expect(describeMetric('ch.disk.default.used_pct')).toMatchObject({ id: 'ch.disk.used_pct', family: 'chDisk', name: 'default' });
    expect(describeMetric('api.rate.5xx')).toMatchObject({ id: 'api.rate', family: 'api', name: '5xx' });
    expect(describeMetric('rel.cmx1.utilization')).toMatchObject({ id: 'rel.utilization', family: 'relIn', name: 'cmx1' });
    expect(describeMetric('out.cmx1.pub_rate')).toMatchObject({ id: 'out.pub_rate', family: 'relOut', name: 'cmx1' });
    expect(describeMetric('member.cmx2.in')).toMatchObject({ id: 'member.in', family: 'member', name: 'cmx2' });
    expect(describeMetric('pg.tps')).toMatchObject({ id: 'pg.tps', family: 'postgres', name: null });
    expect(describeMetric('custom.thing')).toEqual({ key: 'custom.thing', id: null, family: 'other', name: null });
    expect(describeMetric('stream..pub_rate').id).toBeNull();
  });

  it('has an English and Turkish label and explanation for every metric and family', () => {
    const missing = [...METRIC_IDS.flatMap((id) => [`metricDoc.${id}`, `metricHint.${id}`]), ...METRIC_FAMILIES.map((family) => `metricFamily.${family}`)].filter((key) => !en[key] || !tr[key]);
    expect(missing).toEqual([]);
    expect(new Set(METRIC_IDS).size).toBe(METRIC_IDS.length);
  });

  it('groups metrics by what they belong to, in a stable order', () => {
    const groups = groupMetrics([{ key: 'consumer.B/b.ack_rate' }, { key: 'server.cpu' }, { key: 'consumer.A/a.backlog' }, { key: 'consumer.B/b.backlog' }, { key: 'zzz' }]);
    expect(groups.map((group) => [group.family, group.name, group.items.length])).toEqual([
      ['server', null, 1],
      ['consumer', 'A/a', 1],
      ['consumer', 'B/b', 2],
      ['other', null, 1],
    ]);
  });

  it('names relations after their ends and target', () => {
    const names = new Map([
      ['w', 'billing-worker'],
      ['n', 'nats-prod'],
    ]);
    expect(relationName({ fromId: 'w', toId: 'n', config: { stream: 'EVENTS', consumer: 'billing' } }, names)).toBe('billing-worker → nats-prod (EVENTS/billing)');
    expect(relationName({ fromId: 'w', toId: 'x', config: null }, names)).toBe('billing-worker → ?');
  });
});

describe('nice axis scale', () => {
  it('rounds the top to a readable step', () => {
    expect(niceScale(0, 87, 4)).toEqual({ min: 0, max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale(0, 1.12, 4).ticks).toEqual([0, 0.5, 1, 1.5]);
    expect(niceScale(0, 1, 2).ticks).toEqual([0, 0.5, 1]);
    expect(niceScale(0, 0, 3).ticks).toEqual([0, 0.5, 1]);
  });

  it('covers negative values and odd ranges', () => {
    const scale = niceScale(-3.2, 10, 4);
    expect(scale.min).toBeLessThanOrEqual(-3.2);
    expect(scale.max).toBeGreaterThanOrEqual(10);
    expect(scale.ticks).toContain(0);
    const tiny = niceScale(0, 0.00042, 4);
    expect(tiny.max).toBeGreaterThanOrEqual(0.00042);
    expect(tiny.ticks.length).toBeLessThanOrEqual(6);
  });
});
