import { describe, expect, it } from 'vitest';
import type { ClickHouseDerived } from '@/core/clickhouse/derive';
import type { ClusterDerived } from '@/core/clusters/derive';
import { findingLinks, findingLogWindow, LOGS_AFTER_MIN, LOGS_BEFORE_MIN } from '@/core/insights/links';
import type { NatsDerived } from '@/core/nats/derive';
import type { RedisDerived } from '@/core/redis/derive';
import type { ResourceDerived } from '@/core/resources/derived';
import type { ResourceKind } from '@/core/resources/kinds';
import { ruleByKey, rulesFor } from '@/core/rules/catalog';
import { FORECAST_DEFAULTS, forecastTo, hoursToReach, readingsOf, trendOf } from '@/core/rules/forecast';
import type { BackupPolicyView, BackupView, HistoryFrame, RelationView, RuleContext, RuleParams } from '@/core/rules/types';

const T0 = Date.UTC(2026, 11, 10, 8, 0, 0);
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const STEP_SEC = 30;

/** Readings of one key, every 30 seconds from T0. */
function series(key: string, values: number[]): HistoryFrame[] {
  return values.map((value, index) => ({ at: T0 + index * STEP_SEC * 1000, values: { [key]: value } }));
}

/** 121 readings over an hour, falling or rising by `perHour` to reach `latest`. */
function hourOf(key: string, latest: number, perHour: number): HistoryFrame[] {
  const step = perHour / 120;
  return series(
    key,
    Array.from({ length: 121 }, (_, index) => latest - step * (120 - index)),
  );
}

function run(key: string, input: { kind: ResourceKind; derived?: unknown; history?: HistoryFrame[]; backups?: BackupView; relations?: RelationView[]; clusterId?: string | null; id?: string }, params?: RuleParams) {
  const rule = ruleByKey(key);
  if (!rule) throw new Error(`no rule ${key}`);
  const context: RuleContext = {
    now: T0 + 3_600_000,
    resource: { id: input.id ?? 'r1', name: 'res', kind: input.kind, config: {} as never, clusterId: input.clusterId ?? null },
    derived: (input.derived ?? null) as ResourceDerived | null,
    error: null,
    history: input.history ?? [],
    backups: input.backups,
    relations: input.relations,
    params: { ...rule.defaults, ...params },
  };
  return rule.evaluate(context);
}

describe('trend forecasts', () => {
  it('fits a line through readings and says when it reaches a level', () => {
    const trend = trendOf(readingsOf(series('free', [100, 90, 80, 70]), 'free', 10));
    expect(trend?.slope).toBeCloseTo(-10 / STEP_SEC);
    expect(trend?.fit).toBeCloseTo(1);
    expect(trend?.spanSec).toBe(90);
    expect(hoursToReach(trend!, 0)).toBeCloseTo(70 / (10 / STEP_SEC) / 3600);
    expect(hoursToReach(trend!, 200)).toBeNull();
    expect(trendOf([{ at: T0, value: 1 }, { at: T0, value: 2 }, { at: T0, value: 3 }])).toBeNull();
  });

  it('stays silent on short windows, noisy metrics and far-away dates', () => {
    const steady = hourOf('free', 10 * GB, -2.5 * GB);
    expect(forecastTo(steady, 'free', 0, FORECAST_DEFAULTS)?.hours).toBeCloseTo(4);
    expect(forecastTo(steady.slice(-20), 'free', 0, FORECAST_DEFAULTS)).toBeNull();
    const noisy = series(
      'free',
      Array.from({ length: 121 }, (_, index) => 10 * GB + (index % 2 ? 3 * GB : -3 * GB) - index * MB),
    );
    expect(forecastTo(noisy, 'free', 0, FORECAST_DEFAULTS)).toBeNull();
    expect(forecastTo(hourOf('free', 10 * GB, -0.1 * GB), 'free', 0, FORECAST_DEFAULTS)).toBeNull();
    expect(forecastTo(hourOf('free', 10 * GB, 1 * GB), 'free', 0, FORECAST_DEFAULTS)).toBeNull();
  });
});

