import { isIP, connect as tcpConnect } from 'node:net';
import { hostname } from 'node:os';
import { connect as tlsConnect } from 'node:tls';
import type { AuditExport } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AuditExportConfig, AuditExportInput, AuditRecord, ExportSecrets, RawAuditEvent } from '@/core/audit/export';
import {
  auditExportConfigSchema,
  auditExportInputSchema,
  BIGQUERY_SCHEMA,
  bigQueryRows,
  destinationOf,
  EXPORT_ALERT_FAILURES,
  EXPORT_BATCH,
  EXPORT_MAX_BATCHES,
  EXPORT_SETTLE_MS,
  exportCloud,
  isDue,
  mergeSecrets,
  ndjson,
  needsSecret,
  objectName,
  octetFrame,
  splunkBody,
  syslogMessage,
  testRecord,
  toRecord,
  webhookPayload,
} from '@/core/audit/export';
import { describeError } from '@/core/format/errors';
import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import { audit } from '@/services/audit/log';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { s3Create } from '@/services/aws/s3';
import { blobCreate } from '@/services/azure/blob';
import { prisma } from '@/services/db/client';
import { ensureTable, insertRows } from '@/services/gcp/bigquery';
import { uploadText } from '@/services/gcp/storage';
import { webhookSignature } from '@/services/notifications/deliver';
import { publicUrl } from '@/services/paths';

export class AuditExportError extends Error {
  constructor(readonly key: string) {
    super(key);
    this.name = 'AuditExportError';
  }
}

export interface AuditExportRow {
  id: string;
  name: string;
  kind: AuditExportConfig['kind'];
  enabled: boolean;
  config: AuditExportConfig;
  destination: string;
  secrets: { token: boolean; auth: boolean };
  credentialId: string | null;
  credential: string | null;
  cursorAt: number | null;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  failures: number;
  exported: number;
  pending: number;
}

export const PENDING_CAP = 10_000;

function sourceHost(): string {
  const url = publicUrl();
  if (url) {
    try {
      return new URL(url).hostname;
    } catch {
      return hostname();
    }
  }
  return hostname();
}

function afterCursor(cursorAt: Date | null, cursorId: string | null, until: Date): Prisma.AuditEventWhereInput {
  if (!cursorAt) return { at: { lte: until } };
  const after: Prisma.AuditEventWhereInput[] = [{ at: { gt: cursorAt } }];
  if (cursorId) after.push({ at: cursorAt, id: { gt: cursorId } });
  return { AND: [{ at: { lte: until } }, { OR: after }] };
}

function readSecrets(stored: string | null): ExportSecrets {
  return decryptJson<ExportSecrets>(stored) ?? {};
}

function secretFlags(stored: string | null): { token: boolean; auth: boolean } {
  const secrets = readSecrets(stored);
  return { token: Boolean(secrets.token), auth: Boolean(secrets.auth) };
}

function parseConfig(row: Pick<AuditExport, 'config'>): AuditExportConfig {
  return auditExportConfigSchema.parse(row.config);
}

export async function listAuditExports(now = Date.now()): Promise<AuditExportRow[]> {
  const rows = await prisma.auditExport.findMany({ orderBy: { name: 'asc' }, include: { credential: { select: { name: true } } } });
  const until = new Date(now);
  return Promise.all(
    rows.map(async (row) => {
      const config = parseConfig(row);
      const pending = await prisma.auditEvent.count({ where: afterCursor(row.cursorAt, row.cursorId, until), take: PENDING_CAP + 1 });
      return {
        id: row.id,
        name: row.name,
        kind: config.kind,
        enabled: row.enabled,
        config: config.kind === 'syslog' ? { ...config, ca: config.ca ? 'set' : '' } : config,
        destination: destinationOf(config),
        secrets: secretFlags(row.secret),
        credentialId: row.credentialId,
        credential: row.credential?.name ?? null,
        cursorAt: row.cursorAt?.getTime() ?? null,
        lastRunAt: row.lastRunAt?.getTime() ?? null,
        lastSuccessAt: row.lastSuccessAt?.getTime() ?? null,
        lastError: row.lastError,
        failures: row.failures,
        exported: row.exported,
        pending,
      };
    }),
  );
}

export interface ExportCredential {
  id: string;
  name: string;
  project: string;
  cloud: CloudId;
}

export async function exportCredentials(): Promise<ExportCredential[]> {
  const rows = await prisma.credential.findMany({ select: { id: true, name: true, kind: true, project: { select: { name: true } } }, orderBy: { name: 'asc' } });
  return rows.flatMap((row) => {
    const cloud = cloudOfConnection(row.kind);
    return cloud ? [{ id: row.id, name: row.name, project: row.project.name, cloud }] : [];
  });
}

