import type { HttpStep as CheckStep } from '@/core/checks/model';
import { describeError } from '@/core/format/errors';
import type { EndpointConfig, MemberKind, WebappConfig } from '@/core/resources/kinds';
import { effectiveKind, endpointConfigSchema, isResourceKind, servesHttp, webappConfigSchema } from '@/core/resources/kinds';
import type { HttpFacts, KeyEndpoint, ProtocolKind, TestFacts } from '@/core/tests/generate';
import { isProtocolKind, originOf, pathOf } from '@/core/tests/generate';
import { OPENAPI_PATHS, openApiVersion } from '@/core/tests/openapi';
import type { DependencyFacts, Note, PrimaryFacts, SandboxKind } from '@/core/tests/sandbox';
import { memoryMbOf } from '@/core/tests/sandbox';
import { prisma } from '@/services/db/client';
import { reachable } from '@/services/hosts/access';
import { getResource } from '@/services/resources/repo';
import { isCloudRevisions } from '@/services/revisions/clouds';
import { revisionsOf } from '@/services/revisions/read';
import { credentialsFor, resourceHttp, sendHttp } from './http';

const DISCOVERY_TIMEOUT_MS = 5_000;

type Derived = Record<string, unknown> | null;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function versionFrom(kind: ProtocolKind, derived: Derived): string | null {
  if (!derived) return null;
  if (kind === 'redis') return text(derived.version);
  return text(object(derived.server)?.version);
}

export function jetstreamFrom(derived: Derived): boolean {
  return object(derived?.jetstream)?.enabled === true;
}

function memberKind(kind: string, config: unknown): MemberKind | null {
  if (!isResourceKind(kind)) return null;
  return effectiveKind(kind, object(config)?.memberKind as string | undefined);
}

async function derivedOf(resourceId: string): Promise<Derived> {
  const state = await prisma.resourceState.findUnique({ where: { resourceId }, select: { derived: true } });
  return object(state?.derived);
}

async function keyEndpoints(projectId: string, resourceId: string, origin: string, skip: string): Promise<KeyEndpoint[]> {
  const out: KeyEndpoint[] = [];
  const seen = new Set<string>([skip]);
  const checks = await prisma.syntheticCheck.findMany({ where: { projectId, kind: 'http' }, select: { name: true, config: true }, orderBy: { createdAt: 'asc' }, take: 200 });
  for (const check of checks) {
    const steps = (object(check.config)?.steps as CheckStep[] | undefined) ?? [];
    for (const step of steps) {
      if ((step.method !== 'GET' && step.method !== 'HEAD') || typeof step.url !== 'string' || step.url.includes('{{')) continue;
      if (originOf(step.url) !== origin) continue;
      const path = pathOf(step.url);
      const key = `${step.method} ${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const status = step.assertions?.find((assertion) => assertion.target === 'status' && assertion.op === 'equals')?.value ?? '200-399';
      out.push({ name: step.name || check.name, path, method: step.method, expect: status });
    }
  }
  const endpoints = await prisma.resource.findMany({ where: { projectId, kind: 'endpoint', NOT: { id: resourceId } }, select: { name: true, config: true } });
  for (const endpoint of endpoints) {
    const parsed = endpointConfigSchema.safeParse(endpoint.config);
    if (!parsed.success || originOf(parsed.data.target) !== origin) continue;
    const path = pathOf(parsed.data.target);
    const key = `${parsed.data.method} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: endpoint.name, path, method: parsed.data.method, expect: parsed.data.expectStatus });
  }
  return out;
}

export async function discoverOpenApi(resource: { id: string; kind: string; config: unknown }, base: string): Promise<{ url: string; doc: unknown } | null> {
  const auth = await resourceHttp(resource);
  for (const path of OPENAPI_PATHS) {
    if (path.endsWith('.yaml')) continue;
    const url = `${base}${path}`;
    const credentials = credentialsFor(auth, url);
    try {
      const answer = await sendHttp({ url, method: 'GET', headers: { accept: 'application/json', ...credentials.headers }, timeoutMs: DISCOVERY_TIMEOUT_MS, tls: credentials.tls });
      if (answer.status < 200 || answer.status >= 300) continue;
      const doc = JSON.parse(answer.body) as unknown;
      if (openApiVersion(doc)) return { url, doc };
    } catch {
      continue;
    }
  }
  return null;
}

