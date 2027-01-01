import type { Prisma, SecurityOwnCheck } from '@prisma/client';
import { describeError } from '@/core/format/errors';
import type { Severity } from '@/core/rules/types';
import { SEVERITIES } from '@/core/rules/types';
import type { CheckOutcome, CheckState, OwaspRisk, ScanArea } from '@/core/security/checks';
import { OWASP_RISKS, SCAN_AREAS } from '@/core/security/checks';
import type { OwnCheck, OwnCheckInput, OwnCheckKind, OwnSpec } from '@/core/security/own-checks';
import { OWN_CHECKS_MOST, OWN_CHECK_KINDS, OWN_CHECK_PLACES, OWN_TRIAL_MOST, isProjectCheck, ownCheckFits, parseOwnSpec, storedOwnSpec } from '@/core/security/own-checks';
import { ownCheckKey } from '@/core/security/results';
import type { PlannedOwnCheck } from '@/core/security/scans';
import { memberKindOf } from '@/core/security/scans';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { reachable } from '@/services/hosts/access';
import { clearScope } from '@/services/insights/findings';
import { inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import { inBatches } from '@/services/webapps/read';
import type { OwnRun } from './own-runner';
import { runOwnCheck } from './own-runner';

const AT_ONCE = 4;

export class OwnCheckError extends Error {}

const listed = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

function oneOf<T extends string>(value: string | null, known: readonly T[], fallback: T): T {
  return known.find((item) => item === value) ?? fallback;
}

export function ownCheckOf(row: SecurityOwnCheck): OwnCheck | null {
  const kind = OWN_CHECK_KINDS.find((item) => item === row.kind);
  const spec = kind ? storedOwnSpec(kind, row.spec) : null;
  if (!kind || !spec) return null;
  return {
    id: row.id,
    name: row.name,
    about: row.about,
    fix: row.fix,
    kind,
    area: oneOf(row.area, SCAN_AREAS, 'configuration'),
    severity: oneOf(row.severity, SEVERITIES, 'WARN'),
    owasp: OWASP_RISKS.find((risk) => risk === row.owasp) ?? null,
    enabled: row.enabled,
    resourceIds: listed(row.resourceIds),
    spec,
  };
}

export interface HeldOwnCheck extends OwnCheck {
  secrets: () => Record<string, string>;
}

/** The checks a scan runs beside the catalogue. */
export async function ownChecks(projectId: string): Promise<HeldOwnCheck[]> {
  const rows = await prisma.securityOwnCheck.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  return rows.flatMap((row) => {
    const check = ownCheckOf(row);
    return check ? [{ ...check, secrets: () => decryptJson<Record<string, string>>(row.secret) ?? {} }] : [];
  });
}

export interface OwnCheckOption extends PlannedOwnCheck {
  name: string;
  owasp: OwaspRisk | null;
}

/** What a scan plan has to know to let somebody choose among the team's checks. */
export async function ownCheckOptions(projectId: string): Promise<OwnCheckOption[]> {
  const rows = await prisma.securityOwnCheck.findMany({ where: { projectId, enabled: true }, orderBy: { name: 'asc' } });
  return rows.flatMap((row) => {
    const check = ownCheckOf(row);
    return check ? [{ id: check.id, name: check.name, kind: check.kind, area: check.area, owasp: check.owasp, enabled: check.enabled, resourceIds: check.resourceIds }] : [];
  });
}

export async function ownCheckKeys(projectId: string): Promise<Set<string>> {
  const rows = await prisma.securityOwnCheck.findMany({ where: { projectId, enabled: true }, select: { id: true } });
  return new Set(rows.map((row) => ownCheckKey(row.id)));
}

export interface OwnCheckRow {
  id: string;
  name: string;
  about: string;
  fix: string;
  kind: OwnCheckKind;
  area: ScanArea;
  severity: Severity;
  owasp: OwaspRisk | null;
  enabled: boolean;
  resourceIds: string[];
  spec: OwnSpec;
  secretNames: string[];
  createdBy: string | null;
  updatedAt: number;
  last: { at: number; failed: number; passed: number; unread: number } | null;
}

export async function listOwnChecks(projectId: string): Promise<OwnCheckRow[]> {
  const rows = await prisma.securityOwnCheck.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  if (!rows.length) return [];
  const results = await prisma.securityScanResult.findMany({ where: { projectId, check: { in: rows.map((row) => ownCheckKey(row.id)) } }, orderBy: { at: 'desc' }, take: 5_000, select: { check: true, state: true, at: true, runId: true } });
  return rows.flatMap((row) => {
    const check = ownCheckOf(row);
    if (!check) return [];
    const mine = results.filter((result) => result.check === ownCheckKey(row.id));
    const run = mine.filter((result) => result.runId === mine[0]?.runId);
    const count = (state: CheckState) => run.filter((result) => result.state === state).length;
    let secretNames: string[] = [];
    try {
      secretNames = Object.keys(decryptJson<Record<string, string>>(row.secret) ?? {});
    } catch {
      secretNames = [];
    }
    return [{ ...check, secretNames, createdBy: row.createdBy, updatedAt: row.updatedAt.getTime(), last: run.length ? { at: run[0].at.getTime(), failed: count('fail'), passed: count('pass'), unread: count('error') } : null }];
  });
}

function secretsUsed(spec: unknown): string[] {
  return [...new Set([...JSON.stringify(spec).matchAll(/\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map((match) => match[1]))];
}

function prepared(input: OwnCheckInput, stored: SecurityOwnCheck | null): { spec: OwnSpec; secrets: Record<string, string> } {
  const parsed = parseOwnSpec(input.kind, input.spec);
  if (!parsed.ok) throw new OwnCheckError(parsed.error);
  let held: Record<string, string> = {};
  try {
    held = decryptJson<Record<string, string>>(stored?.secret) ?? {};
  } catch {
    held = {};
  }
  const secrets = Object.fromEntries(input.secrets.flatMap((item) => (item.value !== '' ? [[item.name, item.value]] : held[item.name] === undefined ? [] : [[item.name, held[item.name]]])));
  if (secretsUsed(parsed.spec).some((name) => secrets[name] === undefined)) throw new OwnCheckError('check.error.secretMissing');
  return { spec: parsed.spec, secrets };
}

async function placedAt(projectId: string, input: OwnCheckInput): Promise<string[]> {
  if (OWN_CHECK_PLACES[input.kind] === 'project' || !input.resourceIds.length) return [];
  const known = await prisma.resource.findMany({ where: { projectId, id: { in: input.resourceIds } }, select: { id: true } });
  if (!known.length) throw new OwnCheckError('security.scan.error.resources');
  return known.map((item) => item.id);
}

export async function saveOwnCheck(projectId: string, id: string | null, input: OwnCheckInput, by: string): Promise<SecurityOwnCheck> {
  const current = id ? await prisma.securityOwnCheck.findFirst({ where: { id, projectId } }) : null;
  if (id && !current) throw new OwnCheckError('security.own.error.missing');
  if (!current && (await prisma.securityOwnCheck.count({ where: { projectId } })) >= OWN_CHECKS_MOST) throw new OwnCheckError('security.own.error.many');
  const { spec, secrets } = prepared(input, current);
  const data = {
    name: input.name,
    about: input.about,
    fix: input.fix,
    kind: input.kind,
    area: input.area,
    severity: input.severity,
    owasp: input.owasp,
    enabled: input.enabled,
    resourceIds: (await placedAt(projectId, input)) as Prisma.InputJsonValue,
    spec: spec as unknown as Prisma.InputJsonValue,
    secret: Object.keys(secrets).length ? encryptJson(secrets) : null,
  };
  if (!current) return prisma.securityOwnCheck.create({ data: { ...data, projectId, createdBy: by } });
  const saved = await prisma.securityOwnCheck.update({ where: { id: current.id }, data });
  const reshaped = current.kind !== input.kind || JSON.stringify(current.spec) !== JSON.stringify(data.spec) || JSON.stringify(current.resourceIds) !== JSON.stringify(data.resourceIds);
  if (!input.enabled || reshaped) await clearOwnFindings(projectId, current.id);
  return saved;
}

export const ownScopeKey = (resourceId: string | null, checkId: string) => `scan:${resourceId ?? 'project'}:${ownCheckKey(checkId)}`;

async function clearOwnFindings(projectId: string, checkId: string): Promise<void> {
  const open = await prisma.finding.findMany({ where: { projectId, source: 'security', scopeKey: { endsWith: `:${ownCheckKey(checkId)}` }, status: { in: ['OPEN', 'ACKNOWLEDGED', 'ARCHIVED'] } }, select: { scopeKey: true, resourceId: true, resource: { select: { name: true } } } });
  if (!open.length) return;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true, name: true } });
  for (const scope of new Map(open.map((item) => [item.scopeKey, item])).values()) await clearScope({ projectId, projectSlug: project?.slug ?? '', source: 'security', scopeKey: scope.scopeKey ?? '', resourceId: scope.resourceId, resourceName: scope.resource?.name ?? project?.name ?? '' });
}

