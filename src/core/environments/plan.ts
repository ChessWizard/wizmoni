import type { EntryKind, EntryType, TargetKind } from './model';
import { CI_TARGETS, RUNTIME_TARGETS, TYPE_GUIDE } from './model';

export const CHANGE_ACTIONS = ['add', 'change', 'remove', 'same'] as const;
export type ChangeAction = (typeof CHANGE_ACTIONS)[number];

export const CHANGE_REASONS = ['missing', 'newer', 'outside', 'unreadable', 'kind', 'gone'] as const;
export type ChangeReason = (typeof CHANGE_REASONS)[number];

export interface WantedValue {
  name: string;
  entryId: string;
  kind: EntryKind;
  version: number;
  print: string;
}

export interface RemoteFact {
  name: string;
  kind: EntryKind | null;
  print: string | null;
  updatedAt: number | null;
  reference?: string | null;
}

export interface DeliveredFact {
  name: string;
  kind: EntryKind;
  print: string | null;
  version: number | null;
  at: number | null;
  reference?: string | null;
}

export interface PlannedChange {
  name: string;
  kind: EntryKind;
  action: ChangeAction;
  reason: ChangeReason | null;
  entryId: string | null;
  version: number | null;
  from: number | null;
}

export interface TargetPlan {
  changes: PlannedChange[];
  unmanaged: { name: string; kind: EntryKind; readable: boolean }[];
}

const OUTSIDE_SLACK_MS = 120_000;

function compare(wanted: WantedValue, remote: RemoteFact, delivered: DeliveredFact | undefined): ChangeReason | null {
  if (remote.kind !== null && remote.kind !== wanted.kind) return 'kind';
  if (remote.print !== null) {
    if (remote.print === wanted.print) return null;
    return delivered?.print && delivered.print !== remote.print ? 'outside' : 'newer';
  }
  if (!delivered?.print || delivered.at === null) return 'unreadable';
  if (delivered.reference && remote.reference !== undefined && remote.reference !== delivered.reference) return 'outside';
  if (remote.updatedAt !== null && remote.updatedAt > delivered.at + OUTSIDE_SLACK_MS) return 'outside';
  return delivered.print === wanted.print ? null : 'newer';
}

export interface PlanOptions {
  prune: boolean;
  caseless?: boolean;
  split?: boolean;
}

export function planTarget(wanted: readonly WantedValue[], remote: readonly RemoteFact[], delivered: readonly DeliveredFact[], options: PlanOptions): TargetPlan {
  const nameOf = (name: string) => (options.caseless ? name.toUpperCase() : name);
  const keyOf = (item: { name: string; kind: EntryKind | null }) => (options.split ? `${item.kind}:${nameOf(item.name)}` : nameOf(item.name));
  const there = new Map(remote.map((item) => [keyOf(item), item]));
  const before = new Map(delivered.map((item) => [keyOf(item), item]));
  const asked = new Set(wanted.map(keyOf));
  const changes: PlannedChange[] = wanted.map((item) => {
    const found = there.get(keyOf(item));
    const last = before.get(keyOf(item));
    const base = { name: item.name, kind: item.kind, entryId: item.entryId, version: item.version, from: last?.version ?? null };
    if (!found) return { ...base, action: 'add', reason: 'missing' };
    const reason = compare(item, found, last);
    return { ...base, action: reason ? 'change' : 'same', reason };
  });
  if (options.prune) {
    for (const item of delivered) {
      const found = there.get(keyOf(item));
      if (item.at === null || asked.has(keyOf(item)) || !found) continue;
      changes.push({ name: item.name, kind: found.kind ?? item.kind, action: 'remove', reason: 'gone', entryId: null, version: null, from: item.version });
    }
  }
  const known = new Set([...asked, ...delivered.filter((item) => item.at !== null).map(keyOf)]);
  const unmanaged = remote.filter((item) => !known.has(keyOf(item))).map((item) => ({ name: item.name, kind: item.kind ?? 'variable', readable: item.print !== null }));
  return { changes, unmanaged };
}

export const TARGET_STATES = ['new', 'synced', 'waiting', 'drift', 'failed'] as const;
export type TargetState = (typeof TARGET_STATES)[number];

export function targetState(input: { deliveredAt: number | null; failed: boolean; drifted: number; waiting: number }): TargetState {
  if (input.failed) return 'failed';
  if (input.deliveredAt === null) return 'new';
  if (input.drifted > 0) return 'drift';
  return input.waiting > 0 ? 'waiting' : 'synced';
}