function apiHttp(config: WebappConfig, derived: Derived): Omit<HttpFacts, 'endpoints' | 'openapi'> | null {
  const target = config.health.target;
  const platformUrl = text(object(derived?.platformInfo)?.url);
  const base = (config.url && originOf(config.url)) || (target && originOf(target)) || (platformUrl && originOf(platformUrl)) || null;
  if (!base) return null;
  return {
    base,
    health: target ? { path: pathOf(target), method: config.health.method, expect: config.health.expectStatus, contains: config.health.bodyContains } : null,
    auth: config.health.auth.mode !== 'none' || config.health.headers.length > 0,
    latencyMs: config.latencyMs,
    errorPct: config.errorPct,
  };
}

function endpointHttp(config: EndpointConfig): Omit<HttpFacts, 'endpoints' | 'openapi'> | null {
  const base = originOf(config.target);
  if (!base) return null;
  return {
    base,
    health: { path: pathOf(config.target), method: config.method, expect: config.expectStatus, contains: config.bodyContains },
    auth: config.auth.mode !== 'none' || config.headers.length > 0,
    latencyMs: config.slowMs,
    errorPct: null,
  };
}

export async function factsFor(projectId: string, resourceId: string, options: { discover: boolean }): Promise<TestFacts | null> {
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true, name: true, kind: true, config: true } });
  if (!resource) return null;
  const kind = memberKind(resource.kind, resource.config);
  if (!kind || resource.kind === 'cluster') return null;
  let base: Omit<HttpFacts, 'endpoints' | 'openapi'> | null = null;
  if (servesHttp(kind)) {
    const parsed = webappConfigSchema.safeParse(resource.config);
    if (parsed.success) base = apiHttp(parsed.data, await derivedOf(resource.id));
  } else if (kind === 'endpoint') {
    const parsed = endpointConfigSchema.safeParse(resource.config);
    if (parsed.success) base = endpointHttp(parsed.data);
  }
  let http: HttpFacts | null = null;
  if (base) {
    const skip = base.health ? `${base.health.method} ${base.health.path}` : '';
    const endpoints = await keyEndpoints(projectId, resource.id, base.base, skip);
    const openapi = options.discover ? await discoverOpenApi(resource, base.base) : null;
    http = { ...base, endpoints, openapi };
  }
  return { resource: { id: resource.id, name: resource.name, kind }, http };
}

export async function baseUrlOf(projectId: string, resourceId: string | null): Promise<string> {
  if (!resourceId) return '';
  const facts = await factsFor(projectId, resourceId, { discover: false });
  return facts?.http?.base ?? '';
}

const IMAGE = /^\S+[:/@]\S+$/;
/** An app without a container names its runtime there, such as `node 20`. */
const imageOf = (value: string | undefined): string | null => (value && IMAGE.test(value) ? value : null);

async function revisionFacts(resourceId: string): Promise<{ image: string | null; args: string[]; env: { name: string; secret: boolean }[]; ports: number[]; memoryMb: number | null; note: Note | null }> {
  const record = await getResource(resourceId);
  if (!record) return { image: null, args: [], env: [], ports: [], memoryMb: null, note: null };
  try {
    const target = await reachable(record);
    if (target.host.type !== 'cloud_run_service' && target.host.type !== 'cloud_run_worker_pool' && !target.kube && !isCloudRevisions(target.host)) return { image: null, args: [], env: [], ports: [], memoryMb: null, note: null };
    const view = await revisionsOf(target);
    const row = view.rows.find((item) => item.current) ?? view.rows.find((item) => item.name === view.latestReady) ?? view.rows[0];
    const config = row?.config;
    if (!config) return { image: imageOf(row?.image), args: [], env: [], ports: [], memoryMb: null, note: view.error ? { key: 'tests.sandbox.note.revisions', params: { error: view.error.slice(0, 200) } } : null };
    return {
      image: imageOf(config.image) ?? imageOf(row.image),
      args: config.args,
      env: config.env.map((entry) => ({ name: entry.name, secret: entry.source === 'secret' })),
      ports: config.ports,
      memoryMb: memoryMbOf(config.memory),
      note: null,
    };
  } catch (error) {
    return { image: null, args: [], env: [], ports: [], memoryMb: null, note: { key: 'tests.sandbox.note.revisions', params: { error: describeError(error).slice(0, 200) } } };
  }
}