export async function deleteOwnCheck(projectId: string, id: string): Promise<{ name: string } | null> {
  const row = await prisma.securityOwnCheck.findFirst({ where: { id, projectId } });
  if (!row) return null;
  await clearOwnFindings(projectId, id);
  await prisma.securityOwnCheck.delete({ where: { id } });
  return { name: row.name };
}

export async function setOwnCheckEnabled(projectId: string, id: string, enabled: boolean): Promise<{ name: string } | null> {
  const row = await prisma.securityOwnCheck.findFirst({ where: { id, projectId } });
  if (!row) return null;
  await prisma.securityOwnCheck.update({ where: { id }, data: { enabled } });
  if (!enabled) await clearOwnFindings(projectId, id);
  return { name: row.name };
}

function runFor(check: HeldOwnCheck, input: Pick<OwnRun, 'marker' | 'now'>): OwnRun {
  let secrets: Record<string, string> = {};
  try {
    secrets = check.secrets();
  } catch {
    secrets = {};
  }
  return { ...input, secrets };
}

/** Runs the team's checks that fit a resource, or the ones for the whole project when there is none. */
export async function ownOutcomes(checks: readonly HeldOwnCheck[], resource: ResourceRecord | null, input: Pick<OwnRun, 'marker' | 'now'>): Promise<{ check: OwnCheck; outcome: CheckOutcome }[]> {
  const mine = checks.filter((check) => (resource ? ownCheckFits(check, { id: resource.id, kind: memberKindOf(resource.kind, resource.config) }) : isProjectCheck(check)));
  if (!mine.length) return [];
  const target = resource ? await reachable(resource) : null;
  return inBatches(mine, AT_ONCE, async (check) => ({ check, outcome: await runOwnCheck(check, target, runFor(check, input)) }));
}

