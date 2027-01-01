import type { BlockNote, FilePlan } from '@/core/proxies/blocking/model';
import type { KubeContainer, KubeVolume, KubeWay } from '@/core/proxies/blocking/kube';
import { OURS_ANNOTATION, RESTART_ANNOTATION, kubeFiles, kubeWay, mapKeyOf, mapPlaces, mergedCidrs, mergedSnippet, traefikObjects } from '@/core/proxies/blocking/kube';
import { blockedRanges } from '@/core/proxies/blocking/model';
import type { ProxyConfig, ProxyEngine } from '@/core/resources/kinds';
import { listVersion } from '@/core/security/block-lists';
import type { Reachable } from '@/services/hosts/access';
import type { KubeWorkload } from '@/services/kubernetes/api';
import { kubeJson, workloadOf, workloadPath } from '@/services/kubernetes/api';
import { HttpError } from '@/services/net/http';
import { plannerOf } from './docker';
import type { Applied, PlaceLook, PlannedChange } from './model';
import { PlaceError, plannedChange, uniqueNotes } from './model';

export const ROLLOUT_MS = 10 * 60_000;

interface ConfigMap {
  metadata?: { name?: string; annotations?: Record<string, string>; labels?: Record<string, string> };
  data?: Record<string, string>;
  immutable?: boolean;
}

interface Plan {
  where: string;
  problem: BlockNote | null;
  notes: BlockNote[];
  changes: PlannedChange[];
  sends: (() => Promise<unknown>)[];
  restarts: { due: boolean; done: boolean; since: number | null } | null;
}

const IMAGES: Partial<Record<ProxyEngine, RegExp>> = { nginx: /nginx|openresty/i, nginx_plus: /nginx/i, haproxy: /haproxy/i, apache: /httpd|apache/i, traefik: /traefik/i };

async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

const mapPath = (namespace: string, name: string) => `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${encodeURIComponent(name)}`;

function readMap(target: Reachable, namespace: string, name: string): Promise<ConfigMap | null> {
  return orNull(kubeJson<ConfigMap>(target.kube!, target.platformSecret, mapPath(namespace, name)));
}

async function changeMap(target: Reachable, namespace: string, name: string, present: ConfigMap | null, data: Record<string, string | null>, annotations: Record<string, string | null> = {}): Promise<void> {
  const send = (path: string, method: string, body: unknown, contentType?: string) => kubeJson(target.kube!, target.platformSecret, path, { method, body, contentType, timeoutMs: 20_000 });
  if (present) {
    await send(mapPath(namespace, name), 'PATCH', { data, ...(Object.keys(annotations).length ? { metadata: { annotations } } : {}) });
    return;
  }
  const kept = (values: Record<string, string | null>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
  await send(`/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps`, 'POST', { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace, annotations: kept(annotations) }, data: kept(data) }, 'application/json');
}

function managedNote(map: ConfigMap | null): BlockNote[] {
  const { annotations = {}, labels = {} } = map?.metadata ?? {};
  const names = Object.keys({ ...annotations, ...labels });
  const tool = names.some((name) => name.startsWith('argocd.argoproj.io/')) ? 'Argo CD' : names.some((name) => name.includes('toolkit.fluxcd.io/')) ? 'Flux' : names.includes('meta.helm.sh/release-name') || labels['app.kubernetes.io/managed-by'] === 'Helm' ? 'Helm' : null;
  return tool ? [{ key: 'security.place.note.managed', params: { tool, map: map?.metadata?.name ?? '' } }] : [];
}

function containerOf(workload: KubeWorkload, wanted: string, engine: ProxyEngine): KubeContainer {
  const containers = (workload.spec?.template?.spec?.containers ?? []) as KubeContainer[];
  const found = (wanted ? containers.find((item) => item.name === wanted) : containers.find((item) => IMAGES[engine]?.test(item.image ?? ''))) ?? containers[0];
  if (!found) throw new PlaceError({ key: 'security.place.problem.noContainer' });
  return found;
}

function covers(present: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) return Array.isArray(present) && present.length === wanted.length && wanted.every((item, index) => covers(present[index], item));
  if (wanted && typeof wanted === 'object') return Boolean(present) && typeof present === 'object' && Object.entries(wanted).every(([key, value]) => covers((present as Record<string, unknown>)[key], value));
  return present === wanted;
}

