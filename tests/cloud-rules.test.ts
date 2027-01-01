import { describe, expect, it } from 'vitest';
import { deriveApi } from '@/core/apis/derive';
import { flattenApi, flattenMachine, flattenPlatform } from '@/core/metrics/flatten';
import type { MachineCloud, MachineReading } from '@/core/machines/derive';
import { deriveMachine } from '@/core/machines/derive';
import type { VirtualMachine } from '@/core/machines/virtual';
import { vmCloud, vmReading } from '@/core/machines/virtual';
import type { ManagedDatabase } from '@/core/postgres/managed';
import { databasePlatform } from '@/core/postgres/managed';
import type { ResourceConfig, ResourceKind } from '@/core/resources/kinds';
import { apiConfigSchema, machineConfigSchema, postgresConfigSchema, redisConfigSchema } from '@/core/resources/kinds';
import type { EvaluatedHit } from '@/core/rules/catalog';
import { evaluateRules } from '@/core/rules/catalog';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { reachContext } from '@/services/collectors/reach';
import { createTranslator } from '@/shared/i18n/translate';

const T0 = Date.parse('2026-12-30T10:00:00Z');
const GIB = 1024 ** 3;
const AWS = { region: 'eu-central-1', name: 'db-1' };

const judge = (kind: ResourceKind, config: ResourceConfig, given: { derived?: unknown; error?: string; values?: Record<string, number>; frames?: number }): EvaluatedHit[] => {
  const resource = { id: 'r', name: 'orders', kind, config, clusterId: null };
  const history = Array.from({ length: given.frames ?? 12 }, (_, step) => ({ at: T0 - (11 - step) * 60_000, values: given.values ?? {} }));
  return evaluateRules({ now: T0, resource, derived: (given.derived ?? null) as never, error: given.error ?? null, history, reach: reachContext(resource, T0) }, {});
};
const keysOf = (hits: readonly EvaluatedHit[]) => hits.map((hit) => `${hit.ruleKey}:${hit.severity}`);
const said = (hit: EvaluatedHit, locale: 'en' | 'tr') => createTranslator(locale)(`rule.${hit.ruleKey}.message` as never, { resource: 'orders', ...hit.params });

describe('a machine read from its cloud', () => {
  const config = machineConfigSchema.parse({ host: 'aws_ec2', aws: AWS });
  const vm = (over: Partial<VirtualMachine> = {}): VirtualMachine => ({ id: 'i-1', name: 'db-1', state: 'running', detail: '', size: 'm7g.large', image: 'Linux/UNIX', arch: 'arm64', cores: 2, memory: 8 * GIB, startedAt: T0 - 86_400_000, privateAddress: '10.0.2.9', publicAddress: '', zone: 'eu-central-1b', cpu: 0.2, memoryUsed: 2 * GIB, disks: [], ...over });
  const derive = (machine: VirtualMachine) => deriveMachine(vmReading(machine, T0) as MachineReading, 20, vmCloud(machine, 'aws_ec2') as MachineCloud);
  const hits = (machine: VirtualMachine) => judge('machine', config, { derived: derive(machine), values: flattenMachine(derive(machine)) });

  it('is found when the cloud says it is off or ill, and not while it runs', () => {
    expect(keysOf(hits(vm()))).toEqual([]);
    const [off] = hits(vm({ state: 'stopped', detail: 'Client.UserInitiatedShutdown' }));
    expect(off).toMatchObject({ ruleKey: 'machine.cloud.state', severity: 'CRIT' });
    expect([said(off, 'en'), said(off, 'tr')]).toEqual(['The cloud reports orders as: Stopped (Client.UserInitiatedShutdown).', expect.stringContaining('(Client.UserInitiatedShutdown)')]);
    expect(keysOf(hits(vm({ state: 'unhealthy', detail: 'instance check failed' })))).toEqual(['machine.cloud.state:CRIT']);
  });

  it('is told busy without a word about containers it does not have', () => {
    const [memory, cpu] = hits(vm({ cpu: 0.97, memoryUsed: 7.5 * GIB })).sort((a, b) => b.ruleKey.localeCompare(a.ruleKey));
    expect([said(memory, 'en'), said(memory, 'tr')]).toEqual(['orders uses 94% of its 8 GB memory.', 'orders 8 GB belleğinin %94 kadarını kullanıyor.']);
    expect([said(cpu, 'en'), said(cpu, 'tr')]).toEqual(['orders kept its 2 cores 97% busy over the last 10 readings.', 'orders son 10 okumada 2 çekirdeğini %97 meşgul tuttu.']);
    const unknownSize = hits(vm({ cpu: 0.97, cores: null, memory: null, memoryUsed: null }));
    expect(unknownSize.map((hit) => said(hit, 'en'))).toEqual(['orders kept its processor 97% busy over the last 10 readings.']);
  });

  it('is never called down because its cloud did not answer', () => {
    for (const error of ['InternalServerError: An internal error has occurred', 'RequestLimitExceeded: Request limit exceeded.', 'connect ETIMEDOUT 52.95.1.1:443', 'UnauthorizedOperation: You are not authorized to perform this operation.']) {
      const [gap, ...more] = judge('machine', config, { error });
      expect([gap, more.length]).toMatchObject([{ ruleKey: 'machine.unreadable', severity: 'WARN', params: { why: 'msg:reach.why.platform' } }, 0]);
    }
    const agent = machineConfigSchema.parse({ address: 'agent.abcdefghjkmnpq.agent.internal' });
    expect(keysOf(judge('machine', agent, { error: 'connect ETIMEDOUT 10.0.0.1:80' }))).toEqual(['machine.down:CRIT']);
  });
});

