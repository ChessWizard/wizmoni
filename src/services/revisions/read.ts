import { describeError } from '@/core/format/errors';
import type { SplitEntry } from '@/core/revisions/split';
import type { RevisionConfig, RunResourceState, RunTemplate, SplitTarget } from '@/core/revisions/template';
import { currentSplit, deleteRefusal, keepTags, revisionConfig } from '@/core/revisions/template';
import type { CloudRunKind, TrafficTarget } from '@/services/gcp/run';
import { cloudRunResource, cloudRunRevisions, setCloudRunSplit } from '@/services/gcp/run';
import { splitOf } from '@/services/explorer/platform';
import type { Reachable } from '@/services/hosts/access';
import type { KubeWorkload } from '@/services/kubernetes/api';
import { kubeJson, workloadOf, workloadPath, workloadSelector } from '@/services/kubernetes/api';

/**
 * What a service has deployed and where its traffic goes: Cloud Run revisions with the share
 * of requests (or of a worker pool's instances) each gets, and a Kubernetes workload's rollout
 * history. Changes go through the same place: a traffic split for Cloud Run, a restart, pause,
 * resume or undo for Kubernetes — each can be checked first without being made.
 */
export interface RevisionRow {
  name: string;
  created: string | null;
  sharePct: number | null;
  tags: string[];
  ready: boolean | null;
  image: string;
  current: boolean;
  detail: string;
  config: RevisionConfig | null;
  deletable: boolean;
}

export interface RevisionsView {
  platform: 'cloud_run' | 'kubernetes';
  kind: CloudRunKind | 'deployment' | 'statefulset';
  rows: RevisionRow[];
  latestReady: string | null;
  paused: boolean;
  error: string | null;
  resourceName: string;
}

function last(path: string | undefined): string {
  return (path ?? '').split('/').pop() ?? '';
}

function cloudRun(target: Reachable): { run: { project: string; region: string; name: string }; kind: CloudRunKind } | null {
  if (target.host.type !== 'cloud_run_service' && target.host.type !== 'cloud_run_worker_pool') return null;
  return { run: { project: target.host.project, region: target.host.region, name: target.host.name }, kind: target.host.type === 'cloud_run_service' ? 'service' : 'workerPool' };
}

interface ReplicaSet {
  metadata: { name: string; creationTimestamp?: string; annotations?: Record<string, string>; ownerReferences?: { kind: string; name: string }[] };
  spec?: { replicas?: number; template?: { metadata?: { labels?: Record<string, string>; annotations?: Record<string, string> }; spec?: { containers?: { image?: string }[] } } };
  status?: { readyReplicas?: number; replicas?: number };
}

interface ControllerRevision {
  metadata: { name: string; creationTimestamp?: string; ownerReferences?: { kind: string; name: string }[] };
  revision: number;
}

async function replicaSets(target: Reachable, workload: KubeWorkload): Promise<ReplicaSet[]> {
  const kube = target.kube!;
  const namespace = encodeURIComponent(kube.namespace || 'default');
  const selector = workloadSelector(workload);
  const list = await kubeJson<{ items: ReplicaSet[] }>(kube, target.platformSecret, `/apis/apps/v1/namespaces/${namespace}/replicasets?labelSelector=${encodeURIComponent(selector)}`);
  return list.items.filter((item) => item.metadata.ownerReferences?.some((owner) => owner.kind === 'Deployment' && owner.name === kube.name));
}

