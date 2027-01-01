import type { ExplorerResult } from '@/core/explorer/catalog';
import { healthEndpointConfig } from '@/core/apis/derive';
import type { ApiConfig, ApiSecret, EndpointConfig, EndpointSecret } from '@/core/resources/kinds';
import { servesHttp } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { containersOf, dockerGet } from '@/services/docker/engine';
import { authOf } from '@/services/endpoints/probe';
import { gcpFetch } from '@/services/gcp/auth';
import type { CloudRunKind } from '@/services/gcp/run';
import { cloudRunResource, cloudRunRevisions } from '@/services/gcp/run';
import { kubeJson, workloadPods } from '@/services/kubernetes/api';
import { cloudRunJob } from '@/services/gcp/jobs';
import { httpCall } from '@/services/net/http';
import type { Reachable } from '@/services/hosts/access';
import { MASKED, maskEnv } from '@/core/hosts/mask';
import { ecsService } from '@/services/aws/ecs';
import { hostActivity } from '@/services/cloud/activity';
import { describeCloud } from '@/services/cloud/describe';

/*
 * What the platform a resource runs on says about it: the VM, the Cloud Run service and its
 * revisions, the Kubernetes workload, its pods and events, the Docker containers. Environment
 * variable values are never shown, only their names, because that is where secrets live.
 */
function last(path: string | undefined): string {
  return (path ?? '').split('/').pop() ?? '';
}

function cloudRunKind(target: Reachable): CloudRunKind {
  return target.host.type === 'cloud_run_worker_pool' ? 'workerPool' : 'service';
}

function runTarget(target: Reachable) {
  if (target.host.type !== 'cloud_run_service' && target.host.type !== 'cloud_run_worker_pool') throw new Error('The resource does not run on Cloud Run.');
  return { project: target.host.project, region: target.host.region, name: target.host.name };
}

function kube(target: Reachable) {
  if (!target.kube) throw new Error('The resource does not run on Kubernetes.');
  return { kube: target.kube, secret: target.platformSecret };
}

function docker(target: Reachable) {
  if (!target.docker) throw new Error('The resource does not run on Docker.');
  return { docker: target.docker, secret: target.platformSecret };
}

interface Split {
  type?: string;
  revision?: string;
  percent?: number;
  tag?: string;
}

/** The share each revision gets now, from the service's traffic or the worker pool's instance split. */
export function splitOf(resource: Record<string, unknown>, latestReady: string): Map<string, { percent: number; tags: string[] }> {
  const statuses = ((resource.trafficStatuses ?? resource.instanceSplitStatuses ?? resource.traffic ?? resource.instanceSplits ?? []) as Split[]).filter(Boolean);
  const out = new Map<string, { percent: number; tags: string[] }>();
  for (const status of statuses) {
    const revision = status.type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST' || status.type === 'INSTANCE_SPLIT_ALLOCATION_TYPE_LATEST' ? latestReady : last(status.revision);
    if (!revision) continue;
    const known = out.get(revision) ?? { percent: 0, tags: [] };
    known.percent += status.percent ?? 0;
    if (status.tag) known.tags.push(status.tag);
    out.set(revision, known);
  }
  return out;
}

