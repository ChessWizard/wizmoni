import type { CertificateCheck } from '../certs/types';
import type { ConfirmSpec } from '../insights/confirm';
import type { ReachContext } from '../insights/reach';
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

export type RuleCategory = 'availability' | 'capacity' | 'performance' | 'durability' | 'security' | 'configuration' | 'cost' | 'monitoring';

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

/** One run of a backup policy, as the rules see it. */
export interface BackupRunView {
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  at: number;
  error: string | null;
}

/** A backup policy of the resource, with its latest runs, newest first. */
export interface BackupPolicyView {
  id: string;
  name: string;
  enabled: boolean;
  strategy: string;
  everyMinutes: number;
  shared?: boolean;
  runs: BackupRunView[];
}

/** How a resource is backed up: the strategies that fit it and the policies it has. */
export interface BackupView {
  strategies: string[];
  policies: BackupPolicyView[];
}

/** A relation that ends at the resource or at one of its members. */
export interface RelationView {
  id: string;
  kind: string;
  from: { id: string; name: string };
  to: { id: string; name: string; clusterId: string | null };
}

export interface RuleContext<P extends RuleParams = RuleParams> {
  now: number;
  resource: { id: string; name: string; kind: ResourceKind; config: ResourceConfig; clusterId?: string | null };
  derived: ResourceDerived | null;
  error: string | null;
  /** Oldest first; the last entry is the current collection when it succeeded. */
  history: HistoryFrame[];
  /** The latest certificate readings of the resource's TLS addresses; empty when it has none. */
  certificates?: CertificateCheck[];
  /** The resource's backup policies and their latest runs. */
  backups?: BackupView;
  /** Relations that end at the resource or at one of its members. */
  relations?: RelationView[];
  reach?: ReachContext;
  active?: ReadonlySet<string>;
  watched?: ReadonlySet<string>;
  params: P;
}

export function activeKey(ruleKey: string, subject: string): string {
  return `${ruleKey}|${subject}`;
}

export function holding(context: { active?: ReadonlySet<string> }, ruleKey: string, subject: string): boolean {
  return context.active?.has(activeKey(ruleKey, subject)) ?? false;
}

/**
 * What a rule looks at. `node` rules are about one server or service (its CPU, disk, restarts)
 * and stay with it inside a cluster. `channel` rules are about what a cluster shares (a stream,
 * a consumer): on a clustered server they run only for what it leads, and once its servers are
 * grouped into a cluster resource they run on the cluster, on the leaders' numbers.
 */
export type RuleScope = 'node' | 'channel';

export interface RuleDefinition<P extends RuleParams = RuleParams> {
  key: string;
  /** A kind, or `any` for a rule about something every kind can have, such as a certificate. */
  appliesTo: ResourceKind | 'any';
  scope?: RuleScope;
  category: RuleCategory;
  defaults: P;
  /** How many fix keys `rule.<key>.fix.<n>` the catalogue carries, starting at 1. */
  fixes: number;
  confirm?: ConfirmSpec;
  confirmGroup?: string;
  whenFailed?: boolean;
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