export async function saveAuditExport(input: AuditExportInput, id: string | null, now = Date.now()): Promise<{ id: string }> {
  const parsed = auditExportInputSchema.parse(input);
  const kind = parsed.config.kind;
  const existing = id ? await prisma.auditExport.findUnique({ where: { id } }) : null;
  if (id && !existing) throw new AuditExportError('auditExport.error.missing');
  let credentialId: string | null = null;
  const cloud = exportCloud(kind);
  if (cloud) {
    const credential = parsed.credentialId ? await prisma.credential.findUnique({ where: { id: parsed.credentialId } }) : null;
    if (!credential || cloudOfConnection(credential.kind) !== cloud) throw new AuditExportError('auditExport.error.credential');
    credentialId = credential.id;
  }
  const previous = existing ? parseConfig(existing) : null;
  let config: AuditExportConfig = parsed.config;
  if (config.kind === 'syslog' && config.ca === 'set' && previous?.kind === 'syslog') config = { ...config, ca: previous.ca };
  const secrets = mergeSecrets(kind, existing ? readSecrets(existing.secret) : null, existing?.kind === kind, parsed);
  if (needsSecret(kind) && !secrets.token) throw new AuditExportError('auditExport.error.secret');
  const secret = secrets.token || secrets.auth ? encryptJson(secrets) : null;
  const data = { name: parsed.name, kind, enabled: parsed.enabled, config: config as object, secret, credentialId };
  try {
    if (existing) {
      await prisma.auditExport.update({ where: { id: existing.id }, data: { ...data, failures: 0, lastError: null } });
      return { id: existing.id };
    }
    const created = await prisma.auditExport.create({ data: { ...data, cursorAt: parsed.start === 'now' ? new Date(now) : null, cursorId: null } });
    return { id: created.id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new AuditExportError('auditExport.error.exists');
    throw error;
  }
}

export async function deleteAuditExport(id: string): Promise<AuditExport | null> {
  const row = await prisma.auditExport.findUnique({ where: { id } });
  if (!row) return null;
  await prisma.auditExport.delete({ where: { id } });
  return row;
}

export async function setAuditExportEnabled(id: string, enabled: boolean): Promise<AuditExport | null> {
  const row = await prisma.auditExport.findUnique({ where: { id } });
  if (!row) return null;
  return prisma.auditExport.update({ where: { id }, data: { enabled, ...(enabled ? { failures: 0, lastError: null } : {}) } });
}

async function enrich(events: RawAuditEvent[]): Promise<AuditRecord[]> {
  const projectIds = [...new Set(events.map((event) => event.projectId).filter((value): value is string => Boolean(value)))];
  const userIds = [...new Set(events.map((event) => event.userId).filter((value): value is string => Boolean(value)))];
  const [projects, users] = await Promise.all([
    projectIds.length ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, slug: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : Promise.resolve([]),
  ]);
  const projectMap = new Map(projects.map((project) => [project.id, project.slug]));
  const userMap = new Map(users.map((user) => [user.id, user.email]));
  return events.map((event) => toRecord(event, projectMap, userMap));
}

const ensured = new Set<string>();

export function forgetEnsuredTables(): void {
  ensured.clear();
}

function hecUrl(value: string): string {
  const url = new URL(value);
  if (url.pathname === '' || url.pathname === '/') url.pathname = '/services/collector/event';
  return url.toString();
}

async function postText(url: string, body: string, headers: Record<string, string>): Promise<Response> {
  const response = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  if (response.status >= 300) {
    const text = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }
  return response;
}

function sendSyslog(config: Extract<AuditExportConfig, { kind: 'syslog' }>, records: AuditRecord[], host: string): Promise<void> {
  const payload = records.map((record) => octetFrame(syslogMessage(record, config, host, String(process.pid)))).join('');
  return new Promise<void>((resolve, reject) => {
    const socket = config.tls
      ? tlsConnect({ host: config.host, port: config.port, servername: isIP(config.host) ? undefined : config.host, ca: config.ca || undefined })
      : tcpConnect({ host: config.host, port: config.port });
    const timer = setTimeout(() => socket.destroy(new Error('syslog server did not answer in 20 seconds')), 20_000);
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once(config.tls ? 'secureConnect' : 'connect', () => {
      socket.end(payload, () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
}

async function send(row: Pick<AuditExport, 'credentialId' | 'secret'>, config: AuditExportConfig, records: AuditRecord[], now: number): Promise<void> {
  if (!records.length) return;
  switch (config.kind) {
    case 'gcs':
      await uploadText(row.credentialId, config.bucket, objectName(config.prefix, records), ndjson(records), 'application/x-ndjson');
      return;
    case 's3':
      await s3Create(row.credentialId, config.bucket, objectName(config.prefix, records), ndjson(records), 'application/x-ndjson');
      return;
    case 'azblob':
      await blobCreate(row.credentialId, config, objectName(config.prefix, records), ndjson(records), 'application/x-ndjson');
      return;
    case 'bigquery': {
      const key = `${row.credentialId}|${config.project}.${config.dataset}.${config.table}`;
      if (!ensured.has(key)) {
        await ensureTable(row.credentialId, config.project, config.dataset, config.table, BIGQUERY_SCHEMA, 'at');
        ensured.add(key);
      }
      await insertRows(row.credentialId, config.project, config.dataset, config.table, bigQueryRows(records));
      return;
    }
    case 'webhook': {
      const { body, contentType } = webhookPayload(records, config.format);
      const timestamp = String(Math.floor(now / 1000));
      const headers: Record<string, string> = {
        ...Object.fromEntries(config.headers.map((header) => [header.name.toLowerCase(), header.value])),
        'content-type': contentType,
        'x-wizmoni-event': 'audit',
        'x-wizmoni-delivery': `${records[0].id}..${records[records.length - 1].id}`,
        'x-wizmoni-timestamp': timestamp,
      };
      const secrets = readSecrets(row.secret);
      if (secrets.auth) headers[config.authHeader.toLowerCase()] = secrets.auth;
      if (secrets.token) headers['x-wizmoni-signature'] = webhookSignature(secrets.token, timestamp, body);
      await postText(config.url, body, headers);
      return;
    }
    case 'splunk': {
      const token = readSecrets(row.secret).token;
      if (!token) throw new AuditExportError('auditExport.error.secret');
      const response = await postText(hecUrl(config.url), splunkBody(records, config, sourceHost()), { authorization: `Splunk ${token}`, 'content-type': 'application/json' });
      const answer = (await response.json().catch(() => null)) as { code?: number; text?: string } | null;
      if (answer && typeof answer.code === 'number' && answer.code !== 0) throw new Error(`Splunk answered ${answer.code}: ${answer.text ?? ''}`);
      return;
    }
    case 'syslog':
      await sendSyslog(config, records, sourceHost());
      return;
  }
}

const running = new Set<string>();

export interface ExportRun {
  sent: number;
  batches: number;
  busy?: boolean;
  error?: string;
}

export async function runAuditExport(id: string, now = Date.now()): Promise<ExportRun> {
  if (running.has(id)) return { sent: 0, batches: 0, busy: true };
  running.add(id);
  try {
    const row = await prisma.auditExport.findUnique({ where: { id } });
    if (!row) throw new AuditExportError('auditExport.error.missing');
    const config = parseConfig(row);
    const until = new Date(now - EXPORT_SETTLE_MS);
    let cursorAt = row.cursorAt;
    let cursorId = row.cursorId;
    let sent = 0;
    let batches = 0;
    try {
      while (batches < EXPORT_MAX_BATCHES) {
        const events = await prisma.auditEvent.findMany({ where: afterCursor(cursorAt, cursorId, until), orderBy: [{ at: 'asc' }, { id: 'asc' }], take: EXPORT_BATCH });
        if (!events.length) break;
        await send(row, config, await enrich(events), now);
        const last = events[events.length - 1];
        cursorAt = last.at;
        cursorId = last.id;
        sent += events.length;
        batches += 1;
        await prisma.auditExport.update({ where: { id }, data: { cursorAt, cursorId, exported: { increment: events.length }, lastSuccessAt: new Date(now), lastRunAt: new Date(now), failures: 0, lastError: null } });
        if (events.length < EXPORT_BATCH) break;
      }
      if (!batches) await prisma.auditExport.update({ where: { id }, data: { lastRunAt: new Date(now), lastSuccessAt: new Date(now), failures: 0, lastError: null } });
      return { sent, batches };
    } catch (error) {
      const message = error instanceof AuditExportError ? error.key : describeError(error);
      const failures = batches > 0 ? 1 : row.failures + 1;
      await prisma.auditExport.update({ where: { id }, data: { lastRunAt: new Date(now), failures, lastError: message } }).catch(() => undefined);
      if (failures === EXPORT_ALERT_FAILURES) await audit('auditExport.failing', { name: row.name, kind: row.kind, destination: destinationOf(config), error: message });
      return { sent, batches, error: message };
    }
  } finally {
    running.delete(id);
  }
}

export async function testAuditExport(id: string, user: string | null, now = Date.now()): Promise<void> {
  const row = await prisma.auditExport.findUnique({ where: { id } });
  if (!row) throw new AuditExportError('auditExport.error.missing');
  await send(row, parseConfig(row), [testRecord(now, user)], now);
}

export function isExportRunning(id: string): boolean {
  return running.has(id);
}

export async function exportTick(now = Date.now()): Promise<void> {
  const rows = await prisma.auditExport.findMany({ where: { enabled: true }, select: { id: true, enabled: true, failures: true, lastRunAt: true } });
  for (const row of rows) {
    if (!isDue(row, now)) continue;
    await runAuditExport(row.id, now);
  }
}