async function settingPlan(target: Reachable, way: Extract<KubeWay, { map: string }>, addresses: readonly string[] | null, where: string): Promise<Plan> {
  const map = await readMap(target, way.namespace, way.map);
  const ranges = blockedRanges(addresses ?? []);
  const present = map?.data?.[way.way];
  const earlier = map?.metadata?.annotations?.[OURS_ANNOTATION];
  const cidrs = way.way === 'block-cidrs' ? mergedCidrs(present, earlier, ranges) : null;
  const value = cidrs?.value ?? mergedSnippet(present, ranges);
  const changed = value !== (present ?? '') || (cidrs !== null && cidrs.ours !== (earlier ?? ''));
  const known = new Set((present ?? '').split(/[,\n]/).map((line) => line.trim()));
  const added = value.split(/[,\n]/).map((line) => line.trim()).filter((line) => line && !known.has(line));
  return {
    where,
    problem: map?.immutable ? { key: 'security.place.problem.immutable', params: { map: way.map } } : null,
    notes: [...managedNote(map), { key: 'security.place.note.kubeVisitor' }],
    changes: changed ? [{ where, path: `ConfigMap ${way.namespace}/${way.map} · ${way.way}`, added, fresh: !map, gone: false }] : [],
    sends: changed ? [() => changeMap(target, way.namespace, way.map, map, { [way.way]: value || null }, cidrs ? { [OURS_ANNOTATION]: cidrs.ours || null } : {})] : [],
    restarts: null,
  };
}

async function routePlan(target: Reachable, way: Extract<KubeWay, { way: 'routes' }>, addresses: readonly string[] | null, where: string): Promise<Plan> {
  const ranges = blockedRanges(addresses ?? []);
  const objects = traefikObjects(way.namespace, ranges, way.ingressClass);
  const present = await Promise.all(objects.map((object) => orNull(kubeJson<Record<string, unknown>>(target.kube!, target.platformSecret, object.path))));
  const send = (path: string, method: string, body?: unknown, contentType?: string) => kubeJson(target.kube!, target.platformSecret, path, { method, body, contentType, timeoutMs: 20_000 });
  const plan: Plan = { where, problem: null, notes: [{ key: 'security.place.note.traefikVisitor' }], changes: [], sends: [], restarts: null };
  objects.forEach((object, index) => {
    const known = present[index];
    if (ranges.length ? covers(known, { spec: object.body.spec }) : !known) return;
    plan.changes.push({ where, path: `${object.name} (${way.namespace})`, added: ranges, fresh: !known, gone: !ranges.length });
    if (!ranges.length) plan.sends.push(() => send(object.path, 'DELETE'));
    else if (known) plan.sends.push(() => send(object.path, 'PATCH', { spec: object.body.spec }));
    else plan.sends.push(() => send(object.path.slice(0, object.path.lastIndexOf('/')), 'POST', object.body, 'application/json'));
  });
  return plan;
}

function rolledOut(workload: KubeWorkload): boolean {
  const status = workload.status ?? {};
  const replicas = workload.spec?.replicas ?? 1;
  return (status.observedGeneration ?? 0) >= (workload.metadata?.generation ?? 0) && (status.updatedReplicas ?? 0) >= replicas && (status.availableReplicas ?? status.readyReplicas ?? 0) >= replicas && (status.replicas ?? 0) <= replicas;
}

