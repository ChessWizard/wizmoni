export const METRIC_FAMILIES = ['api', 'health', 'endpoint', 'platform', 'worker', 'relIn', 'relOut', 'server', 'jetstream', 'total', 'stream', 'consumer', 'cluster', 'member', 'redis', 'redisCmd', 'postgres', 'clickhouse', 'chDisk', 'proxy', 'proxySite', 'proxyRoute', 'webapp', 'webPage', 'zitadel', 'ztProjection', 'stack', 'machine', 'machineDisk', 'container', 'other'] as const;
export type MetricFamily = (typeof METRIC_FAMILIES)[number];

export interface MetricDoc {
  key: string;
  id: string | null;
  family: MetricFamily;
  name: string | null;
}

type FixedFamily = 'api' | 'health' | 'endpoint' | 'platform' | 'worker' | 'server' | 'jetstream' | 'total' | 'cluster' | 'redis' | 'postgres' | 'clickhouse' | 'machine' | 'proxy' | 'webapp' | 'zitadel' | 'stack';
type NamedFamily = 'proxySite' | 'proxyRoute' | 'webPage' | 'ztProjection' | 'stream' | 'consumer' | 'member' | 'redisCmd' | 'chDisk' | 'machineDisk' | 'container' | 'relIn' | 'relOut';

