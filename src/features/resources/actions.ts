'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { ApiConfig, ApiSecret, ClickHouseConfig, ClusterConfig, ClickHouseSecret, EndpointConfig, EndpointSecret, MachineConfig, NatsConfig, NatsSecret, PostgresConfig, PostgresSecret, ProxyConfig, ProxySecret, RedisConfig, RedisSecret, ResourceKind, ServerHostConfig, WebappConfig, WorkerConfig, WorkerSecret, ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import { healthEndpointConfig } from '@/core/apis/derive';
import { dockerGap } from '@/core/docker/errors';
import type { PlatformInfo } from '@/core/workers/derive';
import { nothingRuns, readinessReason } from '@/core/workers/instances';
import { configSchemaFor, isGroup, mergeSecret, RESOURCE_KINDS, SECRET_FIELDS, servesHttp } from '@/core/resources/kinds';
import { webPages } from '@/core/webapps/derive';
import { readPage } from '@/core/web/html';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { collectResource } from '@/services/collectors/collect';
import { probeEndpoint } from '@/services/endpoints/probe';
import { readMachine } from '@/services/machines/monitor';
import { probeClient } from '@/services/nats/client';
import { probeMonitor } from '@/services/nats/monitor';
import { platformInfo } from '@/services/platforms/workers';
import { createResource, deleteResource, getResource, getResourceDraft, moveRelationsToCluster, rawSecretOf, setClusterEntryStreams, setClusterMembers, setStackMembers, updateResource } from '@/services/resources/repo';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { forgetClickHouse } from '@/services/clickhouse/monitor';
import { pgQuery, postgresAccess } from '@/services/postgres/client';
import { forgetPostgres } from '@/services/postgres/monitor';
import { forgetCertificates } from '@/services/certs/check';
import { probeRedis } from '@/services/redis/monitor';
import { managedRedisInstance, managedRedisMetrics } from '@/services/redis/managed';
import { correctKind, keepKinds } from '@/services/resources/recognition';
import { CORRECTABLE_KINDS } from '@/core/resources/recognize';
import { apiTraffic } from '@/services/apis/traffic';
import { hostPlatform } from '@/services/hosts/platform';
import { siteCheck } from '@/services/proxies/monitor';
import { readProxyStatus } from '@/services/proxies/status';
import { leavePlaces } from '@/services/security/block-places';
import { fetchPage, plainHeaders, webHttp } from '@/services/webapps/read';
import { readZitadel } from '@/services/zitadel/monitor';
import { describeError } from '@/core/format/errors';
import { completePlace } from '@/services/credentials/places';

const inputSchema = z.object({
  kind: z.enum(RESOURCE_KINDS),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  config: z.unknown(),
  secrets: z.record(z.string(), z.string()).optional(),
  clearSecrets: z.array(z.string()).optional(),
  credentialId: z.string().nullable().optional(),
  intervalSec: z.number().int().min(2).max(3600),
  enabled: z.boolean(),
  /** For a cluster or a product group: the ids of its members. */
  members: z.array(z.string()).max(64).optional(),
});
export type ResourceFormInput = z.input<typeof inputSchema>;

function allowedSecrets(kind: ResourceKind, values: Record<string, string> | undefined): Record<string, string> {
  const allowed = new Set(SECRET_FIELDS[kind]);
  return Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) => allowed.has(key) && value));
}

export async function saveResourceAction(
  projectId: string,
  resourceId: string | null,
  input: ResourceFormInput,
): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('resources.manage', projectId, resourceId ? { resource: resourceId } : null);
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const data = parsed.data;
  const config = configSchemaFor(data.kind).safeParse(data.config);
  if (!config.success) return { error: 'form.error.config' };
  try {
    const payload = {
      kind: data.kind,
      name: data.name,
      description: data.description,
      config: config.data,
      secret: allowedSecrets(data.kind, data.secrets),
      clearSecrets: data.clearSecrets ?? [],
      credentialId: data.credentialId ?? null,
      intervalSec: data.intervalSec,
      enabled: data.enabled,
    };
    const saved = resourceId ? await updateResource(resourceId, payload) : await createResource(projectId, payload);
    if (saved.kind === 'cluster' && data.members) await setClusterMembers(saved.id, data.members);
    if (saved.kind === 'stack' && data.members) await setStackMembers(saved.id, data.members);
    if (resourceId) {
      forgetClickHouse(saved.id);
      forgetPostgres(saved.id);
      forgetCertificates(saved.id);
    }
    await audit(resourceId ? 'resource.updated' : 'resource.created', { name: saved.name, kind: saved.kind, ...(isGroup(saved.kind) ? { members: data.members?.length ?? 0 } : {}) }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    void collectResource(saved.id).catch(() => undefined);
    return { id: saved.id };
  } catch (error) {
    const message = describeError(error);
    if (/^(resource|cluster|stack|remote)\.error\./.test(message)) return { error: message };
    return { error: /Unique constraint/i.test(message) ? 'resource.error.duplicate' : 'form.error.save' };
  }
}

