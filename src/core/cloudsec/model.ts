import type { CloudId } from '../providers/registry';
import type { Severity } from '../rules/types';
import { severityRank } from '../rules/types';
import type { RepairId } from './repairs';

export const CLOUD_AREAS = ['identity', 'keys', 'network', 'data', 'compute', 'logging', 'provider'] as const;
export type CloudArea = (typeof CLOUD_AREAS)[number];

export const CLOUD_CHECKS = [
  'security.cloud.roles',
  'security.cloud.keys',
  'security.cloud.buckets',
  'security.cloud.sql',
  'security.cloud.compute',
  'security.cloud.logging',
  'security.cloud.provider',
  'security.exposure',
] as const;
export type CloudCheck = (typeof CLOUD_CHECKS)[number];

/** Every weakness wizmoni looks for in a cloud account, with the security check that reports it. */
export const CLOUD_RULES = {
  'identity.public': 'security.cloud.roles',
  'identity.wide': 'security.cloud.roles',
  'identity.impersonate': 'security.cloud.roles',
  'identity.outside': 'security.cloud.roles',
  'identity.admins': 'security.cloud.roles',
  'identity.unused': 'security.cloud.roles',
  'identity.root_mfa': 'security.cloud.roles',
  'identity.no_mfa': 'security.cloud.roles',
  'keys.root': 'security.cloud.keys',
  'keys.old': 'security.cloud.keys',
  'keys.unused': 'security.cloud.keys',
  'keys.leftover': 'security.cloud.keys',
  'keys.api_open': 'security.cloud.keys',
  'keys.idle_account': 'security.cloud.keys',
  'network.all_open': 'security.exposure',
  'network.admin_open': 'security.exposure',
  'data.bucket_public': 'security.cloud.buckets',
  'data.storage_plain': 'security.cloud.buckets',
  'data.vault_unprotected': 'security.cloud.buckets',
  'data.database_open': 'security.cloud.sql',
  'data.database_public': 'security.cloud.sql',
  'data.database_plain': 'security.cloud.sql',
  'data.database_unencrypted': 'security.cloud.sql',
  'data.database_backups': 'security.cloud.sql',
  'data.database_protection': 'security.cloud.sql',
  'compute.cluster_open': 'security.cloud.compute',
  'compute.cluster_legacy': 'security.cloud.compute',
  'compute.metadata_v1': 'security.cloud.compute',
  'compute.app_plain': 'security.cloud.compute',
  'logging.off': 'security.cloud.logging',
  'logging.data_off': 'security.cloud.logging',
  'logging.exempted': 'security.cloud.logging',
  'logging.detector_off': 'security.cloud.logging',
  'provider.finding': 'security.cloud.provider',
} as const satisfies Record<string, CloudCheck>;
export type CloudRule = keyof typeof CLOUD_RULES;

export const areaOfCloudRule = (rule: CloudRule): CloudArea => rule.slice(0, rule.indexOf('.')) as CloudArea;
export const isCloudRule = (value: string): value is CloudRule => Object.hasOwn(CLOUD_RULES, value);

export const FACT_LABELS = ['address', 'class', 'created', 'description', 'instead', 'lastUsed', 'member', 'members', 'network', 'owner', 'ports', 'product', 'reached', 'region', 'resource', 'role', 'sources', 'state', 'targets', 'version'] as const;
export type FactLabel = (typeof FACT_LABELS)[number];

export interface Fact {
  label: FactLabel;
  value: string | number;
  /** The value is a moment. */
  time?: true;
}

/** One change that repairs an issue; what it touches was read by the server and never comes from a browser. */
export interface Repair {
  id: RepairId;
  args: Record<string, string>;
}

export interface CloudIssue {
  key: string;
  rule: CloudRule;
  severity: Severity;
  name: string;
  place: string;
  params: Record<string, string | number>;
  facts: Fact[];
  url: string | null;
  at: number | null;
  repairs: Repair[];
}

export interface CloudScope {
  cloud: CloudId;
  /** The Google Cloud project, the AWS account or the Azure subscription. */
  account: string;
  /** The AWS region; empty for clouds that answer for every region at once. */
  region: string;
}

type Draft = Partial<Pick<CloudIssue, 'params' | 'url' | 'at' | 'repairs'>> & { name: string; id?: string; place?: string; facts?: (Fact | null)[] };

export function issueOf(scope: CloudScope, rule: CloudRule, severity: Severity, draft: Draft): CloudIssue {
  const { name, id = name, place = '', params = {}, facts = [], url = null, at = null, repairs = [] } = draft;
  return {
    key: [rule, scope.cloud, scope.account, scope.region, id].join('|'),
    rule,
    severity,
    name,
    place,
    params: { name, ...params },
    facts: facts.filter((fact): fact is Fact => fact !== null && fact.value !== ''),
    url,
    at,
    repairs,
  };
}

export const fact = (label: FactLabel, value: string | number | null | undefined): Fact | null => (value === null || value === undefined || value === '' ? null : { label, value });
export const moment = (label: FactLabel, value: string | number | null | undefined): Fact | null => {
  const at = typeof value === 'number' ? value : value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? { label, value: at, time: true } : null;
};

export function bySeverity(issues: readonly CloudIssue[]): CloudIssue[] {
  return [...issues].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.rule.localeCompare(b.rule) || a.name.localeCompare(b.name));
}

export const PART_STATES = ['read', 'denied', 'off', 'failed'] as const;
export type PartState = (typeof PART_STATES)[number];

export const CLOUD_PARTS = ['provider', 'identity', 'advice', 'keys', 'apiKeys', 'network', 'storage', 'databases', 'machines', 'clusters', 'apps', 'vaults', 'logging', 'guards'] as const;
export type CloudPart = (typeof CLOUD_PARTS)[number];

export interface PartReading {
  part: CloudPart;
  /** The service of the cloud that answered, when one part asks several. */
  source: string | null;
  state: PartState;
  /** How many things were looked at. */
  count: number | null;
  /** The account holds more of them than were looked at. */
  more: boolean;
  message: string | null;
  /** The right the connection needs for this part. */
  needs: string;
}

/** A setting of the account that keeps a whole kind of mistake from happening again. */
export interface CloudGuard {
  id: string;
  on: boolean | null;
  repair: Repair | null;
}

export interface CloudReading extends CloudScope {
  /** What the account calls itself. */
  title: string;
  at: number;
  issues: CloudIssue[];
  parts: PartReading[];
  guards: CloudGuard[];
}

export const DAY = 86_400_000;
export const daysSince = (value: string | null | undefined, now: number): number | null => {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY)) : null;
};
