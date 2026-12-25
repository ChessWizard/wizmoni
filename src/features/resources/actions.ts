'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { ApiConfig, ApiSecret, ClickHouseConfig, ClusterConfig, ClickHouseSecret, EndpointConfig, EndpointSecret, MachineConfig, NatsConfig, NatsSecret, PostgresConfig, PostgresSecret, RedisConfig, RedisSecret, ResourceKind, WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { healthEndpointConfig } from '@/core/apis/derive';
import { configSchemaFor, mergeSecret, RESOURCE_KINDS, SECRET_FIELDS } from '@/core/resources/kinds';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { collectResource } from '@/services/collectors/collect';
import { probeEndpoint } from '@/services/endpoints/probe';
import { readMachine } from '@/services/machines/monitor';
import { probeClient } from '@/services/nats/client';
import { probeMonitor } from '@/services/nats/monitor';
import { platformInfo } from '@/services/platforms/workers';
import { createResource, deleteResource, getResource, getResourceDraft, moveRelationsToCluster, rawSecretOf, setClusterEntryStreams, setClusterMembers, updateResource } from '@/services/resources/repo';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { forgetClickHouse } from '@/services/clickhouse/monitor';
import { pgQuery, postgresAccess } from '@/services/postgres/client';
import { forgetPostgres } from '@/services/postgres/monitor';
import { forgetCertificates } from '@/services/certs/check';
import { probeRedis } from '@/services/redis/monitor';
import { memorystoreInstance, memorystoreMetrics } from '@/services/gcp/memorystore';
import { apiTraffic } from '@/services/apis/traffic';
import { describeError } from '@/core/format/errors';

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
  /** For a cluster: the ids of its members. */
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
  const user = await requireAccess('resources', 'configure', projectId, resourceId ? { resource: resourceId } : null);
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
    if (resourceId) {
      forgetClickHouse(saved.id);
      forgetPostgres(saved.id);
      forgetCertificates(saved.id);
    }
    await audit(resourceId ? 'resource.updated' : 'resource.created', { name: saved.name, kind: saved.kind, ...(saved.kind === 'cluster' ? { members: data.members?.length ?? 0 } : {}) }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    void collectResource(saved.id).catch(() => undefined);
    return { id: saved.id };
  } catch (error) {
    const message = describeError(error);
    if (message.startsWith('resource.error.') || message.startsWith('cluster.error.')) return { error: message };
    return { error: /Unique constraint/i.test(message) ? 'resource.error.duplicate' : 'form.error.save' };
  }
}