describe('forecast rules', () => {
  const disk = { name: 'default', path: '/var/lib/clickhouse/', free: 10 * GB, total: 100 * GB, usedShare: 0.9 };
  const clickhouse = { kind: 'clickhouse', disks: [disk] } as unknown as ClickHouseDerived;

  it('warns before a ClickHouse disk runs out, by how soon', () => {
    const critical = run('clickhouse.disk.forecast', { kind: 'clickhouse', derived: clickhouse, history: hourOf('ch.disk.default.free', 10 * GB, -2.5 * GB) });
    expect(critical).toHaveLength(1);
    expect(critical[0]).toMatchObject({ subject: 'disk:default', severity: 'CRIT', params: { disk: 'default', hours: 4, rate: 2.5, window: 60 } });
    const warning = run('clickhouse.disk.forecast', { kind: 'clickhouse', derived: clickhouse, history: hourOf('ch.disk.default.free', 10 * GB, -0.8 * GB) });
    expect(warning[0].severity).toBe('WARN');
    expect(run('clickhouse.disk.forecast', { kind: 'clickhouse', derived: clickhouse, history: hourOf('ch.disk.default.free', 10 * GB, -0.2 * GB) })).toEqual([]);
  });

  it('follows JetStream storage towards max_storage', () => {
    const nats = { kind: 'nats', jetstream: { storageUsed: 8 * GB, storageMax: 10 * GB } } as unknown as NatsDerived;
    const hits = run('nats.storage.forecast', { kind: 'nats', derived: nats, history: hourOf('js.storage', 8 * GB, 0.5 * GB) });
    expect(hits[0]).toMatchObject({ subject: 'jetstream', severity: 'CRIT', params: { hours: 4, usedGb: 8, maxGb: 10 } });
    const unlimited = { kind: 'nats', jetstream: { storageUsed: 8 * GB, storageMax: 0 } } as unknown as NatsDerived;
    expect(run('nats.storage.forecast', { kind: 'nats', derived: unlimited, history: hourOf('js.storage', 8 * GB, 0.5 * GB) })).toEqual([]);
  });

  it('follows Redis memory towards maxmemory, unless the policy evicts every key', () => {
    const history = hourOf('redis.mem_used', 900 * MB, 20 * MB);
    const redis = (policy: string, max: number | null) => ({ kind: 'redis', memory: { used: 900 * MB, max, policy } }) as unknown as RedisDerived;
    expect(run('redis.memory.forecast', { kind: 'redis', derived: redis('noeviction', 1024 * MB), history })[0]).toMatchObject({ severity: 'WARN', params: { hours: 6.2, policy: 'noeviction' } });
    expect(run('redis.memory.forecast', { kind: 'redis', derived: redis('allkeys-lru', 1024 * MB), history })).toEqual([]);
    expect(run('redis.memory.forecast', { kind: 'redis', derived: redis('noeviction', null), history })).toEqual([]);
  });
});

