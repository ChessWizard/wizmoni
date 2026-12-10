export type RunKind = 'service' | 'workerPool';

export interface EnvVar {
  name: string;
  value?: string;
  valueSource?: { secretKeyRef?: { secret?: string; version?: string } };
}

export interface RunContainerSpec {
  name?: string;
  image?: string;
  command?: string[];
  args?: string[];
  env?: EnvVar[];
  resources?: { limits?: Record<string, string>; cpuIdle?: boolean; startupCpuBoost?: boolean };
  ports?: { name?: string; containerPort?: number }[];
  [field: string]: unknown;
}

export interface RunTemplate {
  revision?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  containers?: RunContainerSpec[];
  scaling?: { minInstanceCount?: number; maxInstanceCount?: number };
  maxInstanceRequestConcurrency?: number;
  timeout?: string;
  serviceAccount?: string;
  [field: string]: unknown;
}

export interface SplitTarget {
  type: string;
  revision?: string;
  percent?: number;
  tag?: string;
}

export interface EnvChange {
  name: string;
  value?: string;
  remove?: boolean;
}

export interface DeployPlan {
  source: string;
  image?: string;
  env?: EnvChange[];
  cpu?: string;
  memory?: string;
  concurrency?: number;
  minInstances?: number;
  maxInstances?: number;
  timeoutSec?: number;
  revisionSuffix?: string;
  traffic: 'latest' | 'none';
  tag?: string;
  restart?: boolean;
}

export const CURRENT_TEMPLATE = 'current';
export const RESTART_LABEL = 'wizmoni-restarted-at';

const TEMPLATE_FIELDS = [
  'labels',
  'annotations',
  'scaling',
  'vpcAccess',
  'timeout',
  'serviceAccount',
  'containers',
  'volumes',
  'executionEnvironment',
  'encryptionKey',
  'encryptionKeyRevocationAction',
  'encryptionKeyShutdownDuration',
  'maxInstanceRequestConcurrency',
  'sessionAffinity',
  'healthCheckDisabled',
  'nodeSelector',
  'gpuZonalRedundancyDisabled',
  'serviceMesh',
] as const;

const SYSTEM_KEY = /(^|\.)(googleapis\.com|knative\.dev)\//;

function withoutSystemKeys(map: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!map) return undefined;
  const kept = Object.fromEntries(Object.entries(map).filter(([key]) => !SYSTEM_KEY.test(key)));
  return Object.keys(kept).length ? kept : undefined;
}

export function templateFromRevision(revision: Record<string, unknown>): RunTemplate {
  const template: Record<string, unknown> = {};
  for (const field of TEMPLATE_FIELDS) {
    if (revision[field] !== undefined) template[field] = structuredClone(revision[field]);
  }
  return cleanTemplate(template as RunTemplate);
}

function cleanTemplate(template: RunTemplate): RunTemplate {
  template.labels = withoutSystemKeys(template.labels);
  template.annotations = withoutSystemKeys(template.annotations);
  if (!template.labels) delete template.labels;
  if (!template.annotations) delete template.annotations;
  return template;
}

export const REVISION_SUFFIX = /^[a-z0-9]([a-z0-9-]{0,18}[a-z0-9])?$/;
export const TRAFFIC_TAG = /^[a-z]([a-z0-9-]{0,44}[a-z0-9])?$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const QUANTITY = /^\d+(\.\d+)?(m|Mi|Gi|M|G)?$/;

export type PlanError =
  | 'revisions.deploy.error.image'
  | 'revisions.deploy.error.env'
  | 'revisions.deploy.error.quantity'
  | 'revisions.deploy.error.number'
  | 'revisions.deploy.error.instances'
  | 'revisions.deploy.error.suffix'
  | 'revisions.deploy.error.tag'
  | 'revisions.deploy.error.tagNeedsName'
  | 'revisions.deploy.error.poolTag'
  | 'revisions.deploy.error.nothing';

function wholeNumber(value: number | undefined, min: number, max: number): boolean {
  return value === undefined || (Number.isInteger(value) && value >= min && value <= max);
}

