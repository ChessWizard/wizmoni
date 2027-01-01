import { z } from 'zod';
import type { CloudId } from '../providers/registry';

export const AUDIT_EXPORT_KINDS = ['gcs', 'bigquery', 's3', 'azblob', 'webhook', 'splunk', 'syslog'] as const;
export type AuditExportKind = (typeof AUDIT_EXPORT_KINDS)[number];

const EXPORT_CLOUD: Partial<Record<AuditExportKind, CloudId>> = { gcs: 'gcp', bigquery: 'gcp', s3: 'aws', azblob: 'azure' };

/** The cloud whose connection opens a destination; null for the ones that need none. */
export const exportCloud = (kind: AuditExportKind): CloudId | null => EXPORT_CLOUD[kind] ?? null;

export const AUDIT_EXPORT_START = ['now', 'all'] as const;
export type AuditExportStart = (typeof AUDIT_EXPORT_START)[number];
export const SYSLOG_FACILITIES = { auth: 4, authpriv: 10, audit: 13, local0: 16, local1: 17, local2: 18, local3: 19, local4: 20, local5: 21, local6: 22, local7: 23 } as const;
export type SyslogFacility = keyof typeof SYSLOG_FACILITIES;
export const EXPORT_BATCH = 500;
export const EXPORT_SETTLE_MS = 15_000;
export const EXPORT_MAX_BATCHES = 20;
export const EXPORT_ALERT_FAILURES = 5;

const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,59}$/u;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;
const S3_BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const STORAGE_ACCOUNT = /^[a-z0-9]{3,24}$/;
const BLOB_CONTAINER = /^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const GCP_PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$|^[a-z0-9.-]+:[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET = /^[A-Za-z0-9_]{1,1024}$/;
const TABLE = /^[A-Za-z0-9_]{1,1024}$/;
const HEADER = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const RESERVED_HEADERS = new Set(['content-type', 'content-length', 'host', 'authorization', 'x-wizmoni-signature', 'x-wizmoni-timestamp', 'x-wizmoni-event', 'x-wizmoni-delivery']);

const httpsUrl = (message: string) =>
  z
    .string()
    .trim()
    .max(2000, message)
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
      } catch {
        return false;
      }
    }, message);

const headerSchema = z.object({
  name: z.string().trim().regex(HEADER, 'auditExport.error.header').refine((value) => !RESERVED_HEADERS.has(value.toLowerCase()), 'auditExport.error.headerReserved'),
  value: z.string().max(2000, 'auditExport.error.header'),
});

const prefixSchema = z
  .string()
  .trim()
  .max(200, 'auditExport.error.prefix')
  .regex(/^[A-Za-z0-9._\-/]*$/, 'auditExport.error.prefix')
  .transform((value) => value.replace(/^\/+|\/+$/g, ''))
  .default('wizmoni/audit');

export const gcsConfigSchema = z.object({
  kind: z.literal('gcs'),
  bucket: z.string().trim().regex(BUCKET, 'auditExport.error.bucket'),
  prefix: prefixSchema,
});

export const s3ConfigSchema = z.object({
  kind: z.literal('s3'),
  bucket: z.string().trim().regex(S3_BUCKET, 'auditExport.error.bucket'),
  prefix: prefixSchema,
});

export const azblobConfigSchema = z.object({
  kind: z.literal('azblob'),
  account: z.string().trim().regex(STORAGE_ACCOUNT, 'auditExport.error.account'),
  container: z.string().trim().regex(BLOB_CONTAINER, 'auditExport.error.container'),
  prefix: prefixSchema,
});

export const bigqueryConfigSchema = z.object({
  kind: z.literal('bigquery'),
  project: z.string().trim().regex(GCP_PROJECT, 'auditExport.error.project'),
  dataset: z.string().trim().regex(DATASET, 'auditExport.error.dataset'),
  table: z.string().trim().regex(TABLE, 'auditExport.error.table').default('wizmoni_audit'),
  location: z.string().trim().max(40).regex(/^[A-Za-z0-9-]*$/, 'auditExport.error.location').default(''),
});

export const webhookConfigSchema = z.object({
  kind: z.literal('webhook'),
  url: httpsUrl('auditExport.error.url'),
  format: z.enum(['ndjson', 'json']).default('ndjson'),
  headers: z.array(headerSchema).max(10, 'auditExport.error.header').default([]),
  authHeader: z
    .string()
    .trim()
    .regex(HEADER, 'auditExport.error.authHeader')
    .refine((value) => value.toLowerCase() === 'authorization' || !RESERVED_HEADERS.has(value.toLowerCase()), 'auditExport.error.authHeader')
    .default('Authorization'),
});

