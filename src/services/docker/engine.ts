import { dirname } from 'node:path';
import { inPool } from '@/core/async/pool';
import type { CpuSample, EngineContainer, EngineInspect, EngineStats } from '@/core/docker/containers';
import { coresBetween, earlierSample, hostCores, instanceOf, namesLike, pickContainers, sampleOf } from '@/core/docker/containers';
import { demuxDockerLogs } from '@/core/logs/query';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import type { PlatformInstance } from '@/core/workers/instances';
import { coresText, isUp, memoryText, summarizeInstances } from '@/core/workers/instances';
import type { WorkerConfig, WorkerSecret } from '@/core/resources/kinds';
import { isTunnelledUrl } from '@/services/net/dial';
import type { TlsMaterial } from '@/services/net/http';
import { HttpError, httpCall, httpJson } from '@/services/net/http';
import type { TarFile } from '@/services/onprem/tar';
import { tarOf } from '@/services/onprem/tar';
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

function tlsOf(target: DockerTarget, secret: WorkerSecret): TlsMaterial {
  return { ca: target.tls.ca, cert: target.tls.cert, key: secret.dockerKey, serverName: target.tls.serverName, insecure: target.tls.insecure };
}

function call<T>(target: DockerTarget, secret: WorkerSecret, path: string, timeoutMs = 8_000): Promise<T> {
  const { url, socketPath } = engineUrl(target, path);
  return httpJson<T>(url, { socketPath, timeoutMs, tls: tlsOf(target, secret) });
}

const INSPECT_MS = 10_000;
const STATS_MS = 15_000;
const AT_ONCE = 8;
const SAMPLE_MIN_MS = 2_000;
const SAMPLE_MAX_MS = 15 * 60_000;
const SAMPLES_MAX = 5_000;

const store = globalThis as typeof globalThis & { __wizmoniDockerSamples?: Map<string, { at: number; sample: CpuSample }> };
const samples = (store.__wizmoniDockerSamples ??= new Map());

export type DockerContainer = EngineContainer & { Names: string[] };

