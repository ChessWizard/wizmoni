import type { Severity } from '@/core/rules/types';
import { severityRank } from '@/core/rules/types';
import { placeTitle } from '@/core/security/block-places';
import { isWanted } from '@/core/security/blocks';
import { isProtective } from '@/core/flows/templates';
import { actionSchema, triggerSchema } from '@/core/flows/types';
import { isSecurityCheck } from '@/core/security/checks';
import type { EvidenceWords } from '@/core/security/evidence';
import { evidenceLines } from '@/core/security/evidence';
import { referenceText, referencesOf } from '@/core/security/references';
import { coverageCounts, testingCoverage } from '@/core/security/report/coverage';
import { isImportedCheck, isOwnCheck, resultAbout, resultFixes, resultMessage, resultTitle } from '@/core/security/results';
import type { ResultFact, ScanResultRow } from '@/core/security/scans';
import { postureOf } from '@/core/security/scans';
import type { SecuritySubject } from '@/core/security/subjects';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import { prisma } from '@/services/db/client';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import type { AttackRow } from './attacks';
import { activeAttacks, attackById, attackDetail, listAttacks } from './attacks';
import { blockPlaces } from './block-places';
import { listBlocks } from './blocks';
import { factsOf, scanFacts } from './facts';
import { securitySettings } from './scan';
import type { ScanRunRow } from './scans';
import { scanProfiles, scanRunDetail, scanRuns, securityPosture } from './scans';

const PROBLEMS_MAX = 150;
const UNREAD_MAX = 40;
const ATTACKS_MAX = 25;
const EVIDENCE_MAX = 1_500;
const DAY = 86_400_000;

export interface SecurityReport {
  report: Record<string, unknown>;
  label: string;
  resourceId: string | null;
}

const say = (key: string, params?: Record<string, string | number>) => translateDynamic('en', key, params, '');
const WORDS: EvidenceWords = { say, number: (value) => String(value), moment: (at) => new Date(at).toISOString() };

function evidenceOf(row: ScanResultRow): string[] | undefined {
  const lines = evidenceLines(row, WORDS).map((line) => [line.label, line.values.join(' | ')].filter(Boolean).join(': '));
  const kept: string[] = [];
  let room = EVIDENCE_MAX;
  for (const line of lines) {
    if (line.length > room) {
      kept.push(room > 80 ? `${line.slice(0, room)}…` : '…');
      break;
    }
    kept.push(line);
    room -= line.length;
  }
  return kept.length ? kept : undefined;
}

const keyOf = (row: Pick<ScanResultRow, 'check' | 'rule'>) => (isSecurityCheck(row.check) ? row.rule : row.check);

function originOf(check: string): string | undefined {
  if (isOwnCheck(check)) return 'a check the team wrote';
  return isImportedCheck(check) ? 'a result file of another tool the team imported' : undefined;
}

function guidanceOf(row: ScanResultRow) {
  const standards = referencesOf(row.check).map(referenceText);
  return { meaning: resultAbout(row, say), fixes: resultFixes(row, say), ...(standards.length ? { standards } : {}), ...(originOf(row.check) ? { origin: originOf(row.check) } : {}) };
}

function problems(rows: readonly ScanResultRow[], most: number) {
  const failing = rows.filter((row) => row.state === 'fail' && !row.accepted).sort((a, b) => severityRank(b.severity ?? 'INFO') - severityRank(a.severity ?? 'INFO'));
  const guidance = new Map<string, ReturnType<typeof guidanceOf>>();
  for (const row of failing.slice(0, most)) if (!guidance.has(keyOf(row))) guidance.set(keyOf(row), guidanceOf(row));
  return {
    failed: failing.slice(0, most).map((row) => ({
      check: keyOf(row),
      title: resultTitle(row, say),
      found: resultMessage(row, say),
      severity: row.severity,
      resource: row.resourceId === null ? 'the project itself' : row.resourceName,
      kind: row.resourceKind,
      subject: row.subject || undefined,
      evidence: evidenceOf(row),
      checkedAt: new Date(row.at).toISOString(),
    })),
    failedNotListed: Math.max(0, failing.length - most),
    guidance: Object.fromEntries(guidance),
    acceptedByTheTeam: rows.filter((row) => row.accepted).map((row) => ({ check: keyOf(row), title: resultTitle(row, say), resource: row.resourceName })),
    couldNotBeChecked: rows
      .filter((row) => row.state === 'error')
      .slice(0, UNREAD_MAX)
      .map((row) => ({ check: row.check, title: resultTitle(row, say), resource: row.resourceName, why: resultMessage(row, say) || null })),
  };
}

function testingGuide(results: readonly ScanResultRow[]) {
  const { failed, passed, unread, open, person } = coverageCounts(testingCoverage(results));
  return { testsWithAProblem: failed, testsPassed: passed, testsThatCouldNotBeRead: unread, testsNotPartOfTheseResults: open, testsThatNeedAPersonOrAnotherTool: person };
}

