import type { EcsTaskDefinition } from '../aws/ecs';
import { registrable } from '../aws/ecs';
import type { LambdaConfiguration } from '../aws/lambda';
import { lambdaSettings } from '../aws/lambda';
import { AZURE_API, AZURE_HOSTS } from '../azure/places';
import type { AwsHost, AzureHost, HostTarget } from '../hosts/target';
import { azureHostId } from '../hosts/target';
import { omit } from '../objects/omit';

/**
 * The parts of a backup that can be worked out without a server: how a ClickHouse statement
 * names things safely, the order a schema is recreated in, what a Redis full synchronisation
 * announces before its snapshot, whether a snapshot file is whole, which fields of a platform
 * definition the platform keeps for itself, and the commands that put a backup back.
 */

/** A ClickHouse identifier in backquotes, safe for any name. */
export function chIdentifier(name: string): string {
  return `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
}

/** A ClickHouse string literal in single quotes. */
export function chString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** A word for a POSIX shell, in single quotes when it needs them. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A name for a ClickHouse statement typed in a shell: bare when it is a plain word, in double quotes otherwise. */
function plainName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`;
}

/** A file name made of safe characters only. */
export function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^\.+/, '_') || '_';
}

/** Engines that keep rows of their own. Views, dictionaries and engines that read from elsewhere keep none. */
const DATA_ENGINES = /MergeTree$|^(Log|TinyLog|StripeLog|Memory|Set|Join|EmbeddedRocksDB)$/;

export function holdsData(engine: string): boolean {
  return DATA_ENGINES.test(engine);
}

function schemaRank(engine: string): number {
  if (engine === 'MaterializedView') return 3;
  if (engine === 'View' || engine === 'LiveView' || engine === 'WindowView') return 2;
  if (engine === 'Dictionary') return 1;
  return 0;
}

/** The order a schema is recreated in: tables, then dictionaries, then views, then materialized views; by name within each. */
export function schemaOrder<T extends { name: string; engine: string }>(tables: T[]): T[] {
  return [...tables].sort((a, b) => schemaRank(a.engine) - schemaRank(b.engine) || a.name.localeCompare(b.name));
}

/** What a native ClickHouse backup covers: the whole database, or the tables named. */
function backupSubject(database: string, tables: string[]): string {
  return tables.length ? tables.map((table) => `TABLE ${chIdentifier(database)}.${chIdentifier(table)}`).join(', ') : `DATABASE ${chIdentifier(database)}`;
}

export function nativeBackupStatement(database: string, tables: string[], disk: string, path: string): string {
  return `BACKUP ${backupSubject(database, tables)} TO Disk(${chString(disk)}, ${chString(path)}) ASYNC`;
}

export function nativeRestoreStatement(database: string, tables: string[], disk: string, path: string): string {
  return `RESTORE ${backupSubject(database, tables)} FROM Disk(${chString(disk)}, ${chString(path)})`;
}

/** The commands that load one exported table back: its rows, after schema.sql has recreated it. */
export function tableRestoreCommand(database: string, table: string, file: string): string {
  return `gunzip -c ${shellQuote(file)} | clickhouse-client --query ${shellQuote(`INSERT INTO ${plainName(database)}.${plainName(table)} FORMAT Native`)}`;
}

export type SyncHeader = { kind: 'sized'; bytes: number } | { kind: 'eof'; mark: string } | { kind: 'error'; message: string };

/**
 * The line a Redis server sends before the snapshot of a full synchronisation: the snapshot's
 * size, or (when it streams the snapshot without a file) the 40-character mark that will end
 * it, or an error. Anything else is not a header.
 */
export function parseSyncHeader(line: string): SyncHeader | null {
  if (line.startsWith('-')) return { kind: 'error', message: line.slice(1).trim() };
  const eof = /^\$EOF:(.{40})$/.exec(line);
  if (eof) return { kind: 'eof', mark: eof[1] };
  const sized = /^\$(\d+)$/.exec(line);
  if (sized) return { kind: 'sized', bytes: Number(sized[1]) };
  return null;
}

