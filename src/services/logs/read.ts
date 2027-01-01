import type { LogEntry, LogPage, LogQuery } from '@/core/logs/query';
import { cloudLoggingConsoleUrl, cloudLoggingFilter, demuxDockerLogs, levelOfClickHouse, levelOfSeverity, matchesQuery, newestFirst, timestampedLines } from '@/core/logs/query';
import { hostAbilities, hostProject, isAwsHost, isAzureHost, shownHost } from '@/core/hosts/target';
import type { ClickHouseConfig, ClickHouseSecret, PostgresConfig, PostgresSecret } from '@/core/resources/kinds';
import { isGroup } from '@/core/resources/kinds';
import { parsePostgresLog } from '@/core/postgres/sql';
import { pgQuery, postgresAccess } from '@/services/postgres/client';
import { describeError } from '@/core/format/errors';
import { awsLogs } from '@/services/aws/logs';
import { azureLogs } from '@/services/azure/logs';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { containersOf, dockerRaw } from '@/services/docker/engine';
import { gcpFetch } from '@/services/gcp/auth';
import { kubeText, workloadPods } from '@/services/kubernetes/api';
import type { Reachable } from '@/services/hosts/access';
import { reachableTargets } from '@/services/hosts/access';
import { inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';

/**
 * Logs of a resource from wherever it runs: Cloud Logging for Compute Engine, Cloud Run, Cloud
 * SQL and Memorystore, CloudWatch and Azure Monitor for what runs on AWS and Azure, the pods' logs on Kubernetes (with the previous container's after a restart),
 * the containers' logs on Docker, and ClickHouse's own text_log when it has no host. A
 * cluster's members are read together. Lines are shown, never stored.
 */
interface CloudEntry {
  timestamp?: string;
  severity?: string;
  textPayload?: string;
  jsonPayload?: Record<string, unknown>;
  protoPayload?: Record<string, unknown>;
  logName?: string;
  resource?: { type?: string; labels?: Record<string, string> };
  labels?: Record<string, string>;
  httpRequest?: Record<string, unknown>;
  trace?: string;
}

function cloudText(entry: CloudEntry): string {
  if (entry.textPayload) return entry.textPayload;
  const json = entry.jsonPayload;
  if (json) return String(json.message ?? json.msg ?? json.textPayload ?? JSON.stringify(json));
  if (entry.httpRequest) return `${String(entry.httpRequest.requestMethod ?? '')} ${String(entry.httpRequest.requestUrl ?? '')} ${String(entry.httpRequest.status ?? '')}`.trim();
  if (entry.protoPayload) return String(entry.protoPayload.methodName ?? entry.protoPayload.status ?? 'audit entry');
  return '';
}

async function cloudLogs(target: Reachable, query: LogQuery): Promise<{ entries: LogEntry[]; consoleUrl: string | null }> {
  const filter = cloudLoggingFilter(target.host, query);
  const project = hostProject(target.host);
  if (!filter || !project) return { entries: [], consoleUrl: null };
  const page = await gcpFetch<{ entries?: CloudEntry[] }>(target.credentialId, 'https://logging.googleapis.com/v2/entries:list', {
    method: 'POST',
    body: { resourceNames: [`projects/${project}`], filter, orderBy: 'timestamp desc', pageSize: Math.min(1000, query.limit) },
    quotaProject: project,
    timeoutMs: 30_000,
  });
  const entries = (page.entries ?? []).map((entry) => {
    const labels = entry.resource?.labels ?? {};
    return {
      at: Date.parse(entry.timestamp ?? '') || 0,
      level: levelOfSeverity(entry.severity),
      text: cloudText(entry),
      source: labels.revision_name ?? entry.labels?.['run.googleapis.com/execution_name'] ?? labels.instance_id?.split('/').pop() ?? entry.labels?.['compute.googleapis.com/resource_name'] ?? target.name,
      fields: { severity: entry.severity, log: entry.logName?.split('/').pop(), resource: entry.resource, labels: entry.labels, jsonPayload: entry.jsonPayload, httpRequest: entry.httpRequest, trace: entry.trace },
    };
  });
  return { entries, consoleUrl: cloudLoggingConsoleUrl(project, filter, query.from, query.to) };
}

async function kubernetesLogs(target: Reachable, query: LogQuery, notes: LogPage['notes']): Promise<LogEntry[]> {
  if (!target.kube) return [];
  const { pods } = await workloadPods(target.kube, target.platformSecret);
  const namespace = encodeURIComponent(target.kube.namespace || 'default');
  const container = target.kube.container ? `&container=${encodeURIComponent(target.kube.container)}` : '';
  const since = new Date(query.from).toISOString();
  const tail = Math.min(5000, query.limit * 3);
  const entries: LogEntry[] = [];
  await Promise.all(
    pods
      .filter((pod) => !query.source || query.source === pod.metadata.name || query.source === `${pod.metadata.name} (previous)`)
      .map(async (pod) => {
        const name = pod.metadata.name;
        const base = `/api/v1/namespaces/${namespace}/pods/${encodeURIComponent(name)}/log?timestamps=true&tailLines=${tail}${container}`;
        try {
          entries.push(...timestampedLines(await kubeText(target.kube!, target.platformSecret, `${base}&sinceTime=${encodeURIComponent(since)}`), name));
        } catch (error) {
          notes.push({ source: name, error: describeError(error) });
        }
        const restarted = (pod.status?.containerStatuses ?? []).some((status) => (status.restartCount ?? 0) > 0);
        if (restarted) {
          const previous = await kubeText(target.kube!, target.platformSecret, `${base}&previous=true`).catch(() => '');
          entries.push(...timestampedLines(previous, `${name} (previous)`));
        }
      }),
  );
  return entries;
}

async function dockerLogs(target: Reachable, query: LogQuery, notes: LogPage['notes']): Promise<LogEntry[]> {
  if (!target.docker) return [];
  const containers = await containersOf(target.docker, target.platformSecret);
  const since = Math.floor(query.from / 1000);
  const until = Math.ceil(query.to / 1000);
  const tail = Math.min(5000, query.limit * 3);
  const entries: LogEntry[] = [];
  await Promise.all(
    containers.map(async (container) => {
      const name = (container.Names[0] ?? container.Id.slice(0, 12)).replace(/^\//, '');
      if (query.source && query.source !== name) return;
      try {
        const raw = await dockerRaw(target.docker!, target.platformSecret, `/containers/${container.Id}/logs?stdout=1&stderr=1&timestamps=1&since=${since}&until=${until}&tail=${tail}`);
        for (const frame of demuxDockerLogs(raw)) entries.push(...timestampedLines(frame.text, name));
      } catch (error) {
        notes.push({ source: name, error: describeError(error) });
      }
    }),
  );
  return entries;
}

const CH_LEVELS: Record<LogQuery['level'], string> = {
  all: '',
  info: `AND level IN ('Fatal', 'Critical', 'Error', 'Warning', 'Notice', 'Information')`,
  warn: `AND level IN ('Fatal', 'Critical', 'Error', 'Warning')`,
  error: `AND level IN ('Fatal', 'Critical', 'Error')`,
};

async function clickhouseLogs(target: Reachable, query: LogQuery): Promise<LogEntry[]> {
  const access = clickhouseAccess(target.config as ClickHouseConfig, target.secret as ClickHouseSecret);
  const result = await chQuery<{ at: string; level: string; logger_name: string; message: string; query_id: string }>(
    access,
    `SELECT toString(event_time_microseconds) AS at, toString(level) AS level, logger_name, message, query_id
     FROM system.text_log
     WHERE event_time >= toDateTime({from:UInt32}) AND event_time <= toDateTime({to:UInt32}) ${CH_LEVELS[query.level]}
       AND ({text:String} = '' OR positionCaseInsensitive(message, {text:String}) > 0)
     ORDER BY event_time_microseconds DESC LIMIT {limit:UInt32}`,
    { settings: { param_from: Math.floor(query.from / 1000), param_to: Math.ceil(query.to / 1000), param_text: query.text, param_limit: query.limit }, timeoutMs: 30_000 },
  );
  return result.rows.map((row) => ({
    at: Date.parse(`${row.at.replace(' ', 'T')}Z`) || 0,
    level: levelOfClickHouse(row.level),
    text: row.message,
    source: target.name,
    fields: { logger: row.logger_name, query_id: row.query_id || undefined },
  }));
}

const PG_LOG_BUDGET = 8 * 1024 * 1024;
const PG_LOG_CHUNK = 2 * 1024 * 1024;

async function postgresLogs(target: Reachable, query: LogQuery): Promise<LogEntry[] | null> {
  const access = postgresAccess(target.config as PostgresConfig, target.secret as PostgresSecret);
  const head = await pgQuery<{ collector: string; json: string | null; stderr: string | null }>(
    access,
    `SELECT current_setting('logging_collector') AS collector, pg_current_logfile('jsonlog') AS json, pg_current_logfile('stderr') AS stderr`,
  );
  const row = head.rows[0];
  if (!row || row.collector !== 'on' || (!row.json && !row.stderr)) return null;
  const extension = row.json ? '.json' : '';
  const directory = (row.json ?? row.stderr ?? '').replace(/\/[^/]*$/, '');
  const listed = await pgQuery<{ name: string; size: string; modification: Date }>(access, `SELECT name, size, modification FROM pg_ls_logdir() ORDER BY modification DESC`);
  const files = listed.rows.filter((file) => (extension ? file.name.endsWith('.json') : !file.name.endsWith('.json') && !file.name.endsWith('.csv')));
  const entries: LogEntry[] = [];
  let budget = PG_LOG_BUDGET;
  for (const file of files) {
    if (budget <= 0) break;
    const path = `${directory}/${file.name}`;
    const size = Number(file.size);
    const length = Math.min(size, budget, PG_LOG_CHUNK * 4);
    const offset = Math.max(0, size - length);
    const text = (await pgQuery<{ text: string }>(access, 'SELECT pg_read_file($1, $2, $3) AS text', [path, offset, length], 30_000)).rows[0]?.text ?? '';
    budget -= length;
    const body = offset > 0 ? text.slice(text.indexOf('\n') + 1) : text;
    for (const line of parsePostgresLog(body)) entries.push({ at: line.at, level: line.level, text: line.text, source: target.name, fields: { severity: line.severity, pid: line.pid ?? undefined, file: file.name } });
    if (new Date(file.modification).getTime() < query.from) break;
  }
  return entries.filter((entry) => entry.at === 0 || (entry.at >= query.from && entry.at <= query.to));
}

export function readLogs(resource: ResourceRecord, query: LogQuery): Promise<LogPage> {
  return inProject(resource.projectId, () => logsOf(resource, query));
}

async function logsOf(resource: ResourceRecord, query: LogQuery): Promise<LogPage> {
  const targets = await reachableTargets(resource);
  const notes: LogPage['notes'] = [];
  const entries: LogEntry[] = [];
  const origins = new Set<string>();
  let consoleUrl: string | null = null;
  let cut = false;
  await Promise.all(
    targets.map(async (target) => {
      const logs = hostAbilities(target.host).logs;
      const memberFilter = isGroup(resource.kind) && query.source && targets.some((item) => item.name === query.source);
      if (memberFilter && target.name !== query.source) return;
      const scoped = memberFilter ? { ...query, source: '' } : query;
      try {
        if (target.kind === 'postgres') {
          try {
            const own = await postgresLogs(target, scoped);
            if (own) {
              entries.push(...own);
              origins.add('postgres');
              return;
            }
          } catch (error) {
            if (!logs) throw error;
          }
          if (!logs) {
            notes.push({ source: target.name, error: 'logs.note.pgCollectorOff' });
            return;
          }
        }
        if (logs === 'cloud_logging') {
          const page = await cloudLogs(target, scoped);
          entries.push(...page.entries.map((entry) => (isGroup(resource.kind) ? { ...entry, source: target.name } : entry)));
          consoleUrl = targets.length === 1 ? page.consoleUrl : null;
          origins.add('cloud_logging');
        } else if (isAwsHost(target.host) || isAzureHost(target.host)) {
          if (!logs) throw new Error('logs.note.noCloudLogs');
          const page = isAwsHost(target.host) ? await awsLogs(target.credentialId, target.host, scoped) : await azureLogs(target.credentialId, target.host, scoped);
          entries.push(...page.entries.map((entry) => (isGroup(resource.kind) ? { ...entry, source: target.name } : entry)));
          consoleUrl = targets.length === 1 ? page.consoleUrl : null;
          cut ||= page.truncated;
          origins.add(page.origin);
        } else if (logs === 'kubernetes') {
          entries.push(...(await kubernetesLogs(target, scoped, notes)));
          origins.add('kubernetes');
        } else if (logs === 'docker') {
          entries.push(...(await dockerLogs(target, scoped, notes)));
          origins.add(shownHost(target.host));
        } else if (target.kind === 'clickhouse') {
          entries.push(...(await clickhouseLogs(target, scoped)));
          origins.add('clickhouse');
        } else {
          notes.push({ source: target.name, error: 'logs.note.noHost' });
        }
      } catch (error) {
        notes.push({ source: target.name, error: describeError(error) });
      }
    }),
  );
  const sources = [...new Set([...(isGroup(resource.kind) ? targets.map((target) => target.name) : []), ...entries.map((entry) => entry.source)])].sort();
  const memberFilter = isGroup(resource.kind) && targets.some((item) => item.name === query.source);
  const kept = entries.filter((entry) => matchesQuery(entry, memberFilter ? { ...query, source: '' } : query));
  const page = newestFirst(kept, query.limit);
  return { entries: page.entries, truncated: page.truncated || cut, origin: [...origins].join(', '), consoleUrl, notes, sources };
}

/** Whether a resource has any logs wizmoni can read. */
export async function hasLogs(resource: ResourceRecord): Promise<boolean> {
  const targets = await reachableTargets(resource);
  return targets.some((target) => hostAbilities(target.host).logs !== null || target.kind === 'clickhouse' || target.kind === 'postgres');
}
