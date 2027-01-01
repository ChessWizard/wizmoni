import { randomBytes } from 'node:crypto';
import type { Finding, Prisma, SecurityScanRun } from '@prisma/client';
import type { CoverageRow } from '@/core/backups/coverage';
import { describeError } from '@/core/format/errors';
import type { MemberKind } from '@/core/resources/kinds';
import type { EvaluatedHit } from '@/core/rules/catalog';
import type { Severity } from '@/core/rules/types';
import { severityRank } from '@/core/rules/types';
import { attackOutcome } from '@/core/security/campaigns';
import type { CheckOutcome, SecurityCheck } from '@/core/security/checks';
import { failed, passed, skipped, unreadable } from '@/core/security/checks';
import { fitEvidence } from '@/core/security/evidence';
import { ownChecksIn } from '@/core/security/own-checks';
import { backupOutcome } from '@/core/security/products';
import type { RaisedFinding } from '@/core/security/raised';
import { raisedOutcome } from '@/core/security/raised';
import type { ScanReportSettings } from '@/core/security/report-settings';
import { IMPORT_RULE, OWN_RULE } from '@/core/security/results';
import type { ScanNotify, ScanScope, ScanTrigger } from '@/core/security/scans';
import { checksFor, memberKindOf, projectChecksIn, readNotify, readReportSettings, readScope, resourcesIn, wholeProject } from '@/core/security/scans';
import { listed } from '@/core/security/stores';
import { plainBackupTargets, projectCoverage } from '@/services/backups/coverage';
import { certificatesCheckedAt, latestCertificates } from '@/services/certs/check';
import { prisma } from '@/services/db/client';
import { reachable } from '@/services/hosts/access';
import type { Reconciled } from '@/services/insights/findings';
import { reconcileScope } from '@/services/insights/findings';
import { stateOf } from '@/services/live/views';
import { inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import { inBatches } from '@/services/webapps/read';
import { webLogReadable } from '@/services/weblogs/read';
import { gatherersFor } from './gather';
import { ownChecks, ownOutcomes, ownScopeKey } from './own-checks';
import { PROJECT_GATHERERS } from './project-gather';
import { scanSecurity, securitySettings } from './scan';
import { campaignOf, watchResource, watchStateOf, watchable } from './watch';

const RESOURCES_AT_ONCE = 3;
const GATHER_MS = 90_000;

export interface ScanRequest {
  projectId: string;
  profileId?: string | null;
  name: string;
  scope: ScanScope;
  notify?: ScanNotify;
  report?: ScanReportSettings;
  trigger: ScanTrigger;
  userId?: string | null;
}

export interface ScanReport {
  run: SecurityScanRun;
  notify: ScanNotify | null;
  opened: Finding[];
  resolved: Finding[];
  escalated: Finding[];
}

type ScanListener = (report: ScanReport) => Promise<void>;

interface Active {
  runId: string;
  cancelled: boolean;
  done: Promise<void>;
}

const memory = globalThis as typeof globalThis & { __wizmoniScans?: { active: Map<string, Active>; listeners: Map<string | symbol, ScanListener> } };
const held = memory.__wizmoniScans ?? { active: new Map<string, Active>(), listeners: new Map<string | symbol, ScanListener>() };
memory.__wizmoniScans = held;

export function onScanFinished(listener: ScanListener, name: string | symbol = Symbol('scan')): () => void {
  held.listeners.set(name, listener);
  return () => held.listeners.delete(name);
}

export async function scanFinished(report: ScanReport): Promise<void> {
  for (const listener of held.listeners.values()) await listener(report).catch(() => undefined);
}

export function runningScan(projectId: string): string | null {
  return held.active.get(projectId)?.runId ?? null;
}

export function scanSettled(projectId: string): Promise<void> {
  return held.active.get(projectId)?.done ?? Promise.resolve();
}

function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_resolve, reject) => (timer = setTimeout(() => reject(new Error('security.scan.error.slow')), ms)))]).finally(() => clearTimeout(timer));
}

interface Collected {
  outcomes: CheckOutcome[];
  own: Set<string>;
}