export function waitingNames(wanted: readonly WantedValue[], delivered: readonly DeliveredFact[], options: PlanOptions): string[] {
  const nameOf = (name: string) => (options.caseless ? name.toUpperCase() : name);
  const keyOf = (item: { name: string; kind: EntryKind | null }) => (options.split ? `${item.kind}:${nameOf(item.name)}` : nameOf(item.name));
  const done = new Map(delivered.map((item) => [keyOf(item), item]));
  const asked = new Set(wanted.map(keyOf));
  const late = wanted.filter((item) => {
    const last = done.get(keyOf(item));
    return !last || last.at === null || last.print !== item.print;
  });
  const orphans = options.prune ? delivered.filter((item) => item.at !== null && !asked.has(keyOf(item))) : [];
  return [...late, ...orphans].map((item) => item.name);
}

export function pendingChanges(plan: TargetPlan): PlannedChange[] {
  return plan.changes.filter((change) => change.action !== 'same');
}

export function planOptions(target: { kind: TargetKind; prune: boolean }): PlanOptions {
  return { prune: target.prune, caseless: target.kind === 'github', split: target.kind === 'github' || target.kind === 'kubernetes' };
}

export type NameProblem = 'githubPrefix' | 'digit' | 'charset' | 'letter' | 'long' | 'reserved';

const RESERVED: Partial<Record<TargetKind, ReadonlySet<string>>> = {
  cloud_run: new Set(['PORT', 'K_SERVICE', 'K_REVISION', 'K_CONFIGURATION', 'CLOUD_RUN_JOB', 'CLOUD_RUN_EXECUTION', 'CLOUD_RUN_TASK_INDEX', 'CLOUD_RUN_TASK_COUNT', 'CLOUD_RUN_TASK_ATTEMPT']),
  aws_ecs: new Set(['AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_EXECUTION_ENV', 'ECS_CONTAINER_METADATA_URI', 'ECS_CONTAINER_METADATA_URI_V4', 'ECS_AGENT_URI']),
  aws_lambda: new Set(['AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_ACCESS_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_EXECUTION_ENV', 'LAMBDA_TASK_ROOT', 'LAMBDA_RUNTIME_DIR']),
  azure_container_app: new Set(['CONTAINER_APP_NAME', 'CONTAINER_APP_REVISION', 'CONTAINER_APP_HOSTNAME', 'CONTAINER_APP_ENV_DNS_SUFFIX', 'CONTAINER_APP_PORT', 'CONTAINER_APP_REPLICA_NAME', 'CONTAINER_APP_JOB_NAME', 'CONTAINER_APP_JOB_EXECUTION_NAME']),
  azure_app_service: new Set(['WEBSITE_SITE_NAME', 'WEBSITE_HOSTNAME', 'WEBSITE_INSTANCE_ID', 'WEBSITE_RESOURCE_GROUP', 'WEBSITE_OWNER_NAME']),
};

export function nameProblem(name: string, target: TargetKind): NameProblem | null {
  if (!/^[A-Za-z0-9_]+$/.test(name)) return 'charset';
  if (/^\d/.test(name)) return 'digit';
  if (target === 'github' && /^GITHUB_/i.test(name)) return 'githubPrefix';
  if (target === 'aws_lambda' && !/^[A-Za-z]\w/.test(name)) return 'letter';
  if (RESERVED[target]?.has(name) || (target === 'aws_lambda' && name.startsWith('AWS_LAMBDA_'))) return 'reserved';
  if (name.length > 255) return 'long';
  return null;
}

export const PLACEMENTS = ['ciInRuntime', 'inspectable', 'plainReference', 'readableSetting', 'fileMultiline', 'gitlabMask'] as const;
const REFERENCING: readonly TargetKind[] = ['cloud_run', 'aws_ecs', 'azure_container_app'];
export type Placement = (typeof PLACEMENTS)[number];

export function placementNotes(entry: { type: EntryType; kind: EntryKind; multiline: boolean; maskable: boolean }, target: { kind: TargetKind; plainSecrets?: boolean; format?: string }): Placement[] {
  const out: Placement[] = [];
  if (!TYPE_GUIDE[entry.type].runtime && !CI_TARGETS.includes(target.kind)) out.push('ciInRuntime');
  if (entry.kind === 'secret' && target.kind === 'docker') out.push('inspectable');
  if (entry.kind === 'secret' && REFERENCING.includes(target.kind) && target.plainSecrets) out.push('plainReference');
  if (entry.kind === 'secret' && (target.kind === 'aws_lambda' || (target.kind === 'azure_app_service' && target.plainSecrets))) out.push('readableSetting');
  if (entry.multiline && target.kind === 'env_file' && target.format === 'docker') out.push('fileMultiline');
  if (entry.kind === 'secret' && target.kind === 'gitlab' && !entry.maskable) out.push('gitlabMask');
  return out;
}

export function gitlabMaskable(value: string): boolean {
  return value.length >= 8 && !/\s/.test(value) && /^[A-Za-z0-9_:@\-+.~=/]+$/.test(value);
}

export function restartsRuntime(kind: TargetKind): boolean {
  return RUNTIME_TARGETS.includes(kind);
}
