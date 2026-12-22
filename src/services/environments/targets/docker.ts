import { hostname } from 'node:os';
import type { DockerInspect } from '@/core/environments/places';
import { dockerEnv, dockerRecreate } from '@/core/environments/places';
import { dockerTargetSchema } from '@/core/environments/model';
import type { WorkerSecret } from '@/core/resources/kinds';
import type { DockerTarget } from '@/services/docker/engine';
import { containersOf, dockerGet, dockerSend } from '@/services/docker/engine';
import { reachable } from '@/services/hosts/access';
import { HttpError } from '@/services/net/http';
import type { ResourceRecord } from '@/services/resources/repo';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { ApplyInput, TargetAdapter, TargetRow } from './types';

export const dockerTiming = { readyMs: 20_000, settleMs: 3_000, pollMs: 500 };

interface Place {
  engine: DockerTarget;
  secret: WorkerSecret;
}

async function placeOf(row: TargetRow): Promise<Place> {
  if (!row.resource) throw new EnvError('env.error.resource');
  const found = await reachable(row.resource as unknown as ResourceRecord);
  if (!found.docker || (!found.docker.container && !found.docker.composeService)) throw new EnvError('env.error.resource');
  return { engine: found.docker, secret: found.platformSecret };
}

function inspectOf(place: Place, id: string): Promise<DockerInspect> {
  return dockerGet<DockerInspect>(place.engine, place.secret, `/containers/${encodeURIComponent(id)}/json`);
}

async function runningOf(place: Place): Promise<DockerInspect[]> {
  const found = (await containersOf(place.engine, place.secret)).filter((item) => item.State === 'running');
  if (!found.length) throw new EnvError('env.error.notRunning');
  return Promise.all(found.map((item) => inspectOf(place, item.Id)));
}

async function imageEnv(place: Place, image: string | undefined): Promise<Set<string>> {
  if (!image) return new Set();
  const found = await dockerGet<{ Config?: { Env?: string[] | null } | null }>(place.engine, place.secret, `/images/${encodeURIComponent(image)}/json`).catch(() => null);
  return new Set(found?.Config?.Env ?? []);
}

function composed(container: DockerInspect): boolean {
  return Boolean(container.Config.Labels?.['com.docker.compose.project']);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ready(place: Place, id: string): Promise<string | null> {
  const started = Date.now();
  for (;;) {
    const state = (await inspectOf(place, id)).State;
    const health = state?.Health?.Status;
    if (!state?.Running) return state?.Error || `exited with ${state?.ExitCode ?? '?'}`;
    if (health === 'unhealthy') return 'unhealthy';
    if (health === 'healthy' || (!health && Date.now() - started >= dockerTiming.settleMs)) return null;
    if (Date.now() - started >= dockerTiming.readyMs) return health === 'starting' ? null : 'not ready';
    await wait(dockerTiming.pollMs);
  }
}

async function recreate(place: Place, old: DockerInspect, input: ApplyInput, stamp: string): Promise<{ name: string; previous: string | null }> {
  const next = dockerRecreate(old, input.set, input.remove.map((item) => item.name));
  const parked = `${next.name}-before-${stamp}`;
  const send = (path: string, method: string, body?: unknown) => dockerSend<{ Id?: string } | null>(place.engine, place.secret, path, { method, body, timeoutMs: 60_000 });
  const oldPath = `/containers/${encodeURIComponent(old.Id)}`;
  const vanishes = Boolean(old.HostConfig.AutoRemove);
  await send(`${oldPath}/rename?name=${encodeURIComponent(parked)}`, 'POST');
  let created: string | null = null;
  let stopped = false;
  try {
    const reply = await send(`/containers/create?name=${encodeURIComponent(next.name)}`, 'POST', next.body);
    created = reply?.Id ?? null;
    if (!created) throw new Error('the engine gave no container id');
    for (const network of next.networks.slice(1)) await send(`/networks/${encodeURIComponent(network.name)}/connect`, 'POST', { Container: created, EndpointConfig: network.endpoint });
    await send(`${oldPath}/stop`, 'POST');
    stopped = true;
    await send(`/containers/${created}/start`, 'POST');
    const problem = await ready(place, created);
    if (problem) throw new Error(problem);
    return { name: next.name, previous: vanishes ? null : parked };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (created) await send(`/containers/${created}?force=true`, 'DELETE').catch(() => undefined);
    if (stopped && vanishes) throw new EnvError('env.error.dockerLost', `${next.name}: ${reason}`);
    try {
      await send(`${oldPath}/rename?name=${encodeURIComponent(next.name)}`, 'POST');
      if (stopped) await send(`${oldPath}/start`, 'POST');
    } catch (failure) {
      throw new EnvError('env.error.dockerStuck', `${parked}: ${reason}; ${failure instanceof Error ? failure.message : String(failure)}`);
    }
    throw new EnvError('env.error.dockerBack', `${next.name}: ${reason}`);
  }
}

export const dockerEnvTarget: TargetAdapter = {
  async read(row) {
    const place = await placeOf(row);
    const running = await runningOf(place);
    const [first] = running;
    const defaults = await imageEnv(place, first.Image);
    const warnings: string[] = [];
    if (first.HostConfig.AutoRemove) warnings.push('env.warning.autoRemove');
    if (composed(first)) warnings.push('env.warning.compose');
    return {
      exists: true,
      warnings,
      values: dockerEnv(first)
        .filter((item) => !defaults.has(`${item.name}=${item.value}`))
        .map((item) => ({ name: item.name, kind: null, value: item.value, print: printOf(item.value), updatedAt: null })),
    };
  },

  async apply(row, input) {
    const place = await placeOf(row);
    const config = dockerTargetSchema.parse(row.config);
    const running = await runningOf(place);
    if (running.some((item) => item.Id.startsWith(hostname()))) throw new EnvError('env.error.dockerSelf');
    if (input.dryRun) return { detail: { containers: running.map((item) => item.Name.replace(/^\//, '')) }, warnings: [] };
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const done: string[] = [];
    const kept: string[] = [];
    for (const container of running) {
      const { name, previous } = await recreate(place, container, input, stamp);
      done.push(name);
      if (!previous) continue;
      if (config.keepOld && !composed(container)) kept.push(previous);
      else
        await dockerSend(place.engine, place.secret, `/containers/${encodeURIComponent(previous)}`, { method: 'DELETE' }).catch((error) => {
          if (!(error instanceof HttpError)) throw error;
        });
    }
    return { detail: { containers: done, previous: kept }, warnings: [] };
  },
};
