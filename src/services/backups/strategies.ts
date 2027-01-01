import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DefinitionHost, DefinitionPlace } from '@/core/backups/formats';
import {
  chIdentifier,
  cleanDefinition,
  definitionRestoreCommand,
  holdsData,
  inFolder,
  isCloudWorkload,
  nativeBackupStatement,
  nativeRestoreStatement,
  proxyRestoreCommand,
  rdbProblem,
  safeFileName,
  schemaOrder,
  shellQuote,
  tableRestoreCommand,
  WORKLOAD_FILES,
  zitadelImportCommand,
} from '@/core/backups/formats';
import type { BackupStrategy } from '@/core/backups/types';
import {
  backupSubject,
  clickhouseExportOptionsSchema,
  clickhouseNativeOptionsSchema,
  diskSnapshotOptionsSchema,
  gceName,
  gcsTargetSchema,
  partStrategies,
  postgresDumpOptionsSchema,
  stackSetOptionsSchema,
  streamBackupOptionsSchema,
  zitadelExportOptionsSchema,
} from '@/core/backups/types';
import { describeError } from '@/core/format/errors';
import { maskEnv } from '@/core/hosts/mask';
import { hostOf } from '@/core/hosts/target';
import { pairs, parseInfo } from '@/core/redis/info';
import type { ClickHouseConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, StackConfig, ZitadelConfig } from '@/core/resources/kinds';
import { clickhouseSecretSchema, postgresSecretSchema, redisSecretSchema, zitadelSecretSchema } from '@/core/resources/kinds';
import { restoreCommand as pgRestoreCommand } from '@/core/postgres/sql';
import { pgQuery, postgresAccess } from '@/services/postgres/client';
import { dumpDatabase, dumpGlobals, pgDumpTool } from '@/services/postgres/dump';
import type { ClickHouseAccess } from '@/services/clickhouse/client';
import { chExportToFile, chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { describeCloud } from '@/services/cloud/describe';
import { snapshotScope, takeSnapshots } from '@/services/cloud/snapshots';
import { natsDerivedOf } from '@/services/collectors/collect';
import { containersOf, dockerGet } from '@/services/docker/engine';
import { createDiskSnapshot, diskSizeGb } from '@/services/gcp/compute';
import { exportMemorystore, memorystoreInstance } from '@/services/gcp/memorystore';
import { cloudRunResource } from '@/services/gcp/run';
import { listObjects } from '@/services/gcp/storage';
import { reachable } from '@/services/hosts/access';
import { kubeJson, workloadPath } from '@/services/kubernetes/api';
import { backupStream } from '@/services/nats/backup';
import { copyProxyConfig } from '@/services/proxies/config';
import { redisCommands, redisRdbDump } from '@/services/redis/client';
import type { ResourceRecord } from '@/services/resources/repo';
import { clusterMembers, natsSecretOf, rawSecretOf, stackMembers } from '@/services/resources/repo';
import { stateOf } from '@/services/live/views';
import { zitadelApi, zitadelExport } from '@/services/zitadel/client';
import { instanceSettings } from '@/services/zitadel/settings';
import type { Destination, TargetRecord } from './destinations';

/**
 * What each backup strategy does. Strategies that write files put them in a staging folder
 * and the runner packages and delivers them; strategies whose provider keeps the backup
 * (snapshots, a Memorystore export, a ClickHouse backup disk) start it, wait for it and say
 * where it is. Every strategy can also describe, without writing anything, what a run would
 * cover: the dry run.
 */

export interface BackupItem {
  name: string;
  bytes: number;
  location: string;
  command?: string;
  restoreCommand?: string;
}

export interface StrategyInput {
  resource: ResourceRecord;
  options: unknown;
  /** Every target the set goes to encrypts it, so a platform definition may keep its environment values. */
  keepEnv: boolean;
}

export interface FileRun extends StrategyInput {
  raw: string;
  log: string[];
}

export interface InPlaceRun extends StrategyInput {
  policyId: string;
  projectSlug: string;
  stamp: string;
  target: TargetRecord | null;
  log: string[];
}

export interface InPlaceResult {
  items: BackupItem[];
  location: string;
  destinations: (Destination & { manifest: null })[];
}

/** One line of a dry run: a catalogue key, its tone, its values, and a size the screen formats. */
export interface PlanNote {
  key: string;
  about?: string;
  tone: 'info' | 'warn';
  params?: Record<string, string | number>;
  size?: number;
}

/** What a run would copy, with the size and row count the source reports, or null where it reports none. */
export interface PlanItem {
  name: string;
  bytes: number | null;
  rows: number | null;
}

export interface BackupPlan {
  items: PlanItem[];
  notes: PlanNote[];
}

const GIB = 1024 ** 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The NATS servers a stream backup can go through: the resource itself, or every member of a NATS cluster with a client address. */
async function natsSources(resource: ResourceRecord): Promise<ResourceRecord[]> {
  const candidates = resource.kind === 'cluster' ? await clusterMembers(resource.id) : [resource];
  return candidates.filter((item) => item.kind === 'nats' && Boolean((item.config as NatsConfig).serverUrl));
}

/** The streams to back up, with the size and message count of the last collection. */
async function natsStreams(resource: ResourceRecord, sources: ResourceRecord[], chosen: string[]): Promise<PlanItem[]> {
  const known = new Map<string, { bytes: number; messages: number }>();
  for (const id of [resource.id, ...sources.map((source) => source.id)]) {
    for (const stream of (await natsDerivedOf(id))?.streams ?? []) {
      const seen = known.get(stream.name);
      if (!seen || stream.bytes > seen.bytes) known.set(stream.name, { bytes: stream.bytes, messages: stream.messages });
    }
    if (known.size && id === resource.id) break;
  }
  const names = chosen.length ? chosen : [...known.keys()].sort((a, b) => a.localeCompare(b));
  return names.map((name) => ({ name, bytes: known.get(name)?.bytes ?? null, rows: known.get(name)?.messages ?? null }));
}

/**
 * Back every stream up through a NATS server. In a cluster any member can serve it, since the
 * stream leader makes the snapshot whichever server the client is connected to; when one
 * member fails, the stream is tried again through the next.
 */
async function natsFiles({ resource, options, raw, log }: FileRun): Promise<BackupItem[]> {
  const parsed = streamBackupOptionsSchema.parse(options ?? {});
  const sources = await natsSources(resource);
  if (!sources.length) throw new Error('Stream backups need a NATS server with a client address (nats://…).');
  const streams = await natsStreams(resource, sources, parsed.streams);
  if (!streams.length) throw new Error('No streams to back up: none were selected and none have been collected yet.');
  const items: BackupItem[] = [];
  for (const { name } of streams) {
    let failure: unknown = null;
    for (const source of sources) {
      const config = source.config as NatsConfig;
      try {
        const result = await backupStream(config, await natsSecretOf(source.id), name, join(raw, name), parsed.consumers);
        log.push(`$ ${result.command}`);
        items.push({ name, bytes: result.bytes, location: name, command: result.command, restoreCommand: `NATS_URL=${config.serverUrl} nats stream restore ./${name}` });
        failure = null;
        break;
      } catch (error) {
        failure = error;
        await rm(join(raw, name), { recursive: true, force: true });
        if (sources.length > 1) log.push(`${name} through ${source.name} failed: ${describeError(error)}`);
      }
    }
    if (failure) throw failure;
  }
  return items;
}

async function redisAccess(resource: ResourceRecord): Promise<{ config: RedisConfig; secret: ReturnType<typeof redisSecretSchema.parse> }> {
  return { config: resource.config as RedisConfig, secret: redisSecretSchema.parse(await rawSecretOf(resource.id)) };
}

async function rdbFileProblem(file: string, size: number): Promise<string | null> {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(9);
    const tail = Buffer.alloc(9);
    await handle.read(head, 0, 9, 0);
    await handle.read(tail, 0, 9, Math.max(0, size - 9));
    return rdbProblem(head, tail, size);
  } finally {
    await handle.close();
  }
}

