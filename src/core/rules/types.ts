import type { Frame } from '../metrics/flatten';
import type { ResourceDerived } from '../resources/derived';
import type { ResourceConfig, ResourceKind } from '../resources/kinds';

export const SEVERITIES = ['INFO', 'WARN', 'CRIT'] as const;
export type Severity = (typeof SEVERITIES)[number];

export function severityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

export function atLeast(severity: Severity, floor: Severity): boolean {
  return severityRank(severity) >= severityRank(floor);
}

export type RuleCategory = 'availability' | 'capacity' | 'performance' | 'durability' | 'security' | 'configuration';

export type RuleParams = Record<string, number | string | boolean>;

export interface RuleHit {
  /** What the finding is about inside the resource: `server`, `stream:ORDERS`, `consumer:ORDERS/x`. */
  subject: string;
  severity: Severity;
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
}

export interface HistoryFrame {
  at: number;
  values: Frame;
}

export interface RuleContext<P extends RuleParams = RuleParams> {
  now: number;
  resource: { id: string; name: string; kind: ResourceKind; config: ResourceConfig };
  derived: ResourceDerived | null;
  error: string | null;
  /** Oldest first; the last entry is the current collection when it succeeded. */
  history: HistoryFrame[];
  params: P;
}

export interface RuleDefinition<P extends RuleParams = RuleParams> {
  key: string;
  appliesTo: ResourceKind;
  category: RuleCategory;
  defaults: P;
  /** How many fix keys `rule.<key>.fix.<n>` the catalogue carries, starting at 1. */
  fixes: number;
  evaluate(context: RuleContext<P>): RuleHit[];
}

export function fingerprintOf(resourceId: string, ruleKey: string, subject: string): string {
  return `${resourceId}:${ruleKey}:${subject}`;
}

/** The last `count` values of a metric key, oldest first. */
export function lastValues(history: HistoryFrame[], key: string, count: number): number[] {
  const values: number[] = [];
  for (let index = history.length - 1; index >= 0 && values.length < count; index -= 1) {
    const value = history[index].values[key];
    if (typeof value === 'number') values.unshift(value);
  }
  return values;
}

/** The lowest of the last `frames` values of a key, or null until there are that many: a level held for the whole window. */
export function sustainedMin(history: HistoryFrame[], key: string, frames: number): number | null {
  const recent = lastValues(history, key, frames);
  return recent.length < frames ? null : Math.min(...recent);
}
