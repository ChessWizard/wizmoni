import type { Feature } from '@/core/auth/features';
import type { HostTarget, HostType } from '@/core/hosts/target';
import { AWS_HOST_TYPES, AZURE_HOST_TYPES, CLOUD_HOST_TYPES, hostAbilities, hostOf, hostReady } from '@/core/hosts/target';
import type { MemberKind, ProxyEngine, ResourceKind, StackTemplate } from '@/core/resources/kinds';
import { effectiveKind, servesHttp } from '@/core/resources/kinds';
import { EVENT_GROUPS } from '@/core/zitadel/events';

/**
 * The Server Query Explorer's catalogue: every question wizmoni can put to a resource, which
 * resources and hosts it applies to, who may ask it, and where a row of its answer leads next.
 * A query reads; nothing here changes a server. Answers are shown and dropped, never stored.
 * A new kind or host adds its queries here and its executor in `services/explorer`.
 */
export const QUERY_GROUPS = ['server', 'pages', 'requests', 'identity', 'events', 'clients', 'channels', 'messages', 'data', 'performance', 'storage', 'replication', 'sql', 'platform'] as const;
export type QueryGroup = (typeof QUERY_GROUPS)[number];

export type ParamType = 'text' | 'number' | 'select' | 'sql';

export interface QueryParam {
  name: string;
  type: ParamType;
  required?: boolean;
  options?: readonly string[];
  default?: string;
  min?: number;
  max?: number;
  /** Where the answers come from: the containers or pods the resource runs as. */
  from?: 'instances';
}

export type ColumnUnit = 'text' | 'code' | 'number' | 'bytes' | 'ms' | 'us' | 'seconds' | 'time' | 'percent' | 'bool';

export interface ExplorerColumn {
  key: string;
  unit?: ColumnUnit;
}

/** A row's way to the next question: the query and which of its parameters come from which column. */
export interface RowLink {
  query: string;
  params: Record<string, string>;
}

export interface ExplorerContext {
  kind: MemberKind;
  cluster: boolean;
  /** The resource's own host, or each member's for a cluster. */
  hosts: HostTarget[];
  hasClient: boolean;
  hasAddress: boolean;
  hasHealth: boolean;
  hasStatus: boolean;
  hasSites: boolean;
  hasMetrics: boolean;
  engine: ProxyEngine | null;
  product: StackTemplate | null;
}

export interface QueryDef {
  id: string;
  group: QueryGroup;
  /** Reading contents (messages, keys, SQL over tables) needs `operate` and is written to the audit log. */
  permission: 'view' | 'operate';
  audit?: boolean;
  params: QueryParam[];
  rowLinks?: RowLink[];
  /** On a cluster: `member` runs on one member or on each and merges; `shared` asks once, through a member that answers. */
  scope: 'member' | 'shared';
  when: (context: ExplorerContext) => boolean;
}

export function explorerFeature(query: Pick<QueryDef, 'group' | 'permission'>): Feature {
  if (query.permission === 'view') return 'resources.explorer';
  if (query.group === 'sql') return 'resources.explorer.sql';
  return query.group === 'performance' ? 'resources.explorer.performance' : 'resources.explorer.contents';
}

export interface DecodedBody {
  encoding: 'json' | 'text' | 'binary';
  text: string;
  size: number;
  truncated: boolean;
}

export interface BrowsedMessage {
  seq: number;
  subject: string;
  time: string;
  size: number;
  headers: Record<string, string>;
  preview: string;
  encoding: DecodedBody['encoding'];
}

export type ExplorerResult =
  | { type: 'table'; columns: ExplorerColumn[]; rows: Record<string, unknown>[]; truncated?: boolean; note?: string }
  | { type: 'json'; value: unknown; note?: string }
  | { type: 'text'; name: string; text: string; note?: string }
  | { type: 'messages'; stream: string; messages: BrowsedMessage[]; firstSeq: number; lastSeq: number; olderSeq: number | null; newerSeq: number | null }
  | { type: 'message'; stream: string; message: BrowsedMessage; body: DecodedBody };

const is = (kind: MemberKind) => (context: ExplorerContext) => context.kind === kind;
const onHost =
  (...types: HostType[]) =>
  (context: ExplorerContext) =>
    context.hosts.some((host) => types.includes(host.type) && hostReady(host));
const both =
  (...tests: ((context: ExplorerContext) => boolean)[]) =>
  (context: ExplorerContext) =>
    tests.every((test) => test(context));