function redisRestore(address: string): string {
  return [
    `redis-cli -u ${shellQuote(address)} CONFIG GET dir`,
    `redis-cli -u ${shellQuote(address)} CONFIG GET dbfilename`,
    '# Stop Redis, copy dump.rdb into that folder under that name, keep appendonly off until it has loaded, then start Redis.',
  ].join('\n');
}

async function redisFiles({ resource, raw, log }: FileRun): Promise<BackupItem[]> {
  const { config, secret } = await redisAccess(resource);
  if (!config.address) throw new Error('A Redis snapshot needs the server address.');
  const file = join(raw, 'dump.rdb');
  log.push(`SYNC ${config.address} → dump.rdb`);
  const { bytes } = await redisRdbDump(config, secret, file);
  const problem = await rdbFileProblem(file, bytes);
  if (problem) throw new Error(`The snapshot Redis sent is not complete: ${problem}.`);
  log.push(`dump.rdb: ${bytes} bytes, header and end marker checked`);
  return [{ name: 'dump.rdb', bytes, location: 'dump.rdb', restoreCommand: redisRestore(config.address) }];
}

interface ChTable {
  name: string;
  engine: string;
  total_rows: number | null;
  total_bytes: number | null;
  create_table_query: string;
}

async function chAccessOf(resource: ResourceRecord): Promise<ClickHouseAccess> {
  return clickhouseAccess(resource.config as ClickHouseConfig, clickhouseSecretSchema.parse(await rawSecretOf(resource.id)));
}

async function chTables(access: ClickHouseAccess, database: string, chosen: string[]): Promise<ChTable[]> {
  const { rows } = await chQuery<ChTable>(
    access,
    "SELECT name, engine, total_rows, total_bytes, create_table_query FROM system.tables WHERE database = {db:String} AND NOT is_temporary AND NOT startsWith(name, '.inner') ORDER BY name",
    { settings: { param_db: database } },
  );
  if (!chosen.length) return rows;
  const missing = chosen.filter((name) => !rows.some((row) => row.name === name));
  if (missing.length) throw new Error(`${database} has no table named ${missing.join(', ')}.`);
  return rows.filter((row) => chosen.includes(row.name));
}

/**
 * A portable copy of a database: schema.sql recreates every table, dictionary and view in an
 * order that works, and each table that keeps rows is written in ClickHouse's Native format,
 * gzip-compressed, one file per table.
 */
async function clickhouseFiles({ resource, options, raw, log }: FileRun): Promise<BackupItem[]> {
  const parsed = clickhouseExportOptionsSchema.parse(options ?? {});
  const access = await chAccessOf(resource);
  const database = parsed.database || access.database;
  const tables = schemaOrder(await chTables(access, database, parsed.tables));
  if (!tables.length) throw new Error(`The database ${database} has no tables to back up.`);
  const schema = `${[`CREATE DATABASE IF NOT EXISTS ${chIdentifier(database)};`, ...tables.map((table) => `${table.create_table_query.trim().replace(/;\s*$/, '')};`)].join('\n\n')}\n`;
  await writeFile(join(raw, 'schema.sql'), schema, { mode: 0o600 });
  const items: BackupItem[] = [{ name: 'schema.sql', bytes: Buffer.byteLength(schema), location: 'schema.sql', restoreCommand: 'clickhouse-client --multiquery < schema.sql' }];
  for (const table of tables.filter((item) => holdsData(item.engine))) {
    const file = `${safeFileName(`${database}.${table.name}`)}.native.gz`;
    const select = `SELECT * FROM ${chIdentifier(database)}.${chIdentifier(table.name)} FORMAT Native`;
    log.push(`${select} → ${file}`);
    const { bytes } = await chExportToFile(access, select, join(raw, file));
    items.push({ name: `${database}.${table.name}`, bytes, location: file, restoreCommand: tableRestoreCommand(database, table.name, file) });
  }
  return items;
}

