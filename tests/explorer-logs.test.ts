import { describe, expect, it } from 'vitest';
import { LOG_TOOL_LINES_MAX, searchLogsSchema, toolLogQuery } from '@/core/claude/logs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverMemoryLimit } from '@/core/clickhouse/derive';
import { EXPLORER_QUERIES, SQL_MEMORY_CEILING, SQL_MEMORY_FLOOR, SQL_MEMORY_UNKNOWN, checkParams, decodeBody, explorerHref, explorerQuery, linkParams, previewOf, queriesFor, settingsContext, sqlMemoryCap } from '@/core/explorer/catalog';
import { consoleLinks, hostAbilities, hostOf, hostReady } from '@/core/hosts/target';
import {
  cloudLoggingFilter,
  demuxDockerLogs,
  levelOfClickHouse,
  levelOfSeverity,
  levelOfText,
  logsHref,
  logsReadable,
  matchesQuery,
  newestFirst,
  originNames,
  parseLogQuery,
  timestampedLines,
} from '@/core/logs/query';
import { isProjectPath } from '@/shared/lib/paths';

const T0 = Date.UTC(2026, 11, 10, 14, 0, 0);
const ids = (context: Parameters<typeof queriesFor>[0]) => queriesFor(context).map((query) => query.id);

describe('where lines came from', () => {
  it('is told by the names the makers use', () => {
    expect(originNames('cloudwatch')).toBe('CloudWatch');
    expect(originNames('docker, clickhouse')).toBe('Docker, ClickHouse');
    expect(originNames('something_new')).toBe('something_new');
  });
});

describe('where a resource runs', () => {
  it('reads the host from the settings of each kind', () => {
    expect(hostOf('worker', { platform: 'cloud_run_worker_pool', cloudRun: { project: 'p', region: 'r', name: 'w' } })).toEqual({ type: 'cloud_run_worker_pool', project: 'p', region: 'r', name: 'w' });
    expect(hostOf('redis', { platform: 'gcp_memorystore', memorystore: { project: 'p', region: 'r', instance: 'cache' } }).type).toBe('memorystore');
    expect(hostOf('clickhouse', { host: 'kubernetes', kubernetes: { namespace: '', workload: 'statefulset', name: 'ch', container: '' } })).toMatchObject({ type: 'kubernetes', namespace: 'default' });
    expect(hostOf('endpoint', {}).type).toBe('none');
  });

  it('offers only what each host can do, and nothing until it is fully set', () => {
    expect(hostAbilities({ type: 'cloud_run_service', project: 'p', region: 'r', name: 'api' })).toMatchObject({ logs: 'cloud_logging', revisions: 'cloud_run', traffic: true, rollout: false });
    expect(hostAbilities({ type: 'kubernetes', namespace: 'gw', workload: 'statefulset', name: 'nats', container: '' })).toMatchObject({ logs: 'kubernetes', rollout: false, certManager: true });
    expect(hostAbilities({ type: 'gce', project: 'p', zone: 'z', instance: 'vm', disks: [] }).snapshots).toBe(false);
    expect(hostReady({ type: 'cloud_run_service', project: 'p', region: '', name: 'api' })).toBe(false);
    expect(hostAbilities({ type: 'cloud_run_service', project: 'p', region: '', name: 'api' }).logs).toBeNull();
    expect(consoleLinks({ type: 'cloud_run_service', project: 'p', region: 'europe-west1', name: 'api' })[0].url).toBe('https://console.cloud.google.com/run/detail/europe-west1/api/revisions?project=p');
  });
});

