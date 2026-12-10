import { describe, expect, it } from 'vitest';
import {
  chIdentifier,
  chString,
  cleanDefinition,
  definitionRestoreCommand,
  holdsData,
  nativeBackupStatement,
  nativeRestoreStatement,
  parseSyncHeader,
  rdbProblem,
  safeFileName,
  schemaOrder,
  shellQuote,
  tableRestoreCommand,
} from '@/core/backups/formats';
import { BACKUP_STRATEGIES, STRATEGY_NEEDS_TARGET, STRATEGY_OPTIONS, STRATEGY_STORAGE, backupSubject, strategiesFor } from '@/core/backups/types';
import { MASKED, maskEnv } from '@/core/hosts/mask';

const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

describe('backup strategies per resource', () => {
  it('fits each kind with what it keeps, then what its host can copy', () => {
    expect(strategiesFor(backupSubject('nats', { serverUrl: 'nats://n:4222' }))).toEqual(['nats-stream-backup']);
    expect(strategiesFor(backupSubject('cluster', { memberKind: 'nats' }))).toEqual(['nats-stream-backup']);
    expect(strategiesFor(backupSubject('cluster', { memberKind: 'redis' }))).toEqual([]);
    expect(strategiesFor(backupSubject('redis', { address: 'r:6379' }))).toEqual(['redis-rdb']);
    expect(strategiesFor(backupSubject('redis', { platform: 'gcp_memorystore', memorystore: { project: 'p', region: 'europe-west1', instance: 'cache' } }))).toEqual(['memorystore-export']);
    expect(strategiesFor(backupSubject('clickhouse', { url: 'http://ch:8123' }))).toEqual(['clickhouse-export', 'clickhouse-native']);
    expect(strategiesFor(backupSubject('endpoint', { url: 'https://x' }))).toEqual([]);
  });

  it('adds the workload definition on Cloud Run, Kubernetes and Docker, and disk snapshots on a VM', () => {
    expect(strategiesFor(backupSubject('worker', { platform: 'cloud_run_service', cloudRun: { project: 'p', region: 'r', name: 'w' } }))).toEqual(['platform-config']);
    expect(strategiesFor(backupSubject('api', { platform: 'kubernetes', kubernetes: { namespace: 'gw', workload: 'deployment', name: 'api', container: '' } }))).toEqual(['platform-config']);
    expect(strategiesFor(backupSubject('nats', { host: 'docker', docker: { container: 'nats-1', composeProject: '', composeService: '' } }))).toEqual(['nats-stream-backup', 'platform-config']);
    const onVm = backupSubject('redis', { address: 'r:6379', host: 'gce', gce: { project: 'p', zone: 'europe-west1-b', instance: 'redis-vm', disks: ['redis-data'] } });
    expect(onVm.gce).toEqual({ project: 'p', zone: 'europe-west1-b', disks: ['redis-data'] });
    expect(strategiesFor(onVm)).toEqual(['redis-rdb', 'gce-disk-snapshot']);
  });

  it('keeps older settings that named their disks without a VM host', () => {
    const subject = backupSubject('nats', { serverUrl: 'nats://n:4222', gce: { project: 'p', zone: 'z', disks: ['js'] } });
    expect(subject.host).toBe('none');
    expect(strategiesFor(subject)).toContain('gce-disk-snapshot');
  });

  it('says where each strategy stores its copy, and only provider-kept ones need no target', () => {
    for (const strategy of BACKUP_STRATEGIES) expect(STRATEGY_NEEDS_TARGET[strategy]).toBe(STRATEGY_STORAGE[strategy] !== 'provider');
    expect(STRATEGY_STORAGE['memorystore-export']).toBe('bucket');
    expect(STRATEGY_STORAGE['clickhouse-native']).toBe('provider');
    expect(STRATEGY_STORAGE['redis-rdb']).toBe('targets');
  });

  it('bounds the options: ClickHouse disk names and paths cannot climb out of the backup disk', () => {
    expect(STRATEGY_OPTIONS['clickhouse-native'].parse({})).toMatchObject({ database: '', tables: [], disk: 'backups', path: 'wizmoni' });
    expect(STRATEGY_OPTIONS['clickhouse-native'].safeParse({ path: '../etc' }).success).toBe(false);
    expect(STRATEGY_OPTIONS['clickhouse-native'].safeParse({ disk: 'a b' }).success).toBe(false);
    expect(STRATEGY_OPTIONS['clickhouse-export'].parse({ database: 'events' })).toMatchObject({ database: 'events', tables: [], copyTargetIds: [] });
    expect(STRATEGY_OPTIONS['redis-rdb'].parse({})).toEqual({ copyTargetIds: [] });
  });
});

