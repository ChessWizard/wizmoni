import type { Severity } from '@/core/rules/types';
import { severityRank } from '@/core/rules/types';
import { blockingReady } from '@/core/security/blocks';
import { isProtective } from '@/core/flows/templates';
import { actionSchema, triggerSchema } from '@/core/flows/types';
import type { ResultFact } from '@/core/security/scans';
import { postureOf } from '@/core/security/scans';
import type { SecuritySubject } from '@/core/security/subjects';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import { prisma } from '@/services/db/client';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import type { AttackRow } from './attacks';
import { activeAttacks, attackById, attackDetail, listAttacks } from './attacks';
import { listBlocks } from './blocks';
import { factsOf, scanFacts } from './facts';
import { securitySettings } from './scan';
import type { ScanResultRow } from './scans';
import { scanProfiles, scanRunDetail, scanRuns, securityPosture } from './scans';

const PROBLEMS_MAX = 60;
const UNREAD_MAX = 40;
const ATTACKS_MAX = 25;
const EVIDENCE_MAX = 700;
const DAY = 86_400_000;

export interface SecurityReport {
  report: Record<string, unknown>;
  label: string;
  resourceId: string | null;
}

const say = (key: string, params?: Record<string, string | number>) => translateDynamic('en', key, params, '');

function trimmed(evidence: Record<string, unknown>): unknown {
  const text = JSON.stringify(evidence);
  return text === '{}' ? undefined : text.length <= EVIDENCE_MAX ? evidence : `${text.slice(0, EVIDENCE_MAX)}…`;
}

function words(row: ScanResultRow, part: string): string {
  return say(`rule.${row.rule}.${part}`, { ...row.params, resource: row.resourceName });
}

function problems(rows: readonly ScanResultRow[], most: number) {
  const failing = rows.filter((row) => row.state === 'fail' && !row.accepted).sort((a, b) => severityRank(b.severity ?? 'INFO') - severityRank(a.severity ?? 'INFO'));
  const guidance = new Map<string, { meaning: string; fixes: string[] }>();
  for (const row of failing.slice(0, most)) {
    if (guidance.has(row.rule)) continue;
    guidance.set(row.rule, { meaning: words(row, 'about'), fixes: Array.from({ length: row.fixes }, (_, index) => words(row, `fix.${index + 1}`)).filter(Boolean) });
  }
  return {
    failed: failing.slice(0, most).map((row) => ({
      check: row.rule,
      title: words(row, 'title'),
      found: words(row, 'message'),
      severity: row.severity,
      resource: row.resourceName,
      kind: row.resourceKind,
      subject: row.subject || undefined,
      evidence: trimmed(row.evidence),
      checkedAt: new Date(row.at).toISOString(),
    })),
    failedNotListed: Math.max(0, failing.length - most),
    guidance: Object.fromEntries(guidance),
    acceptedByTheTeam: rows.filter((row) => row.accepted).map((row) => ({ check: row.rule, resource: row.resourceName })),
    couldNotBeChecked: rows
      .filter((row) => row.state === 'error')
      .slice(0, UNREAD_MAX)
      .map((row) => ({ check: row.check, resource: row.resourceName, why: row.reason ? say(row.reason, row.params) || row.reason : null })),
  };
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
    byOwasp: value.owasp.map((risk) => ({ risk: `${risk.risk} ${say(`owasp.${risk.risk}`)}`.trim(), passed: risk.passed, failed: risk.failed, worst: risk.worst })),
  };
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
  const [settings, blocks, profiles, flows, resources] = await Promise.all([
    securitySettings(projectId),
    listBlocks(projectId, { limit: 200 }),
    scanProfiles(projectId),
    prisma.flow.findMany({ where: { projectId }, select: { name: true, enabled: true, dryRun: true, trigger: true, action: true } }),
    prisma.resource.findMany({ where: { projectId, id: { in: (await securitySettings(projectId)).watch.leftOut } }, select: { id: true, name: true } }),
  ]);
  const active = blocks.filter((block) => block.status === 'ACTIVE');
  return {
    attackWatching: {
      on: settings.watch.enabled,
      everyMinutes: settings.watch.everyMin,
      limits: settings.watch.limits,
      switchedOffTypes: settings.watch.off,
      resourcesLeftOut: resources.filter((resource) => seen(resource.id)).map((resource) => resource.name),
      trustedAddresses: settings.watch.allow.length,
    },
    blocking: { method: settings.blocking.method, ready: blockingReady(settings.blocking), hours: settings.blocking.hours, activeBlocks: active.length, blockedAddresses: active.slice(0, 40).map((block) => block.address) },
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
        scan: { ...facts, depth: detail.run.scope.depth, error: detail.run.error ? say(detail.run.error) || detail.run.error : null },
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