export async function sandboxFacts(projectId: string, resourceId: string): Promise<{ primary: PrimaryFacts; dependencies: DependencyFacts[]; notes: Note[] } | null> {
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true, name: true, kind: true, config: true } });
  if (!resource || resource.kind === 'cluster') return null;
  const kind = memberKind(resource.kind, resource.config);
  if (!kind) return null;
  const derived = await derivedOf(resource.id);
  const notes: Note[] = [];
  let primary: PrimaryFacts;
  if (isProtocolKind(kind)) {
    primary = { name: resource.name, kind, image: null, imageSource: 'official', args: [], env: [], ports: [], memoryMb: null, healthPath: '', cloudRun: false, version: versionFrom(kind, derived), jetstream: jetstreamFrom(derived) };
  } else {
    const config = object(resource.config) ?? {};
    const platform = text(config.platform) ?? 'none';
    const cloudRun = platform === 'cloud_run_service' || platform === 'cloud_run_worker_pool';
    const revision = platform === 'none' ? { image: null, args: [], env: [], ports: [], memoryMb: null, note: null } : await revisionFacts(resource.id);
    if (revision.note) notes.push(revision.note);
    const platformImage = text(object(derived?.platformInfo)?.image);
    const marker = revision.image || platformImage ? null : await prisma.deployMarker.findFirst({ where: { resourceId: resource.id, image: { not: null } }, orderBy: { at: 'desc' }, select: { image: true } });
    const image = revision.image ?? platformImage ?? marker?.image ?? null;
    const health = servesHttp(kind) ? webappConfigSchema.safeParse(resource.config) : null;
    const endpoint = kind === 'endpoint' ? endpointConfigSchema.safeParse(resource.config) : null;
    const target = health?.success ? health.data.health.target || health.data.url : endpoint?.success ? endpoint.data.target : '';
    primary = {
      name: resource.name,
      kind: kind === 'webapp' ? 'api' : (kind as SandboxKind),
      image,
      imageSource: revision.image ? 'revision' : platformImage ? 'container' : marker?.image ? 'deploy' : null,
      args: revision.args,
      env: revision.env,
      ports: revision.ports,
      memoryMb: revision.memoryMb ?? memoryMbOf(text(object(derived?.platformInfo)?.memoryLimit)),
      healthPath: target ? pathOf(target).split('?')[0] : '',
      cloudRun,
      version: null,
      jetstream: false,
    };
  }
  const relations = await prisma.relation.findMany({ where: { projectId, fromId: resource.id }, select: { to: { select: { id: true, name: true, kind: true, config: true } } } });
  const dependencies: DependencyFacts[] = [];
  const seen = new Set<string>();
  for (const relation of relations) {
    const to = relation.to;
    if (seen.has(to.id)) continue;
    seen.add(to.id);
    const dependencyKind = memberKind(to.kind, to.config);
    if (!dependencyKind || !isProtocolKind(dependencyKind)) continue;
    let derivedTo = await derivedOf(to.id);
    if (to.kind === 'cluster' && !derivedTo) {
      const member = await prisma.resource.findFirst({ where: { clusterId: to.id }, select: { id: true } });
      derivedTo = member ? await derivedOf(member.id) : null;
    }
    dependencies.push({ name: to.name, kind: dependencyKind, version: versionFrom(dependencyKind, derivedTo), jetstream: jetstreamFrom(derivedTo) });
  }
  return { primary, dependencies, notes };
}
