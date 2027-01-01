import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EngineContainer, EngineInspect, EngineStats } from '@/core/docker/containers';
import { coresBetween, currentOnes, instanceOf, limitsOf, memoryInUse, namesLike, pickContainers, portsText, processorsIn, sampleOf, stateOf } from '@/core/docker/containers';
import type { InstanceState, PlatformInstance } from '@/core/workers/instances';
import { coresText, EMPTY_INSTANCE, memoryText, noteOf, nothingRuns, partlyRuns, summarizeInstances } from '@/core/workers/instances';
import { dockerWorkerInfo } from '@/services/docker/engine';

const MB = 1024 ** 2;
const NOW = 1_800_000_000_000;

const container = (rest: Partial<EngineContainer> = {}): EngineContainer => ({ Id: 'a'.repeat(64), Names: ['/orders-api'], Image: 'orders:1', State: 'running', Status: 'Up 2 hours', Created: 1, ...rest });
const inspect = (rest: Partial<EngineInspect> = {}): EngineInspect => ({ RestartCount: 0, State: { StartedAt: '2027-01-10T10:00:00Z', ExitCode: 0 }, HostConfig: { RestartPolicy: { Name: 'unless-stopped' } }, ...rest });
const instance = (state: InstanceState, rest: Partial<PlatformInstance> = {}): PlatformInstance => ({ ...EMPTY_INSTANCE, id: state, name: state, state, ...rest });
const compose = (project: string, service: string) => ({ 'com.docker.compose.project': project, 'com.docker.compose.service': service });

describe('what a container may use', () => {
  it('reads every way a processor limit is written, the smallest wins', () => {
    expect(limitsOf(inspect({ HostConfig: { NanoCpus: 550_000_000, Memory: 512 * MB } }))).toEqual({ cores: 0.55, memory: 512 * MB });
    expect(limitsOf(inspect({ HostConfig: { CpuQuota: 150_000, CpuPeriod: 100_000 } }))).toEqual({ cores: 1.5, memory: null });
    expect(limitsOf(inspect({ HostConfig: { CpuQuota: 50_000 } })).cores).toBe(0.5);
    expect(limitsOf(inspect({ HostConfig: { NanoCpus: 3e9, CpusetCpus: '0-1' } })).cores).toBe(2);
    expect(limitsOf(inspect({ HostConfig: { CpuQuota: -1, Memory: 0 } }))).toEqual({ cores: null, memory: null });
    expect(limitsOf(null)).toEqual({ cores: null, memory: null });
    expect([processorsIn('0-3,7'), processorsIn('5'), processorsIn(''), processorsIn('x'), processorsIn('3-1')]).toEqual([5, 1, null, null, null]);
  });

  it('leaves the page cache out of the memory in use, on both versions of cgroups', () => {
    expect(memoryInUse({ memory_stats: { usage: 900 * MB, stats: { inactive_file: 600 * MB } } })).toBe(300 * MB);
    expect(memoryInUse({ memory_stats: { usage: 900 * MB, stats: { inactive_file: 10 * MB, total_inactive_file: 500 * MB } } })).toBe(400 * MB);
    expect(memoryInUse({ memory_stats: { usage: 100 * MB, stats: { inactive_file: 200 * MB } } })).toBe(100 * MB);
    expect(memoryInUse({ memory_stats: {} })).toBeNull();
  });

  it('counts processor time between two readings, also without the system’s own count', () => {
    expect(coresBetween({ at: 0, used: 0, system: 0 }, { at: 1, used: 5e8, system: 4e9 }, 4)).toBe(0.5);
    expect(coresBetween({ at: NOW, used: 0, system: null }, { at: NOW + 2000, used: 1e9, system: null }, 4)).toBe(0.5);
    expect(coresBetween({ at: NOW, used: 9, system: null }, { at: NOW + 2000, used: 1, system: null }, 4)).toBeNull();
    expect(coresBetween(null, { at: NOW, used: 1, system: 1 }, 4)).toBeNull();
    expect(sampleOf({ cpu_stats: {} }, NOW)).toBeNull();
  });
});