function counts(results: readonly ScanResultRow[]) {
  const value = postureOf(results.map((row) => ({ check: row.check, area: row.area, state: row.accepted ? ('pass' as const) : row.state, severity: row.severity, resourceId: row.resourceId, subject: row.subject })) as ResultFact[]);
  return {
    checkedAt: results.length ? new Date(Math.max(...results.map((row) => row.at))).toISOString() : null,
    passed: value.passed,
    failed: value.failed,
    critical: value.crit,
    warnings: value.warn,
    notes: value.info,
    couldNotBeRead: value.unread,
    notApplicable: value.skipped,
    byArea: value.areas.map((area) => ({ area: area.area, passed: area.passed, failed: area.failed, worst: area.worst })),
    byOwasp: value.owasp.map((risk) => ({ risk: `${risk.risk} ${say(`scan.owasp.${risk.risk}`)}`.trim(), passed: risk.passed, failed: risk.failed, worst: risk.worst })),
    owaspTestingGuide: testingGuide(results),
  };
}

export function importedFrom(run: Pick<ScanRunRow, 'source'>) {
  const { source } = run;
  return source ? { importedFrom: { tool: source.name, version: source.version, file: source.file, ranAt: source.at === null ? null : new Date(source.at).toISOString() } } : {};
}

export function shortAttack(attack: AttackRow) {
  return {
    type: attack.type,
    meaning: say(`attack.type.${attack.type}`),
    severity: attack.severity,
    stage: attack.stage,
    status: attack.status,
    resource: attack.resourceName,
    startedAt: new Date(attack.startedAt).toISOString(),
    lastSeenAt: new Date(attack.lastSeenAt).toISOString(),
    requests: attack.requests,
    addresses: attack.addresses,
    topSources: attack.sources.slice(0, 5).map((source) => source.address),
    topRoutes: attack.routes.slice(0, 5).map((route) => `${route.method} ${route.path.slice(0, 160)}`),
    answers: attack.answers,
    blockedAddresses: attack.blocked,
  };
}

async function protections(projectId: string, seen: (id: string) => boolean) {
  const [settings, blocks, places, profiles, flows, resources] = await Promise.all([
    securitySettings(projectId),
    listBlocks(projectId, { limit: 200 }),
    blockPlaces(projectId),
    scanProfiles(projectId),
    prisma.flow.findMany({ where: { projectId }, select: { name: true, enabled: true, dryRun: true, trigger: true, action: true } }),
    prisma.resource.findMany({ where: { projectId, id: { in: (await securitySettings(projectId)).watch.leftOut } }, select: { id: true, name: true } }),
  ]);
  const active = [...new Set(blocks.filter((block) => isWanted(block.status)).map((block) => block.address))];
  return {
    attackWatching: {
      on: settings.watch.enabled,
      everyMinutes: settings.watch.everyMin,
      limits: settings.watch.limits,
      switchedOffTypes: settings.watch.off,
      resourcesLeftOut: resources.filter((resource) => seen(resource.id)).map((resource) => resource.name),
      trustedAddresses: settings.watch.allow.length,
    },
    blocking: {
      places: places.map((place) => ({ name: placeTitle(place, say), kind: say(`security.block.method.${place.kind}`), state: say(`security.place.health.${place.health}`), chosenByItself: place.byDefault, problem: place.state.problem ? say(place.state.problem.key, place.state.problem.params) : null })),
      hours: settings.blocking.hours,
      activeBlocks: active.length,
      blockedAddresses: active.slice(0, 40),
    },
    scanPlans: profiles.map((profile) => ({ name: say(profile.name) || profile.name, on: profile.enabled, cron: profile.cron, timeZone: profile.timeZone, depth: profile.scope.depth })),
    protectionFlows: flows.flatMap((flow) => {
      const trigger = triggerSchema.safeParse(flow.trigger).data ?? null;
      const action = actionSchema.safeParse(flow.action).data ?? null;
      return isProtective(trigger, action) ? [{ name: flow.name, on: flow.enabled, dryRun: flow.dryRun, trigger: trigger?.type, action: action?.type }] : [];
    }),
  };
}

export interface ReportOptions {
  problems?: number;
  only?: ReadonlySet<string> | null;
  now?: number;
}