/**
 * Whether a Redis snapshot looks whole: it starts with the RDB header (REDIS and a
 * four-digit version, or VALKEY and a three-digit one) and ends with the end-of-file opcode
 * followed by the eight-byte checksum. Returns what is wrong, or null.
 */
export function rdbProblem(head: Uint8Array, tail: Uint8Array, size: number): string | null {
  if (size < 18 || head.length < 9 || tail.length < 9) return 'the file is too short to be a snapshot';
  const start = String.fromCharCode(...head.slice(0, 9));
  if (!/^(REDIS\d{4}|VALKEY\d{3})/.test(start)) return 'the file does not start with a snapshot header';
  if (tail[tail.length - 9] !== 0xff) return 'the file does not end with the end-of-file marker';
  return null;
}

type CloudWorkload = Extract<AwsHost, { type: 'aws_ecs' | 'aws_ecs_task' | 'aws_lambda' }> | Extract<AzureHost, { type: 'azure_container_app' | 'azure_container_job' | 'azure_app_service' }>;

export type DefinitionHost = 'cloud_run_service' | 'cloud_run_worker_pool' | 'kubernetes' | 'docker' | CloudWorkload['type'];

/** The file each workload of AWS and Azure is saved in. */
export const WORKLOAD_FILES: Record<CloudWorkload['type'], string> = {
  aws_ecs: 'service.json',
  aws_ecs_task: 'task-definition.json',
  aws_lambda: 'function.json',
  azure_container_app: 'container-app.json',
  azure_container_job: 'job.json',
  azure_app_service: 'app-service.json',
};

export function isCloudWorkload(host: HostTarget): host is CloudWorkload {
  return host.type in WORKLOAD_FILES;
}

const RUN_OUTPUT_ONLY = [
  'uid',
  'generation',
  'createTime',
  'updateTime',
  'deleteTime',
  'expireTime',
  'creator',
  'lastModifier',
  'observedGeneration',
  'terminalCondition',
  'conditions',
  'latestReadyRevision',
  'latestCreatedRevision',
  'trafficStatuses',
  'instanceSplitStatuses',
  'uri',
  'urls',
  'reconciling',
  'etag',
  'satisfiesPzs',
];
const AZURE_OUTPUT_ONLY = ['provisioningState', 'runningStatus', 'latestRevisionName', 'latestReadyRevisionName', 'latestRevisionFqdn', 'customDomainVerificationId', 'outboundIpAddresses', 'eventStreamEndpoint'];
const KUBE_METADATA = ['managedFields', 'resourceVersion', 'uid', 'creationTimestamp', 'generation', 'selfLink'];
const KUBE_ANNOTATIONS = ['kubectl.kubernetes.io/last-applied-configuration', 'deployment.kubernetes.io/revision'];

/**
 * A platform definition without what the platform keeps for itself (status, ids, versions,
 * timestamps), so it can be applied again. The last-applied annotation goes too: it is a
 * second copy of the definition, environment values included. Docker's answer is kept as is:
 * it is a record to recreate the container from, not something to apply.
 */
export function cleanDefinition(host: DefinitionHost, value: Record<string, unknown>): Record<string, unknown> {
  if (host === 'docker') return value;
  if (host === 'aws_ecs_task') return registrable(value as EcsTaskDefinition) as Record<string, unknown>;
  if (host === 'aws_ecs') return { ...value, taskDefinition: value.taskDefinition ? registrable(value.taskDefinition as EcsTaskDefinition) : null };
  if (host === 'aws_lambda') return lambdaSettings((value.Configuration ?? {}) as LambdaConfiguration);
  if (host === 'azure_app_service') return value;
  if (host === 'azure_container_app' || host === 'azure_container_job') {
    return { ...omit(value, 'systemData'), properties: Object.fromEntries(Object.entries((value.properties ?? {}) as Record<string, unknown>).filter(([key]) => !AZURE_OUTPUT_ONLY.includes(key))) };
  }
  const out: Record<string, unknown> = { ...value };
  if (host === 'kubernetes') {
    delete out.status;
    const metadata: Record<string, unknown> = { ...((out.metadata ?? {}) as Record<string, unknown>) };
    for (const key of KUBE_METADATA) delete metadata[key];
    const annotations: Record<string, unknown> = { ...((metadata.annotations ?? {}) as Record<string, unknown>) };
    for (const key of KUBE_ANNOTATIONS) delete annotations[key];
    if (Object.keys(annotations).length) metadata.annotations = annotations;
    else delete metadata.annotations;
    out.metadata = metadata;
    return out;
  }
  for (const key of RUN_OUTPUT_ONLY) delete out[key];
  return out;
}

