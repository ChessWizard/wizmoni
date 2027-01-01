import type { RuleCategory } from '@/core/rules/types';
import type { ScanArea } from '@/core/security/checks';
import { SECURITY_CHECKS } from '@/core/security/checks';

export interface ObserveRuleMeta {
  key: string;
  source: ObserveSource;
  category: RuleCategory;
  fixes: number;
}

export const OBSERVE_SOURCES = ['slo', 'check', 'logmetric', 'forecast', 'chaos', 'cost', 'security'] as const;
export type ObserveSource = (typeof OBSERVE_SOURCES)[number];

const CHECK_CATEGORY: Partial<Record<ScanArea, RuleCategory>> = { data: 'durability' };
const DECLARED = new Set(['security.exposure', 'security.expiry', 'security.rotation', 'security.personalCredential']);
const ANSWERED_ELSEWHERE = new Set(['security.certificate', 'security.web.source_maps', 'security.web.development']);

export const OBSERVE_RULES: ObserveRuleMeta[] = [
  { key: 'slo.fastBurn', source: 'slo', category: 'availability', fixes: 3 },
  { key: 'slo.slowBurn', source: 'slo', category: 'availability', fixes: 3 },
  { key: 'slo.exhausted', source: 'slo', category: 'availability', fixes: 2 },
  { key: 'check.failing', source: 'check', category: 'availability', fixes: 3 },
  { key: 'logmetric.threshold', source: 'logmetric', category: 'performance', fixes: 2 },
  { key: 'forecast.limit', source: 'forecast', category: 'capacity', fixes: 3 },
  { key: 'chaos.rollbackFailed', source: 'chaos', category: 'availability', fixes: 2 },
  { key: 'cost.budget', source: 'cost', category: 'cost', fixes: 3 },
  { key: 'cost.budgetForecast', source: 'cost', category: 'cost', fixes: 3 },
  { key: 'cost.anomaly', source: 'cost', category: 'cost', fixes: 3 },
  { key: 'security.exposure', source: 'security', category: 'security', fixes: 3 },
  { key: 'security.expiry', source: 'security', category: 'security', fixes: 3 },
  { key: 'security.rotation', source: 'security', category: 'security', fixes: 3 },
  { key: 'security.personalCredential', source: 'security', category: 'security', fixes: 3 },
  { key: 'security.own', source: 'security', category: 'security', fixes: 2 },
  { key: 'security.import', source: 'security', category: 'security', fixes: 3 },
  ...SECURITY_CHECKS.filter((check) => !DECLARED.has(check.key) && !ANSWERED_ELSEWHERE.has(check.key)).map((check): ObserveRuleMeta => ({ key: check.key, source: 'security', category: CHECK_CATEGORY[check.area] ?? 'security', fixes: check.fixes })),
];

export const OBSERVE_RULE_KEYS = OBSERVE_RULES.map((rule) => rule.key);

export function observeRule(key: string): ObserveRuleMeta | undefined {
  return OBSERVE_RULES.find((rule) => rule.key === key);
}

export function checkSeries(checkId: string): string {
  return `check:${checkId}`;
}

export function logMetricSeries(logMetricId: string): string {
  return `logm:${logMetricId}`;
}

export function traceSeries(projectId: string, service: string): string {
  return `trace:${projectId}:${service}`;
}
