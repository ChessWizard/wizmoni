import type { SecurityItem } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { expiryHits } from '@/core/certs/alerts';
import type { ExpiryAlert, ExpirySteps } from '@/core/certs/types';
import { DAY_MS, effectiveSteps, expiryLevel, readAlert, stepsFrom } from '@/core/certs/types';
import { describeError } from '@/core/format/errors';
import type { EvaluatedHit } from '@/core/rules/catalog';
import { effectiveParams, ruleByKey } from '@/core/rules/catalog';
import { awsMachineKey } from '@/core/cloudsec/exposure';
import type { HostTarget } from '@/core/hosts/target';
import { azureHostId, hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import type { ItemState, SecurityKind } from '@/core/security/inventory';
import { isAccepted, isSecurityKind, ownLimit, securityHits, stateOf } from '@/core/security/inventory';
import type { DeclaredPort, PortRisk } from '@/core/security/ports';
import { declaredRisk, instanceKey, portsInConfig } from '@/core/security/ports';
import type { SecurityScan, SecuritySettings, SecuritySettingsInput } from '@/core/security/settings';
import { readSecuritySettings } from '@/core/security/settings';
import { cloudAccounts } from '@/services/cloud/accounts';
import { accountExposures } from '@/services/cloudsec/exposure';
import { prisma } from '@/services/db/client';
import { serviceAccountKey } from '@/services/gcp/security';
import { refreshUploadedExpiry, uploadedExpiries } from '@/services/certs/store';
import { RESOLVE_AFTER, reconcileScope, ruleOverrides } from '@/services/insights/findings';
import type { InventoryItem } from './inventory';
import { localInventory } from './inventory';

export const SCAN_EVERY_MS = 24 * 3_600_000;

const running = new Map<string, Promise<SecurityOutcome>>();

export interface SecurityOutcome {
  found: number;
  accounts: number;
  errors: { account: string; error: string }[];
}

export async function securitySettings(projectId: string): Promise<SecuritySettings> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { securitySettings: true } });
  return readSecuritySettings(project?.securitySettings);
}

export async function patchSecuritySettings(projectId: string, patch: Partial<SecuritySettings>): Promise<void> {
  await prisma.$executeRaw`UPDATE "Project" SET "securitySettings" = coalesce("securitySettings", '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb WHERE id = ${projectId}`;
}

export async function saveSecuritySettings(projectId: string, input: SecuritySettingsInput, now = Date.now()): Promise<SecuritySettings> {
  const current = await securitySettings(projectId);
  const next: SecuritySettings = { ...current, ...input };
  await patchSecuritySettings(projectId, input);
  if (!next.exposureScan) await prisma.securityItem.deleteMany({ where: { projectId, kind: 'open-port' } });
  await refreshInventory(projectId, now);
  await evaluateSecurity(projectId, now);
  return next;
}

function changedAtOf(detail: Record<string, unknown>): number | null {
  return typeof detail.changedAt === 'number' ? detail.changedAt : null;
}

function factsOf(kind: SecurityKind, detail: Record<string, unknown>, expiresAt: number | null) {
  return { kind, expiresAt, changedAt: changedAtOf(detail), risk: (detail.risk as PortRisk | undefined) ?? null, disabled: detail.disabled === true, limitDays: ownLimit(detail) };
}

const IAM_FIELDS = ['source', 'validAfter', 'validBefore', 'disabled', 'keyType', 'keyOrigin', 'changedAt', 'iamError'];

