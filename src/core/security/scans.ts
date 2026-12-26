import { z } from 'zod';
import { readLeniently } from '../format/stored';
import { isTimeZone, parseCron } from '../flows/cron';
import { withMembers } from '../stacks/members';
import type { MemberKind, ResourceKind } from '../resources/kinds';
import { RESOURCE_KINDS, effectiveKind, isGroup } from '../resources/kinds';
import { SEVERITIES, severityRank } from '../rules/types';
import type { Severity } from '../rules/types';
import type { CheckState, OwaspRisk, ScanArea, SecurityCheck } from './checks';
import { OWASP_RISKS, SCAN_AREAS, SCAN_DEPTHS, SECURITY_CHECKS, checksForKind, isSecurityCheck, projectChecks, securityCheck } from './checks';

export const SCAN_TRIGGERS = ['schedule', 'manual', 'flow', 'assistant'] as const;
export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];

export const SCAN_STATUSES = ['RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const scanScopeSchema = z.object({
  depth: z.enum(SCAN_DEPTHS).default('standard'),
  areas: z.array(z.enum(SCAN_AREAS)).max(SCAN_AREAS.length).default([]),
  kinds: z.array(z.enum(RESOURCE_KINDS)).max(RESOURCE_KINDS.length).default([]),
  resourceIds: z.array(z.string().min(1).max(60)).max(500).default([]),
  off: z.array(z.string().max(80).refine(isSecurityCheck, 'security.scan.error.check')).max(100).default([]),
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

export function plannedChecks(scope: ScanScope, resources: readonly ScanResource[]): { checks: number; pairs: number; resources: number } {
  const inside = resourcesIn(scope, resources);
  const own = inside.map((resource) => checksFor(resource.kind, scope));
  const project = projectChecksIn(scope);
  return { checks: new Set([...own.flat(), ...project].map((item) => item.key)).size, pairs: own.reduce((sum, checks) => sum + checks.length, 0) + project.length, resources: inside.length };
}

export interface ResultFact {
  check: string;
  area: string;
  state: CheckState;
  severity: Severity | null;
  resourceId: string | null;
  subject: string;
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
    owasp: OWASP_RISKS.map((risk) => ({ risk, ...group(counted.filter((item) => securityCheck(item.check)?.owasp === risk)) })).filter((item) => item.passed + item.failed > 0),
  };
}

export function resultKey(item: Pick<ResultFact, 'check' | 'resourceId' | 'subject'>): string {
  return `${item.resourceId ?? ''}|${item.check}|${item.subject}`;
}

export const PLAN_TERMS = ['now', 'week', 'later'] as const;
export type PlanTerm = (typeof PLAN_TERMS)[number];

export interface PlanStep {
  check: string;
  severity: Severity;
  term: PlanTerm;
  owasp: OwaspRisk | null;
  area: ScanArea;
  fixes: number;
  targets: { resourceId: string | null; resourceName: string; subject: string; findingId: string | null; params: Record<string, string | number> }[];
}

export interface PlanInput {
  check: string;
  severity: Severity;
  resourceId: string | null;
  resourceName: string;
  subject: string;
  findingId: string | null;
  params: Record<string, string | number>;
}

const TERM: Record<Severity, PlanTerm> = { CRIT: 'now', WARN: 'week', INFO: 'later' };

export function actionPlan(items: readonly PlanInput[]): PlanStep[] {
  const steps = new Map<string, PlanStep>();
  for (const item of items) {
    const check = securityCheck(item.check);
    if (!check) continue;
    const step = steps.get(item.check) ?? { check: item.check, severity: item.severity, term: TERM[item.severity], owasp: check.owasp, area: check.area, fixes: check.fixes, targets: [] };
    if (severityRank(item.severity) > severityRank(step.severity)) Object.assign(step, { severity: item.severity, term: TERM[item.severity] });
    step.targets.push({ resourceId: item.resourceId, resourceName: item.resourceName, subject: item.subject, findingId: item.findingId, params: item.params });
    steps.set(item.check, step);
  }
  const order = new Map(SECURITY_CHECKS.map((item, index) => [item.key, index]));
  return [...steps.values()].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.targets.length - a.targets.length || (order.get(a.check) ?? 0) - (order.get(b.check) ?? 0));
}

export function memberKindOf(kind: ResourceKind, config: unknown): MemberKind {
  return effectiveKind(kind, (config as { memberKind?: string } | null)?.memberKind);
}
