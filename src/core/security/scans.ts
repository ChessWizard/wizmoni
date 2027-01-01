import { z } from 'zod';
import { readLeniently } from '../format/stored';
import { isTimeZone, parseCron } from '../flows/cron';
import { withMembers } from '../stacks/members';
import type { MemberKind, ResourceKind } from '../resources/kinds';
import { RESOURCE_KINDS, effectiveKind, isGroup } from '../resources/kinds';
import { SEVERITIES, severityRank } from '../rules/types';
import type { Severity } from '../rules/types';
import type { CheckState, OwaspRisk, ScanArea, SecurityCheck } from './checks';
import { OWASP_RISKS, SCAN_AREAS, SCAN_DEPTHS, SECURITY_CHECKS, checksForKind, isSecurityCheck, projectChecks } from './checks';
import type { OwnCheckKind } from './own-check-kinds';
import { isProjectCheck, ownCheckFits, ownChecksIn } from './own-check-kinds';
import type { ScanReportSettings } from './report-settings';
import { scanReportSchema } from './report-settings';
import type { ResultParams } from './results';
import { isOwnCheck, owaspOfResult } from './results';

export const SCAN_TRIGGERS = ['schedule', 'manual', 'flow', 'assistant', 'import'] as const;
export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];

export const SCAN_STATUSES = ['RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const scanScopeSchema = z.object({
  depth: z.enum(SCAN_DEPTHS).default('standard'),
  areas: z.array(z.enum(SCAN_AREAS)).max(SCAN_AREAS.length).default([]),
  kinds: z.array(z.enum(RESOURCE_KINDS)).max(RESOURCE_KINDS.length).default([]),
  resourceIds: z.array(z.string().min(1).max(60)).max(500).default([]),
  off: z
    .array(z.string().max(80).refine((key) => isSecurityCheck(key) || isOwnCheck(key), 'security.scan.error.check'))
    .max(500)
    .default([]),
  lookbackHours: z.number().int().min(1).max(168).default(24),
});
export type ScanScope = z.output<typeof scanScopeSchema>;

export const scanNotifySchema = z.object({
  channelIds: z.array(z.string().min(1).max(60)).max(50).default([]),
  minSeverity: z.enum(SEVERITIES).default('WARN'),
  onlyNew: z.boolean().default(true),
  off: z.boolean().default(false),
});
export type ScanNotify = z.output<typeof scanNotifySchema>;

export const scanProfileSchema = z.object({
  name: z.string().trim().min(1, 'security.scan.error.name').max(80, 'security.scan.error.name'),
  enabled: z.boolean().default(true),
  cron: z
    .string()
    .trim()
    .max(120, 'flow.trigger.cronInvalid')
    .refine((value) => parseCron(value) !== null, 'flow.trigger.cronInvalid'),
  timeZone: z
    .string()
    .trim()
    .max(60)
    .refine(isTimeZone, 'security.scan.error.timeZone')
    .default('UTC'),
  scope: scanScopeSchema,
  notify: scanNotifySchema,
  report: scanReportSchema.default(scanReportSchema.parse({})),
});
export type ScanProfileInput = z.output<typeof scanProfileSchema>;

export const DAILY_CRON = '20 3 * * *';

export function scanNameParam(name: string): string {
  return /^security\.scan\.\w+Name$/.test(name) ? `msg:${name}` : name;
}

export function readScope(value: unknown): ScanScope {
  return readLeniently(scanScopeSchema, value);
}

export function readNotify(value: unknown): ScanNotify {
  return readLeniently(scanNotifySchema, value);
}

export function readReportSettings(value: unknown): ScanReportSettings {
  return readLeniently(scanReportSchema, value);
}

export interface ScanResource {
  id: string;
  kind: ResourceKind;
  clusterId: string | null;
  stackId: string | null;
  enabled: boolean;
}