async function store(projectId: string, items: InventoryItem[], keep: (row: SecurityItem) => boolean, settings: SecuritySettings, now: number): Promise<void> {
  const existing = await prisma.securityItem.findMany({ where: { projectId } });
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    const previous = byKey.get(item.key);
    let detail = item.detail;
    let expiresAt = item.expiresAt;
    if (item.kind === 'sa-key' && previous && detail.source !== 'iam') {
      const old = previous.detail as Record<string, unknown>;
      if (old.keyId === detail.keyId) {
        const failure = typeof detail.iamError === 'string' && detail.iamError ? { iamError: detail.iamError } : {};
        detail = { ...detail, ...Object.fromEntries(IAM_FIELDS.filter((field) => field in old).map((field) => [field, old[field]])), ...failure };
        expiresAt = previous.expiresAt?.getTime() ?? null;
      }
    }
    const severity = stateOf(factsOf(item.kind, detail, expiresAt), settings, now).severity;
    const data = {
      kind: item.kind,
      severity,
      name: item.name.slice(0, 300),
      account: item.account.slice(0, 300),
      resourceId: item.resourceId,
      credentialId: item.credentialId,
      detail: detail as Prisma.InputJsonValue,
      expiresAt: expiresAt === null ? null : new Date(expiresAt),
      lastSeenAt: new Date(now),
    };
    if (previous) await prisma.securityItem.update({ where: { id: previous.id }, data });
    else await prisma.securityItem.create({ data: { ...data, projectId, key: item.key, firstSeenAt: new Date(now) } });
  }
  const stale = existing.filter((row) => !seen.has(row.key) && !keep(row)).map((row) => row.id);
  if (stale.length) await prisma.securityItem.deleteMany({ where: { id: { in: stale } } });
}

function declaredAt(host: HostTarget): string | null {
  if (host.type === 'gce') return instanceKey(host.project, host.zone, host.instance);
  if (host.type === 'aws_ec2') return awsMachineKey(host.region, host.name);
  return host.type === 'azure_vm' ? azureHostId(host).toLowerCase() : null;
}

async function declaredPorts(projectId: string): Promise<Map<string, DeclaredPort[]>> {
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true } });
  const out = new Map<string, DeclaredPort[]>();
  for (const resource of resources) {
    const host = hostOf(resource.kind as ResourceKind, resource.config);
    const key = declaredAt(host);
    if (!key) continue;
    const list = out.get(key) ?? [];
    for (const item of portsInConfig(resource.config)) list.push({ port: item.port, resourceId: resource.id, resourceName: resource.name, risk: declaredRisk(item.field) });
    out.set(key, list);
  }
  return out;
}