async function openFindings(projectId: string, resourceId: string): Promise<Finding[]> {
  return prisma.finding.findMany({ where: { projectId, resourceId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, orderBy: { severity: 'asc' } });
}

const raisedFinding = (finding: Finding): RaisedFinding => ({ id: finding.id, rule: finding.ruleKey, severity: finding.severity as Severity, params: (finding.params ?? {}) as RaisedFinding['params'] });

async function attackOutcomes(resource: ResourceRecord, checks: readonly SecurityCheck[], scope: ScanScope, now: number, seen: { error?: string | null }): Promise<CheckOutcome[]> {
  if (!checks.length) return [];
  if (!watchable(resource)) return checks.map((check) => skipped(check.key, 'noLogs'));
  const { watch } = await securitySettings(resource.projectId);
  const from = now - scope.lookbackHours * 3_600_000;
  const reading = await watchResource(resource, watch, { from, to: now, lookback: true }, now);
  seen.error = reading.error;
  if (reading.error) return checks.map((check) => (/^security\.watch\.note\.no|^weblog\.error\.noLogs$/.test(reading.error ?? '') ? skipped(check.key, 'noLogs') : unreadable(check.key, reading.error ?? '')));
  const rows = await prisma.securityAttack.findMany({ where: { resourceId: resource.id, lastSeenAt: { gte: new Date(from) }, status: { not: 'DISMISSED' } }, orderBy: { lastSeenAt: 'desc' }, take: 200 });
  const campaigns = rows.map(campaignOf);
  return checks.map((check) => attackOutcome(check.key, campaigns, { lines: reading.lines, partial: reading.partial, hours: scope.lookbackHours }));
}

async function certificateOutcome(resourceId: string): Promise<CheckOutcome> {
  const key = 'security.certificate';
  const checks = await latestCertificates(resourceId);
  if (checks.length) return passed(key, { checked: checks.length, at: certificatesCheckedAt(resourceId) });
  return skipped(key, certificatesCheckedAt(resourceId) === null ? 'notReadYet' : 'noTls');
}

async function webReadOutcome(key: string, resourceId: string): Promise<CheckOutcome> {
  const { derived } = await stateOf(resourceId);
  const web = (derived as { web?: { assets?: unknown } | null } | null)?.web;
  return web ? passed(key) : skipped(key, 'notReadYet');
}

function logsOutcome(resource: ResourceRecord, seen: { error?: string | null }, now: number): CheckOutcome {
  const key = 'security.logs.unreadable';
  const state = watchStateOf(resource.id);
  if (!webLogReadable(resource)) return failed(key, 'INFO', { reason: 'msg:scan.reason.noHost' }, {});
  const error = seen.error === undefined ? state?.error : seen.error;
  if (error) return failed(key, 'INFO', { reason: /^(security|weblog)\./.test(error) ? `msg:${error}` : error }, { at: seen.error === undefined ? state?.at : now });
  return passed(key, state ? { at: state.at, lines: state.lines } : {});
}

export async function checkResource(resource: ResourceRecord, scope: ScanScope, input: { marker: string; now: number; coverage: readonly CoverageRow[] }): Promise<Collected> {
  const kind: MemberKind = memberKindOf(resource.kind, resource.config);
  const checks = checksFor(kind, scope);
  const chosen = new Set(checks.map((check) => check.key));
  const outcomes = new Map<string, CheckOutcome>();
  const own = new Set<string>();
  const findings = await openFindings(resource.projectId, resource.id);
  for (const check of checks) {
    const raised = findings.filter((finding) => check.raisedBy.includes(finding.ruleKey));
    if (raised.length) outcomes.set(check.key, raisedOutcome(check.key, raised.map(raisedFinding), resource.name));
  }
  const target = await reachable(resource);
  await Promise.all(
    gatherersFor(kind).map(async (gatherer) => {
      const keys = gatherer.keys.filter((key) => chosen.has(key));
      if (!keys.length) return;
      try {
        const found = await withinTime(gatherer.run({ target, now: input.now, depth: scope.depth, marker: input.marker, chosen }), GATHER_MS);
        for (const outcome of found) {
          if (!chosen.has(outcome.key) || outcomes.has(outcome.key)) continue;
          outcomes.set(outcome.key, outcome);
          if (outcome.state === 'fail' || outcome.state === 'pass') own.add(outcome.key);
        }
        for (const key of keys) if (!outcomes.has(key)) outcomes.set(key, skipped(key, 'notApplicable'));
      } catch (error) {
        for (const key of keys) if (!outcomes.has(key)) outcomes.set(key, unreadable(key, describeError(error)));
      }
    }),
  );
  const put = async (key: string, make: () => Promise<CheckOutcome> | CheckOutcome, mine = true) => {
    if (!chosen.has(key) || outcomes.has(key)) return;
    const outcome = await Promise.resolve(make()).catch((error) => unreadable(key, describeError(error)));
    outcomes.set(key, outcome);
    if (mine && (outcome.state === 'fail' || outcome.state === 'pass')) own.add(key);
  };
  await put('security.certificate', () => certificateOutcome(resource.id), false);
  await put('security.web.source_maps', () => webReadOutcome('security.web.source_maps', resource.id), false);
  await put('security.web.development', () => webReadOutcome('security.web.development', resource.id), false);
  await put('security.backup.missing', () => {
    const row = input.coverage.find((item) => item.id === resource.id);
    if (!row) return skipped('security.backup.missing', 'clusterBackup');
    return backupOutcome(row.state, row.lastSuccess, input.now);
  });
  const attacks = checks.filter((check) => check.area === 'attacks');
  const seen: { error?: string | null } = {};
  for (const outcome of await attackOutcomes(resource, attacks, scope, input.now, seen).catch((error) => attacks.map((check) => unreadable(check.key, describeError(error))))) outcomes.set(outcome.key, outcome);
  await put('security.logs.unreadable', () => logsOutcome(resource, seen, input.now));
  for (const check of checks) if (!outcomes.has(check.key)) outcomes.set(check.key, skipped(check.key, 'notApplicable'));
  return { outcomes: checks.map((check) => outcomes.get(check.key)!), own };
}

export function acceptedKey(resourceId: string | null, check: string): string {
  return `${resourceId ?? 'project'}|${check}`;
}

export type AcceptedMap = ReadonlyMap<string, Severity>;

export function isAcceptedRisk(accepted: AcceptedMap, resourceId: string | null, check: string, severity: Severity | null): boolean {
  const ceiling = accepted.get(acceptedKey(resourceId, check));
  return ceiling !== undefined && severity !== null && severityRank(severity) <= severityRank(ceiling);
}

export async function acceptedInSettings(projectId: string, now = Date.now()): Promise<Map<string, Severity>> {
  const { accepted } = await securitySettings(projectId);
  return new Map(accepted.filter((item) => item.until === null || item.until > now).map((item) => [acceptedKey(item.resourceId, item.check), item.severity]));
}

/** The check a finding stands for: its rule, or for the team's own and imported checks the one its subject names. */
export function checkOfFinding(finding: Pick<Finding, 'ruleKey' | 'subject'>): string {
  return finding.ruleKey === OWN_RULE || finding.ruleKey === IMPORT_RULE ? finding.subject.split('|')[0] : finding.ruleKey;
}

export async function acceptedRisks(projectId: string, now = Date.now()): Promise<Map<string, Severity>> {
  const [own, archived] = await Promise.all([
    acceptedInSettings(projectId, now),
    prisma.finding.findMany({ where: { projectId, source: 'security', status: 'ARCHIVED', scopeKey: { startsWith: 'scan:' }, OR: [{ archivedUntil: null }, { archivedUntil: { gt: new Date(now) } }] }, select: { ruleKey: true, subject: true, resourceId: true, severity: true, archivedSeverity: true } }),
  ]);
  return new Map([...archived.map((item): [string, Severity] => [acceptedKey(item.resourceId, checkOfFinding(item)), (item.archivedSeverity ?? item.severity) as Severity]), ...own]);
}

function hitsOf(outcomes: readonly CheckOutcome[], own: ReadonlySet<string>, resourceId: string | null, accepted: AcceptedMap): EvaluatedHit[] {
  return outcomes
    .filter((outcome) => outcome.state === 'fail' && own.has(outcome.key) && outcome.severity !== null && outcome.severity !== 'INFO' && !isAcceptedRisk(accepted, resourceId, outcome.key, outcome.severity))
    .map((outcome) => ({ ruleKey: outcome.key, subject: 'scan', severity: outcome.severity as Severity, params: outcome.params, evidence: outcome.evidence }) as EvaluatedHit);
}

const INVENTORY_CHECKS = new Set(['security.exposure', 'security.expiry', 'security.rotation', 'security.personalCredential']);

export async function projectOutcomes(projectId: string, checks: readonly SecurityCheck[], input: { now: number; marker: string; resources: readonly ResourceRecord[] }): Promise<Collected> {
  const { now } = input;
  const outcomes: CheckOutcome[] = [];
  const own = new Set<string>();
  const inventory = checks.filter((check) => INVENTORY_CHECKS.has(check.key));
  if (inventory.length) {
    let broken: string | null = null;
    const scan = await scanSecurity(projectId, now).catch((error) => {
      broken = describeError(error);
      return { found: 0, accounts: 0, errors: [] };
    });
    const settings = await securitySettings(projectId);
    const findings = await prisma.finding.findMany({ where: { projectId, source: 'security', scopeKey: { startsWith: 'security:' }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } } });
    for (const check of inventory) {
      const raised = findings.filter((finding) => finding.ruleKey === check.key);
      if (raised.length) outcomes.push(raisedOutcome(check.key, raised.map(raisedFinding)));
      else if (check.key === 'security.exposure' && !settings.exposureScan) outcomes.push(skipped(check.key, 'turnedOff'));
      else if (broken !== null) outcomes.push(unreadable(check.key, broken));
      else if (check.key === 'security.exposure' && scan.errors.length) outcomes.push(unreadable(check.key, scan.errors.map((item) => `${item.account}: ${item.error}`).join('; ')));
      else if (check.key === 'security.exposure' && !scan.accounts) outcomes.push(skipped(check.key, 'noAccount'));
      else outcomes.push(passed(check.key, check.key === 'security.exposure' ? { accounts: scan.accounts } : {}));
    }
  }
  if (checks.some((check) => check.key === 'security.backup.plain')) {
    const key = 'security.backup.plain';
    const targets = await plainBackupTargets(projectId);
    outcomes.push(targets.plain.length ? failed(key, 'WARN', { count: targets.plain.length, items: listed(targets.plain.map((target) => target.name)) }, { targets: targets.plain }) : targets.total ? passed(key, { targets: targets.total }) : skipped(key, 'noBackups'));
    own.add(key);
  }
  const chosen = new Set(checks.map((check) => check.key));
  const { exposureScan } = await securitySettings(projectId);
  const gathered = await Promise.all(
    PROJECT_GATHERERS.map(async (gatherer): Promise<CheckOutcome[]> => {
      const keys = gatherer.keys.filter((key) => chosen.has(key));
      if (!keys.length) return [];
      try {
        const found = await withinTime(gatherer.run({ projectId, marker: input.marker, chosen, resources: input.resources, readsCloud: exposureScan }), GATHER_MS);
        return keys.map((key) => found.find((outcome) => outcome.key === key) ?? skipped(key, 'notApplicable'));
      } catch (error) {
        return keys.map((key) => unreadable(key, describeError(error)));
      }
    }),
  );
  for (const outcome of gathered.flat()) {
    outcomes.push(outcome);
    if (outcome.state === 'fail' || outcome.state === 'pass') own.add(outcome.key);
  }
  const placed = new Set(outcomes.map((outcome) => outcome.key));
  for (const check of checks) if (!placed.has(check.key)) outcomes.push(skipped(check.key, 'notApplicable'));
  return { outcomes, own };
}

