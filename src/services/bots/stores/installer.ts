import { randomBytes } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { hostname } from 'node:os';
import { CLICKHOUSE_IMAGE, CLICKHOUSE_TAG, CONFIG_FILE, CONFIG_FOLDER, DOCKER_ID, SERVER_CONFIG, STORE_CONTAINER, STORE_LABEL, STORE_NAMES, STORE_NETWORK, STORE_PORT, STORE_ROLE, STORE_USER, containerBody, memoryFor } from '@/core/bots/stores/built-in';
import { coded } from '@/core/format/coded';
import { describeError } from '@/core/format/errors';
import { dockerTargetSchema } from '@/core/resources/kinds';
import type { DockerInspect, DockerTarget } from '@/services/docker/engine';
import { dockerGet, dockerInspect, dockerPull, dockerPut, dockerSend } from '@/services/docker/engine';
import { HttpError, httpCall } from '@/services/net/http';
import { StoreProblem, deleteStore, keepBuiltIn } from './repo';

export const INSTALL_STEPS = ['pull', 'create', 'start', 'connect'] as const;
export type InstallStep = (typeof INSTALL_STEPS)[number];

export interface InstallState {
  step: InstallStep;
  share: number | null;
  startedAt: number;
  error: string | null;
}

const READY_MS = 120_000;
const LOOK_MS = 1_000;
const shared = globalThis as typeof globalThis & { __wizmoniStoreInstall?: InstallState | null };
const target = (): DockerTarget => dockerTargetSchema.parse(undefined);
const missing = (error: unknown) => error instanceof HttpError && error.status === 404;

export const installState = (): InstallState | null => shared.__wizmoniStoreInstall ?? null;

export async function dockerReachable(): Promise<boolean> {
  const docker = target();
  try {
    await access(docker.socketPath);
    const { OSType } = await dockerGet<{ OSType?: string }>(docker, {}, '/info', 3_000);
    return OSType === 'linux';
  } catch {
    return false;
  }
}