async function filePlan(target: Reachable, workload: KubeWorkload, container: KubeContainer, addresses: readonly string[] | null, where: string): Promise<Plan> {
  const { engine } = target.config as ProxyConfig;
  const planner = plannerOf(engine);
  const nothing: Plan = { where, problem: null, notes: [], changes: [], sends: [], restarts: null };
  if (!planner) return { ...nothing, problem: { key: 'security.place.problem.engine' } };
  const namespace = target.kube!.namespace || 'default';
  const places = mapPlaces(container, (workload.spec?.template?.spec?.volumes ?? []) as KubeVolume[]);
  if (!places.length) return { ...nothing, problem: { key: 'security.place.problem.kubeNoMap' } };
  const names = [...new Set(places.map((place) => place.map))];
  const maps = new Map(await Promise.all(names.map(async (name) => [name, await readMap(target, namespace, name)] as const)));
  const { source } = kubeFiles(container, places, Object.fromEntries([...maps].map(([name, map]) => [name, map?.data ?? {}])), engine);
  const plan: FilePlan = planner(source, addresses, '');
  if (plan.problem) return { ...nothing, problem: plan.problem };
  const grouped = new Map<string, Record<string, string | null>>();
  const changes: PlannedChange[] = [];
  for (const change of plan.changes) {
    const place = mapKeyOf(places, change.path);
    if (!place) return { ...nothing, problem: { key: 'security.place.problem.kubeNoMap' } };
    if (maps.get(place.map)?.immutable) return { ...nothing, problem: { key: 'security.place.problem.immutable', params: { map: place.map } } };
    grouped.set(place.map, { ...grouped.get(place.map), [place.key]: change.after });
    changes.push({ ...plannedChange(where, change), path: `ConfigMap ${place.map} · ${place.key}` });
  }
  const noted = (workload.spec?.template?.metadata?.annotations?.[RESTART_ANNOTATION] ?? '').split(' ');
  const started = noted[0] === listVersion(addresses ?? []);
  const untouched = !noted[0] && !blockedRanges(addresses ?? []).length;
  const recreate = (workload.spec?.strategy as { type?: string } | undefined)?.type === 'Recreate';
  return {
    where,
    problem: null,
    notes: [...plan.notes, { key: recreate ? 'security.place.note.recreate' : 'security.place.note.restarts' }, ...names.flatMap((name) => managedNote(maps.get(name) ?? null))],
    changes,
    sends: [...grouped].map(([name, data]) => () => changeMap(target, namespace, name, maps.get(name) ?? null, data)),
    restarts: { due: changes.length > 0 || !(started || untouched), done: rolledOut(workload), since: started ? Date.parse(noted[1] ?? '') || null : null },
  };
}

async function planFor(target: Reachable, addresses: readonly string[] | null): Promise<Plan> {
  const { engine } = target.config as ProxyConfig;
  const namespace = target.kube!.namespace || 'default';
  const where = `${namespace}/${target.kube!.name}`;
  const workload = await workloadOf(target.kube!, target.platformSecret);
  const container = containerOf(workload, target.kube!.container, engine);
  const way = kubeWay(container, engine, namespace);
  if (way.way === 'files') return filePlan(target, workload, container, addresses, where);
  return way.way === 'routes' ? routePlan(target, way, addresses, where) : settingPlan(target, way, addresses, where);
}

async function restart(target: Reachable, addresses: readonly string[], now: number): Promise<void> {
  await kubeJson(target.kube!, target.platformSecret, workloadPath(target.kube!), {
    method: 'PATCH',
    body: { spec: { template: { metadata: { annotations: { [RESTART_ANNOTATION]: `${listVersion(addresses)} ${new Date(now).toISOString()}` } } } } },
    contentType: 'application/merge-patch+json',
    timeoutMs: 20_000,
  });
}

export async function lookKube(target: Reachable, addresses: readonly string[]): Promise<PlaceLook> {
  const plan = await planFor(target, addresses);
  return { where: [plan.where], problem: plan.problem, notes: uniqueNotes(plan.notes), changes: plan.changes, test: null, reload: null };
}

/** Changes the settings the pods read; where they only read them at their start, they are started anew one after another, and the lines are taken out again when they do not come up. */
export async function applyKube(target: Reachable, addresses: readonly string[], now: number): Promise<Applied> {
  const plan = await planFor(target, addresses);
  if (plan.problem) throw new PlaceError(plan.problem);
  const notes = uniqueNotes(plan.notes);
  for (const send of plan.sends) await send();
  const changed = plan.changes.length > 0;
  if (!plan.restarts) return { settled: true, changed, notes };
  if (plan.restarts.due) {
    await restart(target, addresses, now);
    return { settled: false, changed, notes };
  }
  if (plan.restarts.done) return { settled: true, changed, notes };
  if (plan.restarts.since === null || plan.restarts.since > now - ROLLOUT_MS) return { settled: false, changed, notes };
  await clearKube(target, now);
  throw new PlaceError({ key: 'security.place.problem.rollout', params: { name: plan.where } }, true);
}

export async function clearKube(target: Reachable, now: number): Promise<void> {
  const plan = await planFor(target, null);
  if (plan.problem || !plan.changes.length) return;
  for (const send of plan.sends) await send();
  if (plan.restarts) await restart(target, [], now);
}