const FIXED: readonly { family: FixedFamily; prefix: string; measures: readonly string[] }[] = [
  { family: 'api', prefix: 'api', measures: ['request_rate', 'latency_p50', 'latency_p95', 'latency_p99', 'latency_mean', 'error_pct', 'client_error_pct', 'concurrency', 'concurrency_peak', 'concurrency_pct', 'in_flight', 'instances'] },
  { family: 'health', prefix: 'health', measures: ['up', 'latency_ms', 'status', 'cert_days_left', 'latency_p50', 'latency_p95', 'latency_p99'] },
  { family: 'endpoint', prefix: 'endpoint', measures: ['up', 'latency_ms', 'status', 'cert_days_left', 'latency_p50', 'latency_p95', 'latency_p99'] },
  { family: 'machine', prefix: 'machine', measures: ['up', 'latency_ms', 'uptime', 'cpu_pct', 'steal_pct', 'load', 'mem_used', 'mem_total', 'mem_pct', 'swap_used', 'disk_pct', 'containers', 'containers_down'] },
  {
    family: 'proxy',
    prefix: 'px',
    measures: [
      'up', 'status_ms', 'uptime', 'request_rate', 'error_pct', 'client_error_pct', 'latency_p50', 'latency_p95', 'latency_mean', 'in_bytes_rate', 'out_bytes_rate', 'clients', 'connections', 'connections_pct', 'waiting', 'accept_rate', 'dropped_rate', 'workers_busy_pct', 'backends', 'backends_down', 'sites', 'sites_down', 'cert_days_left',
    ],
  },
  { family: 'webapp', prefix: 'web', measures: ['up', 'latency_ms', 'latency_p50', 'latency_p95', 'pages', 'pages_down', 'page_bytes', 'assets_bytes', 'script_bytes', 'style_bytes', 'assets_broken', 'headers_pct'] },
  {
    family: 'zitadel',
    prefix: 'zt',
    measures: [
      'up', 'latency_ms', 'latency_p50', 'latency_p95', 'request_rate', 'error_pct', 'client_error_pct', 'request_p95_ms', 'request_mean_ms', 'memory_bytes', 'cpu', 'goroutines', 'uptime', 'pool_used', 'pool_pct', 'pool_waits_rate', 'projection_lag_sec', 'failed_events', 'event_rate', 'logins', 'logins_failed', 'login_fail_pct', 'mfa_failed', 'locked', 'new_users', 'credentials', 'role_changes', 'organizations', 'users', 'sessions', 'cert_days_left',
    ],
  },
  { family: 'stack', prefix: 'stack', measures: ['ok', 'size', 'up', 'degraded', 'down', 'unknown'] },
  { family: 'platform', prefix: 'platform', measures: ['instances', 'cpu', 'memory', 'disk_pct', 'min_instances', 'max_instances', 'restarts', 'ready'] },
  { family: 'worker', prefix: 'worker', measures: ['instances', 'ack_rate', 'arrival_rate', 'backlog'] },
  {
    family: 'server',
    prefix: 'server',
    measures: ['up', 'cpu', 'mem', 'connections', 'subscriptions', 'slow_consumers', 'in_msgs_rate', 'out_msgs_rate', 'in_bytes_rate', 'out_bytes_rate', 'latency_ms', 'client_in_rate', 'client_out_rate', 'client_in_bytes_rate', 'client_out_bytes_rate', 'route_in_rate', 'route_out_rate', 'link_in_rate', 'link_out_rate', 'routes'],
  },
  { family: 'jetstream', prefix: 'js', measures: ['storage', 'storage_max', 'storage_pct', 'projected_storage', 'api_errors_rate'] },
  { family: 'total', prefix: 'total', measures: ['pub_rate', 'processed_rate', 'bytes_rate', 'backlog', 'messages', 'bytes'] },
  { family: 'cluster', prefix: 'cluster', measures: ['size', 'up', 'quorum', 'load_in', 'load_out', 'internal_in', 'internal_out', 'entry_rate', 'followers_read', 'primaries', 'replica_delay', 'readonly_replicas'] },
  {
    family: 'redis',
    prefix: 'redis',
    measures: [
      'up', 'direct', 'latency_ms', 'system_mem_pct', 'ready', 'maintenance_hours', 'rtt_p50', 'rtt_p95', 'rtt_p99', 'mem_used', 'mem_rss', 'mem_max', 'mem_pct', 'frag', 'clients', 'blocked', 'clients_pct', 'ops_rate', 'hits_rate', 'misses_rate', 'hit_ratio', 'evicted_rate', 'expired_rate', 'rejected_rate', 'error_rate', 'oom_rate', 'net_in_rate', 'net_out_rate', 'cpu', 'keys', 'expires', 'slowlog_len', 'uptime', 'repl_lag', 'link_up',
    ],
  },
  {
    family: 'postgres',
    prefix: 'pg',
    measures: [
      'up', 'latency_ms', 'uptime', 'tps', 'commit_rate', 'rollback_rate', 'rollback_pct', 'rows_read_rate', 'rows_written_rate', 'insert_rate', 'update_rate', 'delete_rate', 'cache_hit_pct', 'blocks_read_rate', 'temp_bytes_rate', 'wal_bytes_rate', 'deadlocks', 'conflicts', 'checkpoints_requested_pct', 'connections', 'connections_active', 'connections_idle_tx', 'connections_pct', 'lock_waits', 'longest_query_sec', 'longest_tx_sec', 'idle_tx_sec', 'replication_lag_bytes', 'replication_lag_sec', 'standbys', 'slot_retained_bytes', 'inactive_slots', 'wraparound_pct', 'bytes',
    ],
  },
  {
    family: 'clickhouse',
    prefix: 'ch',
    measures: [
      'up', 'latency_ms', 'uptime', 'query_rate', 'select_rate', 'insert_rate', 'failed_rate', 'failed_pct', 'inserted_rows_rate', 'inserted_bytes_rate', 'read_rows_rate', 'read_bytes_rate', 'mean_query_ms', 'queries_running', 'longest_query_sec', 'connections', 'memory', 'memory_pct', 'cpu', 'merges', 'merge_pool_pct', 'max_parts', 'parts', 'delayed_inserts', 'rejected_rate', 'replica_delay', 'replica_queue', 'readonly_replicas', 'distributed_pending', 'mutations_pending', 'errors_per_min', 'rows', 'bytes',
    ],
  },
];

const NAMED: readonly { family: NamedFamily; prefix: string; measures: readonly string[] }[] = [
  { family: 'stream', prefix: 'stream', measures: ['messages', 'bytes', 'pub_rate', 'bytes_rate', 'avg_size', 'projected_bytes', 'replicas_behind', 'replica_lag'] },
  { family: 'consumer', prefix: 'consumer', measures: ['pending', 'ack_pending', 'backlog', 'redelivered', 'delivered_delta', 'settled_delta', 'head_held', 'saturation', 'ack_rate', 'deliver_rate', 'arrival_rate', 'backlog_growth', 'instances'] },
  { family: 'member', prefix: 'member', measures: ['up', 'in'] },
  { family: 'redisCmd', prefix: 'redis.cmd', measures: ['p50', 'p99', 'usec'] },
  { family: 'chDisk', prefix: 'ch.disk', measures: ['free', 'used_pct'] },
  { family: 'proxySite', prefix: 'px.site', measures: ['up', 'latency_ms'] },
  { family: 'proxyRoute', prefix: 'px.route', measures: ['request_rate', 'error_pct'] },
  { family: 'webPage', prefix: 'web.page', measures: ['up', 'latency_ms'] },
  { family: 'ztProjection', prefix: 'zt.projection', measures: ['lag_sec'] },
  { family: 'machineDisk', prefix: 'machine.disk', measures: ['free', 'used_pct', 'inodes_pct'] },
  { family: 'container', prefix: 'container', measures: ['cores', 'memory', 'restarts'] },
  { family: 'relIn', prefix: 'rel', measures: ['ack_rate', 'arrival_rate', 'backlog', 'utilization', 'required_instances', 'per_instance_rate'] },
  { family: 'relOut', prefix: 'out', measures: ['pub_rate'] },
];