const reads = both(
  (context: ExplorerContext) => context.kind === 'proxy' || context.kind === 'api' || context.kind === 'webapp',
  (context: ExplorerContext) => context.hosts.some((host) => hostReady(host) && hostAbilities(host).logs !== null),
);
const engineOf =
  (...engines: ProxyEngine[]) =>
  (context: ExplorerContext) =>
    context.kind === 'proxy' && context.hasStatus && context.engine !== null && engines.includes(context.engine);
const inProduct = (template: StackTemplate) => both(is('postgres'), (context) => context.product === template);

const MINUTES = (value: string, max = 1_440): QueryParam => ({ name: 'minutes', type: 'number', default: value, min: 1, max });
export const HTTP_STATUS_OPTIONS = ['all', '2xx', '3xx', '4xx', '5xx'] as const;
const HTTP_STATUS: QueryParam = { name: 'status', type: 'select', options: HTTP_STATUS_OPTIONS, default: 'all' };
const PAGE: QueryParam = { name: 'path', type: 'text', default: '/' };
export const ZT_RESULTS = ['all', 'failed', 'ok'] as const;
export const ZT_USER_STATES = ['all', 'active', 'inactive', 'locked', 'initial'] as const;
export const ZT_USER_TYPES = ['all', 'human', 'machine'] as const;
export const ZT_EVENT_OPTIONS = ['all', ...EVENT_GROUPS] as const;
const USER: QueryParam = { name: 'user', type: 'text' };
const DESCRIBED: readonly HostType[] = ['cloud_sql', ...AWS_HOST_TYPES, ...AZURE_HOST_TYPES];
const WEEK = 7 * 1_440;
const MONTH = 31 * 1_440;

const STREAM: QueryParam = { name: 'stream', type: 'text', required: true };
const LIMIT = (value: string, max = 1000): QueryParam => ({ name: 'limit', type: 'number', default: value, min: 1, max });

export const CONNZ_SORTS = ['msgs_to', 'msgs_from', 'bytes_to', 'bytes_from', 'subs', 'pending', 'uptime', 'idle', 'cid'] as const;
export const REDIS_INFO_SECTIONS = ['all', 'server', 'clients', 'memory', 'persistence', 'stats', 'replication', 'cpu', 'commandstats', 'keyspace', 'latencystats', 'errorstats'] as const;
export const REDIS_KEY_TYPES = ['any', 'string', 'list', 'set', 'zset', 'hash', 'stream'] as const;
export const CH_QUERY_STATUS = ['slow', 'failed', 'all'] as const;
export const PG_ACTIVITY_STATES = ['all', 'active', 'idle in transaction', 'idle in transaction (aborted)', 'idle'] as const;
export const PG_STATEMENT_SORTS = ['total', 'mean', 'calls', 'rows', 'temp', 'read'] as const;