const correctionsInput = z.array(z.object({ id: z.string().min(1).max(60), kind: z.enum(CORRECTABLE_KINDS), address: z.string().trim().max(500).optional() })).min(1).max(200);

export async function correctKindsAction(projectId: string, input: z.input<typeof correctionsInput>): Promise<{ changed: number; failed: { name: string; error: string }[] } | { error: string }> {
  const user = await requireFeature('resources.manage', projectId);
  const parsed = correctionsInput.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const failed: { name: string; error: string }[] = [];
  let changed = 0;
  for (const change of parsed.data) {
    const resource = await getResource(change.id);
    if (!resource || resource.projectId !== projectId) continue;
    await requireFeature('resources.manage', projectId, { resource: change.id });
    try {
      const done = await correctKind(projectId, change);
      changed += 1;
      await audit('resource.kind.changed', { name: done.name, from: done.from, to: done.to }, { projectId, userId: user.id });
      void collectResource(done.id).catch(() => undefined);
    } catch (error) {
      const message = describeError(error);
      failed.push({ name: resource.name, error: /^(resource|remote|form)\.error\./.test(message) ? message : 'form.error.save' });
    }
  }
  revalidatePath('/p', 'layout');
  return { changed, failed };
}

export async function keepKindsAction(projectId: string, ids: string[]): Promise<{ failed: { name: string; error: string }[] } | { error: string }> {
  const user = await requireFeature('resources.manage', projectId);
  const parsed = z.array(z.string().min(1).max(60)).min(1).max(200).safeParse(ids);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const count = await keepKinds(projectId, parsed.data);
  await audit('resource.kind.kept', { count }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { failed: [] };
}

export async function deleteResourceAction(resourceId: string): Promise<void> {
  const user = await requireFeature('resources.manage.delete', { resource: resourceId });
  const resource = await getResourceDraft(resourceId);
  if (!resource) return;
  const { left } = await leavePlaces({ resourceId }, user.name || user.email);
  await deleteResource(resourceId);
  await audit('resource.deleted', { name: resource.name, ...(left ? { blockListsLeft: left } : {}) }, { projectId: resource.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function collectNowAction(resourceId: string): Promise<void> {
  await requireFeature('resources.collect', { resource: resourceId });
  await collectResource(resourceId);
  revalidatePath('/p', 'layout');
}

export interface TestResult {
  ok: boolean;
  lines: { ok: boolean; key: string; params?: Record<string, string> }[];
}

async function storedSecret(resourceId: string | null, kind: ResourceKind): Promise<Record<string, string>> {
  if (!resourceId) return {};
  const allowed = new Set(SECRET_FIELDS[kind]);
  const stored = await rawSecretOf(resourceId);
  return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => allowed.has(entry[0]) && typeof entry[1] === 'string'));
}

/**
 * Point the services' relations from a cluster's members to the cluster. Relations keep their
 * ids, so their history stays; open stream and consumer findings move with them.
 */
export async function moveRelationsToClusterAction(clusterId: string): Promise<{ moved: number; kept: number; findings: number } | { error: string }> {
  const user = await requireFeature('resources.relations', { resource: clusterId });
  const cluster = await getResource(clusterId);
  if (!cluster || cluster.kind !== 'cluster') return { error: 'cluster.error.missing' };
  const result = await moveRelationsToCluster(clusterId);
  await audit('cluster.relations.moved', { name: cluster.name, ...result }, { projectId: cluster.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return result;
}

const entryInput = z.object({ stream: z.string().trim().min(1).max(255), entry: z.boolean() });

export async function setEntryStreamAction(clusterId: string, input: z.input<typeof entryInput>): Promise<{ entryStreams: string[] } | { error: string }> {
  const user = await requireFeature('resources.manage', { resource: clusterId });
  const parsed = entryInput.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const cluster = await getResource(clusterId);
  if (!cluster || cluster.kind !== 'cluster' || (cluster.config as ClusterConfig).memberKind !== 'nats') return { error: 'cluster.error.missing' };
  const current = (cluster.config as ClusterConfig).entryStreams;
  const { stream, entry } = parsed.data;
  if (entry && !current.includes(stream) && current.length >= 50) return { error: 'cluster.entry.error.tooMany' };
  const next = entry ? [...new Set([...current, stream])] : current.filter((name) => name !== stream);
  const saved = await setClusterEntryStreams(clusterId, next);
  await audit('cluster.entryStreams.changed', { name: cluster.name, stream, entry, entryStreams: saved }, { projectId: cluster.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { entryStreams: saved };
}

type TestLine = TestResult['lines'][number];
const MEASURED_TRAFFIC: ReadonlySet<ApiConfig['platform']> = new Set(['cloud_run_service', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service']);

async function testWebapp(config: WebappConfig, secret: ApiSecret): Promise<TestLine[]> {
  const pages = webPages(config);
  if (!pages.length) return config.health.target ? [] : [{ ok: false, key: 'test.webNoPage' }];
  const optionsFor = webHttp(config, secret);
  const fetched = await Promise.all(pages.slice(0, 5).map((page) => fetchPage(page, optionsFor)));
  return fetched.map(({ reading, answer, body }, index): TestLine => {
    if (!reading.ok) return { ok: false, key: 'test.webFail', params: { page: reading.path, error: reading.error ?? '' } };
    const facts = index === 0 && answer && reading.html ? readPage(body, reading.finalUrl, plainHeaders(answer.headers)) : null;
    return { ok: true, key: facts?.framework ? 'test.webFramework' : 'test.webOk', params: { page: reading.path, status: String(reading.statusCode ?? '—'), latency: String(reading.latencyMs ?? '—'), framework: facts?.framework ? `msg:web.framework.${facts.framework}` : '' } };
  });
}

function platformLine(info: PlatformInfo, okKey: 'test.platformOk' | 'test.hostOk' = 'test.platformOk'): TestLine[] {
  if (!info.reachable) {
    const gap = dockerGap(info.error);
    return [{ ok: false, key: 'test.platformFail', params: { error: info.error ?? '' } }, ...(gap ? [{ ok: false, key: `platform.gap.${gap}` }] : [])];
  }
  if (info.note?.code === 'missing') return [info.note.detail ? { ok: false, key: 'test.platformSimilar', params: { names: info.note.detail } } : { ok: false, key: 'test.platformMissing' }];
  if (nothingRuns(info)) {
    const { revision: reason, detail } = readinessReason(info);
    return [{ ok: false, key: 'test.platformDown', params: { reason, detail } }];
  }
  if (info.job) return [{ ok: true, key: 'test.jobOk', params: { running: String(info.instances ?? 0), latest: info.job.latest ?? '—' } }];
  return [{ ok: true, key: okKey, params: { instances: String(info.instances ?? '—'), revision: info.revision ?? '—' } }];
}

async function testProxy(config: ProxyConfig, secret: ProxySecret, credentialId: string | null): Promise<TestLine[]> {
  const [status, info, sites] = await Promise.all([
    config.statusUrl ? readProxyStatus(config, secret) : null,
    hostPlatform('proxy', config, credentialId, secret),
    Promise.all(config.sites.slice(0, 10).map(async (site) => ({ site, probe: await probeEndpoint(siteCheck(config, site), {}) }))),
  ]);
  const lines: TestLine[] = [];
  if (status) {
    lines.push(
      status.reading
        ? { ok: true, key: 'test.proxyStatusOk', params: { engine: `msg:proxy.engine.${status.reading.engine}`, version: status.reading.version ?? '—', latency: String(status.latencyMs ?? '—') } }
        : { ok: false, key: 'test.proxyStatusFail', params: { error: status.error ?? '' } },
    );
  }
  if (info) lines.push(...platformLine(info, 'test.hostOk'));
  for (const { site, probe } of sites) {
    lines.push(probe.ok ? { ok: true, key: 'test.siteOk', params: { site: site.url, status: String(probe.statusCode ?? '—'), latency: String(probe.latencyMs ?? '—') } } : { ok: false, key: 'test.siteFail', params: { site: site.url, error: probe.error ?? '' } });
  }
  return lines.length ? lines : [{ ok: false, key: 'test.proxyNothing' }];
}

async function testZitadel(config: ZitadelConfig, secret: ZitadelSecret, resourceId: string | null, credentialId: string | null): Promise<TestLine[]> {
  const snapshot = await readZitadel({ id: `test:${resourceId ?? 'new'}`, config, credentialId }, secret);
  const lines: TestLine[] = [
    snapshot.discovery.ok
      ? { ok: true, key: 'test.zitadelOk', params: { issuer: snapshot.issuer ?? config.url, latency: String(snapshot.discovery.latencyMs ?? '—') } }
      : { ok: false, key: 'test.zitadelFail', params: { error: snapshot.discovery.error ?? '' } },
  ];
  if (snapshot.ready && !snapshot.ready.ok) lines.push({ ok: false, key: 'test.zitadelNotReady', params: { error: snapshot.ready.error ?? '' } });
  if (config.hosting === 'self_hosted' && config.metrics) lines.push(snapshot.metrics ? { ok: true, key: 'test.zitadelMetrics' } : { ok: false, key: 'test.zitadelNoMetrics', params: { error: snapshot.metricsError ?? '' } });
  if (!secret.token) lines.push({ ok: false, key: 'test.zitadelNoToken' });
  else if (!snapshot.api) lines.push({ ok: false, key: 'test.zitadelTokenFail', params: { error: snapshot.apiError ?? '' } });
  else {
    lines.push({ ok: true, key: 'test.zitadelToken', params: { name: snapshot.api.name ?? snapshot.api.instanceId ?? '—', version: snapshot.api.version ?? '—' } });
    if (snapshot.api.errors.length) lines.push({ ok: false, key: 'test.zitadelParts', params: { parts: snapshot.api.errors.map((item) => item.part).join(', ') } });
  }
  if (snapshot.platform) lines.push(...platformLine(snapshot.platform, 'test.hostOk'));
  return lines;
}

function uptimeText(seconds: number): string {
  if (seconds >= 86_400) return `${Math.floor(seconds / 86_400)} d`;
  if (seconds >= 3_600) return `${Math.floor(seconds / 3_600)} h`;
  return `${Math.floor(seconds / 60)} min`;
}

/** Try the connection the form describes, with its new secrets laid over the stored ones, before it is saved. */
export async function testResourceAction(projectId: string, input: ResourceFormInput, resourceId: string | null): Promise<TestResult> {
  await requireFeature('resources.manage', projectId, resourceId ? { resource: resourceId } : null);
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, lines: [{ ok: false, key: 'test.invalidConfig' }] };
  const kind = parsed.data.kind;
  const given = configSchemaFor(kind).safeParse(parsed.data.config);
  if (!given.success) return { ok: false, lines: [{ ok: false, key: 'test.invalidConfig' }] };
  const placed = await completePlace(kind, given.data, parsed.data.credentialId, projectId).catch((error: unknown) => ({ problem: describeError(error) }));
  if (placed && typeof placed === 'object' && 'problem' in placed) return { ok: false, lines: [{ ok: false, key: String(placed.problem) }] };
  const config = { data: configSchemaFor(kind).parse(placed) };
  const secret = mergeSecret(await storedSecret(resourceId, kind), allowedSecrets(kind, parsed.data.secrets), parsed.data.clearSecrets ?? []);
  const lines: TestResult['lines'] = [];
  try {
    if (kind === 'nats') {
      const nats = config.data as NatsConfig;
      const monitor = await probeMonitor(nats, secret as NatsSecret);
      lines.push(
        monitor.ok
          ? { ok: true, key: 'test.monitorOk', params: { version: monitor.version ?? '?', js: monitor.jetstream ? '✓' : '✗' } }
          : { ok: false, key: 'test.monitorFail', params: { error: monitor.error ?? '' } },
      );
      if (nats.serverUrl) {
        const client = await probeClient(nats, secret as NatsSecret);
        lines.push(client.ok ? { ok: true, key: 'test.clientOk' } : { ok: false, key: 'test.clientFail', params: { error: client.error ?? '' } });
      }
    } else if (kind === 'redis') {
      const redis = config.data as RedisConfig;
      let address = redis.address;
      let tls = redis.tls;
      const service = `msg:redis.platform.${redis.platform}`;
      if (redis.platform !== 'self_managed') {
        try {
          const { managed, serverCa } = await managedRedisInstance(redis, parsed.data.credentialId ?? null, `test:${resourceId ?? 'new'}`);
          lines.push({ ok: managed.state === 'READY', key: 'test.managedRedisOk', params: { service, tier: managed.tier ?? '—', state: managed.state ?? '—', version: managed.version ?? '—', size: String(managed.memorySizeGb ?? '—') } });
          if (!address && managed.host) address = `${managed.transitEncryption ? 'rediss' : 'redis'}://${managed.host}:${managed.port ?? 6379}`;
          if (serverCa && !tls.ca) tls = { ...tls, ca: serverCa };
          const metrics = await managedRedisMetrics(redis, parsed.data.credentialId ?? null, `test:${resourceId ?? 'new'}`, true);
          lines.push(
            metrics.memoryUsed !== null || metrics.clients !== null
              ? { ok: true, key: 'test.managedRedisMetrics', params: { service, clients: String(metrics.clients ?? '—'), memory: metrics.memoryUsed === null ? '—' : `${Math.round(metrics.memoryUsed / 1048576)} MB` } }
              : { ok: false, key: 'test.managedRedisNoMetrics', params: { service } },
          );
        } catch (error) {
          lines.push({ ok: false, key: 'test.managedRedisFail', params: { service, error: describeError(error) } });
        }
      }
      if (address) {
        const probe = await probeRedis({ ...redis, address, tls }, secret as RedisSecret);
        lines.push(
          probe.ok
            ? { ok: true, key: 'test.redisOk', params: { version: probe.version ?? '?', role: probe.role ?? '?', latency: String(probe.latencyMs ?? '—') } }
            : { ok: redis.platform !== 'self_managed', key: 'test.redisFail', params: { error: probe.error ?? '' } },
        );
      }
    } else if (kind === 'clickhouse') {
      const access = clickhouseAccess(config.data as ClickHouseConfig, secret as ClickHouseSecret);
      const started = Date.now();
      try {
        const result = await chQuery<{ version: string; uptime: number }>(access, 'SELECT version() AS version, uptime() AS uptime');
        const row = result.rows[0];
        lines.push({ ok: true, key: 'test.clickhouseOk', params: { version: row.version, latency: String(Date.now() - started), uptime: uptimeText(Number(row.uptime)) } });
        try {
          await chQuery(access, 'SELECT (SELECT count() FROM system.metrics) + (SELECT count() FROM system.events) + (SELECT count() FROM system.disks) + (SELECT count() FROM system.errors) AS readable');
          lines.push({ ok: true, key: 'test.clickhouseSystem' });
        } catch (error) {
          lines.push({ ok: false, key: 'test.clickhouseSystemFail', params: { error: describeError(error) } });
        }
      } catch (error) {
        lines.push({ ok: false, key: 'test.clickhouseFail', params: { error: describeError(error) } });
      }
    } else if (kind === 'postgres') {
      const access = postgresAccess(config.data as PostgresConfig, secret as PostgresSecret);
      const started = Date.now();
      try {
        const result = await pgQuery<{ version: string; uptime: number; recovery: boolean; ssl: boolean | null }>(
          access,
          `SELECT current_setting('server_version') AS version, extract(epoch FROM now() - pg_postmaster_start_time())::float8 AS uptime, pg_is_in_recovery() AS recovery,
                  (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS ssl`,
        );
        const row = result.rows[0];
        lines.push({ ok: true, key: 'test.postgresOk', params: { version: String(row.version).split(' ')[0], latency: String(Date.now() - started), uptime: uptimeText(Number(row.uptime)), role: row.recovery ? 'standby' : 'primary', ssl: row.ssl ? 'TLS' : '—' } });
        const grants = await pgQuery<{ monitor: boolean; superuser: boolean }>(access, `SELECT pg_has_role(current_user, 'pg_monitor', 'MEMBER') OR pg_has_role(current_user, 'pg_read_all_stats', 'MEMBER') AS monitor, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser`);
        const grant = grants.rows[0];
        lines.push(grant.monitor || grant.superuser ? { ok: true, key: 'test.postgresMonitor' } : { ok: false, key: 'test.postgresNoMonitor' });
      } catch (error) {
        lines.push({ ok: false, key: 'test.postgresFail', params: { error: describeError(error) } });
      }
    } else if (kind === 'machine') {
      try {
        const { reading, latencyMs } = await readMachine(config.data as MachineConfig, parsed.data.credentialId ?? null);
        lines.push({ ok: true, key: 'test.machineOk', params: { name: reading.name || '—', containers: String(reading.containers.length), latency: String(latencyMs) } });
      } catch (error) {
        lines.push({ ok: false, key: 'test.machineFail', params: { error: describeError(error) } });
      }
    } else if (kind === 'cluster') {
      const count = parsed.data.members?.length ?? 0;
      lines.push(count ? { ok: true, key: 'test.clusterMembers', params: { count: String(count) } } : { ok: false, key: 'test.clusterNoMembers' });
    } else if (kind === 'stack') {
      const count = parsed.data.members?.length ?? 0;
      lines.push(count ? { ok: true, key: 'test.stackMembers', params: { count: String(count) } } : { ok: false, key: 'test.stackNoMembers' });
    } else if (kind === 'proxy') {
      lines.push(...(await testProxy(config.data as ProxyConfig, secret as ProxySecret, parsed.data.credentialId ?? null)));
    } else if (kind === 'zitadel') {
      lines.push(...(await testZitadel(config.data as ZitadelConfig, secret as ZitadelSecret, resourceId, parsed.data.credentialId ?? null)));
    } else if (kind === 'worker') {
      const worker = config.data as WorkerConfig;
      if (worker.platform === 'none') lines.push({ ok: true, key: 'test.noPlatform' });
      else {
        const info = await platformInfo(worker, parsed.data.credentialId ?? null, secret as WorkerSecret);
        lines.push(...platformLine(info));
      }
    } else if (servesHttp(kind)) {
      const api = config.data as ApiConfig;
      const apiSecret = secret as ApiSecret;
      if (api.platform === 'none') lines.push({ ok: true, key: 'test.noPlatform' });
      else {
        const info = await platformInfo(api, parsed.data.credentialId ?? null, apiSecret);
        lines.push(...platformLine(info));
        if (MEASURED_TRAFFIC.has(api.platform) && info.reachable) {
          const traffic = await apiTraffic(`test:${resourceId ?? 'new'}`, api, parsed.data.credentialId ?? null);
          lines.push(
            traffic.traffic
              ? { ok: true, key: 'test.trafficOk', params: { rate: traffic.traffic.requestRate.toFixed(2), p95: traffic.traffic.latency.p95 === null ? '—' : String(Math.round(traffic.traffic.latency.p95)) } }
              : traffic.error
                ? { ok: false, key: 'test.trafficFail', params: { error: traffic.error } }
                : { ok: true, key: 'test.trafficNone' },
          );
        }
      }
      if (api.health.target) {
        const probe = await probeEndpoint(healthEndpointConfig(api.health), { password: apiSecret.healthPassword, token: apiSecret.healthToken, header: apiSecret.healthHeader, key: apiSecret.healthKey });
        lines.push(
          probe.ok
            ? { ok: true, key: 'test.healthOk', params: { latency: String(probe.latencyMs ?? '—'), status: String(probe.statusCode ?? '—') } }
            : { ok: false, key: 'test.healthFail', params: { error: probe.error ?? '' } },
        );
      }
      if (kind === 'webapp') lines.push(...(await testWebapp(config.data as WebappConfig, apiSecret)));
    } else {
      const endpoint = config.data as EndpointConfig;
      const probe = await probeEndpoint(endpoint, secret as EndpointSecret);
      lines.push(
        probe.ok
          ? { ok: true, key: 'test.endpointOk', params: { latency: String(probe.latencyMs ?? '—'), status: String(probe.statusCode ?? 'tcp') } }
          : { ok: false, key: 'test.endpointFail', params: { error: probe.error ?? '' } },
      );
      if (probe.certificate) {
        const days = Math.floor((probe.certificate.validTo - Date.now()) / 86_400_000);
        lines.push({ ok: days > 14, key: 'test.certificate', params: { days: String(days), issuer: probe.certificate.issuer } });
      }
    }
    if (kind === 'nats' || kind === 'redis' || kind === 'clickhouse' || kind === 'postgres') {
      const where = await hostPlatform(kind, config.data as ServerHostConfig, parsed.data.credentialId ?? null, secret);
      if (where) lines.push(...platformLine(where, 'test.hostOk'));
    }
  } catch (error) {
    lines.push({ ok: false, key: 'test.platformFail', params: { error: describeError(error) } });
  }
  return { ok: lines.every((line) => line.ok), lines };
}