export interface OwnTrial {
  resourceId: string | null;
  resourceName: string;
  outcome: CheckOutcome;
}

/** Runs a check that is still being written against the resources it would look at, without keeping anything. */
export async function tryOwnCheck(projectId: string, id: string | null, input: OwnCheckInput): Promise<OwnTrial[]> {
  const current = id ? await prisma.securityOwnCheck.findFirst({ where: { id, projectId } }) : null;
  const { spec, secrets } = prepared(input, current);
  const check: HeldOwnCheck = { id: current?.id ?? 'try', name: input.name, about: input.about, fix: input.fix, kind: input.kind, area: input.area, severity: input.severity, owasp: input.owasp, enabled: true, resourceIds: await placedAt(projectId, input), spec, secrets: () => secrets };
  const run = { marker: 'trial', now: Date.now() };
  return inProject(projectId, async () => {
    if (isProjectCheck(check)) return (await ownOutcomes([check], null, run)).map(({ outcome }) => ({ resourceId: null, resourceName: '', outcome }));
    const resources = (await listResources(projectId)).filter((resource) => resource.enabled && ownCheckFits(check, { id: resource.id, kind: memberKindOf(resource.kind, resource.config) })).slice(0, OWN_TRIAL_MOST);
    if (!resources.length) throw new OwnCheckError('security.own.error.nowhere');
    return (await inBatches(resources, AT_ONCE, async (resource) => (await ownOutcomes([check], resource, run)).map(({ outcome }) => ({ resourceId: resource.id, resourceName: resource.name, outcome })))).flat();
  });
}

export const ownCheckProblem = (error: unknown): string => (error instanceof OwnCheckError ? error.message : describeError(error));