interface Subject {
  id: string | null;
  name: string;
  kind: string;
}

async function store(run: SecurityScanRun, subject: Subject, checks: readonly Pick<SecurityCheck, 'key' | 'area'>[], outcomes: readonly CheckOutcome[]): Promise<void> {
  const area = new Map(checks.map((check) => [check.key, check.area]));
  await prisma.securityScanResult.createMany({
    data: outcomes.map((outcome) => ({
      runId: run.id,
      projectId: run.projectId,
      resourceId: subject.id,
      resourceName: subject.name,
      resourceKind: subject.kind,
      check: outcome.key,
      area: area.get(outcome.key) ?? '',
      state: outcome.state,
      severity: outcome.severity,
      params: outcome.params as Prisma.InputJsonValue,
      evidence: fitEvidence(outcome.evidence) as Prisma.InputJsonValue,
      reason: outcome.reason,
    })),
  });
}

interface Tally {
  passed: number;
  failed: number;
  skipped: number;
  errors: number;
  crit: number;
  warn: number;
  info: number;
}

function count(tally: Tally, outcomes: readonly CheckOutcome[]): void {
  for (const outcome of outcomes) {
    if (outcome.state === 'pass') tally.passed += 1;
    else if (outcome.state === 'skip') tally.skipped += 1;
    else if (outcome.state === 'error') tally.errors += 1;
    else {
      tally.failed += 1;
      if (outcome.severity === 'CRIT') tally.crit += 1;
      else if (outcome.severity === 'WARN') tally.warn += 1;
      else tally.info += 1;
    }
  }
}

