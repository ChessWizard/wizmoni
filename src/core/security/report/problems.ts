import type { Severity } from '../../rules/types';
import type { AttackType } from '../attacks';
import { findingOf } from '../attacks';
import type { OwaspRisk, ScanArea } from '../checks';
import type { EvidenceLine } from '../evidence';
import { evidenceLines } from '../evidence';
import type { Guide, GuideCode, GuideLink, GuideSubject } from '../guides';
import { NO_SUBJECT, guideFor } from '../guides';
import type { Reference } from '../references';
import { referencesOf, weakness } from '../references';
import type { ResultParams } from '../results';
import { resultAbout, resultFixes, resultMessage, resultTitle } from '../results';
import type { PlanStep, PlanTarget, PlanTerm, ScanResultRow } from '../scans';
import { planOf, stepKey } from '../scans';
import type { ReportAttack, ReportWords } from './model';

export interface ReportPlace {
  target: PlanTarget;
  name: string;
  message: string;
  evidence: EvidenceLine[];
}

/** The lines that put one problem right, and the resources they are meant for. */
export interface ReportFix {
  names: string[];
  guide: Guide;
}

export interface ReportProblem {
  key: string;
  number: number;
  check: string;
  rule: string;
  title: string;
  about: string;
  severity: Severity;
  term: PlanTerm;
  area: ScanArea;
  owasp: OwaspRisk | null;
  places: ReportPlace[];
  steps: string[];
  fixes: ReportFix[];
  references: Reference[];
  links: GuideLink[];
}

const linksIn = (evidence: Record<string, unknown>): GuideLink[] => (Array.isArray(evidence.links) ? evidence.links : []).filter((url): url is string => typeof url === 'string' && /^https?:\/\//.test(url)).map((url) => ({ name: url, url }));

const weaknessesIn = (evidence: Record<string, unknown>): Reference[] => (Array.isArray(evidence.cwe) ? evidence.cwe : []).filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)).map(weakness);

const once = <T>(items: readonly T[], key: (item: T) => string): T[] => [...new Map(items.map((item) => [key(item), item])).values()];

const linesOf = (codes: readonly GuideCode[]) => codes.map((item) => `${item.place}\n${item.lang}\n${item.code}`).join('\n\n');

/** One entry for every different set of lines, with the names of all the places that need exactly those. */
export function groupedGuides(items: readonly { name: string; guide: Guide | null }[]): ReportFix[] {
  const groups = new Map<string, ReportFix>();
  for (const { name, guide } of items) {
    if (!guide) continue;
    const key = [linesOf(guide.change), linesOf(guide.apply), guide.care.join()].join('\u0000');
    const group = groups.get(key);
    if (!group) groups.set(key, { names: [name], guide });
    else {
      if (!group.names.includes(name)) group.names.push(name);
      group.guide = { ...group.guide, verify: once([...group.guide.verify, ...guide.verify], (item) => `${item.place}\n${item.code}`) };
    }
  }
  return [...groups.values()];
}

/** The steps in words: said once when they fit every place, with the name in front where they differ. */
export function sharedSteps(items: readonly { name: string; steps: readonly string[] }[]): string[] {
  const longest = Math.max(0, ...items.map((item) => item.steps.length));
  return Array.from({ length: longest }, (_, index) => {
    const texts = new Map<string, string[]>();
    for (const { name, steps } of items) if (steps[index]) texts.set(steps[index], [...(texts.get(steps[index]) ?? []), name]);
    if (texts.size <= 1) return [...texts.keys()];
    return [...texts].map(([text, names]) => `${[...new Set(names)].join(', ')}: ${text}`);
  }).flat();
}

export function problemOf(step: PlanStep, number: number, subjects: Readonly<Record<string, GuideSubject>>, words: ReportWords): ReportProblem {
  const { say } = words;
  const rows = step.targets.map((target) => ({ target, row: { check: step.check, rule: step.rule, state: 'fail' as const, params: target.params, evidence: target.evidence, reason: null, resourceName: target.resourceName, fixes: step.fixes } }));
  const lead = rows[0].row;
  const fixes = groupedGuides(rows.map(({ target }) => ({ name: target.resourceName, guide: guideFor(step.check, (target.resourceId && subjects[target.resourceId]) || NO_SUBJECT, { params: target.params, evidence: target.evidence }) })));
  return {
    key: stepKey(step),
    number,
    check: step.check,
    rule: step.rule,
    title: resultTitle(lead, say),
    about: resultAbout(lead, say),
    severity: step.severity,
    term: step.term,
    area: step.area,
    owasp: step.owasp,
    places: rows.map(({ target, row }) => ({ target, name: target.resourceName, message: resultMessage(row, say), evidence: evidenceLines(row, words) })),
    steps: sharedSteps(rows.map(({ target, row }) => ({ name: target.resourceName, steps: resultFixes(row, say) }))),
    fixes,
    references: once([...referencesOf(step.check), ...rows.flatMap(({ row }) => weaknessesIn(row.evidence))], (item) => `${item.standard}:${item.id}`),
    links: once([...fixes.flatMap((fix) => fix.guide.links), ...rows.flatMap(({ row }) => linksIn(row.evidence))], (link) => link.url).slice(0, 12),
  };
}

export function reportProblems(results: readonly ScanResultRow[], subjects: Readonly<Record<string, GuideSubject>>, words: ReportWords): ReportProblem[] {
  return planOf(results).map((step, index) => problemOf(step, index + 1, subjects, words));
}

const ATTACK_FACTS = (attack: ReportAttack): { params: ResultParams; evidence: Record<string, unknown> } => ({
  params: { type: `msg:attack.type.${attack.type}`, requests: attack.requests, addresses: attack.addresses, address: attack.sources[0]?.address ?? '', route: attack.routes[0]?.path ?? '', count: 1 },
  evidence: { type: attack.type, stage: attack.stage, requests: attack.requests, sources: attack.sources, routes: attack.routes },
});

export interface AttackAdvice {
  rule: string;
  title: string;
  message: string;
  about: string;
  steps: string[];
  guide: Guide | null;
  references: readonly Reference[];
}

export const attackRule = (attack: { type: AttackType; stage: ReportAttack['stage'] }) => findingOf(attack.type, attack.stage);

/** What to do about one attack: the advice for its kind, with the lines that keep these very addresses out. */
export function attackAdvice(attack: ReportAttack, fixes: number, subject: GuideSubject | undefined, words: ReportWords): AttackAdvice {
  const { say } = words;
  const rule = attackRule(attack);
  const facts = ATTACK_FACTS(attack);
  const row = { check: rule, rule, state: 'fail' as const, ...facts, reason: null, resourceName: attack.resourceName, fixes };
  return { rule, title: resultTitle(row, say), message: resultMessage(row, say), about: resultAbout(row, say), steps: resultFixes(row, say), guide: guideFor(rule, subject ?? NO_SUBJECT, facts), references: referencesOf(rule) };
}
