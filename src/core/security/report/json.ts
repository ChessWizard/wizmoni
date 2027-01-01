import { ruleMeta } from '../../rules/catalog';
import { evidenceLines } from '../evidence';
import type { Guide, GuideCode } from '../guides';
import { placeName } from '../guides';
import type { Reference } from '../references';
import { STANDARD_NAMES, referencesOf } from '../references';
import { owaspOfResult, resultMessage, resultTitle } from '../results';
import type { ScanResultRow } from '../scans';
import { postureOf } from '../scans';
import { coverageCounts, testingCoverage } from './coverage';
import { reportTitle } from './document';
import type { ReportAttack, ReportData, ReportWords } from './model';
import type { ReportProblem } from './problems';
import { attackAdvice, attackRule, reportProblems } from './problems';

export const REPORT_FILE_FORMAT = 'wizmoni-security-report';
export const REPORT_FILE_VERSION = 1;

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());

const codesOf = (codes: readonly GuideCode[], words: ReportWords) => codes.map((item) => ({ place: placeName(item, words.say), language: item.lang, code: item.code, ...(item.choice ? { choice: item.choice } : {}) }));

function guideOf(guide: Guide, words: ReportWords) {
  return {
    care: guide.care.map((care) => words.say(`security.guide.care.${care}`)),
    change: codesOf(guide.change, words),
    apply: codesOf(guide.apply, words),
    verify: codesOf(guide.verify, words),
  };
}

const referenceOf = (reference: Reference) => ({ standard: STANDARD_NAMES[reference.standard], id: reference.label, name: reference.name, url: reference.url });

function problemOf(problem: ReportProblem, words: ReportWords) {
  return {
    number: problem.number,
    check: problem.check,
    rule: problem.rule,
    title: problem.title,
    severity: problem.severity,
    when: problem.term,
    area: problem.area,
    owasp: problem.owasp,
    why: problem.about,
    places: problem.places.map(({ target, message, evidence }) => ({ resourceId: target.resourceId, resource: target.resourceId === null ? null : target.resourceName, kind: target.resourceKind, subject: target.subject, message, evidence })),
    steps: problem.steps,
    fixes: problem.fixes.map((fix) => ({ resources: fix.names, ...guideOf(fix.guide, words) })),
    links: problem.links,
    references: problem.references.map(referenceOf),
  };
}

function resultOf(row: ScanResultRow, words: ReportWords) {
  return {
    check: row.check,
    rule: row.rule,
    title: resultTitle(row, words.say),
    state: row.state,
    severity: row.state === 'fail' ? row.severity : null,
    accepted: row.accepted,
    area: row.area,
    owasp: owaspOfResult(row),
    resourceId: row.resourceId,
    resource: row.resourceId === null ? null : row.resourceName,
    kind: row.resourceKind,
    subject: row.subject,
    message: resultMessage(row, words.say),
    evidence: evidenceLines(row, words),
    references: referencesOf(row.check).map((reference) => reference.label),
    checkedAt: iso(row.at),
  };
}

function attackOf(attack: ReportAttack, data: ReportData, words: ReportWords) {
  const advice = attackAdvice(attack, ruleMeta(attackRule(attack))?.fixes ?? 0, attack.resourceId ? data.subjects[attack.resourceId] : undefined, words);
  return {
    id: attack.id,
    type: attack.type,
    title: words.say(`attack.type.${attack.type}`),
    stage: attack.stage,
    severity: attack.severity,
    status: attack.status,
    resourceId: attack.resourceId,
    resource: attack.resourceName,
    startedAt: iso(attack.startedAt),
    lastSeenAt: iso(attack.lastSeenAt),
    endedAt: iso(attack.endedAt),
    requests: attack.requests,
    peakPerMinute: attack.peakPerMinute,
    addresses: attack.addresses,
    answers: attack.answers,
    sources: attack.sources.map((source) => ({ ...source, firstAt: iso(source.firstAt), lastAt: iso(source.lastAt) })),
    routes: attack.routes,
    partial: attack.partial,
    message: advice.message,
    steps: advice.steps,
    ...(advice.guide ? { fix: guideOf(advice.guide, words) } : {}),
  };
}

/** The whole report for another program to read. */
export function reportJson(data: ReportData, words: ReportWords): Record<string, unknown> {
  const { run } = data;
  const posture = postureOf(data.results.map((row) => ({ ...row, state: row.accepted ? ('pass' as const) : row.state })));
  const coverage = testingCoverage(data.results);
  const { total, ...states } = coverageCounts(coverage);
  return {
    format: REPORT_FILE_FORMAT,
    version: REPORT_FILE_VERSION,
    language: words.language,
    createdAt: iso(data.at),
    project: data.project,
    subject: data.subject,
    title: reportTitle(data, words),
    ...(data.link ? { link: data.link } : {}),
    ...(run ? { scan: { ...run, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt) } } : {}),
    ...(data.subject === 'attack'
      ? {}
      : {
          summary: { critical: posture.crit, warnings: posture.warn, notes: posture.info, failed: posture.failed, passed: posture.passed, unread: posture.unread, skipped: posture.skipped, passedShare: posture.share },
          areas: posture.areas,
          owasp: posture.owasp,
          problems: reportProblems(data.results, data.subjects, words).map((problem) => problemOf(problem, words)),
          results: data.results.filter((row) => data.contents === 'all' || row.state === 'fail' || row.state === 'error').map((row) => resultOf(row, words)),
          acceptedRisks: data.risks.map((risk) => ({ ...risk, at: iso(risk.at), until: iso(risk.until) })),
        }),
    ...(data.attacks ? { attacks: data.attacks.map((attack) => attackOf(attack, data, words)) } : {}),
    blocks: data.blocks.map((block) => ({ ...block, createdAt: iso(block.createdAt), expiresAt: iso(block.expiresAt) })),
    ...(data.subject === 'attack' || run?.source ? {} : { testingGuide: { name: 'OWASP WSTG', total, ...states, tests: coverage.flatMap((group) => group.tests.map((test) => ({ ...test, group: group.name }))) } }),
  };
}