export async function deleteResourceAction(resourceId: string): Promise<void> {
  const user = await requireAccess('resources', 'configure', { resource: resourceId });
  const resource = await getResourceDraft(resourceId);
  if (!resource) return;
  await deleteResource(resourceId);
  await audit('resource.deleted', { name: resource.name }, { projectId: resource.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function collectNowAction(resourceId: string): Promise<void> {
  await requireAccess('resources', 'operate', { resource: resourceId });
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
  const user = await requireAccess('resources', 'configure', { resource: clusterId });
  const cluster = await getResource(clusterId);
  if (!cluster || cluster.kind !== 'cluster') return { error: 'cluster.error.missing' };
  const result = await moveRelationsToCluster(clusterId);
  await audit('cluster.relations.moved', { name: cluster.name, ...result }, { projectId: cluster.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return result;
}

const entryInput = z.object({ stream: z.string().trim().min(1).max(255), entry: z.boolean() });

export async function setEntryStreamAction(clusterId: string, input: z.input<typeof entryInput>): Promise<{ entryStreams: string[] } | { error: string }> {
  const user = await requireAccess('resources', 'configure', { resource: clusterId });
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

function uptimeText(seconds: number): string {
  if (seconds >= 86_400) return `${Math.floor(seconds / 86_400)} d`;
  if (seconds >= 3_600) return `${Math.floor(seconds / 3_600)} h`;
  return `${Math.floor(seconds / 60)} min`;
}

/** Try the connection the form describes, with its new secrets laid over the stored ones, before it is saved. */
export async function testResourceAction(projectId: string, input: ResourceFormInput, resourceId: string | null): Promise<TestResult> {
  await requireAccess('resources', 'configure', projectId, resourceId ? { resource: resourceId } : null);
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, lines: [{ ok: false, key: 'test.invalidConfig' }] };
  const kind = parsed.data.kind;
  const config = configSchemaFor(kind).safeParse(parsed.data.config);
  if (!config.success) return { ok: false, lines: [{ ok: false, key: 'test.invalidConfig' }] };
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
      if (redis.platform === 'gcp_memorystore') {
        try {
          const { managed, serverCa } = await memorystoreInstance(parsed.data.credentialId ?? null, redis.memorystore, `test:${resourceId ?? 'new'}`);
          lines.push({ ok: managed.state === 'READY', key: 'test.memorystoreOk', params: { tier: managed.tier ?? '—', state: managed.state ?? '—', version: managed.version ?? '—', size: String(managed.memorySizeGb ?? '—') } });
          if (!address && managed.host) address = `${managed.transitEncryption ? 'rediss' : 'redis'}://${managed.host}:${managed.port ?? 6379}`;
          if (serverCa && !tls.ca) tls = { ...tls, ca: serverCa };
          const metrics = await memorystoreMetrics(parsed.data.credentialId ?? null, redis.memorystore, `test:${resourceId ?? 'new'}`, true);
          lines.push(
            metrics.memoryUsed !== null || metrics.clients !== null
              ? { ok: true, key: 'test.memorystoreMetrics', params: { clients: String(metrics.clients ?? '—'), memory: metrics.memoryUsed === null ? '—' : `${Math.round(metrics.memoryUsed / 1048576)} MB` } }
              : { ok: false, key: 'test.memorystoreNoMetrics' },
          );
        } catch (error) {
          lines.push({ ok: false, key: 'test.memorystoreFail', params: { error: describeError(error) } });
        }
      }
      if (address) {
        const probe = await probeRedis({ ...redis, address, tls }, secret as RedisSecret);
        lines.push(
          probe.ok
            ? { ok: true, key: 'test.redisOk', params: { version: probe.version ?? '?', role: probe.role ?? '?', latency: String(probe.latencyMs ?? '—') } }
            : { ok: redis.platform === 'gcp_memorystore', key: 'test.redisFail', params: { error: probe.error ?? '' } },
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
        const { reading, latencyMs } = await readMachine(config.data as MachineConfig);
        lines.push({ ok: true, key: 'test.machineOk', params: { name: reading.name || '—', containers: String(reading.containers.length), latency: String(latencyMs) } });
      } catch (error) {
        lines.push({ ok: false, key: 'test.machineFail', params: { error: describeError(error) } });
      }
    } else if (kind === 'cluster') {
      const count = parsed.data.members?.length ?? 0;
      lines.push(count ? { ok: true, key: 'test.clusterMembers', params: { count: String(count) } } : { ok: false, key: 'test.clusterNoMembers' });
    } else if (kind === 'worker') {
      const worker = config.data as WorkerConfig;
      if (worker.platform === 'none') lines.push({ ok: true, key: 'test.noPlatform' });
      else {
        const info = await platformInfo(worker, parsed.data.credentialId ?? null, secret as WorkerSecret);
        lines.push(
          info.reachable
            ? { ok: true, key: 'test.platformOk', params: { instances: String(info.instances ?? '—'), revision: info.revision ?? '—' } }
            : { ok: false, key: 'test.platformFail', params: { error: info.error ?? '' } },
        );
      }
    } else if (kind === 'api') {
      const api = config.data as ApiConfig;
      const apiSecret = secret as ApiSecret;
      if (api.platform === 'none') lines.push({ ok: true, key: 'test.noPlatform' });
      else {
        const info = await platformInfo(api, parsed.data.credentialId ?? null, apiSecret);
        lines.push(
          info.reachable
            ? { ok: true, key: 'test.platformOk', params: { instances: String(info.instances ?? '—'), revision: info.revision ?? '—' } }
            : { ok: false, key: 'test.platformFail', params: { error: info.error ?? '' } },
        );
        if (api.platform === 'cloud_run_service' && info.reachable) {
          const traffic = await apiTraffic(`test:${resourceId ?? 'new'}`, api, parsed.data.credentialId ?? null);
          lines.push(
            traffic.traffic
              ? { ok: true, key: 'test.trafficOk', params: { rate: traffic.traffic.requestRate.toFixed(2), p95: traffic.traffic.latency.p95 === null ? '—' : String(Math.round(traffic.traffic.latency.p95)) } }
              : { ok: false, key: 'test.trafficFail', params: { error: traffic.error ?? '' } },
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
  } catch (error) {
    lines.push({ ok: false, key: 'test.platformFail', params: { error: describeError(error) } });
  }
  return { ok: lines.every((line) => line.ok), lines };
}