describe('backup rules', () => {
  const policy = (runs: BackupPolicyView['runs'], enabled = true): BackupPolicyView => ({ id: 'p1', name: 'nightly', enabled, strategy: 'redis-rdb', everyMinutes: 1440, runs });
  const redis = { kind: 'redis', keyspace: { keys: 120, expires: 0, dbs: [] } } as unknown as RedisDerived;
  const at = (minutes: number) => T0 - minutes * 60_000;

  it('notes a data store that no enabled policy protects', () => {
    const hits = run('backup.unprotected', { kind: 'redis', derived: redis, backups: { strategies: ['redis-rdb'], policies: [policy([], false)] } });
    expect(hits).toEqual([{ subject: 'backups', severity: 'INFO', params: { strategies: 'redis-rdb' }, evidence: { held: { keys: 120 }, strategies: ['redis-rdb'], disabledPolicies: ['nightly'] } }]);
    expect(run('backup.unprotected', { kind: 'redis', derived: redis, backups: { strategies: ['redis-rdb'], policies: [policy([])] } })).toEqual([]);
    const empty = { kind: 'redis', keyspace: { keys: 0, expires: 0, dbs: [] } } as unknown as RedisDerived;
    expect(run('backup.unprotected', { kind: 'redis', derived: empty, backups: { strategies: ['redis-rdb'], policies: [] } })).toEqual([]);
    expect(run('backup.unprotected', { kind: 'redis', derived: redis, backups: { strategies: [], policies: [] } })).toEqual([]);
  });

  it('leaves NATS members to their cluster, which carries the finding', () => {
    const nats = { kind: 'nats', streams: [{ name: 'ORDERS' }], jetstream: { storageUsed: GB } } as unknown as NatsDerived;
    const backups = { strategies: ['nats-stream-backup'], policies: [] };
    expect(run('backup.unprotected', { kind: 'nats', derived: nats, backups, clusterId: 'c1' })).toEqual([]);
    const cluster = { kind: 'cluster', nats: { streams: [{ name: 'ORDERS' }] } } as unknown as ClusterDerived;
    expect(run('backup.unprotected', { kind: 'cluster', derived: cluster, backups })[0].evidence).toMatchObject({ held: { streams: 1 } });
  });

  it('counts consecutive failed runs, newest first, past a run still going', () => {
    const failed = (minutes: number, error = 'NOAUTH Authentication required.\nmore') => ({ status: 'FAILED' as const, at: at(minutes), error });
    const ok = (minutes: number) => ({ status: 'SUCCEEDED' as const, at: at(minutes), error: null });
    const two = run('backup.failing', { kind: 'redis', backups: { strategies: ['redis-rdb'], policies: [policy([failed(10), failed(20), ok(30)])] } });
    expect(two[0]).toMatchObject({ subject: 'policy:p1', severity: 'WARN', params: { policy: 'nightly', runs: 2, error: 'NOAUTH Authentication required.' } });
    expect(two[0].evidence).toMatchObject({ lastSuccessAt: new Date(at(30)).toISOString() });
    const three = run('backup.failing', { kind: 'redis', backups: { strategies: [], policies: [policy([{ status: 'RUNNING', at: at(1), error: null }, failed(10), failed(20), failed(30)])] } });
    expect(three[0].severity).toBe('CRIT');
    expect(run('backup.failing', { kind: 'redis', backups: { strategies: [], policies: [policy([ok(5), failed(10), failed(20)])] } })).toEqual([]);
    expect(run('backup.failing', { kind: 'redis', backups: { strategies: [], policies: [policy([failed(10), failed(20), failed(30)], false)] } })).toEqual([]);
  });
});

describe('cluster relations', () => {
  const relation = (id: string, to: string, clusterId: string | null): RelationView => ({ id, kind: 'consumes', from: { id: `w-${id}`, name: `worker-${id}` }, to: { id: to, name: to, clusterId } });

  it('flags relations that still end at members, once, naming the members', () => {
    const hits = run('cluster.relations.members', { kind: 'cluster', id: 'gw', relations: [relation('a', 'nats-2', 'gw'), relation('b', 'nats-1', 'gw'), relation('c', 'nats-1', 'gw'), relation('d', 'gw', null)] });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ severity: 'WARN', params: { count: 3, members: 'nats-1, nats-2' } });
    expect(run('cluster.relations.members', { kind: 'cluster', id: 'gw', relations: [relation('d', 'gw', null)] })).toEqual([]);
  });

  it('runs stream and consumer rules on the cluster, node rules on members, and backup rules on both', () => {
    const onCluster = rulesFor('cluster', { memberKind: 'nats' }).map((rule) => rule.key);
    expect(onCluster).toEqual(expect.arrayContaining(['consumer.backlog.growing', 'stream.dlq.activity', 'cluster.relations.members', 'backup.unprotected', 'backup.failing']));
    expect(onCluster).not.toContain('nats.cpu.high');
    expect(onCluster).not.toContain('nats.storage.forecast');
    const onMember = rulesFor('nats', { inCluster: true }).map((rule) => rule.key);
    expect(onMember).toEqual(expect.arrayContaining(['nats.cpu.high', 'nats.storage.forecast', 'backup.failing']));
    expect(onMember).not.toContain('consumer.backlog.growing');
  });
});