function parseTime(value: string | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

async function refreshKeys(items: InventoryItem[]): Promise<void> {
  for (const item of items) {
    if (item.kind !== 'sa-key' || !item.credentialId) continue;
    const email = typeof item.detail.email === 'string' ? item.detail.email : '';
    const keyId = typeof item.detail.keyId === 'string' ? item.detail.keyId : '';
    if (!email || !keyId) continue;
    try {
      const info = await serviceAccountKey(item.credentialId, email, keyId, typeof item.detail.project === 'string' ? item.detail.project : null);
      const validAfter = parseTime(info.validAfterTime);
      const validBefore = parseTime(info.validBeforeTime);
      item.detail = { ...item.detail, source: 'iam', validAfter, validBefore, disabled: info.disabled === true, keyType: info.keyType ?? null, keyOrigin: info.keyOrigin ?? null, changedAt: validAfter ?? item.detail.changedAt, iamError: null };
      item.expiresAt = validBefore !== null && new Date(validBefore).getUTCFullYear() < 9999 ? validBefore : null;
    } catch (error) {
      item.detail = { ...item.detail, iamError: describeError(error).slice(0, 300) };
    }
  }
}

function attention(items: SecurityItem[], settings: SecuritySettings, now: number): number {
  return items.filter((row) => isSecurityKind(row.kind) && !isAccepted({ acceptedAt: row.acceptedAt?.getTime() ?? null, acceptedUntil: row.acceptedUntil?.getTime() ?? null }, now) && stateOf(factsOf(row.kind as SecurityKind, row.detail as Record<string, unknown>, row.expiresAt?.getTime() ?? null), settings, now).severity !== 'OK').length;
}

export function scanSecurity(projectId: string, now = Date.now()): Promise<SecurityOutcome> {
  const busy = running.get(projectId);
  if (busy) return busy;
  const work = takeInventory(projectId, now).finally(() => running.delete(projectId));
  running.set(projectId, work);
  return work;
}

async function takeInventory(projectId: string, now: number): Promise<SecurityOutcome> {
  const settings = await securitySettings(projectId);
  const local = await localInventory(projectId);
  const errors: SecurityOutcome['errors'] = [];
  const failed = new Set<string>();
  const exposures: InventoryItem[] = [];
  let accounts = 0;
  if (settings.exposureScan) {
    const [targets, declared] = await Promise.all([cloudAccounts(projectId), declaredPorts(projectId)]);
    accounts = targets.length;
    for (const target of targets) {
      try {
        for (const exposure of await accountExposures(target, declared)) {
          exposures.push({
            key: exposure.key,
            kind: 'open-port',
            name: exposure.instance,
            account: exposure.project,
            resourceId: exposure.resourceIds[0] ?? null,
            credentialId: null,
            detail: { ...exposure, key: undefined, source: target.label },
            expiresAt: null,
          });
        }
      } catch (error) {
        failed.add(target.label);
        errors.push({ account: target.label, error: describeError(error).slice(0, 500) });
      }
    }
  }
  await refreshKeys(local);
  await store(projectId, [...local, ...exposures], (row) => row.kind === 'open-port' && settings.exposureScan && failed.has(String((row.detail as { source?: string }).source ?? row.account)), settings, now);
  const rows = await prisma.securityItem.findMany({ where: { projectId } });
  const scan: SecurityScan = { at: now, found: attention(rows, settings, now), accounts, errors };
  await patchSecuritySettings(projectId, { lastScan: scan });
  await evaluateSecurity(projectId, now);
  return { found: scan.found, accounts, errors };
}

export async function refreshInventory(projectId: string, now = Date.now()): Promise<void> {
  const settings = await securitySettings(projectId);
  await store(projectId, await localInventory(projectId), (row) => row.kind === 'open-port', settings, now);
  await refreshUploadedExpiry(projectId).catch(() => undefined);
}

const CERT_KINDS = new Set<string>(['client-cert', 'ca-cert']);

export async function certExpirySteps(projectId: string): Promise<ExpirySteps | null> {
  const rule = ruleByKey('cert.expiry');
  if (!rule) return null;
  const override = (await ruleOverrides(projectId))['cert.expiry'];
  if (override && override.enabled === false) return null;
  return stepsFrom(effectiveParams(rule, override) as Partial<ExpirySteps>);
}

function certState(expiresAt: number | null, steps: ExpirySteps, now: number): ItemState {
  const daysLeft = expiresAt === null ? null : Math.floor((expiresAt - now) / DAY_MS);
  const base = { daysLeft, ageDays: null, limitDays: null };
  if (expiresAt === null) return { ...base, state: 'ok', severity: 'OK' };
  if (expiresAt <= now) return { ...base, state: 'expired', severity: 'CRIT' };
  const level = expiryLevel((expiresAt - now) / DAY_MS, steps);
  if (level === 'CRIT' || level === 'WARN') return { ...base, state: 'expiring', severity: level };
  return { ...base, state: 'ok', severity: 'OK' };
}

function customExpiry(row: SecurityItem, alert: ExpiryAlert, now: number): EvaluatedHit[] {
  if (alert.mode !== 'custom' || !row.expiresAt) return [];
  const days = (row.expiresAt.getTime() - now) / DAY_MS;
  const level = expiryLevel(days, alert);
  if (!level) return [];
  const evidence = { kind: row.kind, account: row.account, ...(row.detail as Record<string, unknown>), expiresAt: row.expiresAt.toISOString(), steps: alert };
  return [{ ruleKey: 'security.expiry', subject: row.key, severity: level, params: { name: row.name, account: row.account, date: row.expiresAt.toISOString().slice(0, 10), days: Math.max(0, Math.floor(days)) }, evidence }];
}

function certHits(row: SecurityItem, steps: ExpirySteps | null, now: number): EvaluatedHit[] {
  if (!steps || !row.expiresAt) return [];
  const own = effectiveSteps(steps, readAlert(row.alerts));
  if (!own) return [];
  const detail = row.detail as Record<string, unknown>;
  return expiryHits({
    subject: row.key,
    address: row.name,
    certSubject: typeof detail.subject === 'string' ? detail.subject : null,
    issuer: typeof detail.issuer === 'string' ? detail.issuer : null,
    validTo: row.expiresAt.toISOString(),
    daysLeft: (row.expiresAt.getTime() - now) / DAY_MS,
    steps: own,
    evidence: { kind: row.kind, field: detail.field ?? null, fingerprint: detail.fingerprint ?? null, basis: detail.basis ?? null },
  }).map((hit) => ({ ...hit, ruleKey: 'cert.expiry' }));
}

async function uploadedHits(projectId: string, steps: ExpirySteps | null, now: number): Promise<{ hits: EvaluatedHit[]; fingerprints: Set<string> }> {
  const uploads = await uploadedExpiries(projectId);
  const fingerprints = new Set(uploads.map((item) => item.fingerprint).filter((item): item is string => Boolean(item)));
  if (!steps) return { hits: [], fingerprints };
  const hits: EvaluatedHit[] = [];
  for (const item of uploads) {
    const own = effectiveSteps(steps, item.alert);
    if (!own || !item.validTo) continue;
    hits.push(
      ...expiryHits({
        subject: `certificate:${item.id}`,
        address: item.name,
        certSubject: item.subject,
        issuer: item.issuer,
        validTo: item.validTo,
        daysLeft: (Date.parse(item.validTo) - now) / DAY_MS,
        steps: own,
        evidence: { kind: item.kind, certificateId: item.id, fingerprint: item.fingerprint, usage: item.usage },
      }).map((hit) => ({ ...hit, ruleKey: 'cert.expiry' })),
    );
  }
  return { hits, fingerprints };
}

export async function setSecurityItemAlert(projectId: string, id: string, alert: ExpiryAlert | null, now = Date.now()): Promise<{ name: string } | null> {
  const row = await prisma.securityItem.findFirst({ where: { id, projectId } });
  if (!row) return null;
  await prisma.securityItem.update({ where: { id }, data: { alerts: alert === null ? Prisma.DbNull : (alert as unknown as Prisma.InputJsonValue) } });
  await evaluateSecurity(projectId, now);
  return { name: row.name };
}

export async function evaluateSecurity(projectId: string, now = Date.now()): Promise<void> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true, name: true, securitySettings: true, resources: { select: { id: true, name: true } } } });
  if (!project) return;
  const settings = readSecuritySettings(project.securitySettings);
  const rows = await prisma.securityItem.findMany({ where: { projectId } });
  const known = new Map(project.resources.map((resource) => [resource.id, resource.name]));
  const groups = new Map<string | null, SecurityItem[]>([[null, []], ...project.resources.map((resource) => [resource.id, []] as [string, SecurityItem[]])]);
  for (const row of rows) {
    const owner = row.resourceId && known.has(row.resourceId) ? row.resourceId : null;
    groups.get(owner)?.push(row);
  }
  const steps = await certExpirySteps(projectId);
  const uploaded = await uploadedHits(projectId, steps, now);
  for (const [resourceId, list] of groups) {
    const accepted = (row: SecurityItem) => isAccepted({ acceptedAt: row.acceptedAt?.getTime() ?? null, acceptedUntil: row.acceptedUntil?.getTime() ?? null }, now);
    const alertOf = new Map(list.map((row) => [row.key, readAlert(row.alerts)]));
    const plain = securityHits(
      list.filter((row) => isSecurityKind(row.kind) && !CERT_KINDS.has(row.kind)).map((row) => ({
        key: row.key,
        kind: row.kind as SecurityKind,
        name: row.name,
        account: row.account,
        detail: row.detail as Record<string, unknown>,
        expiresAt: row.expiresAt?.getTime() ?? null,
        changedAt: changedAtOf(row.detail as Record<string, unknown>),
        acceptedAt: row.acceptedAt?.getTime() ?? null,
        acceptedUntil: row.acceptedUntil?.getTime() ?? null,
      })),
      settings,
      now,
    ).filter((hit) => {
      const alert = alertOf.get(hit.subject);
      return !alert || alert.mode === 'default' || hit.ruleKey !== 'security.expiry';
    });
    const custom = list.filter((row) => !CERT_KINDS.has(row.kind) && !accepted(row)).flatMap((row) => {
      const alert = alertOf.get(row.key);
      return alert?.mode === 'custom' ? customExpiry(row, alert, now) : [];
    });
    const certs = list
      .filter((row) => CERT_KINDS.has(row.kind) && !accepted(row))
      .filter((row) => {
        const fingerprint = (row.detail as Record<string, unknown>).fingerprint;
        return !(typeof fingerprint === 'string' && uploaded.fingerprints.has(fingerprint));
      })
      .flatMap((row) => certHits(row, steps, now));
    const hits: EvaluatedHit[] = [...plain, ...custom, ...certs, ...(resourceId === null ? uploaded.hits : [])];
    await reconcileScope({ projectId, projectSlug: project.slug, source: 'security', scopeKey: `security:${resourceId ?? 'project'}`, resourceId, resourceName: resourceId ? known.get(resourceId) ?? project.name : project.name, hits });
  }
}