async function work(run: SecurityScanRun, request: ScanRequest, state: Active): Promise<void> {
  const { projectId, scope } = request;
  const now = Date.now();
  const tally: Tally = { passed: 0, failed: 0, skipped: 0, errors: 0, crit: 0, warn: 0, info: 0 };
  const changed: Reconciled = { opened: [], escalated: [], resolved: [] };
  const broken: string[] = [];
  const note = (result: Reconciled) => {
    changed.opened.push(...result.opened);
    changed.escalated.push(...result.escalated);
    changed.resolved.push(...result.resolved);
  };
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { slug: true, name: true } });
  const all = await listResources(projectId);
  const inside = resourcesIn(scope, all);
  const accepted = await acceptedInSettings(projectId, now);
  const coverage = await projectCoverage(projectId, all, now).catch((): CoverageRow[] => []);
  const team = ownChecksIn(await ownChecks(projectId), scope);
  let scanned = 0;
  let unreached = 0;

  const runTeam = async (resource: ResourceRecord | null) => {
    if (!team.length) return;
    const place: Subject = resource ? { id: resource.id, name: resource.name, kind: resource.kind } : { id: null, name: project.name, kind: 'project' };
    const results = await ownOutcomes(team, resource, { marker: run.marker, now });
    if (!results.length) return;
    const outcomes = results.map((item) => item.outcome);
    count(tally, outcomes);
    await store(run, place, results.map((item) => ({ key: item.outcome.key, area: item.check.area })), outcomes);
    for (const { check, outcome } of results) {
      if (outcome.state !== 'fail' && outcome.state !== 'pass') continue;
      const open = outcome.state === 'fail' && outcome.severity !== null && outcome.severity !== 'INFO' && !isAcceptedRisk(accepted, place.id, outcome.key, outcome.severity);
      const hits = open ? [{ ruleKey: OWN_RULE, subject: outcome.key, severity: outcome.severity as Severity, params: outcome.params, evidence: outcome.evidence } as EvaluatedHit] : [];
      note(await reconcileScope({ projectId, projectSlug: project.slug, source: 'security', scopeKey: ownScopeKey(place.id, check.id), resourceId: place.id, resourceName: place.name, hits, settled: true, quiet: true }));
    }
  };

  const projectWide = projectChecksIn(scope);
  if (projectWide.length) {
    try {
      const { outcomes, own } = await projectOutcomes(projectId, projectWide, { now, marker: run.marker, resources: all });
      count(tally, outcomes);
      await store(run, { id: null, name: project.name, kind: 'project' }, projectWide, outcomes);
      note(await reconcileScope({ projectId, projectSlug: project.slug, source: 'security', scopeKey: 'scan:project', resourceId: null, resourceName: project.name, hits: hitsOf(outcomes, own, null, accepted), only: own, settled: true, quiet: true }));
    } catch (error) {
      broken.push(`${project.name}: ${describeError(error)}`);
    }
  }

  if (wholeProject(scope)) await runTeam(null).catch((error) => broken.push(`${project.name}: ${describeError(error)}`));

  await inBatches(inside, RESOURCES_AT_ONCE, async (resource) => {
    if (state.cancelled) return;
    try {
      const checks = checksFor(memberKindOf(resource.kind, resource.config), scope);
      if (checks.length) {
        const { outcomes, own } = await checkResource(resource, scope, { marker: run.marker, now, coverage });
        count(tally, outcomes);
        await store(run, { id: resource.id, name: resource.name, kind: resource.kind }, checks, outcomes);
        const replaced = outcomes.filter((outcome) => outcome.state === 'fail' && !own.has(outcome.key)).map((outcome) => outcome.key);
        const only = new Set([...own, ...replaced]);
        for (const check of checks) if (check.area === 'attacks') only.delete(check.key);
        note(await reconcileScope({ projectId, projectSlug: project.slug, source: 'security', scopeKey: `scan:${resource.id}`, resourceId: resource.id, resourceName: resource.name, hits: hitsOf(outcomes, own, resource.id, accepted), only, settled: true, quiet: true }));
      }
      await runTeam(resource);
    } catch (error) {
      broken.push(`${resource.name}: ${describeError(error)}`);
      unreached += 1;
    }
    scanned += 1;
    await prisma.securityScanRun.update({ where: { id: run.id }, data: { scanned, resources: inside.length, ...tally } }).catch(() => undefined);
  });

  const nothing = broken.length > 0 && unreached >= inside.length && tally.passed + tally.failed === 0;
  const status = state.cancelled ? 'CANCELLED' : nothing ? 'FAILED' : broken.length || tally.errors ? 'PARTIAL' : 'SUCCEEDED';
  const finished = await prisma.securityScanRun.update({
    where: { id: run.id },
    data: { status, finishedAt: new Date(), scanned, resources: inside.length, ...tally, opened: changed.opened.length, resolved: changed.resolved.length, error: broken.length ? broken.join('\n').slice(0, 4_000) : null },
  });
  if (!state.cancelled) await scanFinished({ run: finished, notify: request.notify ?? readNotify(null), ...changed });
}

