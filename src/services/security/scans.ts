import { Prisma } from '@prisma/client';
import type { SecurityScanProfile, SecurityScanRun } from '@prisma/client';
import { cronDue, nextRuns, parseCron } from '@/core/flows/cron';
import type { ResourceKind } from '@/core/resources/kinds';
import { ruleMeta } from '@/core/rules/catalog';
import type { Severity } from '@/core/rules/types';
import type { CheckState } from '@/core/security/checks';
import { securityCheck } from '@/core/security/checks';
import type { PlanStep, Posture, ResultFact, ScanNotify, ScanProfileInput, ScanScope, ScanStatus, ScanTrigger } from '@/core/security/scans';
import { DAILY_CRON, actionPlan, postureOf, readNotify, readScope } from '@/core/security/scans';
import type { AcceptedRisk } from '@/core/security/settings';
import { readSecuritySettings } from '@/core/security/settings';
import { prisma } from '@/services/db/client';
import type { AcceptedMap } from './engine';
import { acceptedRisks, isAcceptedRisk, runningScan, startProfile } from './engine';
import { patchSecuritySettings } from './scan';

export const DAILY_NAME = 'security.scan.dailyName';
const POSTURE_DAYS = 45;

export interface ScanProfileRow {
  id: string;
  name: string;
  builtIn: boolean;
  enabled: boolean;
  cron: string;
  timeZone: string;
  scope: ScanScope;
  notify: ScanNotify;
  createdBy: string | null;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

export function profileRow(profile: SecurityScanProfile, now = Date.now()): ScanProfileRow {
  const cron = parseCron(profile.cron);
  return {
    id: profile.id,
    name: profile.name,
    builtIn: profile.builtIn,
    enabled: profile.enabled,
    cron: profile.cron,
    timeZone: profile.timeZone,
    scope: readScope(profile.scope),
    notify: readNotify(profile.notify),
    createdBy: profile.createdBy,
    lastRunAt: profile.lastRunAt?.getTime() ?? null,
    nextRunAt: profile.enabled && cron ? (nextRuns(cron, profile.timeZone, now, 1)[0] ?? null) : null,
  };
}

export async function ensureProfile(projectId: string): Promise<void> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { securitySettings: true } });
  if (!project || readSecuritySettings(project.securitySettings).seeded) return;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`security-scan-profile:${projectId}`}))`;
    if (await tx.securityScanProfile.findFirst({ where: { projectId, builtIn: true }, select: { id: true } })) return;
    await tx.securityScanProfile.create({ data: { projectId, name: DAILY_NAME, builtIn: true, cron: DAILY_CRON, scope: readScope({}) as unknown as Prisma.InputJsonValue, notify: readNotify({}) as unknown as Prisma.InputJsonValue } });
  });
  await patchSecuritySettings(projectId, { seeded: true });
}

export async function scanProfiles(projectId: string, now = Date.now()): Promise<ScanProfileRow[]> {
  await ensureProfile(projectId);
  const rows = await prisma.securityScanProfile.findMany({ where: { projectId }, orderBy: [{ builtIn: 'desc' }, { createdAt: 'asc' }] });
  return rows.map((row) => profileRow(row, now));
}

export async function saveProfile(projectId: string, id: string | null, input: ScanProfileInput, by: string): Promise<ScanProfileRow | null> {
  const known = await prisma.resource.findMany({ where: { projectId, id: { in: input.scope.resourceIds } }, select: { id: true } });
  if (input.scope.resourceIds.length && !known.length) throw new Error('security.scan.error.resources');
  const channels = await prisma.notificationChannel.findMany({ where: { projectId, id: { in: input.notify.channelIds } }, select: { id: true } });
  const data = {
    enabled: input.enabled,
    cron: input.cron,
    timeZone: input.timeZone,
    scope: { ...input.scope, resourceIds: known.map((item) => item.id) } as unknown as Prisma.InputJsonValue,
    notify: { ...input.notify, channelIds: channels.map((item) => item.id) } as unknown as Prisma.InputJsonValue,
  };
  if (!id) return profileRow(await prisma.securityScanProfile.create({ data: { ...data, name: input.name, projectId, createdBy: by } }));
  const existing = await prisma.securityScanProfile.findFirst({ where: { id, projectId } });
  if (!existing) return null;
  return profileRow(await prisma.securityScanProfile.update({ where: { id }, data: { ...data, name: existing.builtIn && existing.name === DAILY_NAME ? existing.name : input.name } }));
}

export async function deleteProfile(projectId: string, id: string): Promise<{ name: string } | null> {
  const existing = await prisma.securityScanProfile.findFirst({ where: { id, projectId } });
  if (!existing) return null;
  await prisma.securityScanProfile.delete({ where: { id } });
  return { name: existing.name };
}

export async function setProfileEnabled(projectId: string, id: string, enabled: boolean): Promise<{ name: string } | null> {
  const existing = await prisma.securityScanProfile.findFirst({ where: { id, projectId } });
  if (!existing) return null;
  await prisma.securityScanProfile.update({ where: { id }, data: { enabled } });
  return { name: existing.name };
}

export async function scanTick(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, securitySettings: true } });
  for (const project of projects) if (!readSecuritySettings(project.securitySettings).seeded) await ensureProfile(project.id).catch(() => undefined);
  const profiles = await prisma.securityScanProfile.findMany({ where: { enabled: true }, orderBy: { lastRunAt: { sort: 'asc', nulls: 'first' } } });
  for (const profile of profiles) {
    if (runningScan(profile.projectId)) continue;
    const cron = parseCron(profile.cron);
    if (!cron || !cronDue(cron, profile.timeZone, Math.max(profile.lastRunAt?.getTime() ?? 0, profile.updatedAt.getTime()), now)) continue;
    await startProfile(profile.projectId, profile.id, 'schedule', null).catch(() => undefined);
  }
}

export async function recoverScans(): Promise<void> {
  await prisma.securityScanRun.updateMany({ where: { status: 'RUNNING' }, data: { status: 'FAILED', finishedAt: new Date(), error: 'security.scan.error.interrupted' } });
}

export async function securityRetention(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, securitySettings: true } });
  for (const project of projects) {
    const before = new Date(now - readSecuritySettings(project.securitySettings).keepDays * 86_400_000);
    await prisma.securityScanRun.deleteMany({ where: { projectId: project.id, startedAt: { lt: before }, status: { not: 'RUNNING' } } });
    await prisma.securityAttack.deleteMany({ where: { projectId: project.id, lastSeenAt: { lt: before }, status: { not: 'ACTIVE' } } });
    await prisma.securityBlock.deleteMany({ where: { projectId: project.id, createdAt: { lt: before }, status: { in: ['REMOVED', 'EXPIRED', 'FAILED'] } } });
  }
}

export interface ScanRunRow {
  id: string;
  profileId: string | null;
  name: string;
  trigger: ScanTrigger;
  status: ScanStatus;
  scope: ScanScope;
  startedAt: number;
  finishedAt: number | null;
  resources: number;
  scanned: number;
  passed: number;
  failed: number;
  skipped: number;
  errors: number;
  crit: number;
  warn: number;
  info: number;
  opened: number;
  resolved: number;
  error: string | null;
  by: string | null;
}

async function namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((user) => [user.id, user.name || user.email]));
}

function runRow(run: SecurityScanRun, names: ReadonlyMap<string, string>): ScanRunRow {
  return {
    id: run.id,
    profileId: run.profileId,
    name: run.name,
    trigger: run.trigger as ScanTrigger,
    status: run.status as ScanStatus,
    scope: readScope(run.scope),
    startedAt: run.startedAt.getTime(),
    finishedAt: run.finishedAt?.getTime() ?? null,
    resources: run.resources,
    scanned: run.scanned,
    passed: run.passed,
    failed: run.failed,
    skipped: run.skipped,
    errors: run.errors,
    crit: run.crit,
    warn: run.warn,
    info: run.info,
    opened: run.opened,
    resolved: run.resolved,
    error: run.error,
    by: run.userId ? (names.get(run.userId) ?? null) : null,
  };
}

export const RUNS_PAGE = 25;

export type ResourceScope = string | readonly string[] | null | undefined;

export function scopeIds(scope: ResourceScope): string[] | null {
  if (scope === null || scope === undefined || scope === '') return null;
  return typeof scope === 'string' ? [scope] : [...scope];
}

export async function scanRuns(projectId: string, input: { before?: number | null; profileId?: string | null; resourceId?: ResourceScope; limit?: number } = {}): Promise<{ rows: ScanRunRow[]; more: boolean }> {
  const limit = input.limit ?? RUNS_PAGE;
  const ids = scopeIds(input.resourceId);
  const rows = await prisma.securityScanRun.findMany({
    where: { projectId, ...(input.profileId ? { profileId: input.profileId } : {}), ...(ids ? { results: { some: { resourceId: { in: ids } } } } : {}), ...(input.before ? { startedAt: { lt: new Date(input.before) } } : {}) },
    orderBy: { startedAt: 'desc' },
    take: limit + 1,
  });
  const names = await namesOf(rows.map((row) => row.userId));
  return { rows: rows.slice(0, limit).map((row) => runRow(row, names)), more: rows.length > limit };
}

export interface ScanResultRow {
  id: string;
  resourceId: string | null;
  resourceName: string;
  resourceKind: ResourceKind | 'project';
  check: string;
  area: string;
  subject: string;
  state: CheckState;
  severity: Severity | null;
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
  reason: string | null;
  at: number;
  accepted: boolean;
  rule: string;
  fixes: number;
}

interface RawResult {
  id: string;
  resourceId: string | null;
  resourceName: string;
  resourceKind: string;
  check: string;
  area: string;
  subject: string;
  state: string;
  severity: string | null;
  params: unknown;
  evidence: unknown;
  reason: string | null;
  at: Date;
}

function resultRow(row: RawResult, accepted: AcceptedMap): ScanResultRow {
  const severity = row.severity as Severity | null;
  const params = (row.params ?? {}) as Record<string, string | number>;
  const rule = typeof params.rule === 'string' ? params.rule : row.check;
  return {
    id: row.id,
    resourceId: row.resourceId,
    resourceName: row.resourceName,
    resourceKind: row.resourceKind as ResourceKind | 'project',
    check: row.check,
    area: row.area,
    subject: row.subject,
    state: row.state as CheckState,
    severity,
    params,
    evidence: (row.evidence ?? {}) as Record<string, unknown>,
    reason: row.reason,
    at: row.at.getTime(),
    accepted: row.state === 'fail' && isAcceptedRisk(accepted, row.resourceId, row.check, severity),
    rule,
    fixes: ruleMeta(rule)?.fixes ?? 0,
  };
}

export async function scanRunDetail(projectId: string, runId: string): Promise<{ run: ScanRunRow; results: ScanResultRow[] } | null> {
  const run = await prisma.securityScanRun.findFirst({ where: { id: runId, projectId } });
  if (!run) return null;
  const [rows, accepted, names] = await Promise.all([prisma.securityScanResult.findMany({ where: { runId }, orderBy: [{ resourceName: 'asc' }, { check: 'asc' }] }), acceptedRisks(projectId), namesOf([run.userId])]);
  return { run: runRow(run, names), results: rows.map((row) => resultRow(row, accepted)) };
}

export async function latestResults(projectId: string, scope?: ResourceScope, now = Date.now()): Promise<ScanResultRow[]> {
  const since = new Date(now - POSTURE_DAYS * 86_400_000);
  const ids = scopeIds(scope);
  if (ids && !ids.length) return [];
  const only = ids ? Prisma.sql`AND r."resourceId" IN (${Prisma.join(ids)})` : Prisma.empty;
  const [rows, accepted] = await Promise.all([
    prisma.$queryRaw<RawResult[]>`
      SELECT DISTINCT ON (r."resourceId", r."check", r."subject") r."id", r."resourceId", coalesce(s."name", r."resourceName") AS "resourceName", r."resourceKind", r."check", r."area", r."subject", r."state", r."severity", r."params", r."evidence", r."reason", r."at"
      FROM "SecurityScanResult" r
      LEFT JOIN "Resource" s ON s."id" = r."resourceId"
      WHERE r."projectId" = ${projectId} AND r."at" >= ${since} AND (r."resourceId" IS NULL OR (s."id" IS NOT NULL AND s."enabled")) ${only}
      ORDER BY r."resourceId", r."check", r."subject", r."at" DESC`,
    acceptedRisks(projectId, now),
  ]);
  return rows.filter((row) => securityCheck(row.check)).map((row) => resultRow(row, accepted));
}

export interface SecurityPosture {
  posture: Posture;
  plan: PlanStep[];
  fixes: Record<string, number>;
  results: ScanResultRow[];
  checkedAt: number | null;
  accepted: number;
}

export async function securityPosture(projectId: string, scope?: ResourceScope, now = Date.now()): Promise<SecurityPosture> {
  const ids = scopeIds(scope);
  const results = await latestResults(projectId, ids, now);
  const failing = results.filter((row) => row.state === 'fail' && !row.accepted);
  const findings = await prisma.finding.findMany({ where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ...(ids ? { resourceId: { in: ids } } : {}), OR: [{ source: 'security' }, { id: { in: failing.flatMap((row) => ((row.evidence.findingIds as string[] | undefined) ?? []).slice(0, 1)) } }] }, select: { id: true, ruleKey: true, resourceId: true, scopeKey: true } });
  const open = new Set(findings.map((item) => item.id));
  const byKey = new Map(findings.map((item) => [`${item.resourceId ?? ''}|${item.ruleKey}`, item.id]));
  const findingOf = (row: ScanResultRow) => (row.evidence.findingIds as string[] | undefined)?.find((id) => open.has(id)) ?? byKey.get(`${row.resourceId ?? ''}|${row.check}`) ?? null;
  const facts: ResultFact[] = results.map((row) => ({ check: row.check, area: row.area, state: row.accepted ? 'pass' : row.state, severity: row.severity, resourceId: row.resourceId, subject: row.subject }));
  return {
    posture: postureOf(facts),
    plan: actionPlan(failing.map((row) => ({ check: row.check, severity: row.severity ?? 'INFO', resourceId: row.resourceId, resourceName: row.resourceName, subject: row.subject, findingId: findingOf(row), params: row.params }))),
    fixes: Object.fromEntries(failing.map((row) => [row.rule, row.fixes])),
    results,
    checkedAt: results.length ? Math.max(...results.map((row) => row.at)) : null,
    accepted: results.filter((row) => row.accepted).length,
  };
}

export async function acceptRisk(projectId: string, input: { resourceId: string | null; check: string; until: number | null; note: string }, by: string, now = Date.now()): Promise<{ check: string; resource: string } | null> {
  const row = (await latestResults(projectId, input.resourceId, now)).find((item) => item.check === input.check && item.resourceId === input.resourceId);
  if (!row || !row.severity) return null;
  const risk: AcceptedRisk = { resourceId: input.resourceId, check: input.check, severity: row.severity, by: by.slice(0, 200), at: now, until: input.until, note: input.note.slice(0, 500) };
  await changeAccepted(projectId, (list) => [...list.filter((item) => !(item.resourceId === risk.resourceId && item.check === risk.check)), risk]);
  await prisma.finding.updateMany({ where: { projectId, source: 'security', ruleKey: input.check, resourceId: input.resourceId, scopeKey: { startsWith: 'scan:' }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, data: { status: 'RESOLVED', resolvedAt: new Date(now), resolvedBy: by, resolveNote: input.note.slice(0, 500) || null } });
  return { check: row.check, resource: row.resourceName };
}

export async function withdrawRisk(projectId: string, input: { resourceId: string | null; check: string }): Promise<boolean> {
  let found = false;
  await changeAccepted(projectId, (list) => {
    const kept = list.filter((item) => !(item.resourceId === input.resourceId && item.check === input.check));
    found = kept.length < list.length;
    return kept;
  });
  const archived = await prisma.finding.updateMany({ where: { projectId, source: 'security', ruleKey: input.check, resourceId: input.resourceId, scopeKey: { startsWith: 'scan:' }, status: 'ARCHIVED' }, data: { status: 'OPEN', archivedAt: null, archivedBy: null, archivedUntil: null, archivedSeverity: null } });
  return found || archived.count > 0;
}

async function changeAccepted(projectId: string, change: (list: AcceptedRisk[]) => AcceptedRisk[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ securitySettings: unknown }[]>`SELECT "securitySettings" FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
    if (!row) return;
    const next = change(readSecuritySettings(row.securitySettings).accepted);
    await tx.$executeRaw`UPDATE "Project" SET "securitySettings" = jsonb_set(coalesce("securitySettings", '{}'::jsonb), '{accepted}', ${JSON.stringify(next)}::jsonb) WHERE id = ${projectId}`;
  });
}

export async function postureTrend(projectId: string, days = 90, now = Date.now()): Promise<{ at: number; passed: number; failed: number; crit: number; warn: number }[]> {
  const profile = await prisma.securityScanProfile.findFirst({ where: { projectId, builtIn: true }, select: { id: true } });
  const runs = await prisma.securityScanRun.findMany({ where: { projectId, status: { in: ['SUCCEEDED', 'PARTIAL'] }, startedAt: { gte: new Date(now - days * 86_400_000) }, ...(profile ? { profileId: profile.id } : {}) }, orderBy: { startedAt: 'asc' }, select: { startedAt: true, passed: true, failed: true, crit: true, warn: true } });
  return runs.map((run) => ({ at: run.startedAt.getTime(), passed: run.passed, failed: run.failed, crit: run.crit, warn: run.warn }));
}