export async function securityReport(projectId: string, subject: SecuritySubject, locale: Locale, options: ReportOptions = {}): Promise<SecurityReport | null> {
  const { problems: most = PROBLEMS_MAX, only = null, now = Date.now() } = options;
  const [project, hidden] = await Promise.all([prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } }), hiddenFromAssistant(projectId)]);
  if (!project) return null;
  const seen = (id: string | null) => (id === null ? !only : !hidden.has(id) && (!only || only.has(id)));
  const mine = <T extends { resourceId: string | null }>(rows: readonly T[]) => rows.filter((row) => seen(row.resourceId));
  const day = (at: number) => new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { day: 'numeric', month: 'short', year: 'numeric' }).format(at);
  const base = { subject: subject.type, computedAt: new Date(now).toISOString() };

  if (subject.type === 'attack') {
    const detail = await attackDetail(projectId, project.slug, subject.id);
    if (!detail) return null;
    const { attack } = detail;
    const posture = seen(attack.resourceId) ? await securityPosture(projectId, attack.resourceId, now) : null;
    return {
      label: `${translateDynamic(locale, `attack.type.${attack.type}`, undefined, attack.type)} · ${attack.resourceName}`,
      resourceId: attack.resourceId,
      report: {
        ...base,
        attack: { ...factsOf(attack, project.slug), meaning: say(`attack.typeHint.${attack.type}`), stageMeaning: say(`attack.stageHint.${attack.stage}`), note: attack.note },
        advice: { meaning: say(`rule.${detail.rule}.about`), fixes: Array.from({ length: detail.fixes }, (_, index) => say(`rule.${detail.rule}.fix.${index + 1}`)).filter(Boolean) },
        sameAddressesElsewhere: mine(detail.related).map(shortAttack),
        blocksOfTheseAddresses: detail.blocks.map((block) => ({ address: block.address, status: block.status, method: block.method, since: new Date(block.createdAt).toISOString(), until: block.expiresAt === null ? null : new Date(block.expiresAt).toISOString() })),
        openProblemsOfTheResource: posture ? problems(posture.results, most) : null,
        protections: await protections(projectId, seen),
      },
    };
  }

  if (subject.type === 'scan') {
    const [detail, facts] = await Promise.all([scanRunDetail(projectId, subject.id), scanFacts(projectId, subject.id, 'en')]);
    if (!detail || !facts) return null;
    const { rows } = await scanRuns(projectId, { profileId: detail.run.profileId, before: detail.run.startedAt, limit: 3 });
    return {
      label: `${translateDynamic(locale, detail.run.name, undefined, detail.run.name)} · ${day(detail.run.startedAt)}`,
      resourceId: null,
      report: {
        ...base,
        scan: { ...facts, depth: detail.run.scope.depth, error: detail.run.error ? say(detail.run.error) || detail.run.error : null, ...importedFrom(detail.run) },
        ...(detail.run.source ? {} : { owaspTestingGuide: testingGuide(detail.results) }),
        ...problems(mine(detail.results), most),
        earlierRuns: detail.run.profileId ? rows.map((run) => ({ at: new Date(run.startedAt).toISOString(), critical: run.crit, warnings: run.warn, notes: run.info, passed: run.passed, couldNotBeRead: run.errors })) : [],
        activeAttacks: mine(await activeAttacks(projectId)).slice(0, ATTACKS_MAX).map(shortAttack),
        protections: await protections(projectId, seen),
      },
    };
  }

  if (subject.type === 'resource') {
    const resource = await prisma.resource.findFirst({ where: { id: subject.id, projectId }, select: { id: true, name: true, kind: true } });
    if (!resource) return null;
    const members = await prisma.resource.findMany({ where: { projectId, OR: [{ clusterId: resource.id }, { stackId: resource.id }] }, select: { id: true } });
    const scope = [resource.id, ...members.map((member) => member.id)].filter(seen);
    const [posture, attacks] = await Promise.all([securityPosture(projectId, scope, now), listAttacks(projectId, { resourceId: scope, limit: ATTACKS_MAX })]);
    return {
      label: resource.name,
      resourceId: resource.id,
      report: { ...base, resource: { name: resource.name, kind: resource.kind }, state: counts(posture.results), ...problems(posture.results, most), attacks: attacks.rows.map(shortAttack), protections: await protections(projectId, seen) },
    };
  }

  const [posture, active, recent] = await Promise.all([securityPosture(projectId, null, now), activeAttacks(projectId), listAttacks(projectId, { limit: 200 })]);
  const results = mine(posture.results);
  const lately = mine(recent.rows).filter((attack) => attack.lastSeenAt >= now - 14 * DAY);
  const byType = new Map<string, { attacks: number; requests: number; worst: Severity }>();
  for (const attack of lately) {
    const known = byType.get(attack.type) ?? { attacks: 0, requests: 0, worst: 'INFO' as Severity };
    byType.set(attack.type, { attacks: known.attacks + 1, requests: known.requests + attack.requests, worst: severityRank(attack.severity) > severityRank(known.worst) ? attack.severity : known.worst });
  }
  return {
    label: day(now),
    resourceId: null,
    report: {
      ...base,
      state: counts(results),
      ...problems(results, most),
      activeAttacks: mine(active).slice(0, ATTACKS_MAX).map(shortAttack),
      attacksInTheLast14Days: Object.fromEntries(byType),
      protections: await protections(projectId, seen),
    },
  };
}

export async function subjectExists(projectId: string, subject: SecuritySubject): Promise<boolean> {
  if (subject.type === 'posture') return true;
  if (subject.type === 'attack') return (await attackById(projectId, subject.id)) !== null;
  if (subject.type === 'scan') return (await prisma.securityScanRun.count({ where: { id: subject.id, projectId } })) > 0;
  return (await prisma.resource.count({ where: { id: subject.id, projectId } })) > 0;
}