export async function startScan(request: ScanRequest): Promise<{ runId: string; started: boolean }> {
  const busy = held.active.get(request.projectId);
  if (busy) return { runId: busy.runId, started: false };
  const state: Active = { runId: '', cancelled: false, done: Promise.resolve() };
  held.active.set(request.projectId, state);
  let run: SecurityScanRun;
  try {
    run = await prisma.securityScanRun.create({
      data: { projectId: request.projectId, profileId: request.profileId ?? null, name: request.name.slice(0, 120), trigger: request.trigger, status: 'RUNNING', scope: request.scope as unknown as Prisma.InputJsonValue, report: readReportSettings(request.report) as unknown as Prisma.InputJsonValue, marker: randomBytes(9).toString('hex'), userId: request.userId ?? null },
    });
  } catch (error) {
    held.active.delete(request.projectId);
    throw error;
  }
  state.runId = run.id;
  if (request.profileId) await prisma.securityScanProfile.updateMany({ where: { id: request.profileId }, data: { lastRunAt: run.startedAt } });
  state.done = inProject(request.projectId, () => work(run, request, state))
    .catch(async (error) => {
      await prisma.securityScanRun.updateMany({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), error: describeError(error).slice(0, 4_000) } }).catch(() => undefined);
    })
    .finally(() => {
      if (held.active.get(request.projectId) === state) held.active.delete(request.projectId);
    });
  return { runId: run.id, started: true };
}

export async function cancelScan(projectId: string, runId: string): Promise<boolean> {
  const state = held.active.get(projectId);
  if (state?.runId === runId) {
    state.cancelled = true;
    return true;
  }
  const stopped = await prisma.securityScanRun.updateMany({ where: { id: runId, projectId, status: 'RUNNING' }, data: { status: 'FAILED', finishedAt: new Date(), error: 'security.scan.error.interrupted' } });
  return stopped.count > 0;
}

export async function startProfile(projectId: string, profileId: string, trigger: ScanTrigger, userId: string | null): Promise<{ runId: string; started: boolean } | null> {
  const profile = await prisma.securityScanProfile.findFirst({ where: { id: profileId, projectId } });
  if (!profile) return null;
  return startScan({ projectId, profileId: profile.id, name: profile.name, scope: readScope(profile.scope), notify: readNotify(profile.notify), report: readReportSettings(profile.report), trigger, userId });
}