export async function securityTick(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, securitySettings: true } });
  for (const project of projects) {
    try {
      const settings = readSecuritySettings(project.securitySettings);
      if (!settings.lastScan || now - settings.lastScan.at >= SCAN_EVERY_MS) {
        await scanSecurity(project.id, now);
      } else {
        await refreshInventory(project.id, now);
        await evaluateSecurity(project.id, now);
      }
    } catch {
      continue;
    }
  }
}

export interface SecurityRow extends ItemState {
  id: string;
  key: string;
  kind: SecurityKind;
  name: string;
  account: string;
  resourceId: string | null;
  credentialId: string | null;
  detail: Record<string, unknown>;
  expiresAt: number | null;
  changedAt: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
  accepted: boolean;
  acceptedAt: number | null;
  acceptedBy: string | null;
  acceptedUntil: number | null;
  note: string | null;
  alert: ExpiryAlert | null;
}

const ORDER: Record<string, number> = { CRIT: 0, WARN: 1, OK: 2 };

export async function securityRows(projectId: string, now = Date.now()): Promise<SecurityRow[]> {
  const [rows, settings, steps] = await Promise.all([prisma.securityItem.findMany({ where: { projectId } }), securitySettings(projectId), certExpirySteps(projectId)]);
  return rows
    .filter((row) => isSecurityKind(row.kind))
    .map((row) => {
      const detail = row.detail as Record<string, unknown>;
      const kind = row.kind as SecurityKind;
      const expiresAt = row.expiresAt?.getTime() ?? null;
      const acceptedAt = row.acceptedAt?.getTime() ?? null;
      const acceptedUntil = row.acceptedUntil?.getTime() ?? null;
      const alert = readAlert(row.alerts);
      const certSteps = CERT_KINDS.has(kind) ? effectiveSteps(steps ?? stepsFrom(null), alert) ?? steps ?? stepsFrom(null) : null;
      const custom = !CERT_KINDS.has(kind) && alert?.mode === 'custom' && expiresAt !== null && expiresAt > now ? certState(expiresAt, alert, now) : null;
      const base = stateOf(factsOf(kind, detail, expiresAt), settings, now);
      const state = certSteps ? certState(expiresAt, certSteps, now) : custom && (base.state === 'expiring' || base.state === 'ok') ? { ...base, state: custom.state, severity: custom.severity } : base;
      return {
        ...state,
        id: row.id,
        key: row.key,
        kind,
        name: row.name,
        account: row.account,
        resourceId: row.resourceId,
        credentialId: row.credentialId,
        detail,
        expiresAt,
        changedAt: changedAtOf(detail),
        firstSeenAt: row.firstSeenAt.getTime(),
        lastSeenAt: row.lastSeenAt.getTime(),
        accepted: isAccepted({ acceptedAt, acceptedUntil }, now),
        acceptedAt,
        acceptedBy: row.acceptedBy,
        acceptedUntil,
        note: row.note,
        alert,
      };
    })
    .sort((a, b) => Number(a.accepted) - Number(b.accepted) || ORDER[a.severity] - ORDER[b.severity] || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

export async function acceptSecurityItem(projectId: string, id: string, by: string, note: string, until: number | null, now = Date.now()): Promise<{ name: string } | null> {
  const row = await prisma.securityItem.findFirst({ where: { id, projectId } });
  if (!row) return null;
  await prisma.securityItem.update({ where: { id }, data: { acceptedAt: new Date(now), acceptedBy: by, acceptedUntil: until === null ? null : new Date(until), note: note || null } });
  await prisma.finding.updateMany({ where: { projectId, source: 'security', subject: row.key, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, data: { status: 'RESOLVED', resolvedAt: new Date(now), missed: RESOLVE_AFTER } });
  await evaluateSecurity(projectId, now);
  return { name: row.name };
}

export async function reopenSecurityItem(projectId: string, id: string, now = Date.now()): Promise<{ name: string } | null> {
  const row = await prisma.securityItem.findFirst({ where: { id, projectId } });
  if (!row) return null;
  await prisma.securityItem.update({ where: { id }, data: { acceptedAt: null, acceptedBy: null, acceptedUntil: null, note: null } });
  await evaluateSecurity(projectId, now);
  return { name: row.name };
}

export function isScanning(projectId: string): boolean {
  return running.has(projectId);
}