async function pgSource(resource: ResourceRecord) {
  const config = resource.config as PostgresConfig;
  const secret = postgresSecretSchema.parse(await rawSecretOf(resource.id));
  return { config, secret, access: postgresAccess(config, secret) };
}

interface PgDatabase {
  name: string;
  bytes: number | null;
  allowed: boolean;
}

async function pgDatabases(resource: ResourceRecord, options: unknown): Promise<{ chosen: PgDatabase[]; serverMajor: number; parsed: ReturnType<typeof postgresDumpOptionsSchema.parse> }> {
  const parsed = postgresDumpOptionsSchema.parse(options ?? {});
  const { config, access } = await pgSource(resource);
  const { rows } = await pgQuery<{ name: string; bytes: number | null; allowed: boolean; num: string }>(
    access,
    `SELECT datname AS name, has_database_privilege(datname, 'CONNECT') AS allowed,
            CASE WHEN has_database_privilege(datname, 'CONNECT') THEN pg_database_size(datname)::float8 END AS bytes,
            current_setting('server_version_num') AS num
       FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname`,
  );
  const serverMajor = Math.floor(Number(rows[0]?.num ?? 0) / 10_000);
  const wanted = parsed.allDatabases ? rows.map((row) => row.name) : parsed.databases.length ? parsed.databases : [config.database];
  const missing = wanted.filter((name) => !rows.some((row) => row.name === name));
  if (missing.length) throw new Error(`The server has no database named ${missing.join(', ')}.`);
  return { chosen: rows.filter((row) => wanted.includes(row.name)).map((row) => ({ name: row.name, bytes: row.bytes === null ? null : Number(row.bytes), allowed: row.allowed })), serverMajor, parsed };
}

async function postgresFiles({ resource, options, raw, log }: FileRun): Promise<BackupItem[]> {
  const { chosen, serverMajor, parsed } = await pgDatabases(resource, options);
  const tool = await pgDumpTool();
  if (!tool.path) throw new Error('pg_dump is not installed on the wizmoni server. Install the PostgreSQL client or set PG_DUMP_BIN.');
  if (tool.major !== null && tool.major < serverMajor) throw new Error(`pg_dump ${tool.major} cannot dump a PostgreSQL ${serverMajor} server; install a client of version ${serverMajor} or newer.`);
  const { config, secret } = await pgSource(resource);
  const items: BackupItem[] = [];
  if (parsed.globals) {
    const file = 'globals.sql';
    const result = await dumpGlobals(config, secret, join(raw, file));
    log.push(result.command);
    items.push({ name: 'globals (roles, tablespaces)', bytes: result.bytes, location: file, command: result.command, restoreCommand: `psql -h ${shellQuote(config.address)} -p ${config.port} -U ${shellQuote(config.username)} -d postgres -f ${file}` });
  }
  for (const database of chosen) {
    if (!database.allowed) throw new Error(`${config.username} may not connect to ${database.name}.`);
    const file = `${safeFileName(database.name)}.dump`;
    const result = await dumpDatabase(config, secret, database.name, join(raw, file));
    log.push(`${result.command} (${result.bytes} bytes)`);
    items.push({ name: database.name, bytes: result.bytes, location: file, command: result.command, restoreCommand: pgRestoreCommand(database.name, file, config.address, config.port, config.username) });
  }
  return items;
}

/** ClickHouse's own BACKUP to a disk the server allows for backups, started asynchronously and followed in system.backups. */
async function clickhouseNative({ resource, options, stamp, log }: InPlaceRun): Promise<InPlaceResult> {
  const parsed = clickhouseNativeOptionsSchema.parse(options ?? {});
  const access = await chAccessOf(resource);
  const database = parsed.database || access.database;
  const path = [parsed.path.replace(/^\/+|\/+$/g, ''), safeFileName(resource.name), stamp].filter(Boolean).join('/');
  const statement = nativeBackupStatement(database, parsed.tables, parsed.disk, path);
  log.push(statement);
  const started = await chQuery<{ id: string; status: string }>(access, statement, { formatParam: true });
  const id = started.rows[0]?.id;
  if (!id) throw new Error('ClickHouse started the backup without saying which one it is.');
  const deadline = Date.now() + 12 * 60 * 60_000;
  for (;;) {
    const { rows } = await chQuery<{ status: string; error: string; num_files: number; total_size: number }>(
      access,
      'SELECT status, error, num_files, total_size FROM system.backups WHERE id = {id:String}',
      { settings: { param_id: id } },
    );
    const row = rows[0];
    if (row?.status === 'BACKUP_CREATED') {
      const location = `Disk('${parsed.disk}', '${path}')`;
      log.push(`${row.num_files} files, ${row.total_size} bytes`);
      return {
        items: [{ name: parsed.tables.length ? parsed.tables.join(', ') : database, bytes: row.total_size, location, restoreCommand: nativeRestoreStatement(database, parsed.tables, parsed.disk, path) }],
        location,
        destinations: [],
      };
    }
    if (row && /_(FAILED|CANCELLED)$/.test(row.status)) throw new Error(row.error.split(', Stack trace')[0] || `ClickHouse ended the backup with ${row.status}.`);
    if (Date.now() > deadline) throw new Error(`The backup ${id} did not finish in 12 hours; ClickHouse may still be writing it.`);
    await sleep(5_000);
  }
}