export function resourcesIn<R extends ScanResource>(scope: Pick<ScanScope, 'kinds' | 'resourceIds'>, resources: readonly R[]): R[] {
  const inside = scope.resourceIds.length ? withMembers(scope.resourceIds, resources) : null;
  return resources.filter((resource) => resource.enabled && !isGroup(resource.kind) && (!inside || inside.has(resource.id)) && (!scope.kinds.length || scope.kinds.includes(resource.kind)));
}

export function checksFor(kind: ResourceKind, scope: ScanScope): SecurityCheck[] {
  return checksForKind(kind, scope);
}

export function wholeProject(scope: ScanScope): boolean {
  return !scope.resourceIds.length && !scope.kinds.length;
}

export function projectChecksIn(scope: ScanScope): SecurityCheck[] {
  return wholeProject(scope) ? projectChecks(scope) : [];
}

export interface PlannedOwnCheck {
  id: string;
  kind: OwnCheckKind;
  area: ScanArea;
  enabled: boolean;
  resourceIds: readonly string[];
}

export function plannedChecks(scope: ScanScope, resources: readonly ScanResource[], team: readonly PlannedOwnCheck[] = []): { checks: number; pairs: number; resources: number } {
  const inside = resourcesIn(scope, resources);
  const known = inside.map((resource) => checksFor(resource.kind, scope));
  const project = projectChecksIn(scope);
  const places = ownChecksIn(team, scope)
    .map((check) => (isProjectCheck(check) ? Number(wholeProject(scope)) : inside.filter((resource) => ownCheckFits(check, { id: resource.id, kind: effectiveKind(resource.kind, null) })).length))
    .filter((count) => count > 0);
  return {
    checks: new Set([...known.flat(), ...project].map((item) => item.key)).size + places.length,
    pairs: [...known.map((checks) => checks.length), project.length, ...places].reduce((sum, count) => sum + count, 0),
    resources: inside.length,
  };
}

export interface ResultFact {
  check: string;
  area: string;
  state: CheckState;
  severity: Severity | null;
  resourceId: string | null;
  subject: string;
  params?: ResultParams;
}

export interface Posture {
  passed: number;
  failed: number;
  share: number | null;
  unread: number;
  skipped: number;
  crit: number;
  warn: number;
  info: number;
  areas: { area: ScanArea; passed: number; failed: number; worst: Severity | null }[];
  owasp: { risk: OwaspRisk; passed: number; failed: number; worst: Severity | null }[];
}

function worse(a: Severity | null, b: Severity | null): Severity | null {
  if (!a || !b) return a ?? b;
  return severityRank(b) > severityRank(a) ? b : a;
}

export function postureOf(results: readonly ResultFact[], accepted: ReadonlySet<string> = new Set()): Posture {
  const settled = results.map((item) => ({ ...item, state: item.state === 'fail' && accepted.has(resultKey(item)) ? ('pass' as const) : item.state }));
  const counted = settled.filter((item) => item.state === 'pass' || item.state === 'fail');
  const failing = counted.filter((item) => item.state === 'fail');
  const group = (items: typeof counted) => ({
    passed: items.filter((item) => item.state === 'pass').length,
    failed: items.filter((item) => item.state === 'fail').length,
    worst: items.reduce<Severity | null>((worst, item) => (item.state === 'fail' ? worse(worst, item.severity) : worst), null),
  });
  return {
    passed: counted.length - failing.length,
    failed: failing.length,
    share: counted.length ? (counted.length - failing.length) / counted.length : null,
    unread: settled.filter((item) => item.state === 'error').length,
    skipped: settled.filter((item) => item.state === 'skip').length,
    crit: failing.filter((item) => item.severity === 'CRIT').length,
    warn: failing.filter((item) => item.severity === 'WARN').length,
    info: failing.filter((item) => item.severity === 'INFO').length,
    areas: SCAN_AREAS.map((area) => ({ area, ...group(counted.filter((item) => item.area === area)) })).filter((item) => item.passed + item.failed > 0),
    owasp: OWASP_RISKS.map((risk) => ({ risk, ...group(counted.filter((item) => owaspOfResult(item) === risk)) })).filter((item) => item.passed + item.failed > 0),
  };
}

