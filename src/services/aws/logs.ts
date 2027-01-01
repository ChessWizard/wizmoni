import type { CloudWatchEvent, LogSource } from '@/core/aws/logs';
import { cloudWatchConsoleUrl, cloudWatchEntry, containerLogs, wordsPattern } from '@/core/aws/logs';
import { arnName } from '@/core/aws/places';
import { xmlList, xmlNumber, xmlText, xmlTrue } from '@/core/aws/xml';
import type { AwsHost } from '@/core/hosts/target';
import type { LogBudget, LogSlice } from '@/core/logs/backwards';
import { newestBackwards } from '@/core/logs/backwards';
import type { LogEntry, LogQuery } from '@/core/logs/query';
import { matchesQuery, timestampedLines } from '@/core/logs/query';
import { parsePostgresLog } from '@/core/postgres/sql';
import { inPool } from '@/core/async/pool';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsJson, awsQuery } from './client';
import { ec2Instance } from './ec2';
import { ecsService, placeOf, taskDefinition } from './ecs';
import { lambdaFunction } from './lambda';
import { rdsNamed } from './rds';
import { AwsError } from './send';

const EVENTS_PER_PAGE = 10_000;
const PAGES = 30;
const CONTAINERS_READ = 6;
const FILES_READ = 6;
const FILE_LINES = 10_000;
const HOUR_MS = 60 * 60_000;

export interface AwsLogs {
  entries: LogEntry[];
  truncated: boolean;
  consoleUrl: string | null;
  origin: 'cloudwatch' | 'rds' | 'ec2';
}

/** The lines of one log group, newest first in effect, though CloudWatch only gives them from old to new. */
export async function cloudWatchLines(place: AwsPlace, source: LogSource, query: LogQuery): Promise<{ entries: LogEntry[]; complete: boolean }> {
  const there: AwsPlace = { ...place, region: source.region };
  const filterPattern = wordsPattern(query.text);
  const slice = async (from: number, to: number, budget: LogBudget): Promise<LogSlice<LogEntry>> => {
    const events: LogEntry[] = [];
    let nextToken: string | undefined;
    do {
      if (budget.pages <= 0) return { events, complete: false };
      budget.pages -= 1;
      const page = await awsJson<{ events?: CloudWatchEvent[]; nextToken?: string }>(there, 'logs', 'FilterLogEvents', {
        logGroupName: source.group,
        ...(source.streams ? { logStreamNames: source.streams } : source.prefix ? { logStreamNamePrefix: source.prefix } : {}),
        startTime: from,
        endTime: to,
        filterPattern,
        nextToken,
        limit: EVENTS_PER_PAGE,
      });
      for (const event of page.events ?? []) {
        const entry = cloudWatchEntry(event, source);
        if (matchesQuery(entry, { ...query, text: '' })) events.push(entry);
      }
      nextToken = page.nextToken;
    } while (nextToken);
    return { events, complete: true };
  };
  const found = await newestBackwards(slice, query, query.limit + 1, PAGES);
  return { entries: found.events, complete: found.complete };
}

const missing = (error: unknown): boolean => error instanceof AwsError && error.code === 'ResourceNotFoundException';

async function groupsOf(place: AwsPlace, sources: LogSource[], query: LogQuery): Promise<AwsLogs> {
  const parts = await Promise.all(
    sources.map((source) =>
      cloudWatchLines(place, source, query).catch((error: unknown) => {
        if (missing(error)) return { entries: [], complete: true };
        throw error;
      }),
    ),
  );
  return { entries: parts.flatMap((part) => part.entries), truncated: parts.some((part) => !part.complete), consoleUrl: sources.length === 1 ? cloudWatchConsoleUrl(sources[0], wordsPattern(query.text), query.from, query.to) : null, origin: 'cloudwatch' };
}

export async function ecsLogSources(place: AwsPlace, definition: string, container = ''): Promise<LogSource[]> {
  const containers = (await taskDefinition(place, definition)).definition.containerDefinitions ?? [];
  const sources = containers.filter((item) => !container || item.name === container).flatMap((item) => containerLogs(item, place.region) ?? []);
  if (!sources.length) throw new Error(containers.some((item) => item.logConfiguration?.logDriver) ? 'logs.note.ecsDriver' : 'logs.note.ecsNone');
  return sources.slice(0, CONTAINERS_READ);
}

/** The default stream of the CloudWatch agent is the id of the machine; which group it is in, its configuration decides. */
function machineSources(place: AwsPlace, id: string): Promise<LogSource[]> {
  return cachedFor(`aws:loggroups:${place.credentialId}:${place.region}:${id}`, HOUR_MS, async () => {
    const { logGroups = [] } = await awsJson<{ logGroups?: { logGroupName?: string }[] }>(place, 'logs', 'DescribeLogGroups', { limit: 50 });
    const names = logGroups.flatMap((group) => (group.logGroupName && !group.logGroupName.startsWith('/aws/lambda/') ? [group.logGroupName] : []));
    const found: LogSource[] = [];
    await inPool(names, 5, async (group) => {
      const { logStreams = [] } = await awsJson<{ logStreams?: { logStreamName?: string }[] }>(place, 'logs', 'DescribeLogStreams', { logGroupName: group, logStreamNamePrefix: id, limit: 5 }).catch(() => ({ logStreams: [] }));
      if (logStreams.length) found.push({ region: place.region, group, prefix: id });
    });
    return found.sort((a, b) => a.group.localeCompare(b.group)).slice(0, CONTAINERS_READ);
  });
}

