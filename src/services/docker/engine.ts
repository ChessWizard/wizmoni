import { dirname } from 'node:path';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import type { WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { isTunnelledUrl } from '@/services/net/dial';
import { httpCall, httpJson } from '@/services/net/http';
import { run } from '@/services/shell/exec';
import { withSecretFiles } from '@/services/shell/secret-files';

/**
 * The Docker Engine API, over the local unix socket or a remote engine's TCP port with
 * TLS (`tcp://host:2376`), for workers that run as containers on premises.
 */
export type DockerTarget = WorkerConfig['docker'];

function engineUrl(target: DockerTarget, path: string): { url: string; socketPath?: string } {
  if (!target.host) return { url: `http://localhost${path}`, socketPath: target.socketPath };
  const secure = Boolean(target.tls.ca || target.tls.cert || target.tls.insecure);
  const address = target.host.replace(/^tcp:\/\//i, secure ? 'https://' : 'http://').replace(/\/$/, '');
  return { url: `${address}${path}` };
}

function call<T>(target: DockerTarget, secret: WorkerSecret, path: string, timeoutMs = 8_000): Promise<T> {
  const { url, socketPath } = engineUrl(target, path);
  return httpJson<T>(url, {
    socketPath,
    timeoutMs,
    tls: { ca: target.tls.ca, cert: target.tls.cert, key: secret.dockerKey, serverName: target.tls.serverName, insecure: target.tls.insecure },
  });
}

interface ContainerSummary {
  Id: string;
  Names: string[];
  State: string;
  Image?: string;
  ImageID?: string;
}

interface ContainerStats {
  cpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number; online_cpus?: number };
  precpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number };
  memory_stats?: { usage?: number; limit?: number };
}

interface ContainerInspect {
  RestartCount?: number;
  State?: { Running?: boolean; Health?: { Status?: string } };
}

function filtersFor(target: DockerTarget): string {
  if (target.composeService) {
    const labels = [`com.docker.compose.service=${target.composeService}`];
    if (target.composeProject) labels.push(`com.docker.compose.project=${target.composeProject}`);
    return JSON.stringify({ label: labels });
  }
  return JSON.stringify({ name: [`^/${target.container}$`] });
}

export async function dockerWorkerInfo(target: DockerTarget, secret: WorkerSecret = {}): Promise<PlatformInfo> {
  if (!target.container && !target.composeService) {
    return { ...EMPTY_PLATFORM, error: 'No container or compose service is configured.' };
  }
  const containers = await call<ContainerSummary[]>(target, secret, `/containers/json?all=true&filters=${encodeURIComponent(filtersFor(target))}`);
  const running = containers.filter((container) => container.State === 'running');
  let cpuTotal = 0;
  let memoryRatio = 0;
  let measured = 0;
  let restarts = 0;
  let healthy = true;
  for (const container of running) {
    const [stats, inspect] = await Promise.all([
      call<ContainerStats>(target, secret, `/containers/${container.Id}/stats?stream=false`, 15_000).catch(() => null),
      call<ContainerInspect>(target, secret, `/containers/${container.Id}/json`).catch(() => null),
    ]);
    restarts += inspect?.RestartCount ?? 0;
    if (inspect?.State?.Health?.Status && inspect.State.Health.Status !== 'healthy') healthy = false;
    const cpuDelta = (stats?.cpu_stats?.cpu_usage?.total_usage ?? 0) - (stats?.precpu_stats?.cpu_usage?.total_usage ?? 0);
    const systemDelta = (stats?.cpu_stats?.system_cpu_usage ?? 0) - (stats?.precpu_stats?.system_cpu_usage ?? 0);
    if (stats && systemDelta > 0) {
      cpuTotal += (cpuDelta / systemDelta) * (stats.cpu_stats?.online_cpus ?? 1);
      const usage = stats.memory_stats?.usage ?? 0;
      const limit = stats.memory_stats?.limit ?? 0;
      if (limit > 0) memoryRatio += usage / limit;
      measured += 1;
    }
  }
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: running.length,
    cpuUtilization: measured ? cpuTotal / measured : null,
    memoryUtilization: measured ? memoryRatio / measured : null,
    ready: running.length > 0 ? healthy : false,
    restarts,
    image: running[0] ? (running[0].ImageID ? `${running[0].Image ?? ''}@${running[0].ImageID}` : (running[0].Image ?? null)) : null,
  };
}

