import type { ResourceKind } from '../resources/kinds';
import { API_RULES } from './api-rules';
import { ENDPOINT_RULES } from './endpoint-rules';
import { NATS_RULES } from './nats-rules';
import { REDIS_RULES } from './redis-rules';
import type { RuleContext, RuleDefinition, RuleHit, RuleParams } from './types';
import { WORKER_RULES } from './worker-rules';

export const RULES: RuleDefinition[] = [...NATS_RULES, ...REDIS_RULES, ...WORKER_RULES, ...API_RULES, ...ENDPOINT_RULES] as unknown as RuleDefinition[];

export function rulesFor(kind: ResourceKind): RuleDefinition[] {
  return RULES.filter((rule) => rule.appliesTo === kind);
}

export function ruleByKey(key: string): RuleDefinition | undefined {
  return RULES.find((rule) => rule.key === key);
}

export interface Override {
  enabled: boolean;
  params: RuleParams;
}

/** Defaults with the project's overrides on top; unknown or mistyped keys are ignored. */
export function effectiveParams(rule: RuleDefinition, override?: Override): RuleParams {
  const params: RuleParams = { ...rule.defaults };
  if (!override) return params;
  for (const [key, value] of Object.entries(override.params)) {
    if (key in rule.defaults && typeof value === typeof rule.defaults[key]) params[key] = value;
  }
  return params;
}

export interface EvaluatedHit extends RuleHit {
  ruleKey: string;
}

export function evaluateRules(
  context: Omit<RuleContext, 'params'>,
  overrides: Record<string, Override | undefined>,
): EvaluatedHit[] {
  const hits: EvaluatedHit[] = [];
  for (const rule of rulesFor(context.resource.kind)) {
    const override = overrides[rule.key];
    if (override && !override.enabled) continue;
    try {
      for (const hit of rule.evaluate({ ...context, params: effectiveParams(rule, override) })) {
        hits.push({ ...hit, ruleKey: rule.key });
      }
    } catch {
    }
  }
  return hits;
}