interface Definition {
  host: DefinitionHost;
  place: DefinitionPlace;
  file: string;
  value: Record<string, unknown>;
}

/** The definition of the workload a resource runs as, read from its platform. */
async function definitionOf(resource: ResourceRecord): Promise<Definition> {
  const target = await reachable(resource);
  const host = target.host;
  if (host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool') {
    const run = { project: host.project, region: host.region, name: host.name };
    const value = await cloudRunResource(resource.credentialId, run, host.type === 'cloud_run_service' ? 'service' : 'workerPool');
    return { host: host.type, place: { type: host.type, ...run }, file: host.type === 'cloud_run_service' ? 'service.json' : 'worker-pool.json', value };
  }
  if (host.type === 'kubernetes' && target.kube) {
    const value = await kubeJson<Record<string, unknown>>(target.kube, target.platformSecret, workloadPath(target.kube));
    return { host: 'kubernetes', place: { type: 'kubernetes' }, file: `${host.workload}.json`, value };
  }
  if (host.type === 'docker' && target.docker) {
    const containers = await containersOf(target.docker, target.platformSecret);
    const container = containers.find((item) => item.State === 'running') ?? containers[0];
    if (!container) throw new Error('No container of this resource was found on the Docker host.');
    const value = await dockerGet<Record<string, unknown>>(target.docker, target.platformSecret, `/containers/${encodeURIComponent(container.Id)}/json`);
    return { host: 'docker', place: { type: 'docker', composeProject: host.composeProject, composeService: host.composeService }, file: 'container.json', value };
  }
  if (isCloudWorkload(host)) return { host: host.type, place: host, file: WORKLOAD_FILES[host.type], value: (await describeCloud(resource.credentialId, host)) as Record<string, unknown> };
  throw new Error('This resource does not say where it runs, so there is no definition to save.');
}

/** The definition as it will be stored: cleaned, and with environment values masked unless every target encrypts. */
function storedDefinition(definition: Definition, keepEnv: boolean): { body: string; masked: boolean } {
  const clean = cleanDefinition(definition.host, definition.value);
  const hidden = maskEnv(clean);
  const masked = !keepEnv && JSON.stringify(hidden) !== JSON.stringify(clean);
  return { body: `${JSON.stringify(keepEnv ? clean : hidden, null, 2)}\n`, masked };
}

async function platformFiles({ resource, raw, log, keepEnv }: FileRun): Promise<BackupItem[]> {
  const definition = await definitionOf(resource);
  const { body, masked } = storedDefinition(definition, keepEnv);
  await writeFile(join(/*turbopackIgnore: true*/ raw, definition.file), body, { mode: 0o600 });
  log.push(`${definition.host} definition → ${definition.file}${masked ? ' (environment values masked)' : ''}`);
  return [{ name: definition.file, bytes: Buffer.byteLength(body), location: definition.file, restoreCommand: definitionRestoreCommand(definition.place, definition.file, masked) }];
}

const EXPORT_FILE = 'zitadel-export.json';
const SETTINGS_FILE = 'zitadel-settings.json';
const COUNTED_BYTES = 256 * 1024 * 1024;

async function zitadelAccess(resource: ResourceRecord) {
  return { config: resource.config as ZitadelConfig, secret: zitadelSecretSchema.parse(await rawSecretOf(resource.id)) };
}

interface ExportedOrg {
  projects?: unknown[];
  humanUsers?: unknown[];
  machineUsers?: unknown[];
}

async function exportedCounts(file: string, bytes: number): Promise<{ organizations: number; users: number; projects: number } | null> {
  if (bytes > COUNTED_BYTES) return null;
  const { dataOrgs } = JSON.parse(await readFile(file, 'utf8')) as { dataOrgs?: { orgs?: ExportedOrg[] } };
  const orgs = dataOrgs?.orgs ?? [];
  const sum = (read: (org: ExportedOrg) => unknown[] | undefined) => orgs.reduce((total, org) => total + (read(org)?.length ?? 0), 0);
  return { organizations: orgs.length, users: sum((org) => org.humanUsers) + sum((org) => org.machineUsers), projects: sum((org) => org.projects) };
}

async function zitadelFiles({ resource, options, raw, log, keepEnv }: FileRun): Promise<BackupItem[]> {
  const parsed = zitadelExportOptionsSchema.parse(options ?? {});
  if ((parsed.passwords || parsed.otp) && !keepEnv) throw new Error('An export with password hashes or one-time code secrets goes only to targets that encrypt what they store.');
  const { config, secret } = await zitadelAccess(resource);
  const file = join(raw, EXPORT_FILE);
  const { bytes } = await zitadelExport(config, secret, parsed, file);
  const counts = await exportedCounts(file, bytes);
  if (counts && !counts.organizations) throw new Error('ZITADEL answered the export without any organization in it.');
  log.push(`POST /admin/v1/export → ${EXPORT_FILE}${counts ? ` (${counts.organizations} organizations, ${counts.users} users, ${counts.projects} projects)` : ''}`);
  const items: BackupItem[] = [{ name: EXPORT_FILE, bytes, location: EXPORT_FILE, restoreCommand: zitadelImportCommand(config.url, EXPORT_FILE) }];
  if (!parsed.settings) return items;
  const { settings, unreadable } = await instanceSettings(config, secret);
  for (const [name, reason] of Object.entries(unreadable)) log.push(`settings: ${name} could not be read: ${reason}`);
  if (!Object.keys(settings).length) return items;
  const body = `${JSON.stringify(settings, null, 2)}\n`;
  await writeFile(join(raw, SETTINGS_FILE), body, { mode: 0o600 });
  items.push({ name: SETTINGS_FILE, bytes: Buffer.byteLength(body), location: SETTINGS_FILE, restoreCommand: '# The settings of the instance, for reference: the import does not cover them, so set them again on the new instance.' });
  return items;
}