async function inspected(name: string): Promise<DockerInspect | null> {
  try {
    return await dockerInspect(target(), {}, name);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

async function ownContainer(): Promise<DockerInspect | null> {
  const inside = await access('/.dockerenv').then(
    () => true,
    () => false,
  );
  if (!inside) return null;
  const mounted = await readFile('/proc/self/mountinfo', 'utf8').catch(() => '');
  const id = /\/containers\/([0-9a-f]{64})\//.exec(mounted)?.[1];
  const own = (id ? await inspected(id) : null) ?? (await inspected(hostname()));
  if (!own) throw new StoreProblem('bots.stores.install.error.own');
  return own;
}

const UNNAMED = new Set(['bridge', 'host', 'none']);

async function networkWith(own: DockerInspect): Promise<string> {
  const known = Object.keys(own.NetworkSettings?.Networks ?? {}).find((name) => !UNNAMED.has(name));
  if (known) return known;
  const docker = target();
  await dockerGet(docker, {}, `/networks/${STORE_NETWORK}`).catch(async (error: unknown) => {
    if (!missing(error)) throw error;
    await dockerSend(docker, {}, '/networks/create', { method: 'POST', body: { Name: STORE_NETWORK } });
  });
  await dockerSend(docker, {}, `/networks/${STORE_NETWORK}/connect`, { method: 'POST', body: { Container: own.Id } });
  return STORE_NETWORK;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

const passwordIn = (container: DockerInspect) => (container.Config?.Env ?? []).find((line) => line.startsWith('CLICKHOUSE_PASSWORD='))?.slice('CLICKHOUSE_PASSWORD='.length) ?? '';
const portOf = (container: DockerInspect) => Number(container.HostConfig?.PortBindings?.[`${STORE_PORT}/tcp`]?.[0]?.HostPort ?? 0) || null;

async function answers(url: string): Promise<void> {
  const until = Date.now() + READY_MS;
  for (;;) {
    const up = await httpCall(`${url}/ping`, { timeoutMs: 3_000 }).then(
      (answer) => answer.status === 200,
      () => false,
    );
    if (up) return;
    const container = await inspected(STORE_CONTAINER);
    if (container?.State?.Running === false || (container?.RestartCount ?? 0) > 2) throw new StoreProblem('bots.stores.install.error.stopped', { name: STORE_CONTAINER });
    if (Date.now() > until) throw new StoreProblem('bots.stores.install.error.silent', { name: STORE_CONTAINER });
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
}

async function install(userId: string, on: (step: InstallStep, share?: number | null) => void): Promise<void> {
  const docker = target();
  const own = await ownContainer();
  let container = await inspected(STORE_CONTAINER);
  if (container && container.Config?.Labels?.[STORE_LABEL] !== STORE_ROLE) throw new StoreProblem('bots.stores.install.error.name', { name: STORE_CONTAINER });
  const network = own ? await networkWith(own) : null;
  if (!container) {
    on('pull');
    await dockerPull(docker, {}, CLICKHOUSE_IMAGE, CLICKHOUSE_TAG, (share) => on('pull', share));
    on('create');
    const { MemTotal } = await dockerGet<{ MemTotal?: number }>(docker, {}, '/info');
    const body = containerBody({ password: randomBytes(24).toString('hex'), memory: memoryFor(MemTotal ?? 0), network, port: own ? null : await freePort() });
    const { Id } = await dockerSend<{ Id: string }>(docker, {}, `/containers/create?name=${STORE_CONTAINER}`, { method: 'POST', body, timeoutMs: 60_000 });
    await dockerPut(docker, {}, Id, CONFIG_FOLDER, [{ name: CONFIG_FILE, data: new TextEncoder().encode(SERVER_CONFIG) }]);
    container = await dockerInspect(docker, {}, Id);
  } else if (network && !(network in (container.NetworkSettings?.Networks ?? {}))) {
    await dockerSend(docker, {}, `/networks/${encodeURIComponent(network)}/connect`, { method: 'POST', body: { Container: container.Id, EndpointConfig: { Aliases: [STORE_CONTAINER] } } });
  }
  on('start');
  if (!container.State?.Running) await dockerSend(docker, {}, `/containers/${container.Id}/start`, { method: 'POST', timeoutMs: 60_000 });
  on('connect');
  const url = own ? `http://${STORE_CONTAINER}:${STORE_PORT}` : `http://127.0.0.1:${portOf(container)}`;
  await answers(url);
  await keepBuiltIn(DOCKER_ID, STORE_NAMES.docker, { config: { kind: 'clickhouse', url, database: STORE_USER, username: STORE_USER, ca: '' }, password: passwordIn(container) }, userId);
}

export function startInstall(userId: string, done: (problem: string | null) => Promise<void>): InstallState {
  const running = installState();
  if (running && !running.error) return running;
  const state: InstallState = { step: 'pull', share: null, startedAt: Date.now(), error: null };
  shared.__wizmoniStoreInstall = state;
  void install(userId, (step, share = null) => Object.assign(state, { step, share }))
    .then(
      () => {
        shared.__wizmoniStoreInstall = null;
        return done(null);
      },
      (error: unknown) => {
        state.error = error instanceof StoreProblem ? error.message : coded('bots.stores.install.error.docker', { reason: describeError(error) });
        return done(state.error);
      },
    )
    .catch((error: unknown) => console.error(`[wizmoni] ${describeError(error)}`));
  return state;
}

export async function uninstall(): Promise<string | null> {
  const container = await inspected(STORE_CONTAINER);
  if (container && container.Config?.Labels?.[STORE_LABEL] !== STORE_ROLE) return coded('bots.stores.install.error.name', { name: STORE_CONTAINER });
  const problem = await deleteStore(DOCKER_ID);
  if (problem) return problem;
  if (container) {
    await dockerSend(target(), {}, `/containers/${container.Id}/stop?t=30`, { method: 'POST', timeoutMs: 45_000 }).catch((error: unknown) => {
      if (!(error instanceof HttpError && error.status === 304)) throw error;
    });
    await dockerSend(target(), {}, `/containers/${container.Id}`, { method: 'DELETE', timeoutMs: 45_000 });
  }
  return null;
}