describe('the state of a container', () => {
  it('does not call a container ill while it is still starting', () => {
    const end = { exitCode: null, restart: '' };
    expect([stateOf('running', 'starting', end), stateOf('running', 'unhealthy', end), stateOf('running', 'none', end), stateOf('running', undefined, end)]).toEqual(['starting', 'unhealthy', 'running', 'running']);
  });

  it('tells a job that is done from a service that was stopped or fell over', () => {
    expect(stateOf('exited', undefined, { exitCode: 0, restart: 'no' })).toBe('finished');
    expect(stateOf('exited', undefined, { exitCode: 0, restart: 'always' })).toBe('stopped');
    expect(stateOf('exited', undefined, { exitCode: 137, restart: 'always' })).toBe('stopped');
    expect(stateOf('exited', undefined, { exitCode: 137, restart: 'always', oom: true })).toBe('failed');
    expect(stateOf('exited', undefined, { exitCode: 1, restart: 'no' })).toBe('failed');
    expect(stateOf('something', undefined, { exitCode: 0, restart: 'no' })).toBe('unknown');
  });

  it('puts everything known about one container together', () => {
    const stats: EngineStats = { cpu_stats: { online_cpus: 4 }, memory_stats: { usage: 300 * MB, limit: 8192 * MB, stats: { inactive_file: 44 * MB } } };
    const shown = instanceOf({
      container: container({ Ports: [{ PrivatePort: 80, PublicPort: 8080, Type: 'tcp', IP: '0.0.0.0' }, { PrivatePort: 80, PublicPort: 8080, Type: 'tcp', IP: '::' }, { PrivatePort: 9000, Type: 'tcp' }] }),
      inspect: inspect({ RestartCount: 3, HostConfig: { NanoCpus: 500_000_000, Memory: 512 * MB }, NetworkSettings: { Networks: { back: { IPAddress: '10.0.1.7' } } } }),
      stats,
      cores: 0.25,
    });
    expect(shown).toMatchObject({ id: 'a'.repeat(12), name: 'orders-api', state: 'running', restarts: 3, exitCode: null, cores: 0.25, cpuLimit: 0.5, cpuShare: 0.5, memory: 256 * MB, memoryLimit: 512 * MB, memoryShare: 0.5, address: '10.0.1.7', ports: '8080→80/tcp, 9000/tcp' });
    expect(instanceOf({ container: container(), inspect: inspect(), stats, cores: 1 })).toMatchObject({ cpuLimit: null, cpuShare: 0.25, memoryLimit: null, memoryShare: 0.03125 });
    expect(instanceOf({ container: container({ State: 'exited', Status: 'Exited (1) 5 minutes ago' }), inspect: null, stats: null, cores: null })).toMatchObject({ state: 'failed', exitCode: 1, cores: null, memory: null, startedAt: null });
    expect(portsText(null)).toBe('');
  });
});

describe('which containers belong to a target', () => {
  const query = (rest: object) => ({ container: '', composeProject: '', composeService: '', ...rest });

  it('finds one by its name, with or without a slash, or by the start of its id', () => {
    const others = [container(), container({ Id: 'b'.repeat(64), Names: ['/orders-api-2'] }), container({ Id: 'c'.repeat(64), Names: ['plain'] })];
    expect(pickContainers(others, query({ container: '/orders-api' })).map((item) => item.Id[0])).toEqual(['a']);
    expect(pickContainers(others, query({ container: 'plain' })).map((item) => item.Id[0])).toEqual(['c']);
    expect(pickContainers(others, query({ container: 'b'.repeat(12) })).map((item) => item.Id[0])).toEqual(['b']);
    expect(pickContainers(others, query({ container: 'orders' }))).toEqual([]);
  });

  it('takes the name of a service in place of a container’s, unless two projects have one', () => {
    const one = container({ Names: ['/shop-api-1'], Labels: compose('shop', 'api') });
    expect(pickContainers([one], query({ container: 'api' }))).toEqual([one]);
    expect(pickContainers([one, container({ Id: 'b'.repeat(64), Names: ['/old-api-1'], Labels: compose('old', 'api') })], query({ container: 'api' }))).toEqual([]);
  });

  it('finds the services of a Swarm and leaves out the tasks that ran before', () => {
    const task = (id: string, state: string, created: number, slot = 1) => container({ Id: id.repeat(64), Names: [`/shop_api.${slot}.${id}`], State: state, Created: created, Labels: { 'com.docker.swarm.service.name': 'shop_api', 'com.docker.stack.namespace': 'shop', 'com.docker.swarm.task.name': `shop_api.${slot}.${id}` } });
    const all = [task('a', 'exited', 1), task('b', 'running', 2), task('c', 'running', 2, 2)];
    expect(pickContainers(all, query({ composeProject: 'shop', composeService: 'api' })).map((item) => item.Id[0]).sort()).toEqual(['b', 'c']);
    expect(pickContainers(all, query({ container: 'shop_api' })).map((item) => item.Id[0]).sort()).toEqual(['b', 'c']);
    expect(currentOnes([container({ Labels: { 'com.docker.compose.oneoff': 'True' } })])).toEqual([]);
  });

  it('suggests names that look alike when nothing fits', () => {
    const all = [container({ Names: ['/shop-orders-api-1'] }), container({ Names: ['/shop-cache-1'] })];
    expect(namesLike(all, query({ container: 'orders-api' }))).toEqual(['shop-orders-api-1']);
    expect(namesLike(all, query({ container: 'mailer' }))).toEqual([]);
  });
});

