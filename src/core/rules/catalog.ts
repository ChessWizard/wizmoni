import type { ResourceDerived } from '../resources/derived';
import type { ResourceKind } from '../resources/kinds';
import { effectiveKind } from '../resources/kinds';
import { API_RULES } from './api-rules';
import { BACKUP_RULES } from './backup-rules';
import { CERT_RULES } from './cert-rules';
import { CLICKHOUSE_RULES } from './clickhouse-rules';
import { POSTGRES_RULES } from './postgres-rules';
import { CLUSTER_RULES } from './cluster-rules';
import { ENDPOINT_RULES } from './endpoint-rules';
import { hostRules } from './hosted-rules';
import { MANAGED_RULES } from './managed-rules';
import { MACHINE_RULES } from './machine-rules';
import { NATS_RULES } from './nats-rules';
import { PROXY_RULES } from './proxy-rules';
import { REDIS_RULES } from './redis-rules';
import type { RuleCategory, RuleContext, RuleDefinition, RuleHit, RuleParams } from './types';
import { OBSERVE_RULE_KEYS, observeRule } from '../observe/rules';
import { STACK_RULES } from './stack-rules';
import { WEBAPP_RULES } from './webapp-rules';
import { WORKER_RULES } from './worker-rules';
import { ZITADEL_RULES } from './zitadel-rules';
import type { ConfirmSpec } from '../insights/confirm';
import { CONFIRM_NOW, confirmDefaults, confirmSpec } from '../insights/confirm';

function withConfirm(rule: RuleDefinition): RuleDefinition {
  const spec = rule.confirm ?? CONFIRM_NOW;
  return { ...rule, confirm: spec, defaults: { ...rule.defaults, ...confirmDefaults(spec) } };
}

export const RULES: RuleDefinition[] = [
  ...NATS_RULES,
  ...REDIS_RULES,
  ...CLICKHOUSE_RULES,
  ...POSTGRES_RULES,
  ...(['nats', 'redis', 'clickhouse', 'postgres'] as const).flatMap((kind) => hostRules(kind)),
  ...MANAGED_RULES,
  ...WORKER_RULES,
  ...API_RULES,
  ...WEBAPP_RULES,
  ...PROXY_RULES,
  ...ZITADEL_RULES,
  ...ENDPOINT_RULES,
  ...MACHINE_RULES,
  ...CLUSTER_RULES,
  ...STACK_RULES,
  ...CERT_RULES,
  ...BACKUP_RULES,
].map((rule) => withConfirm(rule as unknown as RuleDefinition));

export interface RuleTarget {
  /** For a cluster, the kind of its members. */
  memberKind?: string | null;
  /** Whether the resource is a member of a cluster resource. */
  inCluster?: boolean;
}

/**
 * The rules that run on a resource. A cluster runs the cluster rules and its members' channel
 * rules (streams, consumers) on the leaders' numbers; a member of a cluster keeps its node
 * rules and leaves the channel rules to the cluster; any other resource runs all of its kind's
 * rules and the ones that apply to any kind.
 */
export function rulesFor(kind: ResourceKind, target: RuleTarget = {}): RuleDefinition[] {
  if (kind === 'cluster') {
    const member = effectiveKind('cluster', target.memberKind);
    return RULES.filter((rule) => rule.appliesTo === 'cluster' || rule.appliesTo === 'any' || (rule.appliesTo === member && rule.scope === 'channel'));
  }
  return RULES.filter((rule) => (rule.appliesTo === kind || rule.appliesTo === 'any' || (kind === 'webapp' && rule.appliesTo === 'api')) && !(target.inCluster && rule.scope === 'channel'));
}

export function ruleByKey(key: string): RuleDefinition | undefined {
  return RULES.find((rule) => rule.key === key);
}

export function ruleMeta(key: string): { category: RuleCategory; fixes: number } | undefined {
  const rule = ruleByKey(key) ?? observeRule(key);
  return rule ? { category: rule.category, fixes: rule.fixes } : undefined;
}

export function allRuleKeys(): string[] {
  return [...RULES.map((rule) => rule.key), ...OBSERVE_RULE_KEYS];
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

export function ruleConfirm(key: string, override?: Override): ConfirmSpec {
  const rule = ruleByKey(key);
  if (!rule) return CONFIRM_NOW;
  return confirmSpec(rule.confirm ?? CONFIRM_NOW, effectiveParams(rule, override));
}

export function ruleCategory(key: string): RuleCategory | undefined {
  return ruleMeta(key)?.category;
}

export function confirmGroupOf(key: string): string {
  return ruleByKey(key)?.confirmGroup ?? key;
}

export function evaluatesWhenFailed(key: string): boolean {
  return ruleByKey(key)?.whenFailed === true;
}

export interface EvaluatedHit extends RuleHit {
  ruleKey: string;
}

/**
 * What a channel rule may judge: only streams and consumers read from their leader. A
 * follower's numbers lag or read zero, so a rule fed with them would raise findings that are
 * not true; for a cluster this is the leader-read view, for a single server what it leads.
 */
export function channelView(derived: ResourceDerived | null): ResourceDerived | null {
  const nats = derived?.kind === 'cluster' ? derived.nats : derived?.kind === 'nats' ? derived : null;
  if (!nats) return derived;
  return { ...nats, streams: nats.streams.filter((stream) => stream.isLeader), consumers: nats.consumers.filter((consumer) => consumer.isLeader) };
}

function withLeader(hit: RuleHit, derived: ResourceDerived | null): RuleHit {
  if (derived?.kind !== 'cluster' || !derived.natsCluster) return hit;
  const [type, ...rest] = hit.subject.split(':');
  const key = rest.join(':');
  const entries = type === 'stream' ? derived.natsCluster.streams : type === 'consumer' ? derived.natsCluster.consumers : [];
  const entry = entries.find((item) => item.key === key);
  return entry ? { ...hit, evidence: { ...hit.evidence, leader: entry.leader, readFrom: entry.source } } : hit;
}

export function evaluateRules(
  context: Omit<RuleContext, 'params'>,
  overrides: Record<string, Override | undefined>,
  target: RuleTarget = {},
): EvaluatedHit[] {
  const hits: EvaluatedHit[] = [];
  for (const rule of rulesFor(context.resource.kind, target)) {
    const override = overrides[rule.key];
    if (override && !override.enabled) continue;
    const view = rule.scope === 'channel' ? { ...context, derived: channelView(context.derived) } : context;
    try {
      for (const hit of rule.evaluate({ ...view, params: effectiveParams(rule, override) })) {
        hits.push({ ...withLeader(hit, context.derived), ruleKey: rule.key });
      }
    } catch {
    }
  }
  return hits;
}