const CONFIG_FOLDER = 'config';

function under(root: string, path: string): string {
  return join(/*turbopackIgnore: true*/ root, ...path.split(/[\\/]+/).filter((part) => part && part !== '.' && part !== '..'));
}

async function proxyFiles({ resource, raw, log, keepEnv }: FileRun): Promise<BackupItem[]> {
  const copy = await copyProxyConfig(await reachable(resource), !keepEnv);
  if (!copy.files.length) throw new Error('No configuration files were found on the web server.');
  let bytes = 0;
  for (const file of copy.files) {
    const path = under(join(raw, CONFIG_FOLDER), file.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, file.body, { mode: 0o600 });
    bytes += file.body.length;
  }
  const { engine } = resource.config as ProxyConfig;
  log.push(`${copy.files.length} configuration files from ${copy.source === 'docker' ? `${copy.container}:${copy.directory}` : copy.source}${copy.masked ? ' (secrets masked)' : ''}`);
  if (copy.leftOut.length) log.push(`left out: ${copy.leftOut.join(', ')}`);
  return [{ name: CONFIG_FOLDER, bytes, location: CONFIG_FOLDER, restoreCommand: proxyRestoreCommand({ source: copy.source, engine, container: copy.container, directory: copy.directory, folder: CONFIG_FOLDER }, copy.masked) }];
}

interface StackPart {
  resource: ResourceRecord;
  folder: string;
  strategies: BackupStrategy[];
  skipped: string | null;
}

async function notReady(resource: ResourceRecord): Promise<string | null> {
  if (resource.kind === 'zitadel') return (await rawSecretOf(resource.id)).token ? null : 'noToken';
  if (resource.kind === 'nats' || resource.kind === 'cluster') return (await natsSources(resource)).length ? null : 'noClient';
  return null;
}

async function stackParts({ resource, options }: StrategyInput): Promise<StackPart[]> {
  const parsed = stackSetOptionsSchema.parse(options ?? {});
  const direct = await stackMembers(resource.id);
  const members = (await Promise.all(direct.map(async (member) => (member.kind === 'cluster' && !partStrategies(backupSubject(member.kind, member.config), parsed.definitions).length ? clusterMembers(member.id) : [member])))).flat();
  const chosen = parsed.members.length ? members.filter((member) => parsed.members.includes(member.id) || (member.clusterId && parsed.members.includes(member.clusterId))) : members;
  const taken = new Set<string>();
  const parts: StackPart[] = [];
  for (const member of chosen) {
    const strategies = partStrategies(backupSubject(member.kind, member.config), parsed.definitions);
    if (!strategies.length) continue;
    const base = safeFileName(member.name);
    let folder = base;
    for (let next = 2; taken.has(folder.toLowerCase()); next += 1) folder = `${base}-${next}`;
    taken.add(folder.toLowerCase());
    const reason = await notReady(member);
    const ready = reason ? strategies.filter((strategy) => strategy === 'platform-config') : strategies;
    parts.push({ resource: member, folder, strategies: ready, skipped: reason });
  }
  return parts;
}

async function stackFiles(run: FileRun): Promise<BackupItem[]> {
  const parts = await stackParts(run);
  const items: BackupItem[] = [];
  for (const part of parts) {
    if (part.skipped) run.log.push(`${part.resource.name}: its data was left out (${part.skipped === 'noToken' ? 'no API token is set' : 'no client address is set'})`);
    if (!part.strategies.length) continue;
    const raw = join(run.raw, part.folder);
    await mkdir(raw, { recursive: true, mode: 0o700 });
    for (const strategy of part.strategies) {
      const log: string[] = [];
      const made = await produceFiles(strategy, { resource: part.resource, options: {}, keepEnv: run.keepEnv, raw, log }).catch((error: unknown) => {
        throw new Error(`${part.resource.name}: ${describeError(error)}`);
      });
      run.log.push(...log.map((line) => `${part.resource.name}: ${line}`));
      items.push(...made.map((item) => ({ ...item, name: `${part.resource.name} · ${item.name}`, location: `${part.folder}/${item.location}`, restoreCommand: inFolder(part.folder, item.restoreCommand) })));
    }
  }
  if (!items.length) throw new Error('Nothing in this product group can be backed up yet: it has no member with data or a definition to save.');
  return items;
}

async function diskSnapshots({ resource, options, stamp, policyId, log }: InPlaceRun): Promise<InPlaceResult> {
  const parsed = diskSnapshotOptionsSchema.parse(options ?? {});
  const items: BackupItem[] = [];
  for (const disk of parsed.disks) {
    const name = gceName('wizmoni', resource.name, disk, stamp);
    log.push(`createSnapshot ${parsed.project}/${parsed.zone}/${disk} → ${name}`);
    const snapshot = await createDiskSnapshot(resource.credentialId, {
      project: parsed.project,
      zone: parsed.zone,
      disk,
      name,
      labels: { 'wizmoni-policy': policyId.toLowerCase() },
      storageLocation: parsed.storageLocation || undefined,
    });
    items.push({
      name: disk,
      bytes: snapshot.storageBytes ?? 0,
      location: `projects/${parsed.project}/global/snapshots/${name}`,
      restoreCommand: `gcloud compute disks create ${disk}-restored --project ${parsed.project} --zone ${parsed.zone} --source-snapshot ${name}`,
    });
  }
  return { items, location: `projects/${parsed.project}/global/snapshots`, destinations: [] };
}