export async function platformQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  switch (id) {
    case 'gce.instance': {
      if (target.host.type !== 'gce') throw new Error('The resource does not run on Compute Engine.');
      const host = target.host;
      const instance = await gcpFetch<Record<string, unknown> & { metadata?: { items?: { key: string }[] } }>(
        target.credentialId,
        `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(host.project)}/zones/${encodeURIComponent(host.zone)}/instances/${encodeURIComponent(host.instance)}`,
        { quotaProject: host.project },
      );
      const { metadata, ...rest } = instance;
      return { type: 'json', value: { ...rest, machineType: last(rest.machineType as string), zone: last(rest.zone as string), metadataKeys: (metadata?.items ?? []).map((item) => item.key) }, note: 'explorer.note.metadataKeys' };
    }
    case 'cloudrun.service':
      if (target.host.type === 'cloud_run_job') return { type: 'json', value: maskEnv(await cloudRunJob(target.credentialId, { project: target.host.project, region: target.host.region, name: target.host.name })), note: 'explorer.note.envHidden' };
      return { type: 'json', value: maskEnv(await cloudRunResource(target.credentialId, runTarget(target), cloudRunKind(target))), note: 'explorer.note.envHidden' };
    case 'cloudrun.revisions': {
      const run = runTarget(target);
      const kind = cloudRunKind(target);
      const [resource, revisions] = await Promise.all([cloudRunResource(target.credentialId, run, kind), cloudRunRevisions(target.credentialId, run, kind)]);
      const split = splitOf(resource, last(resource.latestReadyRevision as string));
      const rows = revisions.map((revision) => {
        const container = revision.containers?.[0];
        const ready = revision.conditions?.find((condition) => condition.type === 'Ready');
        const share = split.get(last(revision.name));
        return {
          revision: last(revision.name),
          created: revision.createTime ?? null,
          share_pct: share?.percent ?? 0,
          tags: share?.tags.join(', ') ?? '',
          ready: ready ? ready.state === 'CONDITION_SUCCEEDED' : null,
          image: (container?.image as string | undefined) ?? '',
          cpu: container?.resources?.limits?.cpu ?? '',
          memory: container?.resources?.limits?.memory ?? '',
          concurrency: revision.maxInstanceRequestConcurrency ?? null,
          min: revision.scaling?.minInstanceCount ?? 0,
          max: revision.scaling?.maxInstanceCount ?? null,
        };
      });
      return {
        type: 'table',
        columns: [{ key: 'revision', unit: 'code' }, { key: 'created', unit: 'time' }, { key: 'share_pct', unit: 'percent' }, { key: 'tags', unit: 'code' }, { key: 'ready', unit: 'bool' }, { key: 'image', unit: 'code' }, { key: 'cpu' }, { key: 'memory' }, { key: 'concurrency', unit: 'number' }, { key: 'min', unit: 'number' }, { key: 'max', unit: 'number' }],
        rows,
      };
    }
    case 'cloud.resource':
      return { type: 'json', value: maskEnv(await describeCloud(target.credentialId, target.host)), note: 'explorer.note.envHidden' };
    case 'cloud.activity': {
      const to = Date.now();
      const changes = await hostActivity(target.credentialId, target.host, { from: to - Number(params.minutes || 10_080) * 60_000, to });
      return {
        type: 'table',
        columns: [{ key: 'at', unit: 'time' }, { key: 'who' }, { key: 'what', unit: 'code' }, { key: 'target', unit: 'code' }, { key: 'from', unit: 'code' }, { key: 'ok', unit: 'bool' }, { key: 'detail' }],
        rows: changes.map(({ at, who, what, target: changed, from, ok, detail }) => ({ at: new Date(at).toISOString(), who, what, target: changed, from, ok, detail })),
      };
    }
    case 'aws.events': {
      if (target.host.type !== 'aws_ecs') throw new Error('The resource does not run on Amazon ECS.');
      const service = await ecsService({ credentialId: target.credentialId, region: target.host.region }, target.host);
      return { type: 'table', columns: [{ key: 'at', unit: 'time' }, { key: 'message' }], rows: (service.events ?? []).map((event) => ({ at: event.createdAt ? new Date(event.createdAt * 1000).toISOString() : null, message: event.message ?? '' })) };
    }
    case 'k8s.workload': {
      const { kube: target_, secret } = kube(target);
      const { workload } = await workloadPods(target_, secret);
      return { type: 'json', value: maskEnv({ metadata: { ...workload.metadata, managedFields: undefined }, spec: workload.spec, status: workload.status }), note: 'explorer.note.envHidden' };
    }
    case 'k8s.pods': {
      const { kube: target_, secret } = kube(target);
      const { pods } = await workloadPods(target_, secret);
      const rows = pods.map((pod) => {
        const statuses = pod.status?.containerStatuses ?? [];
        const lastState = statuses.map((status) => status.lastState?.terminated?.reason).find(Boolean) ?? '';
        const waiting = statuses.map((status) => status.state?.waiting?.reason).find(Boolean) ?? '';
        return {
          name: pod.metadata.name,
          phase: waiting || pod.status?.phase || '',
          ready: `${statuses.filter((status) => status.ready).length}/${statuses.length}`,
          restarts: statuses.reduce((total, status) => total + (status.restartCount ?? 0), 0),
          last_termination: lastState,
          node: pod.spec?.nodeName ?? '',
          ip: pod.status?.podIP ?? '',
          started: pod.status?.startTime ?? pod.metadata.creationTimestamp ?? null,
          image: statuses[0]?.image ?? pod.spec?.containers?.[0]?.image ?? '',
        };
      });
      return {
        type: 'table',
        columns: [{ key: 'name', unit: 'code' }, { key: 'phase' }, { key: 'ready' }, { key: 'restarts', unit: 'number' }, { key: 'last_termination' }, { key: 'node', unit: 'code' }, { key: 'ip', unit: 'code' }, { key: 'started', unit: 'time' }, { key: 'image', unit: 'code' }],
        rows,
      };
    }
    case 'k8s.pod': {
      const { kube: target_, secret } = kube(target);
      const namespace = encodeURIComponent(target_.namespace || 'default');
      const pod = await kubeJson<Record<string, unknown> & { metadata?: Record<string, unknown> }>(target_, secret, `/api/v1/namespaces/${namespace}/pods/${encodeURIComponent(params.pod)}`);
      return { type: 'json', value: maskEnv({ ...pod, metadata: { ...pod.metadata, managedFields: undefined } }), note: 'explorer.note.envHidden' };
    }
    case 'k8s.events': {
      const { kube: target_, secret } = kube(target);
      const namespace = encodeURIComponent(target_.namespace || 'default');
      const events = await kubeJson<{ items: { type?: string; reason?: string; message?: string; count?: number; lastTimestamp?: string; eventTime?: string; firstTimestamp?: string; involvedObject?: { kind?: string; name?: string } }[] }>(
        target_,
        secret,
        `/api/v1/namespaces/${namespace}/events?limit=500`,
      );
      const name = target_.name;
      const rows = events.items
        .filter((event) => event.involvedObject?.name === name || (event.involvedObject?.name ?? '').startsWith(`${name}-`))
        .map((event) => ({ at: event.lastTimestamp ?? event.eventTime ?? event.firstTimestamp ?? null, type: event.type ?? '', reason: event.reason ?? '', object: `${event.involvedObject?.kind ?? ''}/${event.involvedObject?.name ?? ''}`, message: event.message ?? '', count: event.count ?? 1 }))
        .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
      return { type: 'table', columns: [{ key: 'at', unit: 'time' }, { key: 'type' }, { key: 'reason' }, { key: 'object', unit: 'code' }, { key: 'message' }, { key: 'count', unit: 'number' }], rows, note: rows.length ? undefined : 'explorer.note.eventsExpire' };
    }
    case 'docker.containers': {
      const { docker: target_, secret } = docker(target);
      const containers = await containersOf(target_, secret);
      const rows = containers.map((container) => ({
        id: container.Id.slice(0, 12),
        name: (container.Names[0] ?? '').replace(/^\//, ''),
        image: container.Image,
        state: container.State,
        status: container.Status,
        created: container.Created * 1000,
        ports: (container.Ports ?? []).map((port) => (port.PublicPort ? `${port.PublicPort}→${port.PrivatePort}/${port.Type}` : `${port.PrivatePort}/${port.Type}`)).join(', '),
      }));
      return { type: 'table', columns: [{ key: 'id', unit: 'code' }, { key: 'name', unit: 'code' }, { key: 'image', unit: 'code' }, { key: 'state' }, { key: 'status' }, { key: 'created', unit: 'time' }, { key: 'ports', unit: 'code' }], rows };
    }
    case 'docker.inspect': {
      const { docker: target_, secret } = docker(target);
      return { type: 'json', value: maskEnv(await dockerGet<Record<string, unknown>>(target_, secret, `/containers/${encodeURIComponent(params.container)}/json`)), note: 'explorer.note.envHidden' };
    }
    case 'docker.top': {
      const { docker: target_, secret } = docker(target);
      const top = await dockerGet<{ Titles?: string[]; Processes?: string[][] }>(target_, secret, `/containers/${encodeURIComponent(params.container)}/top`);
      const titles = top.Titles ?? [];
      return { type: 'table', columns: titles.map((key) => ({ key, unit: key === 'CMD' || key === 'COMMAND' ? ('code' as const) : undefined })), rows: (top.Processes ?? []).map((process) => Object.fromEntries(titles.map((title, index) => [title, process[index]]))) };
    }
    case 'memorystore.instance': {
      if (target.host.type !== 'memorystore') throw new Error('The resource is not a Memorystore instance.');
      const host = target.host;
      const instance = await gcpFetch<Record<string, unknown>>(
        target.credentialId,
        `https://redis.googleapis.com/v1/projects/${encodeURIComponent(host.project)}/locations/${encodeURIComponent(host.region)}/instances/${encodeURIComponent(host.instance)}`,
        { quotaProject: host.project },
      );
      return { type: 'json', value: instance };
    }
    case 'http.probe': {
      const serves = servesHttp(target.kind);
      const config = serves ? healthEndpointConfig((target.config as ApiConfig).health) : (target.config as EndpointConfig);
      const api = target.secret as ApiSecret;
      const secret: EndpointSecret = serves ? { password: api.healthPassword, token: api.healthToken, header: api.healthHeader, key: api.healthKey } : (target.secret as EndpointSecret);
      if (!/^https?:\/\//i.test(config.target)) throw new Error('Only http:// and https:// addresses can be probed from the explorer.');
      try {
        const result = await httpCall(config.target, {
          method: config.method,
          headers: Object.fromEntries(config.headers.map((header) => [header.name.toLowerCase(), header.value])),
          auth: authOf(config, secret),
          tls: { ca: config.tls.ca, cert: config.tls.cert, key: secret.key, serverName: config.tls.serverName, insecure: config.tls.insecure },
          timeoutMs: config.timeoutMs,
          maxBytes: 1024 * 1024,
        });
        const headers = Object.fromEntries(Object.entries(result.headers).map(([key, value]) => [key, key === 'set-cookie' ? `${MASKED} (${Array.isArray(value) ? value.length : 1})` : Array.isArray(value) ? value.join(', ') : (value ?? '')]));
        return {
          type: 'json',
          value: { url: config.target, method: config.method, status: result.status, latencyMs: result.latencyMs, bytes: result.raw.length, headers, certificate: result.certificate, bodyStart: result.body.slice(0, 2000) },
        };
      } catch (error) {
        return { type: 'json', value: { url: config.target, method: config.method, error: describeError(error) } };
      }
    }
    default:
      throw new Error(`Unknown platform query ${id}`);
  }
}