/** `docker compose up --scale`, against the local engine or the remote one through DOCKER_HOST and its TLS files. */
export async function scaleCompose(target: DockerTarget, secret: WorkerSecret, instances: number): Promise<string> {
  if (!target.composeService) throw new Error('Scaling needs a compose service name.');
  if (isTunnelledUrl(target.host)) throw new Error('The number of containers on a customer’s server is changed on that server, not from here.');
  const args = ['compose'];
  if (target.composeProject) args.push('-p', target.composeProject);
  if (target.composeFile) args.push('-f', target.composeFile);
  args.push('up', '-d', '--no-recreate', '--scale', `${target.composeService}=${instances}`, target.composeService);
  const files = { 'ca.pem': target.tls.ca || undefined, 'cert.pem': target.tls.cert || undefined, 'key.pem': secret.dockerKey };
  const result = await withSecretFiles(files, (paths) => {
    const env: Record<string, string> = {};
    if (target.host) env.DOCKER_HOST = target.host;
    const any = paths['ca.pem'] ?? paths['cert.pem'] ?? paths['key.pem'];
    if (target.host && any) {
      env.DOCKER_CERT_PATH = dirname(any);
      if (!target.tls.insecure) env.DOCKER_TLS_VERIFY = '1';
    }
    return run('docker', args, { timeoutMs: 180_000, env });
  });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `docker compose exited with ${result.code}`);
  return result.command;
}

/** A GET on the Docker Engine API. */
export function dockerGet<T>(target: DockerTarget, secret: WorkerSecret, path: string, timeoutMs = 10_000): Promise<T> {
  return call<T>(target, secret, path, timeoutMs);
}

/** The bytes of an Engine API answer, for the multiplexed log stream. */
export async function dockerRaw(target: DockerTarget, secret: WorkerSecret, path: string, timeoutMs = 15_000): Promise<Buffer> {
  const { url, socketPath } = engineUrl(target, path);
  const result = await httpCall(url, {
    socketPath,
    timeoutMs,
    maxBytes: 16 * 1024 * 1024,
    tls: { ca: target.tls.ca, cert: target.tls.cert, key: secret.dockerKey, serverName: target.tls.serverName, insecure: target.tls.insecure },
  });
  if (result.status < 200 || result.status >= 300) throw new Error(`${path.split('?')[0]} answered ${result.status}: ${result.body.trim().slice(0, 200)}`);
  return result.raw;
}

export interface DockerContainer {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Status: string;
  Created: number;
  Ports?: { PrivatePort: number; PublicPort?: number; Type: string; IP?: string }[];
  Labels?: Record<string, string>;
}

/** The containers a target names: one by name, or every container of a compose service. */
export function containersOf(target: DockerTarget, secret: WorkerSecret): Promise<DockerContainer[]> {
  return call<DockerContainer[]>(target, secret, `/containers/json?all=true&filters=${encodeURIComponent(filtersFor(target))}`);
}

export async function dockerSend<T>(target: DockerTarget, secret: WorkerSecret, path: string, init: { method: string; body?: unknown; timeoutMs?: number }): Promise<T> {
  const { url, socketPath } = engineUrl(target, path);
  return httpJson<T>(url, {
    socketPath,
    method: init.method,
    timeoutMs: init.timeoutMs ?? 20_000,
    headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    tls: { ca: target.tls.ca, cert: target.tls.cert, key: secret.dockerKey, serverName: target.tls.serverName, insecure: target.tls.insecure },
  });
}