async function cloudSnapshots({ resource, stamp, policyId, log }: InPlaceRun): Promise<InPlaceResult> {
  const host = hostOf(resource.kind, resource.config);
  log.push(`snapshot of ${host.type} ${resource.name}`);
  const made = await takeSnapshots(resource.credentialId, host, { resource: resource.name, stamp, policy: policyId });
  log.push(...made.map((item) => `${item.name} → ${item.location}`));
  return { items: made.map((item) => ({ ...item, bytes: item.bytes ?? 0 })), location: made.length === 1 ? made[0].location : `${made.length} snapshots`, destinations: [] };
}

function bucketPrefix(prefix: string, ...parts: string[]): string {
  return [prefix, ...parts]
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

/** Memorystore writes the RDB file into the target's bucket itself; wizmoni then checks it arrived. */
async function memorystoreExport({ resource, stamp, projectSlug, target, log }: InPlaceRun): Promise<InPlaceResult> {
  if (!target || target.kind !== 'gcs') throw new Error('A Memorystore export needs a Cloud Storage target.');
  const gcs = gcsTargetSchema.parse(target.config);
  if (gcs.encrypt) throw new Error('Memorystore writes the export straight into the bucket, so wizmoni cannot encrypt it. Choose a Cloud Storage target that does not encrypt.');
  const instance = (resource.config as RedisConfig).memorystore;
  const prefix = bucketPrefix(gcs.prefix, projectSlug, resource.name, stamp);
  const uri = `gs://${gcs.bucket}/${prefix}/dump.rdb`;
  log.push(`export ${instance.project}/${instance.region}/${instance.instance} → ${uri}`);
  await exportMemorystore(resource.credentialId, instance, uri);
  const object = (await listObjects(target.credentialId, gcs.bucket, `${prefix}/`)).find((item) => item.name === `${prefix}/dump.rdb`);
  if (!object?.size) throw new Error(`The export finished but ${uri} is missing or empty.`);
  const destination = { targetId: target.id, kind: 'gcs' as const, name: target.name, location: `gs://${gcs.bucket}/${prefix}`, files: ['dump.rdb'], verified: true, verifyNote: null, manifest: null };
  return {
    items: [
      {
        name: 'dump.rdb',
        bytes: object.size,
        location: uri,
        restoreCommand: `# This replaces all data in the instance.\ngcloud redis instances import ${uri} ${instance.instance} --region=${instance.region} --project=${instance.project}`,
      },
    ],
    location: destination.location,
    destinations: [destination],
  };
}

/** Write a file-making strategy's files into `run.raw`. */
export function produceFiles(strategy: BackupStrategy, run: FileRun): Promise<BackupItem[]> {
  switch (strategy) {
    case 'nats-stream-backup':
      return natsFiles(run);
    case 'redis-rdb':
      return redisFiles(run);
    case 'clickhouse-export':
      return clickhouseFiles(run);
    case 'postgres-dump':
      return postgresFiles(run);
    case 'platform-config':
      return platformFiles(run);
    case 'zitadel-export':
      return zitadelFiles(run);
    case 'proxy-config':
      return proxyFiles(run);
    case 'stack-set':
      return stackFiles(run);
    default:
      throw new Error(`${strategy} does not write files.`);
  }
}

/** Run a strategy whose provider keeps the backup. */
export function produceInPlace(strategy: BackupStrategy, run: InPlaceRun): Promise<InPlaceResult> {
  switch (strategy) {
    case 'gce-disk-snapshot':
      return diskSnapshots(run);
    case 'cloud-snapshot':
      return cloudSnapshots(run);
    case 'memorystore-export':
      return memorystoreExport(run);
    case 'clickhouse-native':
      return clickhouseNative(run);
    default:
      throw new Error(`${strategy} writes files; it is delivered to targets.`);
  }
}

async function planNats({ resource, options }: StrategyInput): Promise<BackupPlan> {
  const parsed = streamBackupOptionsSchema.parse(options ?? {});
  const sources = await natsSources(resource);
  if (!sources.length) return { items: [], notes: [{ key: 'backup.plan.natsNoClient', tone: 'warn' }] };
  const items = await natsStreams(resource, sources, parsed.streams);
  const notes: PlanNote[] = [
    { key: 'backup.plan.natsVia', tone: 'info', params: { servers: sources.map((source) => source.name).join(', ') } },
    { key: 'backup.plan.collectedSizes', tone: 'info' },
  ];
  if (!items.length) notes.push({ key: 'backup.plan.noStreams', tone: 'warn' });
  return { items, notes };
}

async function planDisks({ resource, options }: StrategyInput): Promise<BackupPlan> {
  const parsed = diskSnapshotOptionsSchema.parse(options ?? {});
  const items = await Promise.all(
    parsed.disks.map(async (disk) => {
      const size = await diskSizeGb(resource.credentialId, parsed.project, parsed.zone, disk);
      return { name: disk, bytes: size === null ? null : size * GIB, rows: null };
    }),
  );
  return { items, notes: [{ key: 'backup.plan.diskProvisioned', tone: 'info' }] };
}

async function planSnapshots({ resource }: StrategyInput): Promise<BackupPlan> {
  const host = hostOf(resource.kind, resource.config);
  const { items, sizes } = await snapshotScope(resource.credentialId, host);
  const notes: PlanNote[] = [{ key: sizes === 'disks' ? 'backup.plan.cloudDisks' : sizes === 'storage' ? 'backup.plan.cloudStorage' : 'backup.plan.cloudNoSize', tone: 'info' }];
  if (host.type === 'azure_vm' && items.length > 1) notes.push({ key: 'backup.plan.azureDisksApart', tone: 'warn' });
  notes.push({ key: 'backup.plan.cloudKeeps', tone: 'info' });
  return { items: items.map((item) => ({ ...item, rows: null })), notes };
}

async function planRedis({ resource }: StrategyInput): Promise<BackupPlan> {
  const { config, secret } = await redisAccess(resource);
  const { replies } = await redisCommands(config, secret, [['INFO']]);
  const info = parseInfo(String(replies[0] ?? ''));
  const keys = Object.entries(info.keyspace ?? {}).reduce((total, [, value]) => total + (Number(pairs(value).keys) || 0), 0);
  const used = Number(info.memory?.used_memory);
  const notes: PlanNote[] = [{ key: 'backup.plan.redisSync', tone: 'info' }];
  if (Number.isFinite(used)) notes.unshift({ key: 'backup.plan.redisMemory', tone: 'info', size: used });
  if (info.persistence?.aof_enabled === '1') notes.push({ key: 'backup.plan.redisAof', tone: 'info' });
  if (info.persistence?.rdb_bgsave_in_progress === '1') notes.push({ key: 'backup.plan.redisBusy', tone: 'warn' });
  return { items: [{ name: 'dump.rdb', bytes: null, rows: keys }], notes };
}

async function planMemorystore({ resource, target }: StrategyInput & { target: TargetRecord | null }): Promise<BackupPlan> {
  const notes: PlanNote[] = [];
  if (!target || target.kind !== 'gcs') notes.push({ key: 'backup.plan.needGcs', tone: 'warn' });
  const gcs = target?.kind === 'gcs' ? gcsTargetSchema.parse(target.config) : null;
  if (gcs?.encrypt) notes.push({ key: 'backup.plan.memorystoreEncrypt', tone: 'warn' });
  const instance = (resource.config as RedisConfig).memorystore;
  const { managed } = await memorystoreInstance(resource.credentialId, instance, resource.id);
  notes.unshift({ key: 'backup.plan.memorystoreState', tone: managed.state === 'READY' ? 'info' : 'warn', params: { state: managed.state ?? '?', version: managed.version ?? '?' } });
  if (managed.memorySizeGb) notes.push({ key: 'backup.plan.memorystoreSize', tone: 'info', size: managed.memorySizeGb * GIB });
  if (gcs) notes.push({ key: 'backup.plan.memorystoreAgent', tone: 'info', params: { bucket: gcs.bucket } });
  return { items: [{ name: 'dump.rdb', bytes: null, rows: null }], notes };
}

async function planClickHouse(strategy: 'clickhouse-export' | 'clickhouse-native', { resource, options }: StrategyInput): Promise<BackupPlan> {
  const access = await chAccessOf(resource);
  const parsed = strategy === 'clickhouse-export' ? clickhouseExportOptionsSchema.parse(options ?? {}) : clickhouseNativeOptionsSchema.parse(options ?? {});
  const database = parsed.database || access.database;
  const tables = await chTables(access, database, parsed.tables);
  const data = tables.filter((table) => holdsData(table.engine));
  const items = data.map((table) => ({ name: `${database}.${table.name}`, bytes: table.total_bytes, rows: table.total_rows }));
  const notes: PlanNote[] = [{ key: 'backup.plan.chOnDisk', tone: 'info' }];
  if (tables.length > data.length) notes.push({ key: 'backup.plan.chSchemaOnly', tone: 'info', params: { count: tables.length - data.length } });
  const cluster = (resource.config as ClickHouseConfig).cluster;
  if (cluster) notes.push({ key: 'backup.plan.chThisServer', tone: 'warn', params: { cluster } });
  if (strategy === 'clickhouse-export') {
    notes.push({ key: 'backup.plan.chServerTemp', tone: 'info' });
    return { items, notes };
  }
  const native = clickhouseNativeOptionsSchema.parse(options ?? {});
  const { rows } = await chQuery<{ name: string; path: string }>(access, 'SELECT name, path FROM system.disks WHERE name = {disk:String}', { settings: { param_disk: native.disk } });
  notes.push(rows.length ? { key: 'backup.plan.chDisk', tone: 'info', params: { disk: native.disk, path: rows[0].path } } : { key: 'backup.plan.chDiskMissing', tone: 'warn', params: { disk: native.disk } });
  notes.push({ key: 'backup.plan.chNoPrune', tone: 'warn' });
  return { items, notes };
}

async function planPostgres({ resource, options }: StrategyInput): Promise<BackupPlan> {
  const { chosen, serverMajor, parsed } = await pgDatabases(resource, options);
  const tool = await pgDumpTool();
  const notes: PlanNote[] = [{ key: 'backup.plan.pgDumpFormat', tone: 'info' }];
  if (!tool.path) notes.push({ key: 'backup.plan.pgDumpMissing', tone: 'warn' });
  else if (tool.major !== null && tool.major < serverMajor) notes.push({ key: 'backup.plan.pgDumpOld', tone: 'warn', params: { client: tool.major, server: serverMajor } });
  else notes.push({ key: 'backup.plan.pgDumpVersion', tone: 'info', params: { client: tool.major ?? '?', server: serverMajor } });
  const blocked = chosen.filter((database) => !database.allowed);
  if (blocked.length) notes.push({ key: 'backup.plan.pgNoConnect', tone: 'warn', params: { names: blocked.map((database) => database.name).join(', ') } });
  if (parsed.globals) notes.push({ key: 'backup.plan.pgGlobals', tone: 'info' });
  notes.push({ key: 'backup.plan.pgSizeOnDisk', tone: 'info' });
  if ((await reachable(resource)).product === 'zitadel') notes.push({ key: 'backup.plan.zitadelMasterkey', tone: 'warn' });
  const items = chosen.map((database) => ({ name: database.name, bytes: database.bytes, rows: null }));
  if (parsed.globals) items.unshift({ name: 'globals.sql', bytes: null, rows: null });
  return { items, notes };
}

async function planPlatform({ resource, keepEnv }: StrategyInput): Promise<BackupPlan> {
  const definition = await definitionOf(resource);
  const { body, masked } = storedDefinition(definition, keepEnv);
  const notes: PlanNote[] = [];
  if (masked) notes.push({ key: 'backup.plan.envMasked', tone: 'warn' });
  else if (keepEnv) notes.push({ key: 'backup.plan.envKept', tone: 'info' });
  return { items: [{ name: definition.file, bytes: Buffer.byteLength(body), rows: null }], notes };
}

async function planZitadel({ resource, options, keepEnv }: StrategyInput): Promise<BackupPlan> {
  const parsed = zitadelExportOptionsSchema.parse(options ?? {});
  const { config, secret } = await zitadelAccess(resource);
  await zitadelApi(config, secret, '/admin/v1/instances/me');
  const { derived } = await stateOf(resource.id);
  const counts = derived?.kind === 'zitadel' ? derived.counts : null;
  const notes: PlanNote[] = [];
  if (counts?.organizations && counts.users !== null) notes.push({ key: 'backup.plan.zitadelCounts', tone: 'info', params: { organizations: counts.organizations, users: counts.users } });
  if ((parsed.passwords || parsed.otp) && !keepEnv) notes.push({ key: 'backup.plan.zitadelHashes', tone: 'warn' });
  else if (!parsed.passwords) notes.push({ key: 'backup.plan.zitadelNoPasswords', tone: 'warn' });
  notes.push({ key: 'backup.plan.zitadelNoEvents', tone: 'info' });
  const items: PlanItem[] = [{ name: EXPORT_FILE, bytes: null, rows: counts?.users ?? null }];
  if (parsed.settings) items.push({ name: SETTINGS_FILE, bytes: null, rows: null });
  return { items, notes };
}

async function planProxy({ resource, keepEnv }: StrategyInput): Promise<BackupPlan> {
  const copy = await copyProxyConfig(await reachable(resource), !keepEnv);
  const notes: PlanNote[] = [copy.masked ? { key: 'backup.plan.secretsMasked', tone: 'warn' } : keepEnv ? { key: 'backup.plan.keysKept', tone: 'info' } : { key: 'backup.plan.noSecretsFound', tone: 'info' }];
  if (copy.leftOut.length) notes.push({ key: 'backup.plan.filesLeftOut', tone: 'warn', params: { files: copy.leftOut.slice(0, 20).join(', ') } });
  if (copy.source === 'admin' && (resource.config as ProxyConfig).engine !== 'caddy') notes.push({ key: 'backup.plan.proxyLoadedOnly', tone: 'info' });
  return { items: copy.files.map((file) => ({ name: file.path, bytes: file.body.length, rows: null })), notes };
}

async function planStack(input: StrategyInput): Promise<BackupPlan> {
  const parts = await stackParts(input);
  const items: PlanItem[] = [];
  const notes: PlanNote[] = [];
  if (!parts.some((part) => part.strategies.length)) notes.push({ key: 'backup.plan.stackEmpty', tone: 'warn' });
  if ((input.resource.config as StackConfig).template === 'zitadel') notes.push({ key: 'backup.plan.zitadelMasterkey', tone: 'warn' });
  const plans = await Promise.all(
    parts.map(async (part) => {
      const out: BackupPlan = { items: [], notes: part.skipped ? [{ key: `backup.plan.member.${part.skipped}`, tone: 'warn' }] : [] };
      for (const strategy of part.strategies) {
        try {
          const plan = await planBackup(strategy, { resource: part.resource, options: {}, keepEnv: input.keepEnv, target: null });
          out.items.push(...plan.items);
          out.notes.push(...plan.notes.filter((note) => note.tone === 'warn' && note.key !== 'backup.plan.zitadelMasterkey'));
        } catch (error) {
          out.notes.push({ key: 'backup.plan.member.failed', tone: 'warn', params: { error: describeError(error) } });
        }
      }
      return { name: part.resource.name, ...out };
    }),
  );
  for (const plan of plans) {
    items.push(...plan.items.map((item) => ({ ...item, name: `${plan.name} · ${item.name}` })));
    notes.push(...plan.notes.map((note) => ({ ...note, about: plan.name })));
  }
  return { items, notes };
}

/** The dry run: what a run of the strategy would cover, read from the source, with nothing written anywhere. */
export function planBackup(strategy: BackupStrategy, input: StrategyInput & { target: TargetRecord | null }): Promise<BackupPlan> {
  switch (strategy) {
    case 'nats-stream-backup':
      return planNats(input);
    case 'gce-disk-snapshot':
      return planDisks(input);
    case 'cloud-snapshot':
      return planSnapshots(input);
    case 'redis-rdb':
      return planRedis(input);
    case 'memorystore-export':
      return planMemorystore(input);
    case 'clickhouse-export':
    case 'clickhouse-native':
      return planClickHouse(strategy, input);
    case 'postgres-dump':
      return planPostgres(input);
    case 'platform-config':
      return planPlatform(input);
    case 'zitadel-export':
      return planZitadel(input);
    case 'proxy-config':
      return planProxy(input);
    case 'stack-set':
      return planStack(input);
  }
}