const TOOLS: Record<string, string> = {
  'nats-stream-backup': 'the nats CLI and network access to the NATS server',
  'redis-rdb': 'redis-cli and access to the folder Redis keeps its data in',
  'clickhouse-export': 'clickhouse-client and network access to the ClickHouse server',
  'postgres-dump': 'pg_restore and psql and network access to the PostgreSQL server',
  'zitadel-export': 'curl and network access to the ZITADEL instance',
  'proxy-config': 'access to the web server the files belong to',
  'platform-config': 'the command-line tool of the platform the workload runs on',
  'stack-set': 'the tools the commands below use and network access to the servers of the product',
};

export function restoreSteps(manifest: { resource: string; project: string; policy: string; strategy: string; createdAt: string; encrypted: boolean; items: { name: string; restoreCommand?: string }[] }, suffix: string, iterations: number): string {
  const streams = manifest.items.some((item) => item.restoreCommand?.includes('nats stream restore'));
  const lines = [
    `wizmoni backup of ${manifest.resource} (${manifest.project}), policy "${manifest.policy}", taken ${manifest.createdAt}.`,
    '',
    `1. Copy this whole folder to a machine with ${TOOLS[manifest.strategy] ?? 'network access to the server'}.`,
    '2. Check that nothing was damaged or changed:',
    '     sha256sum -c SHA256SUMS        (on macOS: shasum -a 256 -c SHA256SUMS)',
  ];
  if (manifest.encrypted) {
    lines.push(
      '3. Decrypt every file with the target\'s passphrase (keep it outside wizmoni):',
      '     export WIZMONI_BACKUP_KEY=\'<passphrase>\'',
      `     find . -name '*${suffix}' -exec sh -c 'for f; do openssl enc -d -aes-256-cbc -pbkdf2 -iter ${iterations} -md sha256 -in "$f" -out "${'$'}{f%${suffix}}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done' _ {} +`,
      '   manifest.json lists the SHA-256 each decrypted file must have (plainSha256).',
    );
  }
  lines.push(`${manifest.encrypted ? '4' : '3'}. Restore each item${streams ? ', pointing NATS_URL (and credentials) at the target server' : ''}:`);
  for (const item of manifest.items) {
    if (!item.restoreCommand) continue;
    lines.push('', `   ${item.name}`, ...item.restoreCommand.split('\n').map((line) => `     ${line}`));
  }
  if (streams) lines.push('', 'A stream that still exists must be deleted or renamed first; nats stream restore refuses to overwrite one.');
  return `${lines.join('\n')}\n`;
}

export function inFolder(folder: string, command: string | undefined): string | undefined {
  return command ? `cd ${shellQuote(folder)}\n${command}` : undefined;
}

export function zitadelImportCommand(issuer: string, file: string): string {
  return [
    '# ZITADEL_TOKEN is the access token of a service account with the IAM Owner role on the new instance.',
    `curl -X POST -H "Authorization: Bearer $ZITADEL_TOKEN" -H "Content-Type: application/json" --data @${shellQuote(file)} ${shellQuote(`${issuer.replace(/\/+$/, '')}/admin/v1/import`)}`,
  ].join('\n');
}

export function proxyRestoreCommand(place: { source: 'admin' | 'docker' | 'kubernetes'; engine: string; container: string; directory: string; folder: string }, masked: boolean): string {
  const lines = masked ? ['# Secrets were masked (•••): put the real values into the files first.'] : [];
  if (place.source === 'kubernetes') lines.push(`kubectl apply -f ${shellQuote(place.folder)}`);
  else if (place.source === 'docker') {
    lines.push(`docker cp ${shellQuote(`${place.folder}/.`)} ${shellQuote(`${place.container || '<container>'}:${place.directory}/`)}`);
    if (place.engine.startsWith('nginx')) lines.push(`docker exec ${shellQuote(place.container || '<container>')} nginx -t && docker exec ${shellQuote(place.container || '<container>')} nginx -s reload`);
    else lines.push(`docker restart ${shellQuote(place.container || '<container>')}`);
    lines.push('# Files the container mounts from its host are restored on the host instead.');
  } else if (place.engine === 'caddy') lines.push(`curl -X POST -H "Content-Type: application/json" --data @${shellQuote(`${place.folder}/config.json`)} http://localhost:2019/load`);
  else lines.push('# This is what the server had loaded, for reference: its own files are where a change belongs.');
  return lines.join('\n');
}

