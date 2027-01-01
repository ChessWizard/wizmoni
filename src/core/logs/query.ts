import type { HostTarget } from '@/core/hosts/target';
import { hostAbilities, hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';

/**
 * A logs query as the Logs Explorer, the assistant and links carry it: a time window, the
 * lowest level to show, words to look for, and how many lines. The same query is turned into
 * a Cloud Logging filter, a Kubernetes or Docker log request, or a ClickHouse text_log
 * statement, so one link opens the same lines wherever the server runs.
 */
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const LOG_LEVEL_FILTERS = ['all', 'info', 'warn', 'error'] as const;
export type LogLevelFilter = (typeof LOG_LEVEL_FILTERS)[number];

export const LOG_WINDOWS = [15, 60, 360, 1440, 4320, 10080] as const;

export interface LogQuery {
  from: number;
  to: number;
  level: LogLevelFilter;
  text: string;
  limit: number;
  /** A pod, container or member to narrow to; empty means all of them. */
  source: string;
}

export interface LogEntry {
  at: number;
  level: LogLevel;
  text: string;
  source: string;
  /** Structured fields a line carried (Cloud Logging labels, a JSON payload), for the detail view. */
  fields?: Record<string, unknown>;
}

export interface LogPage {
  entries: LogEntry[];
  /** Where the lines came from, shown above the results: 'cloud_logging', 'cloudwatch', 'log_analytics', 'kubernetes', 'docker', 'clickhouse'. */
  origin: string;
  /** Lines were cut at the limit; narrowing the window or the words shows the rest. */
  truncated: boolean;
  /** The same query in the provider's own console, when there is one. */
  consoleUrl: string | null;
  /** Why some sources gave nothing, one line each (a pod that is gone, a member that did not answer). */
  notes: { source: string; error: string }[];
  /** The pods, containers or members lines came from, to narrow the query to one of them. */
  sources: string[];
}

const ORIGIN_NAMES: Record<string, string> = {
  cloud_logging: 'Cloud Logging',
  cloudwatch: 'CloudWatch',
  rds: 'Amazon RDS',
  ec2: 'Amazon EC2',
  log_analytics: 'Log Analytics',
  app_service: 'App Service',
  kubernetes: 'Kubernetes',
  docker: 'Docker',
  clickhouse: 'ClickHouse',
  postgres: 'PostgreSQL',
};

/** The places a page of lines came from, by the names their makers give them. */
export function originNames(origin: string): string {
  return origin
    .split(', ')
    .map((name) => ORIGIN_NAMES[name] ?? name)
    .join(', ');
}

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const MIN: Record<LogLevelFilter, number> = { all: 0, info: 1, warn: 2, error: 3 };

export const LOG_LIMIT_MAX = 1000;

function numberParam(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (Number.isFinite(parsed)) return parsed;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : null;
}

/** A query from link parameters, with the last hour, every level and 200 lines when they are missing. */
export function parseLogQuery(params: Record<string, string | undefined>, now: number): LogQuery {
  const minutes = numberParam(params.window);
  const to = numberParam(params.to) ?? now;
  const from = numberParam(params.from) ?? to - (minutes && minutes > 0 ? minutes : 60) * 60_000;
  const level = (LOG_LEVEL_FILTERS as readonly string[]).includes(params.level ?? '') ? (params.level as LogLevelFilter) : 'all';
  const limit = Math.min(LOG_LIMIT_MAX, Math.max(10, Math.round(numberParam(params.limit) ?? 200)));
  return { from: Math.min(from, to), to: Math.max(from, to), level, text: (params.q ?? '').trim().slice(0, 200), limit, source: (params.source ?? '').trim() };
}

/** The link parameters of a query, the reverse of parseLogQuery. */
export function logQueryParams(query: Partial<LogQuery> & { window?: number }): URLSearchParams {
  const params = new URLSearchParams();
  if (query.window) params.set('window', String(query.window));
  else {
    if (query.from) params.set('from', new Date(query.from).toISOString());
    if (query.to) params.set('to', new Date(query.to).toISOString());
  }
  if (query.level && query.level !== 'all') params.set('level', query.level);
  if (query.text) params.set('q', query.text);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.source) params.set('source', query.source);
  return params;
}

