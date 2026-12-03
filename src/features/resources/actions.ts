'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ApiConfig, ApiSecret, EndpointConfig, EndpointSecret, NatsConfig, NatsSecret, RedisConfig, RedisSecret, ResourceKind, WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { healthEndpointConfig } from '@/core/apis/derive';
import { configSchemaFor, mergeSecret, RESOURCE_KINDS, SECRET_FIELDS } from '@/core/resources/kinds';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { collectResource } from '@/services/collectors/collect';
import { probeEndpoint } from '@/services/endpoints/probe';
import { probeClient } from '@/services/nats/client';
import { probeMonitor } from '@/services/nats/monitor';
import { platformInfo } from '@/services/platforms/workers';
import { apiSecretOf, createResource, deleteResource, endpointSecretOf, getResource, natsSecretOf, redisSecretOf, updateResource, workerSecretOf } from '@/services/resources/repo';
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
  const user = await requirePermission('configure');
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
    await audit(resourceId ? 'resource.updated' : 'resource.created', { name: saved.name, kind: saved.kind }, { projectId, userId: user.id });
    revalidatePath('/p', 'layout');
    void collectResource(saved.id).catch(() => undefined);
    return { id: saved.id };
  } catch (error) {
    const message = describeError(error);
    if (message.startsWith('resource.error.')) return { error: message };
    return { error: /Unique constraint/i.test(message) ? 'resource.error.duplicate' : 'form.error.save' };
  }
}

export async function deleteResourceAction(resourceId: string): Promise<void> {
  const user = await requirePermission('configure');
  const resource = await getResource(resourceId);
  if (!resource) return;
  await deleteResource(resourceId);
  await audit('resource.deleted', { name: resource.name }, { projectId: resource.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function collectNowAction(resourceId: string): Promise<void> {
  await requirePermission('operate');
  await collectResource(resourceId);
  revalidatePath('/p', 'layout');
}

export interface TestResult {
  ok: boolean;
  lines: { ok: boolean; key: string; params?: Record<string, string> }[];
}

async function storedSecret(resourceId: string | null, kind: ResourceKind): Promise<Record<string, string>> {
  if (!resourceId) return {};
  const stored =
    kind === 'nats'
      ? await natsSecretOf(resourceId)
      : kind === 'redis'
        ? await redisSecretOf(resourceId)
        : kind === 'worker'
          ? await workerSecretOf(resourceId)
          : kind === 'api'
            ? await apiSecretOf(resourceId)
            : await endpointSecretOf(resourceId);
  return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/** Try the connection the form describes, with its new secrets laid over the stored ones, before it is saved. */
export async function testResourceAction(input: ResourceFormInput, resourceId: string | null): Promise<TestResult> {
  await requirePermission('configure');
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