export const EXPLORER_QUERIES: QueryDef[] = [
  { id: 'nats.varz', group: 'server', permission: 'view', params: [], scope: 'member', when: is('nats') },
  { id: 'nats.healthz', group: 'server', permission: 'view', params: [], scope: 'member', when: is('nats') },
  { id: 'nats.jsz', group: 'server', permission: 'view', params: [], scope: 'member', when: is('nats') },
  { id: 'nats.accountz', group: 'server', permission: 'view', params: [], scope: 'member', when: is('nats') },
  {
    id: 'nats.connz',
    group: 'clients',
    permission: 'view',
    params: [{ name: 'sort', type: 'select', options: CONNZ_SORTS, default: 'msgs_to' }, LIMIT('100', 1024), { name: 'name', type: 'text' }],
    scope: 'member',
    when: is('nats'),
  },
  { id: 'nats.routez', group: 'replication', permission: 'view', params: [], scope: 'member', when: is('nats') },
  { id: 'nats.leafz', group: 'replication', permission: 'view', params: [], scope: 'member', when: is('nats') },
  {
    id: 'nats.streams',
    group: 'channels',
    permission: 'view',
    params: [],
    scope: 'shared',
    rowLinks: [
      { query: 'nats.stream', params: { stream: 'name' } },
      { query: 'nats.consumers', params: { stream: 'name' } },
      { query: 'nats.subjects', params: { stream: 'name' } },
      { query: 'nats.messages', params: { stream: 'name' } },
    ],
    when: is('nats'),
  },
  { id: 'nats.stream', group: 'channels', permission: 'view', params: [STREAM], scope: 'shared', when: is('nats') },
  {
    id: 'nats.consumers',
    group: 'channels',
    permission: 'view',
    params: [{ name: 'stream', type: 'text' }],
    scope: 'shared',
    rowLinks: [{ query: 'nats.consumer', params: { stream: 'stream', consumer: 'name' } }],
    when: is('nats'),
  },
  { id: 'nats.consumer', group: 'channels', permission: 'view', params: [STREAM, { name: 'consumer', type: 'text', required: true }], scope: 'shared', when: is('nats') },
  {
    id: 'nats.subjects',
    group: 'channels',
    permission: 'view',
    params: [STREAM],
    scope: 'shared',
    rowLinks: [{ query: 'nats.messages', params: { stream: 'stream', subject: 'subject' } }],
    when: both(is('nats'), (context) => context.hasClient),
  },
  {
    id: 'nats.messages',
    group: 'messages',
    permission: 'operate',
    audit: true,
    params: [STREAM, { name: 'subject', type: 'text' }, { name: 'seq', type: 'number', min: 1 }, { name: 'count', type: 'number', default: '20', min: 1, max: 100 }],
    scope: 'shared',
    rowLinks: [{ query: 'nats.message', params: { stream: 'stream', seq: 'seq' } }],
    when: both(is('nats'), (context) => context.hasClient),
  },
  { id: 'nats.message', group: 'messages', permission: 'operate', audit: true, params: [STREAM, { name: 'seq', type: 'number', required: true, min: 1 }], scope: 'shared', when: both(is('nats'), (context) => context.hasClient) },

  { id: 'redis.info', group: 'server', permission: 'view', params: [{ name: 'section', type: 'select', options: REDIS_INFO_SECTIONS, default: 'all' }], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  { id: 'redis.config', group: 'server', permission: 'view', params: [], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  { id: 'redis.clients', group: 'clients', permission: 'view', params: [], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  { id: 'redis.slowlog', group: 'performance', permission: 'operate', params: [LIMIT('50', 128)], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  { id: 'redis.latency', group: 'performance', permission: 'view', params: [], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  { id: 'redis.memory', group: 'storage', permission: 'view', params: [], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },
  {
    id: 'redis.scan',
    group: 'data',
    permission: 'operate',
    audit: true,
    params: [{ name: 'pattern', type: 'text', default: '*' }, { name: 'type', type: 'select', options: REDIS_KEY_TYPES, default: 'any' }, LIMIT('200', 1000)],
    scope: 'member',
    rowLinks: [{ query: 'redis.key', params: { key: 'key' } }],
    when: both(is('redis'), (context) => context.hasAddress),
  },
  { id: 'redis.key', group: 'data', permission: 'operate', audit: true, params: [{ name: 'key', type: 'text', required: true }], scope: 'member', when: both(is('redis'), (context) => context.hasAddress) },

  { id: 'ch.sql', group: 'sql', permission: 'operate', audit: true, params: [{ name: 'sql', type: 'sql', required: true, default: 'SELECT version(), uptime()' }, LIMIT('500', 10_000)], scope: 'member', when: is('clickhouse') },
  { id: 'ch.processes', group: 'performance', permission: 'operate', params: [], scope: 'member', rowLinks: [{ query: 'ch.query', params: { queryId: 'query_id' } }], when: is('clickhouse') },
  { id: 'ch.query', group: 'performance', permission: 'operate', params: [{ name: 'queryId', type: 'text', required: true }], scope: 'member', when: is('clickhouse') },
  {
    id: 'ch.queries',
    group: 'performance',
    permission: 'operate',
    params: [{ name: 'status', type: 'select', options: CH_QUERY_STATUS, default: 'slow' }, { name: 'minutes', type: 'number', default: '60', min: 1, max: 10_080 }, { name: 'minMs', type: 'number', default: '1000', min: 0 }, LIMIT('100', 1000)],
    scope: 'member',
    rowLinks: [{ query: 'ch.query', params: { queryId: 'query_id' } }],
    when: is('clickhouse'),
  },
  { id: 'ch.merges', group: 'performance', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'ch.parts', params: { database: 'database', table: 'table' } }, { query: 'ch.columns', params: { database: 'database', table: 'table' } }], when: is('clickhouse') },
  {
    id: 'ch.tables',
    group: 'storage',
    permission: 'view',
    params: [LIMIT('200', 2000)],
    scope: 'member',
    rowLinks: [
      { query: 'ch.columns', params: { database: 'database', table: 'table' } },
      { query: 'ch.parts', params: { database: 'database', table: 'table' } },
    ],
    when: is('clickhouse'),
  },
  { id: 'ch.columns', group: 'storage', permission: 'view', params: [{ name: 'database', type: 'text', required: true }, { name: 'table', type: 'text', required: true }], scope: 'member', when: is('clickhouse') },
  { id: 'ch.parts', group: 'storage', permission: 'view', params: [{ name: 'database', type: 'text', required: true }, { name: 'table', type: 'text', required: true }, LIMIT('200', 5000)], scope: 'member', when: is('clickhouse') },
  { id: 'ch.mutations', group: 'storage', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'ch.parts', params: { database: 'database', table: 'table' } }, { query: 'ch.columns', params: { database: 'database', table: 'table' } }], when: is('clickhouse') },
  { id: 'ch.disks', group: 'storage', permission: 'view', params: [], scope: 'member', when: is('clickhouse') },
  { id: 'ch.replicas', group: 'replication', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'ch.parts', params: { database: 'database', table: 'table' } }, { query: 'ch.columns', params: { database: 'database', table: 'table' } }], when: is('clickhouse') },
  { id: 'ch.replication_queue', group: 'replication', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'ch.parts', params: { database: 'database', table: 'table' } }, { query: 'ch.columns', params: { database: 'database', table: 'table' } }], when: is('clickhouse') },
  { id: 'ch.clusters', group: 'replication', permission: 'view', params: [], scope: 'member', when: is('clickhouse') },
  { id: 'ch.errors', group: 'server', permission: 'view', params: [], scope: 'member', when: is('clickhouse') },
  { id: 'ch.settings', group: 'server', permission: 'view', params: [], scope: 'member', when: is('clickhouse') },

  { id: 'pg.sql', group: 'sql', permission: 'operate', audit: true, params: [{ name: 'sql', type: 'sql', required: true, default: 'SELECT version()' }, { name: 'database', type: 'text' }, LIMIT('500', 10_000)], scope: 'member', when: is('postgres') },
  {
    id: 'pg.activity',
    group: 'performance',
    permission: 'operate',
    params: [{ name: 'state', type: 'select', options: PG_ACTIVITY_STATES, default: 'all' }, LIMIT('200', 2000)],
    scope: 'member',
    rowLinks: [{ query: 'pg.session', params: { pid: 'pid' } }],
    when: is('postgres'),
  },
  { id: 'pg.session', group: 'performance', permission: 'operate', params: [{ name: 'pid', type: 'number', required: true, min: 1 }], scope: 'member', when: is('postgres') },
  { id: 'pg.locks', group: 'performance', permission: 'operate', params: [LIMIT('200', 2000)], scope: 'member', rowLinks: [{ query: 'pg.session', params: { pid: 'blocking_pid' } }], when: is('postgres') },
  {
    id: 'pg.statements',
    group: 'performance',
    permission: 'operate',
    params: [{ name: 'sort', type: 'select', options: PG_STATEMENT_SORTS, default: 'total' }, LIMIT('50', 1000)],
    scope: 'member',
    rowLinks: [{ query: 'pg.statement', params: { queryid: 'queryid' } }],
    when: is('postgres'),
  },
  { id: 'pg.statement', group: 'performance', permission: 'operate', params: [{ name: 'queryid', type: 'text', required: true }], scope: 'member', when: is('postgres') },
  { id: 'pg.vacuum', group: 'performance', permission: 'view', params: [], scope: 'member', when: is('postgres') },
  { id: 'pg.databases', group: 'storage', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'pg.tables', params: { database: 'database' } }], when: is('postgres') },
  {
    id: 'pg.tables',
    group: 'storage',
    permission: 'view',
    params: [{ name: 'database', type: 'text' }, LIMIT('200', 2000)],
    scope: 'member',
    rowLinks: [
      { query: 'pg.columns', params: { schema: 'schema', table: 'table' } },
      { query: 'pg.indexes', params: { table: 'table' } },
    ],
    when: is('postgres'),
  },
  { id: 'pg.columns', group: 'storage', permission: 'view', params: [{ name: 'schema', type: 'text', required: true, default: 'public' }, { name: 'table', type: 'text', required: true }, { name: 'database', type: 'text' }], scope: 'member', when: is('postgres') },
  { id: 'pg.indexes', group: 'storage', permission: 'view', params: [{ name: 'table', type: 'text' }, { name: 'database', type: 'text' }, LIMIT('200', 2000)], scope: 'member', rowLinks: [{ query: 'pg.columns', params: { schema: 'schema', table: 'table' } }], when: is('postgres') },
  { id: 'pg.wraparound', group: 'storage', permission: 'view', params: [], scope: 'member', when: is('postgres') },
  { id: 'pg.replication', group: 'replication', permission: 'view', params: [], scope: 'member', when: is('postgres') },
  { id: 'pg.settings', group: 'server', permission: 'view', params: [{ name: 'name', type: 'text' }], scope: 'member', rowLinks: [{ query: 'pg.setting', params: { setting: 'name' } }], when: is('postgres') },
  { id: 'pg.setting', group: 'server', permission: 'view', params: [{ name: 'setting', type: 'text', required: true }], scope: 'member', when: is('postgres') },
  { id: 'pg.roles', group: 'server', permission: 'view', params: [], scope: 'member', when: is('postgres') },

  { id: 'pg.zt_events', group: 'events', permission: 'operate', audit: true, params: [MINUTES('60', MONTH), { name: 'type', type: 'text' }, { name: 'aggregate', type: 'text' }, LIMIT('200', 2000)], scope: 'member', when: inProduct('zitadel') },
  { id: 'pg.zt_activity', group: 'events', permission: 'view', params: [MINUTES('1440', MONTH)], scope: 'member', rowLinks: [{ query: 'pg.zt_events', params: { type: 'event_type' } }], when: inProduct('zitadel') },
  { id: 'pg.zt_projections', group: 'events', permission: 'view', params: [], scope: 'member', when: inProduct('zitadel') },
  { id: 'pg.zt_failed', group: 'events', permission: 'view', params: [LIMIT('200', 2000)], scope: 'member', when: inProduct('zitadel') },

  { id: 'http.probe', group: 'server', permission: 'view', params: [], scope: 'member', when: (context) => context.kind === 'endpoint' || (servesHttp(context.kind) && context.hasHealth) },

  { id: 'px.status', group: 'server', permission: 'view', params: [], scope: 'member', when: both(is('proxy'), (context) => context.hasStatus) },
  { id: 'px.upstreams', group: 'server', permission: 'view', params: [], scope: 'member', when: engineOf('nginx_plus', 'traefik', 'caddy', 'haproxy', 'envoy') },
  { id: 'px.routes', group: 'server', permission: 'view', params: [], scope: 'member', when: engineOf('nginx_plus', 'traefik', 'caddy', 'haproxy', 'envoy') },
  { id: 'px.sites', group: 'server', permission: 'view', params: [], scope: 'member', when: both(is('proxy'), (context) => context.hasSites) },
  { id: 'px.config', group: 'server', permission: 'operate', audit: true, params: [{ name: 'file', type: 'text' }], scope: 'member', rowLinks: [{ query: 'px.config', params: { file: 'file' } }], when: (context) => context.kind === 'proxy' && (engineOf('traefik', 'caddy', 'envoy')(context) || onHost('docker', 'kubernetes')(context)) },

  { id: 'web.page', group: 'pages', permission: 'view', params: [PAGE], scope: 'member', when: is('webapp') },
  { id: 'web.assets', group: 'pages', permission: 'view', params: [PAGE], scope: 'member', when: is('webapp') },
  { id: 'web.headers', group: 'pages', permission: 'view', params: [PAGE], scope: 'member', when: is('webapp') },
  { id: 'web.links', group: 'pages', permission: 'view', params: [PAGE, LIMIT('30', 60)], scope: 'member', rowLinks: [{ query: 'web.page', params: { path: 'path' } }], when: is('webapp') },

  { id: 'req.paths', group: 'requests', permission: 'view', params: [MINUTES('60'), HTTP_STATUS, LIMIT('100')], scope: 'member', rowLinks: [{ query: 'req.recent', params: { path: 'path' } }], when: reads },
  { id: 'req.statuses', group: 'requests', permission: 'view', params: [MINUTES('60')], scope: 'member', when: reads },
  { id: 'req.agents', group: 'requests', permission: 'view', params: [MINUTES('60'), LIMIT('100')], scope: 'member', when: reads },
  { id: 'req.clients', group: 'requests', permission: 'operate', audit: true, params: [MINUTES('60'), HTTP_STATUS, LIMIT('100')], scope: 'member', rowLinks: [{ query: 'req.recent', params: { client: 'client' } }], when: reads },
  { id: 'req.recent', group: 'requests', permission: 'operate', audit: true, params: [MINUTES('15'), HTTP_STATUS, { name: 'path', type: 'text' }, { name: 'client', type: 'text' }, LIMIT('200', 2000)], scope: 'member', when: reads },

  { id: 'zt.instance', group: 'server', permission: 'view', params: [], scope: 'member', when: is('zitadel') },
  { id: 'zt.policies', group: 'server', permission: 'view', params: [], scope: 'member', when: is('zitadel') },
  { id: 'zt.metrics', group: 'performance', permission: 'view', params: [{ name: 'name', type: 'text' }, LIMIT('500', 5000)], scope: 'member', when: both(is('zitadel'), (context) => context.hasMetrics) },
  { id: 'zt.orgs', group: 'identity', permission: 'view', params: [{ name: 'name', type: 'text' }, LIMIT('100', 1000)], scope: 'member', rowLinks: [{ query: 'zt.projects', params: { org: 'id' } }, { query: 'zt.users', params: { org: 'id' } }], when: is('zitadel') },
  { id: 'zt.projects', group: 'identity', permission: 'view', params: [{ name: 'name', type: 'text' }, { name: 'org', type: 'text' }, LIMIT('100', 1000)], scope: 'member', rowLinks: [{ query: 'zt.apps', params: { project: 'id' } }], when: is('zitadel') },
  { id: 'zt.apps', group: 'identity', permission: 'view', params: [{ name: 'name', type: 'text' }, { name: 'project', type: 'text' }, LIMIT('100', 1000)], scope: 'member', when: is('zitadel') },
  { id: 'zt.idps', group: 'identity', permission: 'view', params: [], scope: 'member', when: is('zitadel') },
  {
    id: 'zt.users',
    group: 'identity',
    permission: 'operate',
    audit: true,
    params: [{ name: 'name', type: 'text' }, { name: 'state', type: 'select', options: ZT_USER_STATES, default: 'all' }, { name: 'type', type: 'select', options: ZT_USER_TYPES, default: 'all' }, { name: 'org', type: 'text' }, LIMIT('100', 1000)],
    scope: 'member',
    rowLinks: [
      { query: 'zt.user', params: { user: 'id' } },
      { query: 'zt.sessions', params: { user: 'id' } },
    ],
    when: is('zitadel'),
  },
  { id: 'zt.user', group: 'identity', permission: 'operate', audit: true, params: [{ ...USER, required: true }], scope: 'member', when: is('zitadel') },
  { id: 'zt.admins', group: 'identity', permission: 'operate', audit: true, params: [LIMIT('200', 1000)], scope: 'member', rowLinks: [{ query: 'zt.user', params: { user: 'id' } }], when: is('zitadel') },
  { id: 'zt.tokens', group: 'identity', permission: 'operate', audit: true, params: [LIMIT('200', 1000)], scope: 'member', rowLinks: [{ query: 'zt.user', params: { user: 'user_id' } }], when: is('zitadel') },
  { id: 'zt.sessions', group: 'identity', permission: 'operate', audit: true, params: [USER, LIMIT('100', 1000)], scope: 'member', rowLinks: [{ query: 'zt.user', params: { user: 'user_id' } }], when: is('zitadel') },
  { id: 'zt.logins', group: 'events', permission: 'operate', audit: true, params: [MINUTES('60', MONTH), { name: 'result', type: 'select', options: ZT_RESULTS, default: 'all' }, USER, LIMIT('200', 1000)], scope: 'member', rowLinks: [{ query: 'zt.user', params: { user: 'user_id' } }], when: is('zitadel') },
  { id: 'zt.login_users', group: 'events', permission: 'operate', audit: true, params: [MINUTES('60', MONTH), LIMIT('100', 1000)], scope: 'member', rowLinks: [{ query: 'zt.logins', params: { user: 'user_id' } }, { query: 'zt.user', params: { user: 'user_id' } }], when: is('zitadel') },
  { id: 'zt.audit', group: 'events', permission: 'operate', audit: true, params: [MINUTES(String(WEEK), 366 * 1_440), USER, LIMIT('200', 1000)], scope: 'member', rowLinks: [{ query: 'zt.object', params: { aggregate: 'object_id' } }], when: is('zitadel') },
  {
    id: 'zt.events',
    group: 'events',
    permission: 'operate',
    audit: true,
    params: [MINUTES('60', 366 * 1_440), { name: 'group', type: 'select', options: ZT_EVENT_OPTIONS, default: 'all' }, { name: 'event', type: 'text' }, { name: 'aggregate', type: 'text' }, USER, LIMIT('200', 1000)],
    scope: 'member',
    rowLinks: [{ query: 'zt.object', params: { aggregate: 'object_id' } }],
    when: is('zitadel'),
  },
  { id: 'zt.object', group: 'events', permission: 'operate', audit: true, params: [{ name: 'aggregate', type: 'text', required: true }, LIMIT('200', 1000)], scope: 'member', when: is('zitadel') },
  { id: 'zt.event_types', group: 'events', permission: 'view', params: [MINUTES('60', MONTH)], scope: 'member', rowLinks: [{ query: 'zt.events', params: { event: 'event' } }], when: is('zitadel') },
  { id: 'zt.views', group: 'events', permission: 'view', params: [], scope: 'member', when: is('zitadel') },
  { id: 'zt.failed', group: 'events', permission: 'view', params: [], scope: 'member', when: is('zitadel') },

  { id: 'gce.instance', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('gce') },
  { id: 'cloudrun.service', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job') },
  { id: 'cloudrun.revisions', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('cloud_run_service', 'cloud_run_worker_pool') },
  { id: 'k8s.workload', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('kubernetes') },
  { id: 'k8s.pods', group: 'platform', permission: 'view', params: [], scope: 'member', rowLinks: [{ query: 'k8s.pod', params: { pod: 'name' } }], when: onHost('kubernetes') },
  { id: 'k8s.pod', group: 'platform', permission: 'view', params: [{ name: 'pod', type: 'text', required: true, from: 'instances' }], scope: 'member', when: onHost('kubernetes') },
  { id: 'k8s.events', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('kubernetes') },
  {
    id: 'docker.containers',
    group: 'platform',
    permission: 'view',
    params: [],
    scope: 'member',
    rowLinks: [
      { query: 'docker.inspect', params: { container: 'id' } },
      { query: 'docker.top', params: { container: 'id' } },
    ],
    when: onHost('docker'),
  },
  { id: 'docker.inspect', group: 'platform', permission: 'view', params: [{ name: 'container', type: 'text', required: true, from: 'instances' }], scope: 'member', when: onHost('docker') },
  { id: 'docker.top', group: 'platform', permission: 'view', params: [{ name: 'container', type: 'text', required: true, from: 'instances' }], scope: 'member', when: onHost('docker') },
  { id: 'memorystore.instance', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('memorystore') },
  { id: 'cloud.resource', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost(...DESCRIBED) },
  { id: 'aws.events', group: 'platform', permission: 'view', params: [], scope: 'member', when: onHost('aws_ecs') },
  { id: 'cloud.activity', group: 'platform', permission: 'operate', params: [MINUTES('10080', 90 * 1_440)], scope: 'member', when: onHost(...CLOUD_HOST_TYPES) },
];