/** Whether wizmoni can read a resource's logs, judged from its settings: from where it runs, or from ClickHouse's own text log. */
export function logsReadable(target: { kind: ResourceKind; config: unknown }): boolean {
  return target.kind === 'clickhouse' || target.kind === 'postgres' || hostAbilities(hostOf(target.kind, target.config)).logs !== null;
}

/** The Logs Explorer page of a resource with a query on it. */
export function logsHref(slug: string, resourceId: string, query: Partial<LogQuery> & { window?: number } = {}): string {
  const params = logQueryParams(query).toString();
  return `/p/${slug}/resources/${resourceId}/logs${params ? `?${params}` : ''}`;
}

/** Cloud Logging severities, from DEFAULT to EMERGENCY. */
export function levelOfSeverity(severity: string | undefined): LogLevel {
  switch ((severity ?? '').toUpperCase()) {
    case 'DEBUG':
      return 'debug';
    case 'WARNING':
      return 'warn';
    case 'ERROR':
    case 'CRITICAL':
    case 'ALERT':
    case 'EMERGENCY':
      return 'error';
    default:
      return 'info';
  }
}

/** ClickHouse text_log levels. */
export function levelOfClickHouse(level: string): LogLevel {
  switch (level) {
    case 'Fatal':
    case 'Critical':
    case 'Error':
      return 'error';
    case 'Warning':
      return 'warn';
    case 'Debug':
    case 'Trace':
    case 'Test':
      return 'debug';
    default:
      return 'info';
  }
}

/**
 * The level of a plain log line, read from the conventions servers write: NATS `[ERR]`/`[WRN]`,
 * Redis `#` (warning) and `.`/`-` (debug), ClickHouse `<Error>`, `level=error`, a JSON
 * `"level":"warn"` or `"severity":"ERROR"`, or a leading ERROR/WARN word. Lines that say
 * nothing are info.
 */