describe('a database a cloud runs', () => {
  const config = postgresConfigSchema.parse({ address: 'orders.example.com', host: 'aws_rds', aws: { region: 'eu-central-1', name: 'orders' } });
  const managed = (over: Partial<ManagedDatabase> = {}): ManagedDatabase => ({
    provider: 'aws_rds',
    name: 'orders',
    state: 'running',
    stateText: 'available',
    message: '',
    engine: 'postgres',
    version: '18.1',
    tier: 'db.r8g.large',
    endpoint: 'orders.example.com:5432',
    readEndpoint: null,
    highAvailability: true,
    replicas: 0,
    storage: { size: 100 * GIB, used: 20 * GIB, most: null, type: 'gp3', grows: false },
    publicAccess: false,
    openToAll: false,
    requiresTls: true,
    encrypted: true,
    deletionProtection: true,
    backups: { enabled: true, keptDays: 7, restorableFrom: null, restorableUntil: null },
    maintenance: { window: null, pending: [], start: null },
    ...over,
  });
  const hits = (over: Partial<ManagedDatabase>) => {
    const platformInfo = databasePlatform(managed(over), []);
    return judge('postgres', config, { derived: { kind: 'postgres', platformInfo }, values: flattenPlatform(platformInfo) }).filter((hit) => /managed|host_disk/.test(hit.ruleKey));
  };

  it('raises nothing when it is kept well', () => {
    expect(hits({})).toEqual([]);
    expect(hits({ backups: { enabled: null, keptDays: null, restorableFrom: null, restorableUntil: null }, openToAll: null })).toEqual([]);
  });

  it('is found without backups and when anybody may knock', () => {
    const [backups] = hits({ backups: { enabled: false, keptDays: 0, restorableFrom: null, restorableUntil: null } });
    expect([backups.ruleKey, said(backups, 'en')]).toEqual(['postgres.managed.backups_off', 'Amazon RDS keeps no automatic backups of orders.']);
    const [open] = hits({ publicAccess: true, openToAll: true, requiresTls: false });
    expect([open.severity, said(open, 'en')]).toEqual(['CRIT', 'Amazon RDS lets any address reach orders. Connections without TLS are allowed too.']);
  });

  it('is found before the cloud works on it, sooner the closer it comes', () => {
    const at = (hours: number) => hits({ maintenance: { window: 'Sun 03:00 UTC', pending: ['system-update'], start: T0 + hours * 3_600_000 } });
    expect([at(200), at(100), at(10), at(-1), at(-7)].map(keysOf)).toEqual([[], ['postgres.managed.maintenance:INFO'], ['postgres.managed.maintenance:WARN'], ['postgres.managed.maintenance:WARN'], []]);
    expect(said(at(10)[0], 'en')).toBe('orders is maintained at 2026-12-30 20:00 UTC (in 10 hours): system-update.');
  });

  it('is found when its storage fills up', () => {
    expect(keysOf(hits({ storage: { size: 100 * GIB, used: 85 * GIB, most: null, type: 'gp3', grows: false } }))).toEqual(['postgres.host_disk.high:WARN']);
    const [full] = hits({ storage: { size: 100 * GIB, used: 95 * GIB, most: null, type: 'gp3', grows: false } });
    expect([full.severity, said(full, 'en')]).toEqual(['CRIT', '95% of the storage of orders is used (95Gi of 100Gi).']);
  });
});

describe('a server on a machine of a cloud', () => {
  it('is found when the disk of the machine fills up', () => {
    const platformInfo: PlatformInfo = { ...EMPTY_PLATFORM, reachable: true, instances: 1, ready: true, disk: { used: 37 * GIB, size: 40 * GIB } };
    const config = redisConfigSchema.parse({ address: 'redis://10.0.2.9:6379', host: 'aws_ec2', aws: AWS });
    const found = judge('redis', config, { derived: { kind: 'redis', platformInfo }, values: flattenPlatform(platformInfo) }).filter((hit) => hit.ruleKey.includes('host_disk'));
    expect(found.map((hit) => said(hit, 'tr'))).toEqual(['orders kaynağının bulunduğu diskin %93 kadarı dolu (37Gi / 40Gi).']);
  });
});

describe('an API whose platform measures only the average', () => {
  const config = apiConfigSchema.parse({ platform: 'azure_container_app', azure: { subscription: '33333333-3333-4333-8333-333333333333', group: 'shop', name: 'api' }, latencyMs: 300 });
  const derived = (latency: { p95: number | null; mean: number | null }, requestRate = 10) =>
    deriveApi({ at: T0, config, platform: { ...EMPTY_PLATFORM, reachable: true, instances: 1, ready: true }, relations: [], nats: {}, targetUtilization: 0.6, traffic: { source: 'container_app', at: T0, requestRate, byClass: { '2xx': requestRate, '3xx': 0, '4xx': 0, '5xx': 0 }, latency: { p50: null, p99: null, ...latency }, concurrency: { p95: null, peak: null } }, trafficError: null, health: null });
  const keys = (given: ReturnType<typeof derived>) => keysOf(judge('api', config, { derived: given, values: flattenApi(given) }).filter((hit) => /latency/.test(hit.ruleKey)));

  it('is found slow by it, and by the percentile where there is one', () => {
    expect(keys(derived({ p95: null, mean: 120 }))).toEqual([]);
    expect(keys(derived({ p95: null, mean: 400 }))).toEqual(['api.mean_latency.high:WARN']);
    expect(keys(derived({ p95: null, mean: 700 }))).toEqual(['api.mean_latency.high:CRIT']);
    expect(keys(derived({ p95: null, mean: 700 }, 0.01))).toEqual([]);
    expect(keys(derived({ p95: 900, mean: 700 }))).not.toContain('api.mean_latency.high:CRIT');
  });
});