const BY_ID = new Map(EXPLORER_QUERIES.map((query) => [query.id, query]));

export function explorerQuery(id: string): QueryDef | null {
  return BY_ID.get(id) ?? null;
}

/** The queries a resource answers, in catalogue order. */
export function queriesFor(context: ExplorerContext): QueryDef[] {
  return EXPLORER_QUERIES.filter((query) => query.when(context));
}

/** A resource as its settings describe it, without opening a connection: what an Explorer context needs. */
export interface SettingsTarget {
  kind: ResourceKind;
  config: unknown;
  product?: StackTemplate | null;
}

export function contextOf(kind: MemberKind, cluster: boolean, targets: readonly { kind: ResourceKind; config: unknown; host: HostTarget; product?: StackTemplate | null }[]): ExplorerContext {
  const has = (test: (config: Record<string, unknown>, kind: ResourceKind) => boolean) => targets.some((target) => test((target.config ?? {}) as Record<string, unknown>, target.kind));
  return {
    kind,
    cluster,
    hosts: targets.map((target) => target.host),
    hasClient: has((config, of) => of === 'nats' && Boolean(config.serverUrl)),
    hasAddress: has((config, of) => of === 'redis' && Boolean(config.address)),
    hasHealth: has((config, of) => servesHttp(of) && Boolean((config.health as { target?: unknown } | undefined)?.target)),
    hasStatus: has((config, of) => of === 'proxy' && Boolean(config.statusUrl)),
    hasSites: has((config, of) => of === 'proxy' && Array.isArray(config.sites) && config.sites.length > 0),
    hasMetrics: has((config, of) => of === 'zitadel' && config.hosting !== 'cloud' && config.metrics !== false),
    engine: (targets.find((target) => target.kind === 'proxy')?.config as { engine?: ProxyEngine } | undefined)?.engine ?? null,
    product: targets.find((target) => target.product)?.product ?? null,
  };
}