export function levelOfText(text: string): LogLevel {
  const head = text.slice(0, 400);
  const nats = /\[(ERR|FTL|WRN|INF|DBG|TRC)\]/.exec(head);
  if (nats) return nats[1] === 'ERR' || nats[1] === 'FTL' ? 'error' : nats[1] === 'WRN' ? 'warn' : nats[1] === 'INF' ? 'info' : 'debug';
  const redis = /^\d+:[XCSM] \d{1,2} \w{3} \d{4} [\d:.]+ ([.\-*#]) /.exec(head);
  if (redis) return redis[1] === '#' ? 'warn' : redis[1] === '*' ? 'info' : 'debug';
  const clickhouse = /<(Fatal|Critical|Error|Warning|Notice|Information|Debug|Trace)>/.exec(head);
  if (clickhouse) return levelOfClickHouse(clickhouse[1]);
  const field = /"?(?:level|lvl|severity)"?\s*[:=]\s*"?([A-Za-z]+)/i.exec(head);
  if (field) return wordLevel(field[1]) ?? 'info';
  const word = /^(?:\S+\s+){0,3}\[?(FATAL|PANIC|ERROR|ERR|CRIT(?:ICAL)?|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/i.exec(head);
  if (word) return wordLevel(word[1]) ?? 'info';
  return 'info';
}

function wordLevel(word: string): LogLevel | null {
  const value = word.toLowerCase();
  if (['fatal', 'panic', 'error', 'err', 'crit', 'critical', 'alert', 'emergency', 'emerg'].includes(value)) return 'error';
  if (['warn', 'warning'].includes(value)) return 'warn';
  if (['info', 'notice', 'information'].includes(value)) return 'info';
  if (['debug', 'trace', 'verbose'].includes(value)) return 'debug';
  return null;
}

/** Whether a line belongs in the results of a query. */
export function matchesQuery(entry: Pick<LogEntry, 'at' | 'level' | 'text' | 'source'>, query: LogQuery): boolean {
  if (entry.at < query.from || entry.at > query.to) return false;
  if (RANK[entry.level] < MIN[query.level]) return false;
  if (query.source && entry.source !== query.source) return false;
  if (query.text && !entry.text.toLowerCase().includes(query.text.toLowerCase())) return false;
  return true;
}

/** The newest lines first, cut at the limit. */
export function newestFirst(entries: LogEntry[], limit: number): { entries: LogEntry[]; truncated: boolean } {
  const sorted = [...entries].sort((a, b) => b.at - a.at);
  return { entries: sorted.slice(0, limit), truncated: sorted.length > limit };
}

function quoted(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const SEVERITY_FILTER: Record<LogLevelFilter, string | null> = { all: null, info: 'severity>=INFO', warn: 'severity>=WARNING', error: 'severity>=ERROR' };

/**
 * The Cloud Logging filter for a host and a query, or null when the host's logs are not in
 * Cloud Logging. The same filter opens the console's Logs Explorer on the same lines.
 */
export function cloudLoggingFilter(host: HostTarget, query: LogQuery): string | null {
  const parts: string[] = [];
  switch (host.type) {
    case 'gce':
      parts.push('resource.type="gce_instance"', `labels."compute.googleapis.com/resource_name"=${quoted(host.instance)}`, `resource.labels.zone=${quoted(host.zone)}`);
      break;
    case 'cloud_run_service':
      parts.push('resource.type="cloud_run_revision"', `resource.labels.service_name=${quoted(host.name)}`, `resource.labels.location=${quoted(host.region)}`);
      break;
    case 'cloud_run_worker_pool':
      parts.push('resource.type="cloud_run_worker_pool"', `resource.labels.worker_pool_name=${quoted(host.name)}`, `resource.labels.location=${quoted(host.region)}`);
      break;
    case 'cloud_run_job':
      parts.push('resource.type="cloud_run_job"', `resource.labels.job_name=${quoted(host.name)}`, `resource.labels.location=${quoted(host.region)}`);
      break;
    case 'memorystore':
      parts.push('resource.type="redis_instance"', `resource.labels.instance_id:${quoted(`instances/${host.instance}`)}`, `resource.labels.region=${quoted(host.region)}`);
      break;
    case 'cloud_sql':
      parts.push('resource.type="cloudsql_database"', `resource.labels.database_id=${quoted(`${host.project}:${host.instance}`)}`);
      break;
    default:
      return null;
  }
  parts.push(`timestamp>=${quoted(new Date(query.from).toISOString())}`, `timestamp<=${quoted(new Date(query.to).toISOString())}`);
  const severity = SEVERITY_FILTER[query.level];
  if (severity) parts.push(severity);
  if (query.text) parts.push(quoted(query.text));
  return parts.join('\n');
}

/** The console's Logs Explorer with a filter and its time window. */
export function cloudLoggingConsoleUrl(project: string, filter: string, from: number, to: number): string {
  const encode = (value: string) => encodeURIComponent(value).replace(/[()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `https://console.cloud.google.com/logs/query;query=${encode(filter)};startTime=${new Date(from).toISOString()};endTime=${new Date(to).toISOString()}?project=${encodeURIComponent(project)}`;
}

/**
 * Docker's log stream for a container without a TTY: frames of an 8-byte header (stream,
 * three zero bytes, a big-endian length) and that many bytes. A stream that does not start
 * with such a header is plain text and is returned whole.
 */
export function demuxDockerLogs(bytes: Uint8Array): { stream: 'stdout' | 'stderr'; text: string }[] {
  const decoder = new TextDecoder();
  const first = bytes[0];
  if (bytes.length < 8 || (first !== 0 && first !== 1 && first !== 2) || bytes[1] !== 0 || bytes[2] !== 0 || bytes[3] !== 0) {
    return [{ stream: 'stdout', text: decoder.decode(bytes) }];
  }
  const frames: { stream: 'stdout' | 'stderr'; text: string }[] = [];
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const size = ((bytes[offset + 4] << 24) >>> 0) + (bytes[offset + 5] << 16) + (bytes[offset + 6] << 8) + bytes[offset + 7];
    const end = Math.min(bytes.length, offset + 8 + size);
    frames.push({ stream: bytes[offset] === 2 ? 'stderr' : 'stdout', text: decoder.decode(bytes.subarray(offset + 8, end)) });
    offset = end;
  }
  return frames;
}

/** Split `2026-12-10T10:00:00.123456789Z message` lines, as Docker and Kubernetes write them with timestamps on. */
export function timestampedLines(text: string, source: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s?(.*)$/.exec(line);
    const at = match ? Date.parse(match[1].replace(/(\.\d{3})\d+/, '$1')) : NaN;
    const body = match ? match[2] : line;
    entries.push({ at: Number.isFinite(at) ? at : 0, level: levelOfText(body), text: body, source });
  }
  return entries;
}