export type DefinitionPlace =
  | { type: 'cloud_run_service'; project: string; region: string; name: string }
  | { type: 'cloud_run_worker_pool'; project: string; region: string; name: string }
  | { type: 'kubernetes' }
  | { type: 'docker'; composeProject: string; composeService: string }
  | CloudWorkload;

const azurePut = (host: AzureHost, method: 'put' | 'patch', version: string, child: string, body: string): string => `az rest --method ${method} --url ${shellQuote(`${AZURE_HOSTS.public.management}${azureHostId(host)}${child}?api-version=${version}`)} --body @${shellQuote(body)}`;

function workloadRestore(host: CloudWorkload, file: string): string[] {
  const at = 'region' in host ? `--region ${shellQuote(host.region)}` : '';
  switch (host.type) {
    case 'aws_ecs':
      return [
        `jq .taskDefinition ${shellQuote(file)} > task-definition.json`,
        `aws ecs update-service ${at} --cluster ${shellQuote(host.cluster || 'default')} --service ${shellQuote(host.name)} --task-definition "$(aws ecs register-task-definition ${at} --cli-input-json file://task-definition.json --query taskDefinition.taskDefinitionArn --output text)"`,
      ];
    case 'aws_ecs_task':
      return [`aws ecs register-task-definition ${at} --cli-input-json ${shellQuote(`file://${file}`)}`];
    case 'aws_lambda':
      return ["# These are the function's settings; its code is not in the backup.", `aws lambda update-function-configuration ${at} --cli-input-json ${shellQuote(`file://${file}`)}`];
    case 'azure_container_app':
    case 'azure_container_job':
      return ['# Azure gives the names of secrets but never their values: add those to the file first.', azurePut(host, 'put', AZURE_API.app, '', file)];
    case 'azure_app_service':
      return ["# App settings are not in the file: Azure returns them only to whoever may change the app.", `jq '{properties: .config}' ${shellQuote(file)} > web-config.json`, azurePut(host, 'patch', AZURE_API.web, '/config/web', 'web-config.json')];
  }
}

/** The command that applies a saved definition again, with a reminder first when its environment values were masked. */
export function definitionRestoreCommand(place: DefinitionPlace, file: string, masked: boolean): string {
  const lines: string[] = [];
  if (masked) lines.push('# Environment values were masked (•••): put the real values into the file first.');
  if (place.type === 'docker') {
    if (place.composeProject && place.composeService) {
      lines.push(`# Recreate it from the compose files in the container's labels; ${file} lists the image, environment, mounts and ports it ran with.`);
      lines.push(`docker compose -p ${shellQuote(place.composeProject)} up -d ${shellQuote(place.composeService)}`);
    } else {
      lines.push(`# Recreate the container from ${file}: its image (Config.Image), environment (Config.Env), mounts (Mounts) and ports (HostConfig.PortBindings).`);
    }
  } else if (place.type === 'kubernetes') {
    lines.push(`kubectl apply -f ${shellQuote(file)}`);
  } else if (place.type !== 'cloud_run_service' && place.type !== 'cloud_run_worker_pool') {
    lines.push(...workloadRestore(place, file));
  } else {
    const collection = place.type === 'cloud_run_service' ? 'services' : 'workerPools';
    lines.push(
      `curl -X PATCH -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "Content-Type: application/json" --data @${shellQuote(file)} ` +
        `"https://run.googleapis.com/v2/projects/${place.project}/locations/${place.region}/${collection}/${place.name}?allowMissing=true"`,
    );
  }
  return lines.join('\n');
}