export function checkPlan(plan: DeployPlan, kind: RunKind): PlanError | null {
  if (plan.image !== undefined && !/^\S+$/.test(plan.image)) return 'revisions.deploy.error.image';
  if ((plan.env ?? []).some((change) => !ENV_NAME.test(change.name) || (!change.remove && change.value === undefined))) return 'revisions.deploy.error.env';
  if ([plan.cpu, plan.memory].some((value) => value !== undefined && !QUANTITY.test(value))) return 'revisions.deploy.error.quantity';
  if (!wholeNumber(plan.concurrency, 1, 1000) || !wholeNumber(plan.timeoutSec, 1, 3600)) return 'revisions.deploy.error.number';
  if (!wholeNumber(plan.minInstances, 0, 1000) || !wholeNumber(plan.maxInstances, 1, 1000)) return 'revisions.deploy.error.instances';
  if (plan.minInstances !== undefined && plan.maxInstances !== undefined && plan.minInstances > plan.maxInstances) return 'revisions.deploy.error.instances';
  if (plan.revisionSuffix !== undefined && !REVISION_SUFFIX.test(plan.revisionSuffix)) return 'revisions.deploy.error.suffix';
  if (plan.tag !== undefined) {
    if (kind === 'workerPool') return 'revisions.deploy.error.poolTag';
    if (!TRAFFIC_TAG.test(plan.tag)) return 'revisions.deploy.error.tag';
    if (!plan.revisionSuffix) return 'revisions.deploy.error.tagNeedsName';
  }
  const changes = [plan.image, plan.cpu, plan.memory, plan.concurrency, plan.minInstances, plan.maxInstances, plan.timeoutSec].some((value) => value !== undefined) || Boolean(plan.env?.length);
  if (!changes && !plan.restart && plan.source === CURRENT_TEMPLATE) return 'revisions.deploy.error.nothing';
  return null;
}

function restartStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').toLowerCase();
}

export function revisionName(resourceName: string, suffix: string | undefined): string | undefined {
  return suffix ? `${resourceName}-${suffix}` : undefined;
}

export function buildTemplate(base: RunTemplate, plan: DeployPlan, kind: RunKind, resourceName: string, now: Date): RunTemplate {
  const template = structuredClone(base);
  delete template.revision;
  const name = revisionName(resourceName, plan.revisionSuffix);
  if (name) template.revision = name;
  const containers = template.containers ?? [];
  if (!containers.length && (plan.image || plan.env?.length || plan.cpu || plan.memory)) throw new Error('The template has no container to change.');
  const main = containers[0];
  if (main) {
    if (plan.image) main.image = plan.image;
    if (plan.env?.length) {
      let env = [...(main.env ?? [])];
      for (const change of plan.env) {
        if (change.remove) {
          env = env.filter((entry) => entry.name !== change.name);
          continue;
        }
        const next: EnvVar = { name: change.name, value: change.value ?? '' };
        const index = env.findIndex((entry) => entry.name === change.name);
        if (index >= 0) env[index] = next;
        else env.push(next);
      }
      main.env = env;
    }
    if (plan.cpu || plan.memory) {
      main.resources = { ...main.resources, limits: { ...main.resources?.limits, ...(plan.cpu ? { cpu: plan.cpu } : {}), ...(plan.memory ? { memory: plan.memory } : {}) } };
    }
  }
  if (kind === 'service') {
    if (plan.concurrency !== undefined) template.maxInstanceRequestConcurrency = plan.concurrency;
    if (plan.timeoutSec !== undefined) template.timeout = `${plan.timeoutSec}s`;
    if (plan.minInstances !== undefined || plan.maxInstances !== undefined) {
      template.scaling = {
        ...template.scaling,
        ...(plan.minInstances !== undefined ? { minInstanceCount: plan.minInstances } : {}),
        ...(plan.maxInstances !== undefined ? { maxInstanceCount: plan.maxInstances } : {}),
      };
    }
  }
  if (plan.restart) template.labels = { ...template.labels, [RESTART_LABEL]: restartStamp(now) };
  return template;
}

export function splitField(kind: RunKind): 'traffic' | 'instanceSplits' {
  return kind === 'service' ? 'traffic' : 'instanceSplits';
}

function allocation(kind: RunKind, latest: boolean): string {
  if (kind === 'service') return latest ? 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST' : 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION';
  return latest ? 'INSTANCE_SPLIT_ALLOCATION_TYPE_LATEST' : 'INSTANCE_SPLIT_ALLOCATION_TYPE_REVISION';
}

function isLatest(target: SplitTarget): boolean {
  return target.type.endsWith('_LATEST');
}

function tagsOnly(current: SplitTarget[]): SplitTarget[] {
  return current.filter((target) => target.tag && !isLatest(target)).map((target) => ({ ...target, percent: 0 }));
}

