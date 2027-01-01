import type { CloudCheck, CloudIssue, CloudPart, CloudReading } from '../cloudsec/model';
import { CLOUD_RULES } from '../cloudsec/model';
import type { NotedRepair } from '../cloudsec/repairs';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import { CLOUD_RULE } from './evidence';
import { listed } from './stores';

const EVERYONE = new Set(['allUsers', 'allAuthenticatedUsers']);

export interface PolicyBinding {
  role: string;
  members: string[];
}

export function bindingsOf(policy: unknown): PolicyBinding[] {
  const list = (policy as { bindings?: { role?: string; members?: string[] }[] } | null)?.bindings;
  return (Array.isArray(list) ? list : []).map((binding) => ({ role: binding.role ?? '', members: Array.isArray(binding.members) ? binding.members.map(String) : [] }));
}

export interface BucketFacts {
  name: string;
  prevention: boolean;
  bindings: PolicyBinding[] | null;
}

const WRITES = /storage\.(admin|objectAdmin|objectCreator|objectUser|legacyBucketWriter|legacyBucketOwner|legacyObjectOwner)$/;

export function openBucket(bucket: BucketFacts): { name: string; roles: string[]; writable: boolean } | null {
  if (bucket.prevention || !bucket.bindings) return null;
  const roles = bucket.bindings.filter((binding) => binding.members.some((member) => EVERYONE.has(member))).map((binding) => binding.role);
  return roles.length ? { name: bucket.name, roles, writable: roles.some((role) => WRITES.test(role)) } : null;
}

export interface AccountRead {
  label: string;
  reading: CloudReading | null;
  error: string | null;
  denied: boolean;
}

type ScanCheck = Exclude<CloudCheck, 'security.exposure'>;

const PARTS: Record<ScanCheck, readonly CloudPart[]> = {
  'security.cloud.roles': ['identity', 'advice'],
  'security.cloud.keys': ['keys', 'apiKeys', 'identity'],
  'security.cloud.buckets': ['storage', 'vaults'],
  'security.cloud.sql': ['databases'],
  'security.cloud.compute': ['clusters', 'machines', 'apps'],
  'security.cloud.logging': ['logging'],
  'security.cloud.provider': ['provider', 'advice'],
};
export const CLOUD_SCAN_CHECKS = Object.keys(PARTS) as ScanCheck[];

export function isCloudCheck(check: string): boolean {
  return check in PARTS;
}
const NEEDS_SOMETHING: ReadonlySet<ScanCheck> = new Set(['security.cloud.buckets', 'security.cloud.sql', 'security.cloud.compute']);
const EVIDENCE_MOST = 40;

const noted = ({ rule, repairs: [first] }: CloudIssue, { account, region }: CloudReading): NotedRepair | null => (first && rule !== 'provider.finding' ? { id: first.id, args: first.args, account, region } : null);

/** One check over every cloud account of a project; what people decided to leave as it is stays out of it. */
export function cloudOutcome(key: ScanCheck, reads: readonly AccountRead[], accepted: ReadonlySet<string> = new Set()): CheckOutcome {
  if (!reads.length) return skipped(key, 'noAccount');
  const parts = reads.flatMap(({ label, reading, error, denied }) => (reading ? reading.parts.filter((part) => PARTS[key].includes(part.part)).map(({ state, count, message }) => ({ label, state, count, message })) : [{ label, state: denied ? ('denied' as const) : ('failed' as const), count: null, message: error }]));
  const found = new Map<string, { issue: CloudIssue; reading: CloudReading }>();
  for (const { reading } of reads) for (const issue of reading?.issues ?? []) if (reading && CLOUD_RULES[issue.rule] === key && !accepted.has(issue.key)) found.set(issue.key, { issue, reading });
  const unread = parts.filter((part) => part.state === 'denied' || part.state === 'failed').map((part) => part.label);
  if (!found.size) {
    const read = parts.filter((part) => part.state === 'read');
    if (!read.length) {
      if (parts.some((part) => part.state === 'failed')) return unreadable(key, parts.filter((part) => part.state === 'failed').map((part) => `${part.label}: ${part.message ?? ''}`).join('; '));
      return skipped(key, parts.some((part) => part.state === 'denied') ? 'privilege' : 'notApplicable');
    }
    if (NEEDS_SOMETHING.has(key) && read.every((part) => part.count === 0)) return skipped(key, 'notApplicable');
    return passed(key, { accounts: [...new Set(read.map((part) => part.label))], ...(unread.length ? { unread: [...new Set(unread)] } : {}) });
  }
  const issues = [...found.values()];
  const named = (issue: CloudIssue) => (issue.rule === 'provider.finding' ? String(issue.params.title) : issue.name);
  return failed(
    key,
    worstOf(issues.map(({ issue }) => issue.severity)) ?? 'WARN',
    { count: issues.length, items: listed(issues.map(({ issue }) => named(issue)), 4) },
    {
      found: issues.slice(0, EVIDENCE_MOST).map(({ issue, reading }) => ({ rule: `${CLOUD_RULE}${issue.rule}`, params: issue.params, account: reading.title, cloud: reading.cloud, repair: noted(issue, reading) })),
      accounts: [...new Set(issues.map(({ reading }) => reading.title))],
      ...(unread.length ? { unread: [...new Set(unread)] } : {}),
    },
  );
}