export function resultKey(item: Pick<ResultFact, 'check' | 'resourceId' | 'subject'>): string {
  return `${item.resourceId ?? ''}|${item.check}|${item.subject}`;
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
  params: ResultParams;
  evidence: Record<string, unknown>;
  reason: string | null;
  at: number;
  accepted: boolean;
  rule: string;
  fixes: number;
}

export const PLAN_TERMS = ['now', 'week', 'later'] as const;
export type PlanTerm = (typeof PLAN_TERMS)[number];

export interface PlanTarget {
  resourceId: string | null;
  resourceName: string;
  resourceKind: ResourceKind | 'project';
  subject: string;
  findingId: string | null;
  params: ResultParams;
  evidence: Record<string, unknown>;
}

export interface PlanStep {
  check: string;
  rule: string;
  severity: Severity;
  term: PlanTerm;
  owasp: OwaspRisk | null;
  area: ScanArea;
  fixes: number;
  targets: PlanTarget[];
}

export interface PlanInput extends PlanTarget {
  check: string;
  rule: string;
  area: string;
  fixes: number;
  severity: Severity;
}

const TERM: Record<Severity, PlanTerm> = { CRIT: 'now', WARN: 'week', INFO: 'later' };

export const stepKey = (step: Pick<PlanStep, 'check' | 'rule'>) => `${step.check}|${step.rule}`;

/** What has to be done, most urgent first: one step per kind of problem, with every place it was found in. */
export function actionPlan(items: readonly PlanInput[]): PlanStep[] {
  const steps = new Map<string, PlanStep>();
  for (const item of items) {
    const area = SCAN_AREAS.find((name) => name === item.area) ?? 'configuration';
    const step: PlanStep = steps.get(stepKey(item)) ?? { check: item.check, rule: item.rule, severity: item.severity, term: TERM[item.severity], owasp: owaspOfResult(item), area, fixes: item.fixes, targets: [] };
    if (severityRank(item.severity) > severityRank(step.severity)) Object.assign(step, { severity: item.severity, term: TERM[item.severity] });
    step.targets.push({ resourceId: item.resourceId, resourceName: item.resourceName, resourceKind: item.resourceKind, subject: item.subject, findingId: item.findingId, params: item.params, evidence: item.evidence });
    steps.set(stepKey(item), step);
  }
  const order = new Map(SECURITY_CHECKS.map((item, index) => [item.key, index]));
  return [...steps.values()].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.targets.length - a.targets.length || (order.get(a.check) ?? SECURITY_CHECKS.length) - (order.get(b.check) ?? SECURITY_CHECKS.length) || a.check.localeCompare(b.check) || a.rule.localeCompare(b.rule));
}

const inputOf = (row: ScanResultRow, findingId: string | null): PlanInput => ({
  ...{ check: row.check, rule: row.rule, area: row.area, fixes: row.fixes, severity: row.severity ?? 'INFO' },
  ...{ resourceId: row.resourceId, resourceName: row.resourceName, resourceKind: row.resourceKind, subject: row.subject, findingId, params: row.params, evidence: row.evidence },
});

export const stepOf = (row: ScanResultRow, findingId: string | null = null): PlanStep => actionPlan([inputOf(row, findingId)])[0];

export const failingIn = (rows: readonly ScanResultRow[]): (string | null)[] => rows.filter((row) => row.state === 'fail').map((row) => row.resourceId);

/** The plan for the results that failed and that nobody accepted. */
export function planOf(rows: readonly ScanResultRow[], findingOf: (row: ScanResultRow) => string | null = () => null): PlanStep[] {
  return actionPlan(rows.filter((row) => row.state === 'fail' && !row.accepted).map((row) => inputOf(row, findingOf(row))));
}

export function memberKindOf(kind: ResourceKind, config: unknown): MemberKind {
  return effectiveKind(kind, (config as { memberKind?: string } | null)?.memberKind);
}