export function splitForDeploy(kind: RunKind, current: SplitTarget[], latestReady: string | null, plan: DeployPlan, newRevision: string | undefined): SplitTarget[] {
  if (plan.traffic === 'latest') {
    return [{ type: allocation(kind, true), percent: 100 }, ...(kind === 'service' ? tagsOnly(current) : [])];
  }
  const pinned = current.map((target) => {
    if (!isLatest(target)) return { ...target };
    if (!latestReady) throw new Error('No ready revision to keep the traffic on.');
    return { type: allocation(kind, false), revision: latestReady, percent: target.percent ?? 0, ...(target.tag ? { tag: target.tag } : {}) };
  });
  const merged: SplitTarget[] = [];
  for (const target of pinned) {
    const same = merged.find((item) => item.revision === target.revision && !item.tag && !target.tag);
    if (same) same.percent = (same.percent ?? 0) + (target.percent ?? 0);
    else merged.push(target);
  }
  if (plan.tag && newRevision) merged.push({ type: allocation(kind, false), revision: newRevision, percent: 0, tag: plan.tag });
  return merged;
}

export function splitWithTag(current: SplitTarget[], revision: string, tag: string | null): SplitTarget[] {
  const next = current.map((target) => ({ ...target })).filter((target) => !(target.revision === revision && (target.percent ?? 0) === 0 && target.tag));
  for (const target of next) {
    if (target.revision === revision) delete target.tag;
    if (tag && target.tag === tag) delete target.tag;
  }
  if (tag) {
    const serving = next.find((target) => target.revision === revision);
    if (serving) serving.tag = tag;
    else next.push({ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision, percent: 0, tag });
  }
  return next.filter((target) => (target.percent ?? 0) > 0 || target.tag || isLatest(target));
}

export function keepTags(split: SplitTarget[], current: SplitTarget[]): SplitTarget[] {
  const next = split.map((target) => ({ ...target }));
  for (const tagged of current.filter((target) => target.tag && target.revision)) {
    if (next.some((target) => target.tag === tagged.tag)) continue;
    const same = next.find((target) => target.revision === tagged.revision && !target.tag);
    if (same) same.tag = tagged.tag;
    else next.push({ type: tagged.type, revision: tagged.revision, percent: 0, tag: tagged.tag });
  }
  return next;
}

export function servingRevisions(current: SplitTarget[], latestReady: string | null): Set<string> {
  const names = new Set<string>();
  for (const target of current) {
    if ((target.percent ?? 0) <= 0 && !target.tag) continue;
    const name = isLatest(target) ? latestReady : target.revision;
    if (name) names.add(name);
  }
  return names;
}

export interface EnvSummary {
  name: string;
  source: 'literal' | 'secret';
  secret?: string;
}

export interface RevisionConfig {
  image: string;
  command: string[];
  args: string[];
  env: EnvSummary[];
  cpu: string | null;
  memory: string | null;
  cpuIdle: boolean | null;
  startupCpuBoost: boolean | null;
  ports: number[];
  concurrency: number | null;
  timeout: string | null;
  minInstances: number | null;
  maxInstances: number | null;
  serviceAccount: string | null;
  executionEnvironment: string | null;
  vpc: string | null;
  labels: Record<string, string>;
  sidecars: number;
}

function secretOf(entry: EnvVar): string | undefined {
  const ref = entry.valueSource?.secretKeyRef;
  return ref ? `${(ref.secret ?? '').split('/').pop()}:${ref.version ?? 'latest'}` : undefined;
}

export function revisionConfig(revision: RunTemplate): RevisionConfig {
  const main = revision.containers?.[0] ?? {};
  const vpc = revision.vpcAccess as { connector?: string; networkInterfaces?: { network?: string; subnetwork?: string }[]; egress?: string } | undefined;
  const network = vpc?.connector?.split('/').pop() ?? vpc?.networkInterfaces?.map((item) => [item.network, item.subnetwork].filter(Boolean).join('/')).join(', ');
  return {
    image: main.image ?? '',
    command: main.command ?? [],
    args: main.args ?? [],
    env: (main.env ?? []).map((entry) => (entry.valueSource ? { name: entry.name, source: 'secret' as const, secret: secretOf(entry) } : { name: entry.name, source: 'literal' as const })),
    cpu: main.resources?.limits?.cpu ?? null,
    memory: main.resources?.limits?.memory ?? null,
    cpuIdle: main.resources?.cpuIdle ?? null,
    startupCpuBoost: main.resources?.startupCpuBoost ?? null,
    ports: (main.ports ?? []).map((port) => port.containerPort ?? 0).filter(Boolean),
    concurrency: revision.maxInstanceRequestConcurrency ?? null,
    timeout: revision.timeout ?? null,
    minInstances: revision.scaling?.minInstanceCount ?? null,
    maxInstances: revision.scaling?.maxInstanceCount ?? null,
    serviceAccount: revision.serviceAccount ?? null,
    executionEnvironment: (revision.executionEnvironment as string | undefined) ?? null,
    vpc: network ? `${network}${vpc?.egress ? ` · ${vpc.egress}` : ''}` : null,
    labels: withoutSystemKeys(revision.labels) ?? {},
    sidecars: Math.max(0, (revision.containers?.length ?? 0) - 1),
  };
}