export async function revisionsOf(target: Reachable): Promise<RevisionsView> {
  const run = cloudRun(target);
  if (run) {
    try {
      const [resource, revisions] = await Promise.all([cloudRunResource(target.credentialId, run.run, run.kind), cloudRunRevisions(target.credentialId, run.run, run.kind)]);
      const latestReady = last(resource.latestReadyRevision as string);
      const split = splitOf(resource, latestReady);
      return {
        platform: 'cloud_run',
        kind: run.kind,
        latestReady,
        paused: false,
        error: null,
        resourceName: run.run.name,
        rows: revisions.map((revision) => {
          const name = last(revision.name);
          const share = split.get(name);
          const container = revision.containers?.[0];
          const ready = revision.conditions?.find((condition) => condition.type === 'Ready');
          const limits = container?.resources?.limits ?? {};
          return {
            name,
            created: revision.createTime ?? null,
            sharePct: share?.percent ?? 0,
            tags: share?.tags ?? [],
            ready: ready ? ready.state === 'CONDITION_SUCCEEDED' : null,
            image: String(container?.image ?? ''),
            current: name === latestReady,
            detail: [limits.cpu ? `${limits.cpu} CPU` : '', limits.memory ?? '', revision.maxInstanceRequestConcurrency ? `×${revision.maxInstanceRequestConcurrency}` : ''].filter(Boolean).join(' · '),
            config: revisionConfig(revision as unknown as RunTemplate),
            deletable: deleteRefusal(resource as RunResourceState, run.kind, name) === null,
          };
        }),
      };
    } catch (error) {
      return { platform: 'cloud_run', kind: run.kind, rows: [], latestReady: null, paused: false, error: describeError(error), resourceName: run.run.name };
    }
  }
  if (!target.kube) throw new Error('The resource has no revisions wizmoni can read.');
  const kind = target.kube.workload === 'cronjob' ? 'statefulset' : target.kube.workload;
  if (target.kube.workload === 'cronjob') return { platform: 'kubernetes', kind, rows: [], latestReady: null, paused: false, error: 'A CronJob has executions, not revisions.', resourceName: target.kube.name };
  try {
    const workload = await workloadOf(target.kube, target.platformSecret);
    if (kind === 'deployment') {
      const current = workload.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? null;
      const sets = await replicaSets(target, workload);
      const rows = sets
        .map((set) => {
          const revision = set.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? '';
          return {
            name: revision,
            created: set.metadata.creationTimestamp ?? null,
            sharePct: null,
            tags: [set.metadata.name],
            ready: set.spec?.replicas ? (set.status?.readyReplicas ?? 0) >= set.spec.replicas : null,
            image: set.spec?.template?.spec?.containers?.[0]?.image ?? '',
            current: revision === current,
            detail: `${set.status?.readyReplicas ?? 0}/${set.spec?.replicas ?? 0}${set.metadata.annotations?.['kubernetes.io/change-cause'] ? ` · ${set.metadata.annotations['kubernetes.io/change-cause']}` : ''}`,
            config: null,
            deletable: false,
          };
        })
        .sort((a, b) => Number(b.name) - Number(a.name));
      return { platform: 'kubernetes', kind, rows, latestReady: current, paused: Boolean(workload.spec?.paused), error: null, resourceName: target.kube.name };
    }
    const namespace = encodeURIComponent(target.kube.namespace || 'default');
    const list = await kubeJson<{ items: ControllerRevision[] }>(target.kube, target.platformSecret, `/apis/apps/v1/namespaces/${namespace}/controllerrevisions?labelSelector=${encodeURIComponent(workloadSelector(workload))}`);
    const currentName = String(workload.status?.currentRevision ?? '');
    const rows = list.items
      .filter((item) => item.metadata.ownerReferences?.some((owner) => owner.kind === 'StatefulSet' && owner.name === target.kube!.name))
      .map((item) => ({ name: String(item.revision), created: item.metadata.creationTimestamp ?? null, sharePct: null, tags: [item.metadata.name], ready: null, image: '', current: item.metadata.name === currentName, detail: item.metadata.name, config: null, deletable: false }))
      .sort((a, b) => Number(b.name) - Number(a.name));
    return { platform: 'kubernetes', kind, rows, latestReady: rows.find((row) => row.current)?.name ?? null, paused: false, error: null, resourceName: target.kube.name };
  } catch (error) {
    return { platform: 'kubernetes', kind, rows: [], latestReady: null, paused: false, error: describeError(error), resourceName: target.kube.name };
  }
}

export async function applySplit(target: Reachable, split: SplitEntry[], dryRun: boolean): Promise<{ field: string; previous: unknown; operation: string | null }> {
  const run = cloudRun(target);
  if (!run) throw new Error('Traffic can be split only on Cloud Run.');
  const latest = run.kind === 'service' ? 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST' : 'INSTANCE_SPLIT_ALLOCATION_TYPE_LATEST';
  const revision = run.kind === 'service' ? 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION' : 'INSTANCE_SPLIT_ALLOCATION_TYPE_REVISION';
  const targets = split
    .filter((entry) => entry.percent > 0 || entry.tag)
    .map((entry) => (entry.revision === 'LATEST' ? { type: latest, percent: entry.percent } : { type: revision, revision: entry.revision, percent: entry.percent, ...(entry.tag ? { tag: entry.tag } : {}) })) as SplitTarget[];
  const kept = run.kind === 'service' ? keepTags(targets, currentSplit((await cloudRunResource(target.credentialId, run.run, run.kind)) as RunResourceState, run.kind)) : targets;
  return setCloudRunSplit(target.credentialId, run.run, run.kind, kept as unknown as TrafficTarget[], dryRun);
}

export type RolloutAction = 'restart' | 'pause' | 'resume' | 'undo';

/** A Kubernetes rollout action, the way kubectl does it; `dryRun` has the API server check it and change nothing. */
export async function applyRollout(target: Reachable, action: RolloutAction, revision: string | null, dryRun: boolean): Promise<Record<string, unknown>> {
  const kube = target.kube;
  if (!kube) throw new Error('Rollouts are a Kubernetes action.');
  const path = workloadPath(kube);
  if (action === 'restart') {
    const at = new Date().toISOString();
    await kubeJson(kube, target.platformSecret, path, { method: 'PATCH', body: { spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': at } } } } }, dryRun });
    return { restartedAt: at };
  }
  if (kube.workload !== 'deployment') throw new Error('Only a Deployment can be paused, resumed or rolled back here.');
  if (action === 'pause' || action === 'resume') {
    await kubeJson(kube, target.platformSecret, path, { method: 'PATCH', body: { spec: { paused: action === 'pause' } }, dryRun });
    return { paused: action === 'pause' };
  }
  const workload = await workloadOf(kube, target.platformSecret);
  const sets = await replicaSets(target, workload);
  const chosen = sets.find((set) => set.metadata.annotations?.['deployment.kubernetes.io/revision'] === revision);
  if (!chosen?.spec?.template) throw new Error(`Revision ${revision ?? '?'} is not in the rollout history.`);
  const template = structuredClone(chosen.spec.template);
  if (template.metadata?.labels) delete template.metadata.labels['pod-template-hash'];
  await kubeJson(kube, target.platformSecret, path, { method: 'PATCH', contentType: 'application/json-patch+json', body: [{ op: 'replace', path: '/spec/template', value: template }], dryRun });
  return { revision, replicaSet: chosen.metadata.name, from: workload.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? null };
}