describe('Server Query Explorer catalogue', () => {
  it('offers each resource the questions its kind and host can answer', () => {
    const nats = settingsContext({ kind: 'nats', config: { serverUrl: 'nats://n:4222', monitorUrl: 'http://n:8222' } });
    expect(ids(nats)).toEqual(expect.arrayContaining(['nats.varz', 'nats.streams', 'nats.consumer', 'nats.messages']));
    expect(ids(nats)).not.toContain('docker.containers');
    const monitorOnly = settingsContext({ kind: 'nats', config: { monitorUrl: 'http://n:8222' } });
    expect(ids(monitorOnly)).not.toContain('nats.messages');
    const onDocker = settingsContext({ kind: 'clickhouse', config: { url: 'http://ch:8123', host: 'docker', docker: { container: 'ch', composeProject: '', composeService: '' } } });
    expect(ids(onDocker)).toEqual(expect.arrayContaining(['ch.sql', 'ch.processes', 'docker.containers']));
    const pool = settingsContext({ kind: 'worker', config: { platform: 'cloud_run_worker_pool', cloudRun: { project: 'p', region: 'r', name: 'w' } } });
    expect(ids(pool)).toEqual(['cloudrun.service', 'cloudrun.revisions', 'cloud.activity']);
    const service = settingsContext({ kind: 'api', config: { platform: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop', name: 'api' } } });
    expect(ids(service)).toEqual(expect.arrayContaining(['cloud.resource', 'aws.events', 'cloud.activity']));
    expect(ids(service)).not.toContain('cloudrun.service');
  });

  it('describes a cluster by its members', () => {
    const cluster = settingsContext({ kind: 'cluster', config: { memberKind: 'nats' } }, [
      { kind: 'nats', config: { serverUrl: 'nats://a:4222' } },
      { kind: 'nats', config: { host: 'docker', docker: { container: 'nats-2', composeProject: '', composeService: '' } } },
    ]);
    expect(cluster).toMatchObject({ kind: 'nats', cluster: true, hasClient: true });
    expect(cluster.hosts.map((host) => host.type)).toEqual(['none', 'docker']);
  });

  it('fills defaults, bounds numbers and refuses unknown options', () => {
    const queries = explorerQuery('ch.queries')!;
    expect(checkParams(queries, {})).toEqual({ ok: true, params: { status: 'slow', minutes: '60', minMs: '1000', limit: '100' } });
    expect(checkParams(queries, { minutes: '999999', limit: '0' })).toMatchObject({ ok: true, params: { minutes: '10080', limit: '1' } });
    expect(checkParams(queries, { status: 'drop table' })).toEqual({ ok: false, error: 'explorer.error.option', param: 'status' });
    expect(checkParams(queries, { minutes: 'soon' })).toEqual({ ok: false, error: 'explorer.error.number', param: 'minutes' });
    expect(checkParams(explorerQuery('nats.consumer')!, { stream: 'ORDERS' })).toEqual({ ok: false, error: 'explorer.error.required', param: 'consumer' });
  });

  it('links a query and a row to the next question', () => {
    expect(explorerHref('demo', 'r1', 'nats.consumers', { stream: 'ORDERS', limit: '' }, 'nats-2')).toBe('/p/demo/resources/r1/explorer?q=nats.consumers&p.stream=ORDERS&member=nats-2');
    const link = explorerQuery('nats.consumers')!.rowLinks![0];
    expect(linkParams(link, { stream: 'ORDERS', name: 'billing' })).toEqual({ stream: 'ORDERS', consumer: 'billing' });
  });

  it('shows a message body as JSON, text or a hex dump, within a size limit', () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    const json = decodeBody(encode('{"id":7,"items":[1,2]}'));
    expect(json.encoding).toBe('json');
    expect(previewOf(json)).toBe('{"id":7,"items":[1,2]}');
    expect(decodeBody(encode('plain text')).encoding).toBe('text');
    const binary = decodeBody(new Uint8Array([0xff, 0xfe, 0x00, 0x41]));
    expect(binary.encoding).toBe('binary');
    expect(binary.text).toBe(`00000000  ${'ff fe 00 41'.padEnd(47)}  ...A`);
    expect(previewOf(binary)).toBe('');
    const large = decodeBody(encode('x'.repeat(300)), 100);
    expect(large).toMatchObject({ encoding: 'text', size: 300, truncated: true });
    expect(large.text).toHaveLength(100);
  });
});

describe('Logs Explorer queries', () => {
  it('reads a query from a link and writes it back', () => {
    const query = parseLogQuery({ window: '15', level: 'warn', q: '  timeout ', limit: '5000' }, T0);
    expect(query).toEqual({ from: T0 - 15 * 60_000, to: T0, level: 'warn', text: 'timeout', limit: 1000, source: '' });
    expect(parseLogQuery({ level: 'loud' }, T0).level).toBe('all');
    expect(logsHref('demo', 'r1', { from: T0 - 60_000, to: T0, level: 'error', text: 'oom' })).toBe(
      '/p/demo/resources/r1/logs?from=2026-12-10T13%3A59%3A00.000Z&to=2026-12-10T14%3A00%3A00.000Z&level=error&q=oom',
    );
    expect(logsHref('demo', 'r1', { window: 60 })).toBe('/p/demo/resources/r1/logs?window=60');
  });

  it('reads levels from Cloud Logging, ClickHouse and the text of common servers', () => {
    expect(levelOfSeverity('WARNING')).toBe('warn');
    expect(levelOfSeverity('EMERGENCY')).toBe('error');
    expect(levelOfSeverity(undefined)).toBe('info');
    expect(levelOfClickHouse('Trace')).toBe('debug');
    expect(levelOfText('[1] 2026/12/10 14:00:00.000000 [WRN] Slow consumer detected')).toBe('warn');
    expect(levelOfText('1:M 10 Dec 2026 14:00:00.000 # WARNING overcommit_memory is set to 0')).toBe('warn');
    expect(levelOfText('2026.12.10 14:00:00.000 [ 1 ] {} <Error> executeQuery: Code: 60')).toBe('error');
    expect(levelOfText('{"level":"error","msg":"dispatch failed"}')).toBe('error');
    expect(levelOfText('ERROR worker stopped')).toBe('error');
    expect(levelOfText('listening on :8080')).toBe('info');
  });

  it('filters by time, level, source and text, newest first', () => {
    const query = { from: T0 - 60_000, to: T0, level: 'warn' as const, text: 'Timeout', limit: 1, source: 'nats-2' };
    const entry = { at: T0 - 1_000, level: 'error' as const, text: 'read timeout', source: 'nats-2' };
    expect(matchesQuery(entry, query)).toBe(true);
    expect(matchesQuery({ ...entry, level: 'info' }, query)).toBe(false);
    expect(matchesQuery({ ...entry, source: 'nats-1' }, query)).toBe(false);
    expect(matchesQuery({ ...entry, at: T0 + 1 }, query)).toBe(false);
    const page = newestFirst([{ ...entry, at: 1 }, { ...entry, at: 3 }, { ...entry, at: 2 }], 2);
    expect(page.entries.map((item) => item.at)).toEqual([3, 2]);
    expect(page.truncated).toBe(true);
  });

  it('writes a Cloud Logging filter for the host, and none where Cloud Logging does not apply', () => {
    const filter = cloudLoggingFilter({ type: 'cloud_run_service', project: 'p', region: 'europe-west1', name: 'api' }, { from: T0 - 60_000, to: T0, level: 'error', text: 'say "hi"', limit: 100, source: '' });
    expect(filter?.split('\n')).toEqual([
      'resource.type="cloud_run_revision"',
      'resource.labels.service_name="api"',
      'resource.labels.location="europe-west1"',
      'timestamp>="2026-12-10T13:59:00.000Z"',
      'timestamp<="2026-12-10T14:00:00.000Z"',
      'severity>=ERROR',
      '"say \\"hi\\""',
    ]);
    expect(cloudLoggingFilter({ type: 'docker', container: 'x', composeProject: '', composeService: '' }, parseLogQuery({}, T0))).toBeNull();
  });

  it('splits Docker’s multiplexed stream and reads timestamped lines', () => {
    const frame = (stream: number, text: string) => {
      const body = new TextEncoder().encode(text);
      return [stream, 0, 0, 0, 0, 0, 0, body.length, ...body];
    };
    expect(demuxDockerLogs(new Uint8Array([...frame(1, 'out\n'), ...frame(2, 'err\n')]))).toEqual([
      { stream: 'stdout', text: 'out\n' },
      { stream: 'stderr', text: 'err\n' },
    ]);
    expect(demuxDockerLogs(new TextEncoder().encode('plain tty output'))).toEqual([{ stream: 'stdout', text: 'plain tty output' }]);
    const lines = timestampedLines('2026-12-10T14:00:00.123456789Z [ERR] boom\n\nno stamp here', 'nats-1');
    expect(lines).toEqual([
      { at: Date.parse('2026-12-10T14:00:00.123Z'), level: 'error', text: '[ERR] boom', source: 'nats-1' },
      { at: 0, level: 'info', text: 'no stamp here', source: 'nats-1' },
    ]);
  });

  it('knows which resources have logs from their settings', () => {
    expect(logsReadable({ kind: 'clickhouse', config: {} })).toBe(true);
    expect(logsReadable({ kind: 'nats', config: { host: 'docker', docker: { container: 'nats-1', composeProject: '', composeService: '' } } })).toBe(true);
    expect(logsReadable({ kind: 'nats', config: {} })).toBe(false);
  });
});

describe('the assistant’s log tool and links', () => {
  it('turns a tool call into a bounded Logs Explorer query', () => {
    const now = T0;
    expect(toolLogQuery(searchLogsSchema.parse({ resource: 'gw-worker' }), now)).toEqual({ from: now - 3_600_000, to: now, level: 'all', text: '', source: '', limit: 100 });
    expect(toolLogQuery(searchLogsSchema.parse({ resource: 'x', to: '2026-12-10T13:30:00Z', minutes: 15, level: 'error' }), now)).toMatchObject({ from: Date.parse('2026-12-10T13:15:00Z'), to: Date.parse('2026-12-10T13:30:00Z'), level: 'error' });
    expect(toolLogQuery(searchLogsSchema.parse({ resource: 'x', to: '2027-01-01T00:00:00Z' }), now).to).toBe(now);
    expect(toolLogQuery(searchLogsSchema.parse({ resource: 'x', from: 'yesterday' }), now).from).toBe(now - 3_600_000);
    expect(searchLogsSchema.safeParse({ resource: 'x', limit: LOG_TOOL_LINES_MAX + 1 }).success).toBe(false);
    expect(searchLogsSchema.safeParse({ resource: '' }).success).toBe(false);
  });

  it('turns only plain project paths into in-app buttons', () => {
    expect(isProjectPath('/p/demo/resources/r1/logs?from=2026-12-10T14:05:00Z&level=error')).toBe(true);
    expect(isProjectPath('/p/demo/resources/r1/explorer?q=nats.consumer&p.stream=ORDERS&p.consumer=billing')).toBe(true);
    expect(isProjectPath('/p/demo/../../api/admin')).toBe(false);
    expect(isProjectPath('/p/demo/x?q=<script>')).toBe(false);
    expect(isProjectPath('//evil.example/p/demo')).toBe(false);
    expect(isProjectPath('https://evil.example')).toBe(false);
  });
});

describe('the explorer catalogue in both languages', () => {
  const catalogue = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/messages', `${locale}.json`), 'utf8')) as Record<string, string>;

  it('labels every question and every parameter', () => {
    for (const locale of ['en', 'tr']) {
      const messages = catalogue(locale);
      const missing = EXPLORER_QUERIES.flatMap((query) => [`explorer.q.${query.id}.title`, ...query.params.map((param) => `explorer.param.${param.name}`)]).filter((key) => !(key in messages));
      expect({ locale, missing }).toEqual({ locale, missing: [] });
    }
  });
});

describe('the memory a SQL query may use on ClickHouse', () => {
  const GIB = 1024 ** 3;

  it('reads the server limit from its setting, or from its share of the RAM', () => {
    expect(serverMemoryLimit(2.5 * GIB, 0.9, 3.83 * GIB)).toBe(2.5 * GIB);
    expect(serverMemoryLimit(0, 0.9, 4 * GIB)).toBeCloseTo(3.6 * GIB);
    expect(serverMemoryLimit(null, null, 4 * GIB)).toBeNull();
  });

  it('caps a query at a quarter of the server limit, within a floor and a ceiling', () => {
    expect(sqlMemoryCap(2.5 * GIB)).toBe(Math.round(0.625 * GIB));
    expect(sqlMemoryCap(100 * 1024 * 1024)).toBe(SQL_MEMORY_FLOOR);
    expect(sqlMemoryCap(64 * GIB)).toBe(SQL_MEMORY_CEILING);
    expect(sqlMemoryCap(null)).toBe(SQL_MEMORY_UNKNOWN);
  });
});