describe('finding links', () => {
  const finding = (ruleKey: string, subject: string, severity: 'INFO' | 'WARN' | 'CRIT' = 'WARN') => ({ ruleKey, subject, severity, firstSeenAt: T0, lastSeenAt: T0 + 20 * 60_000, resolvedAt: null });
  const now = T0 + 60 * 60_000;
  const docker = (container: string) => ({ kind: 'nats' as const, config: { serverUrl: 'nats://n:4222', host: 'docker', docker: { container, composeProject: '', composeService: '' } } });

  it('opens the logs around the finding, never past now', () => {
    expect(findingLogWindow(finding('x', 's'), now)).toEqual({ from: T0 - LOGS_BEFORE_MIN * 60_000, to: T0 + (20 + LOGS_AFTER_MIN) * 60_000, level: 'warn' });
    expect(findingLogWindow({ ...finding('x', 's', 'INFO'), lastSeenAt: now }, now)).toMatchObject({ to: now, level: 'all' });
  });

  it('sends a consumer finding of a cluster to its logs and to that consumer in the Explorer', () => {
    const links = findingLinks('demo', finding('consumer.backlog.growing', 'consumer:ORDERS/billing'), { id: 'gw', kind: 'cluster', config: { memberKind: 'nats' }, members: [docker('nats-1'), docker('nats-2')] }, now);
    expect(links.map((link) => link.kind)).toEqual(['logs', 'explorer']);
    expect(links[0].href).toMatch(/^\/p\/demo\/resources\/gw\/logs\?from=.*&level=warn$/);
    expect(links[1].href).toBe('/p/demo/resources/gw/explorer?q=nats.consumer&p.stream=ORDERS&p.consumer=billing');
  });

  it('narrows a member finding of a cluster to that member, and picks the question by rule', () => {
    const member = findingLinks('demo', finding('cluster.member.down', 'member:nats-2'), { id: 'gw', kind: 'cluster', config: { memberKind: 'nats' }, members: [docker('nats-1'), docker('nats-2')] }, now);
    expect(member[0].href).toContain('source=nats-2');
    expect(member[1].href).toBe('/p/demo/resources/gw/explorer?q=nats.routez');
    const failing = findingLinks('demo', finding('clickhouse.queries.failing', 'queries'), { id: 'ch', kind: 'clickhouse', config: { url: 'http://ch:8123' } }, now);
    expect(failing.map((link) => link.kind)).toEqual(['logs', 'explorer']);
    expect(failing[1].href).toBe('/p/demo/resources/ch/explorer?q=ch.queries&p.status=failed');
  });

  it('answers platform findings with the host, and only where the host is set', () => {
    const cloudRun = { id: 'api', kind: 'api' as const, config: { platform: 'cloud_run_service', cloudRun: { project: 'p', region: 'europe-west1', name: 'api' }, health: { target: '' } } };
    const links = findingLinks('demo', finding('api.not_ready', 'service'), cloudRun, now);
    expect(links.map((link) => link.kind)).toEqual(['logs', 'explorer', 'revisions']);
    expect(links[1].href).toBe('/p/demo/resources/api/explorer?q=cloudrun.revisions');
    const nowhere = { id: 'w', kind: 'worker' as const, config: { platform: 'none' } };
    expect(findingLinks('demo', finding('worker.not_ready', 'service'), nowhere, now)).toEqual([]);
    const machine = { id: 'm', kind: 'machine' as const, config: { address: 'http://agent.k3k3k3k3k3k3k3.agent.internal' } };
    expect(findingLinks('demo', finding('machine.container.down', 'container:web'), machine, now)).toEqual([{ kind: 'remote', href: '/p/demo/onprem?tab=remote' }]);
    expect(findingLinks('demo', finding('machine.disk.full', 'disk:root'), machine, now)).toEqual([]);
  });

  it('sends findings of web servers, sites and ZITADEL to the question that answers them', () => {
    const docker = { host: 'docker', platform: 'docker', docker: { container: 'edge', composeProject: '', composeService: '' } };
    const proxy = { id: 'px', kind: 'proxy' as const, config: { engine: 'nginx', statusUrl: 'http://edge/status', sites: [{ url: 'https://shop.example.com', expectStatus: '200-399' }], accessLog: true, ...docker } };
    const query = (rule: string, resource: Parameters<typeof findingLinks>[2]) => findingLinks('demo', finding(rule, 'x'), resource, now).find((link) => link.kind === 'explorer')?.href;
    expect(query('proxy.errors.high', proxy)).toBe('/p/demo/resources/px/explorer?q=req.paths&p.status=5xx');
    expect(query('proxy.client_errors.high', proxy)).toBe('/p/demo/resources/px/explorer?q=req.clients&p.status=4xx');
    expect(query('proxy.site.down', proxy)).toBe('/p/demo/resources/px/explorer?q=px.sites');
    const site = { id: 'web', kind: 'webapp' as const, config: { url: 'https://shop.example.com', pages: [], ...docker } };
    expect(query('webapp.page.down', site)).toBe('/p/demo/resources/web/explorer?q=web.page');
    const zitadel = { id: 'zt', kind: 'zitadel' as const, config: { hosting: 'self_hosted', url: 'https://auth.example.com', metrics: true, ...docker }, secrets: ['token'] };
    expect(query('zitadel.projections.lag', zitadel)).toMatch(/^\/p\/demo\/resources\/zt\/explorer\?q=zt\./);
    expect(query('security.attack.identity', zitadel)).toMatch(/q=zt\.logins$/);
  });

  it('opens the security page at the right tab', () => {
    const href = (rule: string, resource: Parameters<typeof findingLinks>[2] = null) => findingLinks('demo', finding(rule, 'x'), resource, now).find((link) => link.kind === 'security')?.href;
    const api = { id: 'api', kind: 'api' as const, config: { platform: 'none' } };
    expect(href('security.attack.scanner', api)).toBe('/p/demo/security?tab=attacks&resource=api');
    expect(href('security.exposure')).toBe('/p/demo/security?tab=exposure');
    expect(href('security.rotation')).toBe('/p/demo/security?tab=keys');
    expect(href('security.web.headers', api)).toMatch(/^\/p\/demo\//);
  });

  it('points certificate, backup and relation findings at the page that fixes them', () => {
    expect(findingLinks('demo', finding('cert.expiry', 'cert:api.example.com'), { id: 'e', kind: 'endpoint', config: { url: 'https://api.example.com' } }, now).map((link) => link.kind)).toEqual([
      'certificates',
    ]);
    expect(findingLinks('demo', finding('backup.failing', 'policy:abc'), null, now)).toEqual([{ kind: 'backups', href: '/p/demo/backups?policy=abc' }]);
    expect(findingLinks('demo', finding('cluster.relations.members', 'relations'), { id: 'gw', kind: 'cluster', config: { memberKind: 'redis' }, members: [] }, now)).toEqual([
      { kind: 'cluster', href: '/p/demo/resources/gw' },
    ]);
  });
});