async function machineLogs(place: AwsPlace, host: AwsHost, query: LogQuery): Promise<AwsLogs> {
  const instance = await ec2Instance(place, host);
  const id = xmlText(instance, 'instanceId');
  const sources = await machineSources(place, id);
  if (sources.length) return groupsOf(place, sources, query);
  const answer = await awsQuery(place, 'ec2', 'GetConsoleOutput', { InstanceId: id });
  const written = Date.parse(xmlText(answer, 'timestamp')) || query.to;
  const text = Buffer.from(xmlText(answer, 'output').replace(/\s+/g, ''), 'base64').toString('utf8');
  const entries = timestampedLines(text, id).map((entry) => ({ ...entry, at: entry.at || written }));
  if (!entries.length) throw new Error('logs.note.ec2None');
  return { entries, truncated: false, consoleUrl: null, origin: 'ec2' };
}

async function databaseLogs(place: AwsPlace, host: AwsHost, query: LogQuery): Promise<AwsLogs> {
  const { instances } = await rdsNamed(place, host.name);
  const parts = await Promise.all(
    instances.slice(0, CONTAINERS_READ).map(async (instance) => {
      const id = xmlText(instance, 'DBInstanceIdentifier');
      const listed = await awsQuery(place, 'rds', 'DescribeDBLogFiles', { DBInstanceIdentifier: id, FileLastWritten: query.from, MaxRecords: 1000 });
      const files = xmlList(listed, 'DescribeDBLogFiles')
        .map((file) => ({ name: xmlText(file, 'LogFileName'), written: xmlNumber(file, 'LastWritten') ?? 0 }))
        .sort((a, b) => b.written - a.written)
        .slice(0, FILES_READ);
      let cut = false;
      const entries = await Promise.all(
        files.map(async (file) => {
          const portion = await awsQuery(place, 'rds', 'DownloadDBLogFilePortion', { DBInstanceIdentifier: id, LogFileName: file.name, NumberOfLines: Math.min(FILE_LINES, Math.max(1000, query.limit * 5)) }, 30_000);
          if (xmlTrue(portion, 'AdditionalDataPending')) cut = true;
          return parsePostgresLog(xmlText(portion, 'LogFileData')).map((line): LogEntry => ({ at: line.at || file.written, level: line.level, text: line.text, source: id, fields: { severity: line.severity, pid: line.pid ?? undefined, file: file.name } }));
        }),
      );
      return { entries: entries.flat(), cut };
    }),
  );
  return { entries: parts.flatMap((part) => part.entries), truncated: parts.some((part) => part.cut), consoleUrl: null, origin: 'rds' };
}

async function cacheLogs(place: AwsPlace, host: AwsHost, query: LogQuery): Promise<AwsLogs> {
  const sources = await cachedFor(`aws:cachelogs:${place.credentialId}:${place.region}:${host.name}`, HOUR_MS / 6, async () => {
    const answer = await awsQuery(place, 'elasticache', 'DescribeReplicationGroups', { ReplicationGroupId: host.name });
    return xmlList(answer, 'ReplicationGroups')
      .flatMap((group) => xmlList(group, 'LogDeliveryConfigurations'))
      .flatMap((delivery): LogSource[] => {
        const details = delivery && typeof delivery === 'object' ? (delivery as { DestinationDetails?: { CloudWatchLogsDetails?: { LogGroup?: string } } }).DestinationDetails : undefined;
        const group = details?.CloudWatchLogsDetails?.LogGroup;
        return group ? [{ region: place.region, group, prefix: host.name }] : [];
      });
  }).catch(() => [] as LogSource[]);
  if (!sources.length) throw new Error('logs.note.cacheNone');
  return groupsOf(place, sources, query);
}

/** The logs of whatever runs at AWS: CloudWatch, the files of a database, or the console of a machine. */
export async function awsLogs(credentialId: string | null, host: AwsHost, query: LogQuery): Promise<AwsLogs> {
  const place = placeOf(credentialId, host);
  switch (host.type) {
    case 'aws_ecs': {
      const service = await ecsService(place, host);
      return groupsOf(place, await ecsLogSources(place, service.taskDefinition ?? ''), query);
    }
    case 'aws_ecs_task':
      return groupsOf(place, await ecsLogSources(place, host.name), query);
    case 'aws_lambda': {
      const { Configuration: found } = await lambdaFunction(place, host);
      return groupsOf(place, [{ region: place.region, group: found?.LoggingConfig?.LogGroup || `/aws/lambda/${found?.FunctionName ?? host.name.split(':')[0]}` }], query);
    }
    case 'aws_ec2':
      return machineLogs(place, host, query);
    case 'aws_rds':
      return databaseLogs(place, host, query);
    case 'aws_elasticache':
      return cacheLogs(place, host, query);
  }
}

/** The lines of single tasks of ECS, whichever of its containers wrote them. */
export async function ecsTaskLogs(place: AwsPlace, definition: string, task: string, container: string, query: LogQuery): Promise<LogEntry[]> {
  const sources = await ecsLogSources(place, definition, container);
  const own = sources.map((source): LogSource => (source.prefix ? { ...source, streams: [`${source.prefix}${arnName(task)}`] } : source));
  return (await groupsOf(place, own, query)).entries;
}