const API_CLASS_PREFIX = 'api.rate.';

export const METRIC_IDS: readonly string[] = [
  ...FIXED.flatMap((rule) => rule.measures.map((measure) => `${rule.prefix}.${measure}`)),
  ...NAMED.flatMap((rule) => rule.measures.map((measure) => `${rule.prefix}.${measure}`)),
  'api.rate',
];

function named(key: string): MetricDoc | null {
  for (const rule of NAMED) {
    if (!key.startsWith(`${rule.prefix}.`)) continue;
    const rest = key.slice(rule.prefix.length + 1);
    const measure = rule.measures.filter((item) => rest.length > item.length + 1 && rest.endsWith(`.${item}`)).sort((a, b) => b.length - a.length)[0];
    if (measure) return { key, id: `${rule.prefix}.${measure}`, family: rule.family, name: rest.slice(0, rest.length - measure.length - 1) };
  }
  return null;
}

export function describeMetric(key: string): MetricDoc {
  if (key.startsWith(API_CLASS_PREFIX) && key.length > API_CLASS_PREFIX.length) return { key, id: 'api.rate', family: 'api', name: key.slice(API_CLASS_PREFIX.length) };
  const found = named(key);
  if (found) return found;
  for (const rule of FIXED) {
    if (key.startsWith(`${rule.prefix}.`) && rule.measures.includes(key.slice(rule.prefix.length + 1))) return { key, id: key, family: rule.family, name: null };
  }
  return { key, id: null, family: 'other', name: null };
}

const PREFIX = new Map<MetricFamily, string>([...FIXED, ...NAMED].map((rule) => [rule.family, rule.prefix]));

export function metricPattern(doc: MetricDoc): string {
  if (doc.id === null || doc.name === null) return doc.key;
  if (doc.id === 'api.rate') return 'api.rate.<class>';
  const prefix = PREFIX.get(doc.family) ?? '';
  return `${prefix}.<name>${doc.id.slice(prefix.length)}`;
}

export function metricStem(doc: MetricDoc): { stem: string; leaf: string } | null {
  if (doc.id === null) return null;
  if (doc.id === 'api.rate') return { stem: 'api.rate', leaf: doc.name ?? '' };
  const measure = doc.id.slice((PREFIX.get(doc.family) ?? '').length + 1);
  return { stem: doc.key.slice(0, doc.key.length - measure.length - 1), leaf: measure };
}

function familyRank(family: MetricFamily): number {
  return METRIC_FAMILIES.indexOf(family);
}

export function groupMetrics<T extends { key: string }>(items: T[]): { family: MetricFamily; name: string | null; items: (T & { doc: MetricDoc })[] }[] {
  const groups = new Map<string, { family: MetricFamily; name: string | null; items: (T & { doc: MetricDoc })[] }>();
  for (const item of items) {
    const doc = describeMetric(item.key);
    const id = `${doc.family}\u0000${doc.name ?? ''}`;
    const group = groups.get(id) ?? { family: doc.family, name: doc.name, items: [] };
    group.items.push({ ...item, doc });
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => familyRank(a.family) - familyRank(b.family) || (a.name ?? '').localeCompare(b.name ?? ''));
}

export function relationName(relation: { fromId: string; toId: string; config: unknown }, names: ReadonlyMap<string, string>): string {
  const config = relation.config && typeof relation.config === 'object' ? (relation.config as Record<string, unknown>) : {};
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const target = [text(config.stream), text(config.consumer) ?? text(config.subject)].filter(Boolean).join('/');
  return `${names.get(relation.fromId) ?? '?'} → ${names.get(relation.toId) ?? '?'}${target ? ` (${target})` : ''}`;
}
