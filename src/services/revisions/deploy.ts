import type { DeployPlan, RunKind, RunResourceState, RunTemplate, SplitTarget, TemplateChange } from '@/core/revisions/template';
import { CURRENT_TEMPLATE, currentSplit, deleteRefusal, deployRequest, diffTemplates, splitField, splitWithTag, templateFromRevision } from '@/core/revisions/template';
import type { CloudRunTarget } from '@/services/gcp/run';
import { cloudRunResource, cloudRunRevision, deleteCloudRunRevision, patchCloudRun } from '@/services/gcp/run';
import type { Reachable } from '@/services/hosts/access';
import { compareCloud, deployCloud, isCloudRevisions } from './clouds';

export interface RunHandle {
  run: CloudRunTarget;
  kind: RunKind;
}

export function runHandle(target: Reachable): RunHandle | null {
  if (target.host.type !== 'cloud_run_service' && target.host.type !== 'cloud_run_worker_pool') return null;
  return { run: { project: target.host.project, region: target.host.region, name: target.host.name }, kind: target.host.type === 'cloud_run_service' ? 'service' : 'workerPool' };
}

/** Which checks a plan has to pass, or null where a resource takes no new revision from here. */
export function planKind(target: Reachable): RunKind | null {
  return runHandle(target)?.kind ?? (isCloudRevisions(target.host) ? 'workerPool' : null);
}

function handleOf(target: Reachable): RunHandle {
  const handle = runHandle(target);
  if (!handle) throw new Error('Revisions can be deployed only on Cloud Run.');
  return handle;
}

export interface DeployOutcome {
  operation: string | null;
  newRevision: string | null;
  changes: TemplateChange[];
  split: SplitTarget[];
  previousImage: string | null;
}

export async function deployRevision(target: Reachable, plan: DeployPlan, dryRun: boolean, now = new Date()): Promise<DeployOutcome> {
  if (isCloudRevisions(target.host)) return deployCloud(target.credentialId, target.host, plan, dryRun, now);
  const { run, kind } = handleOf(target);
  const resource = (await cloudRunResource(target.credentialId, run, kind)) as RunResourceState;
  const base: RunTemplate = plan.source === CURRENT_TEMPLATE ? resource.template ?? {} : templateFromRevision(await cloudRunRevision(target.credentialId, run, kind, plan.source));
  const request = deployRequest(resource, base, plan, kind, run.name, now);
  const operation = await patchCloudRun(target.credentialId, run, kind, request.fields, request.body, dryRun);
  return { operation, newRevision: request.newRevision, changes: request.changes, split: request.split, previousImage: resource.template?.containers?.[0]?.image ?? null };
}

export async function compareRevision(target: Reachable, revision: string): Promise<TemplateChange[]> {
  if (isCloudRevisions(target.host)) return compareCloud(target.credentialId, target.host, revision);
  const { run, kind } = handleOf(target);
  const [resource, chosen] = await Promise.all([cloudRunResource(target.credentialId, run, kind) as Promise<RunResourceState>, cloudRunRevision(target.credentialId, run, kind, revision)]);
  return diffTemplates(templateFromRevision(chosen), resource.template ?? {});
}

export async function removeRevision(target: Reachable, revision: string, dryRun: boolean): Promise<{ operation: string | null }> {
  const { run, kind } = handleOf(target);
  const resource = (await cloudRunResource(target.credentialId, run, kind)) as RunResourceState;
  const refusal = deleteRefusal(resource, kind, revision);
  if (refusal) throw new Error(refusal);
  const chosen = await cloudRunRevision(target.credentialId, run, kind, revision);
  const operation = await deleteCloudRunRevision(target.credentialId, run, kind, revision, typeof chosen.etag === 'string' ? chosen.etag : undefined, dryRun);
  return { operation };
}

export async function tagRevision(target: Reachable, revision: string, tag: string | null, dryRun: boolean): Promise<{ operation: string | null; previous: SplitTarget[] }> {
  const { run, kind } = handleOf(target);
  if (kind !== 'service') throw new Error('revisions.deploy.error.poolTag');
  const resource = (await cloudRunResource(target.credentialId, run, kind)) as RunResourceState;
  const previous = currentSplit(resource, kind);
  const split = splitWithTag(previous, revision, tag);
  const operation = await patchCloudRun(target.credentialId, run, kind, [splitField(kind)], { [splitField(kind)]: split, ...(resource.etag ? { etag: resource.etag } : {}) }, dryRun);
  return { operation, previous };
}