/**
 * The Explorer context from settings alone: the resource's own host, or its members' for a
 * cluster, and whether a client address is set. Enough to list the queries a resource answers.
 */
export function settingsContext(resource: SettingsTarget, members: SettingsTarget[] = []): ExplorerContext {
  const targets = resource.kind === 'cluster' ? members : [resource];
  const memberKind = ((resource.config ?? {}) as { memberKind?: string }).memberKind;
  return contextOf(effectiveKind(resource.kind, memberKind), resource.kind === 'cluster', targets.map((target) => ({ ...target, host: hostOf(target.kind, target.config) })));
}

/** Which host a platform query needs; null for queries that speak the resource's own protocol. */
export function queryHost(id: string): HostType[] | null {
  if (id.startsWith('gce.')) return ['gce'];
  if (id === 'cloudrun.service') return ['cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job'];
  if (id.startsWith('cloudrun.')) return ['cloud_run_service', 'cloud_run_worker_pool'];
  if (id.startsWith('k8s.')) return ['kubernetes'];
  if (id.startsWith('docker.')) return ['docker'];
  if (id.startsWith('memorystore.')) return ['memorystore'];
  if (id === 'cloud.resource') return [...DESCRIBED];
  if (id === 'cloud.activity') return [...CLOUD_HOST_TYPES];
  if (id === 'aws.events') return ['aws_ecs'];
  return null;
}