function filtersFor(target: DockerTarget): string {
  if (target.composeService) {
    const labels = [`com.docker.compose.service=${target.composeService}`];
    if (target.composeProject) labels.push(`com.docker.compose.project=${target.composeProject}`);
    return JSON.stringify({ label: labels });
  }
  return JSON.stringify({ name: [target.container.replace(/^\//, '')] });
}

async function listed(target: DockerTarget, secret: WorkerSecret, filters?: string): Promise<DockerContainer[]> {
  const found = await call<EngineContainer[]>(target, secret, `/containers/json?all=true${filters ? `&filters=${encodeURIComponent(filters)}` : ''}`);
  return found.map((container) => ({ ...container, Names: container.Names ?? [] }));
}

function named(target: DockerTarget): boolean {
  return Boolean(target.container || target.composeService);
}

async function found(target: DockerTarget, secret: WorkerSecret): Promise<{ containers: DockerContainer[]; others: DockerContainer[] }> {
  if (!named(target)) return { containers: [], others: [] };
  const near = pickContainers(await listed(target, secret, filtersFor(target)), target) as DockerContainer[];
  if (near.length) return { containers: near, others: [] };
  const others = await listed(target, secret);
  return { containers: pickContainers(others, target) as DockerContainer[], others };
}

/** The containers a target names: one by name or id, or every container of a Compose or Swarm service. */
export async function containersOf(target: DockerTarget, secret: WorkerSecret): Promise<DockerContainer[]> {
  return (await found(target, secret)).containers;
}

/** Every container of an engine, for choosing what to watch. */
export function allContainers(target: DockerTarget, secret: WorkerSecret): Promise<DockerContainer[]> {
  return listed(target, secret);
}

/** One container's CPU and memory: CPU since the last reading here, or over the second the engine itself measures when there was none. */
async function usageOf(target: DockerTarget, secret: WorkerSecret, id: string): Promise<{ stats: EngineStats | null; cores: number | null }> {
  const now = Date.now();
  const kept = samples.get(id);
  const before = kept && now - kept.at >= SAMPLE_MIN_MS && now - kept.at <= SAMPLE_MAX_MS ? kept.sample : null;
  const stats = await call<EngineStats>(target, secret, `/containers/${id}/stats?stream=false${before ? '&one-shot=true' : ''}`, STATS_MS).catch(() => null);
  const sample = sampleOf(stats, Date.now());
  if (sample) {
    if (samples.size >= SAMPLES_MAX) samples.clear();
    samples.set(id, { at: Date.now(), sample });
  }
  const processors = hostCores(stats);
  return { stats, cores: coresBetween(before, sample, processors) ?? coresBetween(earlierSample(stats), sample, processors) };
}

async function instancesOf(target: DockerTarget, secret: WorkerSecret, containers: readonly DockerContainer[]): Promise<PlatformInstance[]> {
  return inPool(containers, AT_ONCE, async (container) => {
    const [inspect, usage] = await Promise.all([
      call<EngineInspect>(target, secret, `/containers/${container.Id}/json`, INSPECT_MS).catch(() => null),
      container.State === 'running' ? usageOf(target, secret, container.Id) : { stats: null, cores: null },
    ]);
    return instanceOf({ container, inspect, ...usage });
  });
}

function imageOf(container: DockerContainer | undefined): string | null {
  if (!container) return null;
  return container.ImageID ? `${container.Image ?? ''}@${container.ImageID}` : (container.Image ?? null);
}

export async function dockerWorkerInfo(target: DockerTarget, secret: WorkerSecret = {}): Promise<PlatformInfo> {
  if (!named(target)) return { ...EMPTY_PLATFORM, error: 'No container or compose service is configured.' };
  const { containers, others } = await found(target, secret);
  if (!containers.length) return { ...EMPTY_PLATFORM, reachable: true, instances: 0, ready: false, instanceList: [], note: { code: 'missing', detail: namesLike(others, target).join(', ') } };
  const instances = await instancesOf(target, secret, containers);
  const sized = instances.find(isUp) ?? instances[0];
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    ...summarizeInstances(instances),
    image: imageOf(containers.find((container) => container.State === 'running') ?? containers[0]),
    cpuLimit: coresText(sized.cpuLimit),
    memoryLimit: memoryText(sized.memoryLimit),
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
    tls: tlsOf(target, secret),
  });
  if (result.status < 200 || result.status >= 300) throw new HttpError(`${path.split('?')[0]} answered ${result.status}: ${result.body.trim().slice(0, 200)}`, result.status, result.body);
  return result.raw;
}

export async function dockerSend<T>(target: DockerTarget, secret: WorkerSecret, path: string, init: { method: string; body?: unknown; timeoutMs?: number }): Promise<T> {
  const { url, socketPath } = engineUrl(target, path);
  return httpJson<T>(url, {
    socketPath,
    method: init.method,
    timeoutMs: init.timeoutMs ?? 20_000,
    headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    tls: tlsOf(target, secret),
  });
}

interface PullLine {
  id?: string;
  status?: string;
  error?: string;
  progressDetail?: { current?: number; total?: number };
}

export async function dockerPull(target: DockerTarget, secret: WorkerSecret, image: string, tag: string, onShare: (share: number) => void): Promise<void> {
  const { url, socketPath } = engineUrl(target, `/images/create?fromImage=${encodeURIComponent(image)}&tag=${encodeURIComponent(tag)}`);
  const layers = new Map<string, { current: number; total: number }>();
  let rest = '';
  let problem = '';
  const read = (text: string) => {
    const line = JSON.parse(text) as PullLine;
    if (line.error) problem = line.error;
    if (line.status === 'Downloading' && line.id && line.progressDetail?.total) layers.set(line.id, { current: line.progressDetail.current ?? 0, total: line.progressDetail.total });
    const known = layers.get(line.id ?? '');
    if (known && line.status === 'Download complete') known.current = known.total;
    const sum = (part: 'current' | 'total') => [...layers.values()].reduce((all, layer) => all + layer[part], 0);
    if (layers.size) onShare(Math.min(1, sum('current') / sum('total')));
  };
  const onPart = (part: Buffer) => {
    const lines = (rest + part.toString('utf8')).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) read(line);
  };
  const answer = await httpCall(url, { socketPath, method: 'POST', timeoutMs: 180_000, maxBytes: 64 * 1024 * 1024, onPart, tls: tlsOf(target, secret) });
  if (answer.status < 200 || answer.status >= 300) throw new HttpError(`${image}:${tag} answered ${answer.status}: ${answer.body.trim().slice(0, 300)}`, answer.status, answer.body);
  if (problem) throw new Error(problem);
}

export interface DockerInspect {
  Id: string;
  Name?: string;
  Path?: string;
  Args?: string[];
  RestartCount?: number;
  State?: { Running?: boolean; StartedAt?: string };
  NetworkSettings?: { Networks?: Record<string, unknown> | null };
  Config?: { Image?: string; User?: string; Env?: string[] | null; Labels?: Record<string, string> | null };
  HostConfig?: { ReadonlyRootfs?: boolean; PortBindings?: Record<string, { HostPort?: string }[] | null> | null; Tmpfs?: Record<string, string> | null };
  Mounts?: { Type?: string; Destination: string; RW?: boolean }[] | null;
}

export function dockerInspect(target: DockerTarget, secret: WorkerSecret, id: string): Promise<DockerInspect> {
  return call<DockerInspect>(target, secret, `/containers/${encodeURIComponent(id)}/json`, 10_000);
}

/** Puts files into a folder that exists in the container, or on the volume mounted there. */
export async function dockerPut(target: DockerTarget, secret: WorkerSecret, id: string, folder: string, files: readonly TarFile[]): Promise<void> {
  const { url, socketPath } = engineUrl(target, `/containers/${encodeURIComponent(id)}/archive?path=${encodeURIComponent(folder)}`);
  const answer = await httpCall(url, { socketPath, method: 'PUT', timeoutMs: 30_000, headers: { 'content-type': 'application/x-tar' }, body: tarOf(files), tls: tlsOf(target, secret) });
  if (answer.status >= 200 && answer.status < 300) return;
  let said = answer.body.trim();
  try {
    said = (JSON.parse(said) as { message?: string }).message ?? said;
  } catch {
    said = said.slice(0, 200);
  }
  throw new HttpError(`${folder} answered ${answer.status}: ${said}`, answer.status, answer.body);
}

/** Runs one program in the container, without a shell in between, and gives back what it printed and how it ended. */
export async function dockerExec(target: DockerTarget, secret: WorkerSecret, id: string, command: readonly string[], input: { user?: string; timeoutMs?: number } = {}): Promise<{ code: number; output: string }> {
  const { Id } = await dockerSend<{ Id: string }>(target, secret, `/containers/${encodeURIComponent(id)}/exec`, { method: 'POST', body: { AttachStdout: true, AttachStderr: true, Tty: false, Cmd: command, ...(input.user === undefined ? {} : { User: input.user }) } });
  const { url, socketPath } = engineUrl(target, `/exec/${encodeURIComponent(Id)}/start`);
  const answer = await httpCall(url, { socketPath, method: 'POST', timeoutMs: input.timeoutMs ?? 30_000, maxBytes: 16 * 1024 * 1024, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ Detach: false, Tty: false }), tls: tlsOf(target, secret) });
  if (answer.status < 200 || answer.status >= 300) throw new HttpError(`${command[0]} could not be started: ${answer.body.trim().slice(0, 200)}`, answer.status, answer.body);
  const { ExitCode } = await call<{ ExitCode?: number | null }>(target, secret, `/exec/${encodeURIComponent(Id)}/json`);
  return {
    code: ExitCode ?? -1,
    output: demuxDockerLogs(answer.raw)
      .map((frame) => frame.text)
      .join(''),
  };
}

export async function dockerSignal(target: DockerTarget, secret: WorkerSecret, id: string, signal: 'HUP' | 'USR1'): Promise<void> {
  await dockerSend<null>(target, secret, `/containers/${encodeURIComponent(id)}/kill?signal=${signal}`, { method: 'POST' });
}