describe('ClickHouse statements and commands', () => {
  it('quotes identifiers, strings and shell words so names cannot break out', () => {
    expect(chIdentifier('events')).toBe('`events`');
    expect(chIdentifier('we`ird')).toBe('`we\\`ird`');
    expect(chString("it's")).toBe("'it\\'s'");
    expect(shellQuote('dump/events.native.gz')).toBe('dump/events.native.gz');
    expect(shellQuote("a b'c")).toBe("'a b'\\''c'");
    expect(safeFileName('db/../table name')).toBe('db_.._table_name');
    expect(safeFileName('..hidden')).toBe('_hidden');
  });

  it('builds BACKUP and RESTORE for a database or a list of tables', () => {
    expect(nativeBackupStatement('events', [], 'backups', 'wizmoni/x')).toBe("BACKUP DATABASE `events` TO Disk('backups', 'wizmoni/x') ASYNC");
    expect(nativeBackupStatement('events', ['a', 'b'], 'backups', 'p')).toBe("BACKUP TABLE `events`.`a`, TABLE `events`.`b` TO Disk('backups', 'p') ASYNC");
    expect(nativeRestoreStatement('events', [], 'backups', 'p')).toBe("RESTORE DATABASE `events` FROM Disk('backups', 'p')");
  });

  it('restores a table file with clickhouse-client', () => {
    expect(tableRestoreCommand('events', 'logs', 'events.logs.native.gz')).toBe("gunzip -c events.logs.native.gz | clickhouse-client --query 'INSERT INTO events.logs FORMAT Native'");
    expect(tableRestoreCommand('my-db', 'logs', 'f.gz')).toContain('INSERT INTO "my-db".logs FORMAT Native');
  });

  it('exports the data of storing engines only, and writes the schema in an order that restores', () => {
    expect(holdsData('ReplicatedMergeTree')).toBe(true);
    expect(holdsData('Memory')).toBe(true);
    expect(holdsData('MaterializedView')).toBe(false);
    expect(holdsData('Distributed')).toBe(false);
    const order = schemaOrder([
      { name: 'mv', engine: 'MaterializedView' },
      { name: 'v', engine: 'View' },
      { name: 'b', engine: 'MergeTree' },
      { name: 'd', engine: 'Dictionary' },
      { name: 'a', engine: 'Log' },
    ]).map((table) => table.name);
    expect(order).toEqual(['a', 'b', 'd', 'v', 'mv']);
  });
});

describe('Redis snapshot transfer', () => {
  it('reads the replication header: a sized payload, an EOF-marked one, or a refusal', () => {
    expect(parseSyncHeader('$1024')).toEqual({ kind: 'sized', bytes: 1024 });
    expect(parseSyncHeader(`$EOF:${'a'.repeat(40)}`)).toEqual({ kind: 'eof', mark: 'a'.repeat(40) });
    expect(parseSyncHeader('-NOAUTH Authentication required.')).toEqual({ kind: 'error', message: 'NOAUTH Authentication required.' });
    expect(parseSyncHeader('+FULLRESYNC abc 0')).toBeNull();
  });

  it('accepts a file with an RDB header and an end marker before the checksum', () => {
    const tail = new Uint8Array([1, 2, 0xff, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(rdbProblem(bytes('REDIS0011abc'), tail, 4096)).toBeNull();
    expect(rdbProblem(bytes('VALKEY080abc'), tail, 4096)).toBeNull();
    expect(rdbProblem(bytes('NOTREDIS!xx'), tail, 4096)).toMatch(/header/);
    expect(rdbProblem(bytes('REDIS0011abc'), new Uint8Array(11), 4096)).toMatch(/end-of-file/);
    expect(rdbProblem(bytes('REDIS0011'), tail, 10)).toMatch(/too short/);
  });
});

describe('workload definitions', () => {
  it('drops what the platform writes itself, so the file applies again', () => {
    const kube = cleanDefinition('kubernetes', {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'api', namespace: 'gw', uid: 'u', resourceVersion: '9', managedFields: [], annotations: { 'deployment.kubernetes.io/revision': '4', team: 'core' } },
      spec: { replicas: 2 },
      status: { readyReplicas: 2 },
    });
    expect(kube).toEqual({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'api', namespace: 'gw', annotations: { team: 'core' } }, spec: { replicas: 2 } });
    const run = cleanDefinition('cloud_run_service', { name: 'projects/p/locations/r/services/api', template: { containers: [] }, uid: 'x', etag: 'e', latestReadyRevision: 'api-1', urls: ['https://a'] });
    expect(run).toEqual({ name: 'projects/p/locations/r/services/api', template: { containers: [] } });
    const docker = { Id: 'abc', Config: { Image: 'nats:2.11' } };
    expect(cleanDefinition('docker', docker)).toBe(docker);
  });

  it('says how to bring each definition back, and warns when values were masked', () => {
    expect(definitionRestoreCommand({ type: 'kubernetes' }, 'api.json', false)).toBe('kubectl apply -f api.json');
    expect(definitionRestoreCommand({ type: 'docker', composeProject: 'gw', composeService: 'nats' }, 'nats.json', false)).toContain('docker compose -p gw up -d nats');
    const run = definitionRestoreCommand({ type: 'cloud_run_worker_pool', project: 'p', region: 'europe-west1', name: 'worker' }, 'worker.json', true);
    expect(run.split('\n')[0]).toContain(MASKED);
    expect(run).toContain('https://run.googleapis.com/v2/projects/p/locations/europe-west1/workerPools/worker?allowMissing=true');
  });

  it('masks environment values and keeps references to secrets', () => {
    const masked = maskEnv({
      Config: { Env: ['TOKEN=abc', 'EMPTY='] },
      containers: [{ env: [{ name: 'URL', value: 'nats://user:pw@n:4222' }, { name: 'KEY', valueFrom: { secretKeyRef: { name: 's', key: 'k' } } }] }],
    });
    expect(masked.Config.Env).toEqual([`TOKEN=${MASKED}`, `EMPTY=${MASKED}`]);
    expect(masked.containers[0].env[0]).toEqual({ name: 'URL', value: MASKED });
    expect(masked.containers[0].env[1]).toEqual({ name: 'KEY', valueFrom: { secretKeyRef: { name: 's', key: 'k' } } });
  });
});