/**
 * Check the parameters a person or a link gave against a query: required ones present, numbers
 * within bounds, choices among the options; defaults fill what is missing.
 */
export function checkParams(query: QueryDef, given: Record<string, unknown>): { ok: true; params: Record<string, string> } | { ok: false; error: 'explorer.error.required' | 'explorer.error.number' | 'explorer.error.option'; param: string } {
  const params: Record<string, string> = {};
  for (const param of query.params) {
    const raw = given[param.name];
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    const filled = value || param.default || '';
    if (!filled) {
      if (param.required) return { ok: false, error: 'explorer.error.required', param: param.name };
      continue;
    }
    if (param.type === 'number') {
      const number = Number(filled);
      if (!Number.isFinite(number)) return { ok: false, error: 'explorer.error.number', param: param.name };
      const bounded = Math.round(Math.min(param.max ?? Number.MAX_SAFE_INTEGER, Math.max(param.min ?? Number.MIN_SAFE_INTEGER, number)));
      params[param.name] = String(bounded);
      continue;
    }
    if (param.type === 'select' && param.options && !param.options.includes(filled)) return { ok: false, error: 'explorer.error.option', param: param.name };
    params[param.name] = param.type === 'sql' ? filled : filled.slice(0, 512);
  }
  return { ok: true, params };
}

