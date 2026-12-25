import { describe, expect, it } from 'vitest';
import type { RedisSnapshot } from '@/core/redis/derive';
import { deriveRedis, evictsWhenFull } from '@/core/redis/derive';
import { anyField, infoNumber, pairs, parseInfo } from '@/core/redis/info';
import { memorystoreFrom, memorystoreVersion, providerMetricsFrom } from '@/core/redis/managed';
import { flattenRedis } from '@/core/metrics/flatten';
import { percentilesOf } from '@/core/metrics/percentiles';
import { redisConfigSchema } from '@/core/resources/kinds';
import { evaluateRules } from '@/core/rules/catalog';
import { parseReply, RespError } from '@/services/redis/client';

const T0 = 1_800_000_000_000;

function info(overrides: Record<string, string> = {}): string {
  const fields: Record<string, string> = {
    redis_version: '7.4.1',
    redis_mode: 'standalone',
    uptime_in_seconds: '5000',
    connected_clients: '12',
    blocked_clients: '0',
    maxclients: '10000',
    used_memory: '600',
    used_memory_rss: '900',
    used_memory_peak: '700',
    maxmemory: '1000',
    maxmemory_policy: 'noeviction',
    mem_fragmentation_ratio: '1.5',
    total_commands_processed: '10000',
    keyspace_hits: '900',
    keyspace_misses: '100',
    evicted_keys: '0',
    expired_keys: '0',
    rejected_connections: '0',
    total_error_replies: '0',
    total_net_input_bytes: '1000',
    total_net_output_bytes: '2000',
    total_connections_received: '20',
    used_cpu_sys_main_thread: '1.0',
    used_cpu_user_main_thread: '1.0',
    role: 'master',
    connected_slaves: '0',
    loading: '0',
    rdb_last_bgsave_status: 'ok',
    rdb_changes_since_last_save: '5',
    rdb_last_save_time: String(Math.floor(T0 / 1000) - 60),
    aof_enabled: '0',
    ...overrides,
  };
  const section = (name: string, keys: string[]) => [`# ${name}`, ...keys.filter((key) => key in fields).map((key) => `${key}:${fields[key]}`)].join('\r\n');
  return [
    section('Server', ['redis_version', 'redis_mode', 'uptime_in_seconds']),
    section('Clients', ['connected_clients', 'blocked_clients', 'maxclients']),
    section('Memory', ['used_memory', 'used_memory_rss', 'used_memory_peak', 'maxmemory', 'maxmemory_policy', 'mem_fragmentation_ratio']),
    section('Persistence', ['loading', 'rdb_last_bgsave_status', 'rdb_changes_since_last_save', 'rdb_last_save_time', 'aof_enabled']),
    section('Stats', ['total_commands_processed', 'keyspace_hits', 'keyspace_misses', 'evicted_keys', 'expired_keys', 'rejected_connections', 'total_error_replies', 'total_net_input_bytes', 'total_net_output_bytes', 'total_connections_received']),
    section('Replication', ['role', 'connected_slaves']),
    section('CPU', ['used_cpu_sys_main_thread', 'used_cpu_user_main_thread']),
    '# Commandstats',
    'cmdstat_get:calls=900,usec=1800,usec_per_call=2.00,rejected_calls=0,failed_calls=0',
    'cmdstat_set:calls=100,usec=500,usec_per_call=5.00,rejected_calls=0,failed_calls=0',
    '# Latencystats',
    'latency_percentiles_usec_get:p50=1.003,p99=8.015,p99.9=20.031',
    '# Keyspace',
    'db0:keys=50,expires=10,avg_ttl=1000',
  ].join('\r\n');
}

function snap(at: number, text = info()): RedisSnapshot {
  return { at, address: 'redis://cache:6379', latencyMs: 2, info: parseInfo(text), slowlogLen: 3 };
}

const NO_RTT = percentilesOf([]);

describe('RESP replies', () => {
  it('reads simple strings, errors, integers, bulk strings and arrays', () => {
    expect(parseReply(Buffer.from('+PONG\r\n'))?.value).toBe('PONG');
    expect(parseReply(Buffer.from(':42\r\n'))?.value).toBe(42);
    expect(parseReply(Buffer.from('$5\r\nhello\r\n'))?.value).toBe('hello');
    expect(parseReply(Buffer.from('$-1\r\n'))?.value).toBeNull();
    expect(parseReply(Buffer.from('*2\r\n$1\r\na\r\n:1\r\n'))?.value).toEqual(['a', 1]);
    expect(parseReply(Buffer.from('-WRONGPASS invalid\r\n'))?.value).toBeInstanceOf(RespError);
  });

  it('waits for the rest of a reply that arrived in pieces', () => {
    expect(parseReply(Buffer.from('$5\r\nhel'))).toBeNull();
    expect(parseReply(Buffer.from('*2\r\n$1\r\na\r\n'))).toBeNull();
  });
});