export const splunkConfigSchema = z.object({
  kind: z.literal('splunk'),
  url: httpsUrl('auditExport.error.url'),
  index: z.string().trim().max(80).regex(/^[A-Za-z0-9_-]*$/, 'auditExport.error.index').default(''),
  sourcetype: z.string().trim().min(1).max(80).default('wizmoni:audit'),
  source: z.string().trim().min(1).max(80).default('wizmoni'),
});

export const syslogConfigSchema = z.object({
  kind: z.literal('syslog'),
  host: z
    .string()
    .trim()
    .min(1, 'auditExport.error.host')
    .max(253, 'auditExport.error.host')
    .regex(/^[A-Za-z0-9.:\-[\]]+$/, 'auditExport.error.host'),
  port: z.coerce.number().int().min(1, 'auditExport.error.port').max(65535, 'auditExport.error.port'),
  tls: z.boolean().default(true),
  facility: z.enum(Object.keys(SYSLOG_FACILITIES) as [SyslogFacility, ...SyslogFacility[]]).default('audit'),
  appName: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[!-~]+$/, 'auditExport.error.appName')
    .default('wizmoni'),
  ca: z.string().max(20_000).default(''),
});

export const auditExportConfigSchema = z.discriminatedUnion('kind', [gcsConfigSchema, bigqueryConfigSchema, s3ConfigSchema, azblobConfigSchema, webhookConfigSchema, splunkConfigSchema, syslogConfigSchema]);
export type AuditExportConfig = z.infer<typeof auditExportConfigSchema>;

export const auditExportInputSchema = z
  .object({
    name: z.string().trim().regex(NAME, 'auditExport.error.name'),
    enabled: z.boolean().default(true),
    config: auditExportConfigSchema,
    secret: z.string().max(4000).default(''),
    authValue: z.string().max(4000).default(''),
    clearSecrets: z.boolean().default(false),
    credentialId: z.string().nullable().default(null),
    start: z.enum(AUDIT_EXPORT_START).default('now'),
  })
  .superRefine((value, context) => {
    if (value.config.kind === 'syslog' && value.config.ca && value.config.ca !== 'set' && !value.config.ca.includes('-----BEGIN CERTIFICATE-----')) context.addIssue({ code: 'custom', path: ['config', 'ca'], message: 'auditExport.error.ca' });
  });
export type AuditExportInput = z.input<typeof auditExportInputSchema>;
export type AuditExportParsed = z.output<typeof auditExportInputSchema>;

export interface ExportSecrets {
  token?: string;
  auth?: string;
}

export function mergeSecrets(kind: AuditExportKind, previous: ExportSecrets | null, sameKind: boolean, input: { secret: string; authValue: string; clearSecrets: boolean }): ExportSecrets {
  const kept = sameKind && !input.clearSecrets ? (previous ?? {}) : {};
  const token = input.secret.trim() || kept.token;
  const auth = kind === 'webhook' ? input.authValue.trim() || kept.auth : undefined;
  const out: ExportSecrets = {};
  if (secretUse(kind) && token) out.token = token;
  if (auth) out.auth = auth;
  return out;
}

export function needsSecret(kind: AuditExportKind): boolean {
  return kind === 'splunk';
}

export function secretUse(kind: AuditExportKind): 'signing' | 'token' | null {
  if (kind === 'webhook') return 'signing';
  if (kind === 'splunk') return 'token';
  return null;
}

export function destinationOf(config: AuditExportConfig): string {
  switch (config.kind) {
    case 'gcs':
      return `gs://${config.bucket}/${config.prefix ? `${config.prefix}/` : ''}`;
    case 'bigquery':
      return `${config.project}.${config.dataset}.${config.table}`;
    case 's3':
      return `s3://${config.bucket}/${config.prefix ? `${config.prefix}/` : ''}`;
    case 'azblob':
      return `${config.account}/${config.container}/${config.prefix ? `${config.prefix}/` : ''}`;
    case 'webhook':
    case 'splunk':
      try {
        const url = new URL(config.url);
        return `${url.protocol}//${url.host}${url.pathname}`;
      } catch {
        return config.url;
      }
    case 'syslog':
      return `${config.tls ? 'tls' : 'tcp'}://${config.host}:${config.port}`;
  }
}

export interface AuditRecord {
  id: string;
  at: string;
  kind: string;
  projectId: string | null;
  project: string | null;
  userId: string | null;
  user: string | null;
  detail: Record<string, unknown>;
}