/** The explorer page of a resource, opened on a query with its parameters. */
export function explorerHref(slug: string, resourceId: string, query?: string, params: Record<string, string | number> = {}, member?: string): string {
  const search = new URLSearchParams();
  if (query) search.set('q', query);
  for (const [key, value] of Object.entries(params)) if (value !== '' && value !== undefined) search.set(`p.${key}`, String(value));
  if (member) search.set('member', member);
  const text = search.toString();
  return `/p/${slug}/resources/${resourceId}/explorer${text ? `?${text}` : ''}`;
}

/** The parameters of a row link, filled from the row. */
export function linkParams(link: RowLink, row: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(link.params).map(([param, column]) => [param, row[column] === undefined || row[column] === null ? '' : String(row[column])]));
}

const HEX = '0123456789abcdef';

/**
 * A message body as it can be shown: pretty JSON when it parses, text when it is UTF-8, a hex
 * dump otherwise. Bodies over `maxBytes` are cut there and say so.
 */
export function decodeBody(bytes: Uint8Array, maxBytes = 256 * 1024): DecodedBody {
  const size = bytes.length;
  const truncated = size > maxBytes;
  const slice = truncated ? bytes.subarray(0, maxBytes) : bytes;
  let text: string | null = null;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    text = truncated ? new TextDecoder().decode(slice) : null;
    if (text !== null && /�/.test(text.slice(0, -4))) text = null;
  }
  if (text !== null) {
    if (!truncated) {
      const trimmed = text.trim();
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          return { encoding: 'json', text: JSON.stringify(JSON.parse(trimmed), null, 2), size, truncated };
        } catch {
        }
      }
    }
    return { encoding: 'text', text, size, truncated };
  }
  const dumped = slice.subarray(0, Math.min(slice.length, 16 * 1024));
  const lines: string[] = [];
  for (let offset = 0; offset < dumped.length; offset += 16) {
    const row = dumped.subarray(offset, offset + 16);
    const hex = Array.from(row, (byte) => HEX[byte >> 4] + HEX[byte & 15]).join(' ');
    const ascii = Array.from(row, (byte) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '.')).join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex.padEnd(47, ' ')}  ${ascii}`);
  }
  return { encoding: 'binary', text: lines.join('\n'), size, truncated: truncated || dumped.length < slice.length };
}

/** A short one-line preview of a body for lists. */
export function previewOf(body: DecodedBody, length = 160): string {
  if (body.encoding === 'binary') return '';
  const flat = body.encoding === 'json' ? JSON.stringify(JSON.parse(body.text)) : body.text;
  return flat.replace(/\s+/g, ' ').slice(0, length);
}

export const SQL_MEMORY_SHARE = 0.25;
export const SQL_MEMORY_FLOOR = 64 * 1024 * 1024;
export const SQL_MEMORY_CEILING = 4 * 1024 * 1024 * 1024;
export const SQL_MEMORY_UNKNOWN = 512 * 1024 * 1024;

export function sqlMemoryCap(serverLimit: number | null): number {
  if (serverLimit === null || !Number.isFinite(serverLimit) || serverLimit <= 0) return SQL_MEMORY_UNKNOWN;
  return Math.round(Math.min(SQL_MEMORY_CEILING, Math.max(SQL_MEMORY_FLOOR, serverLimit * SQL_MEMORY_SHARE)));
}