describe('the totals of a service', () => {
  it('counts what runs and says why something is missing', () => {
    expect(summarizeInstances([])).toMatchObject({ instances: 0, ready: false, note: { code: 'missing' }, restarts: null });
    expect(summarizeInstances([instance('running', { cpuShare: 0.2, memoryShare: 0.4, restarts: 1 }), instance('running', { cpuShare: 0.6, restarts: 2 })])).toMatchObject({ instances: 2, cpuUtilization: 0.4, memoryUtilization: 0.4, ready: true, restarts: 3, note: null });
    expect(summarizeInstances([instance('running'), instance('failed', { exitCode: 1 })])).toMatchObject({ instances: 1, ready: false, note: { code: 'partly', detail: 'failed' } });
    expect(summarizeInstances([instance('starting')])).toMatchObject({ instances: 1, ready: null, note: { code: 'starting' } });
    expect(summarizeInstances([instance('finished')])).toMatchObject({ instances: 0, ready: null, note: { code: 'finished' } });
    const verdicts = [['running', 'restarting'], ['running'], ['restarting'], ['finished'], ['starting']].map((states) => {
      const info = { reachable: true, ...summarizeInstances(states.map((state) => instance(state as InstanceState))) };
      return [partlyRuns(info), nothingRuns(info)];
    });
    expect(verdicts).toEqual([[true, false], [false, false], [false, true], [false, false], [false, false]]);
    expect(partlyRuns({ reachable: false, instances: null, ready: false })).toBe(false);
    expect(noteOf([instance('failed', { exitCode: 137 })])).toEqual({ code: 'stopped', detail: 'exit 137' });
    expect(noteOf([instance('restarting', { detail: 'no such file' })])).toEqual({ code: 'restarting', detail: 'no such file' });
    expect(noteOf([instance('unhealthy')])).toEqual({ code: 'unhealthy', detail: 'unhealthy' });
  });

  it('writes limits the way the other platforms do', () => {
    expect([coresText(0.55), coresText(2), coresText(null), coresText(0)]).toEqual(['0.55', '2', null, null]);
    expect([memoryText(512 * MB), memoryText(2048 * MB), memoryText(157_286_400), memoryText(null)]).toEqual(['512Mi', '2Gi', '150Mi', null]);
  });
});

const calls: string[] = [];
let answers: Record<string, unknown> = {};
const engine = createServer((request, response) => {
  const path = decodeURIComponent(request.url ?? '').replace(/^\/v[\d.]+/, '');
  calls.push(path);
  const key = Object.keys(answers).find((item) => path.startsWith(item));
  response.writeHead(key ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(key ? answers[key] : { message: 'no such container' }));
});

beforeAll(async () => {
  await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  target.host = `http://127.0.0.1:${(engine.address() as AddressInfo).port}`;
});

afterAll(() => {
  engine.close();
});

afterEach(() => {
  calls.length = 0;
  answers = {};
});

const target = { host: '', socketPath: '', container: 'orders-api', composeProject: '', composeService: '', composeFile: '', tls: { ca: '', cert: '', serverName: '', insecure: false } };

describe('a service read over the Docker API', () => {
  it('gives limits, the reason of a stop and every container, and measures against the last reading', async () => {
    const id = 'd'.repeat(64);
    const stats = (used: number, system: number) => ({ read: new Date().toISOString(), cpu_stats: { cpu_usage: { total_usage: used }, system_cpu_usage: system, online_cpus: 2 }, precpu_stats: { cpu_usage: { total_usage: 0 }, system_cpu_usage: 1e9 }, memory_stats: { usage: 200 * MB, limit: 4096 * MB, stats: { inactive_file: 72 * MB } } });
    answers = {
      '/containers/json': [container({ Id: id, ImageID: 'sha256:1' })],
      [`/containers/${id}/json`]: inspect({ RestartCount: 2, HostConfig: { NanoCpus: 1e9, Memory: 256 * MB } }),
      [`/containers/${id}/stats`]: stats(1e9, 5e9),
    };
    const first = await dockerWorkerInfo(target);
    expect(first).toMatchObject({ reachable: true, instances: 1, ready: true, restarts: 2, cpuUtilization: 0.5, memoryUtilization: 0.5, cpuLimit: '1', memoryLimit: '256Mi', image: 'orders:1@sha256:1', note: null });
    expect(first.instanceList).toHaveLength(1);
    expect(calls.find((path) => path.includes('/stats'))).not.toContain('one-shot');
  });

  it('says that a container is not there, with names that look like it', async () => {
    answers = { '/containers/json?all=true&': [], '/containers/json?all=true': [container({ Names: ['/shop-orders-api-1'] })] };
    expect(await dockerWorkerInfo(target)).toMatchObject({ reachable: true, instances: 0, ready: false, note: { code: 'missing', detail: 'shop-orders-api-1' } });
  });

  it('keeps a container in the list when its numbers cannot be read', async () => {
    answers = { '/containers/json': [container({ Id: 'e'.repeat(64), Status: 'Up 3 minutes (unhealthy)' })] };
    expect(await dockerWorkerInfo(target)).toMatchObject({ instances: 1, cpuUtilization: null, memoryUtilization: null, ready: false, note: { code: 'unhealthy' }, cpuLimit: null });
  });
});