export interface RawAuditEvent {
  id: string;
  at: Date;
  kind: string;
  projectId: string | null;
  userId: string | null;
  detail: unknown;
}

export function toRecord(event: RawAuditEvent, projects: Map<string, string>, users: Map<string, string>): AuditRecord {
  const detail = event.detail && typeof event.detail === 'object' && !Array.isArray(event.detail) ? (event.detail as Record<string, unknown>) : { value: event.detail ?? null };
  return {
    id: event.id,
    at: event.at.toISOString(),
    kind: event.kind,
    projectId: event.projectId,
    project: event.projectId ? (projects.get(event.projectId) ?? null) : null,
    userId: event.userId,
    user: event.userId ? (users.get(event.userId) ?? null) : null,
    detail,
  };
}

export function ndjson(records: AuditRecord[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + (records.length ? '\n' : '');
}

export function jsonArray(records: AuditRecord[]): string {
  return JSON.stringify(records);
}

export function webhookPayload(records: AuditRecord[], format: 'ndjson' | 'json'): { body: string; contentType: string } {
  return format === 'json' ? { body: jsonArray(records), contentType: 'application/json' } : { body: ndjson(records), contentType: 'application/x-ndjson' };
}

export function splunkBody(records: AuditRecord[], config: Pick<z.infer<typeof splunkConfigSchema>, 'index' | 'sourcetype' | 'source'>, host: string): string {
  return records
    .map((record) =>
      JSON.stringify({
        time: Date.parse(record.at) / 1000,
        host,
        source: config.source,
        sourcetype: config.sourcetype,
        ...(config.index ? { index: config.index } : {}),
        event: record,
      }),
    )
    .join('\n');
}

export function bigQueryRows(records: AuditRecord[]): { insertId: string; json: Record<string, unknown> }[] {
  return records.map((record) => ({
    insertId: record.id,
    json: { id: record.id, at: record.at, kind: record.kind, project_id: record.projectId, project: record.project, user_id: record.userId, user: record.user, detail: JSON.stringify(record.detail) },
  }));
}

export const BIGQUERY_SCHEMA = [
  { name: 'id', type: 'STRING', mode: 'REQUIRED' },
  { name: 'at', type: 'TIMESTAMP', mode: 'REQUIRED' },
  { name: 'kind', type: 'STRING', mode: 'REQUIRED' },
  { name: 'project_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'project', type: 'STRING', mode: 'NULLABLE' },
  { name: 'user_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'user', type: 'STRING', mode: 'NULLABLE' },
  { name: 'detail', type: 'STRING', mode: 'NULLABLE' },
] as const;

export function objectName(prefix: string, records: AuditRecord[]): string {
  const first = records[0];
  const at = new Date(first ? first.at : 0).toISOString();
  const day = at.slice(0, 10).replace(/-/g, '/');
  const stamp = at.slice(11, 19).replace(/:/g, '');
  return `${prefix ? `${prefix}/` : ''}${day}/${stamp}-${first?.id ?? 'empty'}.ndjson`;
}

function syslogField(value: string, max: number): string {
  const clean = value.replace(/[^!-~]/g, '_');
  return clean ? clean.slice(0, max) : '-';
}

export function syslogMessage(record: AuditRecord, config: { facility: SyslogFacility; appName: string }, host: string, procId: string): string {
  const severity = /fail|denied|blocked|error|delete|revoke|disable/i.test(record.kind) ? 4 : 5;
  const pri = SYSLOG_FACILITIES[config.facility] * 8 + severity;
  return `<${pri}>1 ${record.at} ${syslogField(host, 255)} ${syslogField(config.appName, 48)} ${syslogField(procId, 128)} ${syslogField(record.kind, 32)} - ${JSON.stringify(record)}`;
}

export function octetFrame(message: string): string {
  return `${new TextEncoder().encode(message).length} ${message}`;
}

export function backoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(60 * 60_000, 60_000 * 2 ** Math.min(failures - 1, 6));
}

export function isDue(row: { enabled: boolean; failures: number; lastRunAt: Date | null }, now: number): boolean {
  if (!row.enabled) return false;
  if (!row.lastRunAt || row.failures === 0) return true;
  return now - row.lastRunAt.getTime() >= backoffMs(row.failures);
}

export function testRecord(now: number, user: string | null): AuditRecord {
  return { id: `test-${now.toString(36)}`, at: new Date(now).toISOString(), kind: 'auditExport.test', projectId: null, project: null, userId: null, user, detail: { message: 'wizmoni audit export test' } };
}