describe('INFO', () => {
  it('splits sections, fields and name=value lists', () => {
    const sections = parseInfo(info());
    expect(sections.server?.redis_version).toBe('7.4.1');
    expect(infoNumber(sections.memory, 'used_memory')).toBe(600);
    expect(pairs(sections.keyspace?.db0)).toEqual({ keys: '50', expires: '10', avg_ttl: '1000' });
    expect(anyField(sections, 'role')).toBe('master');
  });
});

describe('deriveRedis', () => {
  it('turns counters into rates between two readings', () => {
    const first = deriveRedis({ snapshot: snap(T0), previous: null, rtt: NO_RTT });
    const later = info({ total_commands_processed: '11000', keyspace_hits: '1800', keyspace_misses: '200' });
    const second = deriveRedis({ snapshot: snap(T0 + 10_000, later), previous: first.counters, rtt: NO_RTT });
    expect(second.derived.rates.ops).toBeCloseTo(100);
    expect(second.derived.rates.hitRatio).toBeCloseTo(0.9);
    expect(second.derived.memory.usedPct).toBeCloseTo(0.6);
    expect(second.derived.commands.find((command) => command.name === 'get')?.p99).toBeCloseTo(8.015);
  });

  it('reads a managed instance from the provider when no direct reading exists', () => {
    const provider = providerMetricsFrom(T0, {});
    const result = deriveRedis({ snapshot: null, previous: null, rtt: NO_RTT, provider, platform: 'gcp_memorystore', address: 'redis://10.0.0.3:6379' });
    expect(result.derived.source.provider).toBe(true);
    expect(result.derived.source.direct).toBe(false);
  });

  it('knows which policies make a full memory normal', () => {
    expect(evictsWhenFull('allkeys-lru')).toBe(true);
    expect(evictsWhenFull('volatile-lru')).toBe(false);
    expect(evictsWhenFull(null)).toBe(false);
  });
});

describe('Memorystore', () => {
  it('reads the instance as the admin API returns it', () => {
    const managed = memorystoreFrom({ state: 'READY', tier: 'BASIC', memorySizeGb: 1, redisVersion: 'REDIS_7_2', host: '10.0.0.3', port: 6379, authEnabled: true, transitEncryptionMode: 'SERVER_AUTHENTICATION', replicaCount: 0 });
    expect(managed.state).toBe('READY');
    expect(managed.tier).toBe('BASIC');
    expect(memorystoreVersion('REDIS_7_2')).toBe('7.2');
  });
});

describe('Redis rules', () => {
  const config = redisConfigSchema.parse({ platform: 'self_managed', address: 'redis://cache:6379' });
  const run = (text: string) => {
    const first = deriveRedis({ snapshot: snap(T0), previous: null, rtt: NO_RTT });
    const derived = deriveRedis({ snapshot: snap(T0 + 10_000, text), previous: first.counters, rtt: NO_RTT }).derived;
    const history = [1, 2, 3].map((step) => ({ at: T0 + step * 10_000, values: flattenRedis(derived) }));
    return evaluateRules({ now: T0 + 30_000, resource: { id: 'r', name: 'cache', kind: 'redis', config }, derived, error: null, history }, {}).map((hit) => hit.ruleKey);
  };

  it('flags memory close to the limit unless the cache evicts by design', () => {
    expect(run(info({ used_memory: '950' }))).toContain('redis.memory.high');
    expect(run(info({ used_memory: '990', maxmemory_policy: 'allkeys-lru' }))).not.toContain('redis.memory.high');
  });

  it('flags rejected connections and a failed snapshot', () => {
    expect(run(info({ rejected_connections: '5' }))).toContain('redis.rejected_connections');
    expect(run(info({ rdb_last_bgsave_status: 'err' }))).toContain('redis.persistence.failed');
  });

  it('judges the way to Redis, unless that way leads through the agent of a customer', () => {
    const { derived } = deriveRedis({ snapshot: snap(T0), previous: null, rtt: NO_RTT });
    const history = Array.from({ length: 6 }, (_, step) => ({ at: T0 + step * 10_000, values: { 'redis.latency_ms': 45 } }));
    const rulesOf = (address: string) => evaluateRules({ now: T0, resource: { id: 'r', name: 'cache', kind: 'redis', config: { ...config, address } }, derived, error: null, history }, {}).map((hit) => hit.ruleKey);
    expect(rulesOf('redis://cache:6379')).toContain('redis.latency.high');
    expect(rulesOf('redis://cache.abcdefghjkmnpq.agent.internal:6379')).not.toContain('redis.latency.high');
  });

  it('says when Redis is down', () => {
    const hits = evaluateRules({ now: T0, resource: { id: 'r', name: 'cache', kind: 'redis', config }, derived: null, error: 'ECONNREFUSED', history: [] }, {});
    expect(hits.map((hit) => hit.ruleKey)).toContain('redis.down');
  });
});