export interface TemplateChange {
  field: string;
  before: string | null;
  after: string | null;
}

function flatten(value: unknown, path: string, into: Map<string, string>): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => flatten(item, `${path}[${index}]`, into));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) flatten(item, path ? `${path}.${key}` : key, into);
    return;
  }
  into.set(path, String(value));
}

function envState(entry: EnvVar | undefined): string | null {
  if (!entry) return null;
  const secret = secretOf(entry);
  return secret ? `secret ${secret}` : 'value';
}

export function diffTemplates(before: RunTemplate, after: RunTemplate): TemplateChange[] {
  const changes: TemplateChange[] = [];
  const strip = (template: RunTemplate) => {
    const copy = structuredClone(template) as RunTemplate;
    delete copy.revision;
    for (const container of copy.containers ?? []) delete container.env;
    return copy;
  };
  const left = new Map<string, string>();
  const right = new Map<string, string>();
  flatten(strip(before), '', left);
  flatten(strip(after), '', right);
  for (const field of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(field) ?? null;
    const b = right.get(field) ?? null;
    if (a !== b) changes.push({ field, before: a, after: b });
  }
  const count = Math.max(before.containers?.length ?? 0, after.containers?.length ?? 0);
  for (let index = 0; index < count; index += 1) {
    const a = before.containers?.[index]?.env ?? [];
    const b = after.containers?.[index]?.env ?? [];
    for (const name of [...new Set([...a.map((entry) => entry.name), ...b.map((entry) => entry.name)])].sort()) {
      const entryA = a.find((entry) => entry.name === name);
      const entryB = b.find((entry) => entry.name === name);
      const stateA = envState(entryA);
      const stateB = envState(entryB);
      const valueChanged = stateA === 'value' && stateB === 'value' && entryA?.value !== entryB?.value;
      if (stateA !== stateB || valueChanged) changes.push({ field: `containers[${index}].env.${name}`, before: stateA, after: valueChanged ? 'value (changed)' : stateB });
    }
  }
  return changes;
}

export interface RunResourceState {
  template?: RunTemplate;
  traffic?: SplitTarget[];
  instanceSplits?: SplitTarget[];
  latestReadyRevision?: string;
  latestCreatedRevision?: string;
  etag?: string;
}

export function lastSegment(path: string | undefined): string | null {
  const value = (path ?? '').split('/').pop();
  return value ? value : null;
}

export function currentSplit(resource: RunResourceState, kind: RunKind): SplitTarget[] {
  return (kind === 'service' ? resource.traffic : resource.instanceSplits) ?? [];
}

export interface DeployRequest {
  fields: string[];
  body: Record<string, unknown>;
  template: RunTemplate;
  split: SplitTarget[];
  newRevision: string | null;
  changes: TemplateChange[];
}

export function deployRequest(resource: RunResourceState, base: RunTemplate, plan: DeployPlan, kind: RunKind, resourceName: string, now: Date): DeployRequest {
  const template = buildTemplate(base, plan, kind, resourceName, now);
  const newRevision = revisionName(resourceName, plan.revisionSuffix) ?? null;
  const split = splitForDeploy(kind, currentSplit(resource, kind), lastSegment(resource.latestReadyRevision), plan, newRevision ?? undefined);
  const field = splitField(kind);
  return {
    fields: ['template', field],
    body: { template, [field]: split, ...(resource.etag ? { etag: resource.etag } : {}) },
    template,
    split,
    newRevision,
    changes: diffTemplates(resource.template ?? {}, template),
  };
}

export type DeleteRefusal = 'revisions.delete.error.serving' | 'revisions.delete.error.latest' | null;

export function deleteRefusal(resource: RunResourceState, kind: RunKind, revision: string): DeleteRefusal {
  const latest = [lastSegment(resource.latestReadyRevision), lastSegment(resource.latestCreatedRevision)];
  if (latest.includes(revision)) return 'revisions.delete.error.latest';
  if (servingRevisions(currentSplit(resource, kind), lastSegment(resource.latestReadyRevision)).has(revision)) return 'revisions.delete.error.serving';
  return null;
}
