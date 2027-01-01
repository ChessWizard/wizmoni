import type { FileChange, FilePlan, ProxyFiles } from '@/core/proxies/blocking/model';
import { OWN_NAME, folderOf } from '@/core/proxies/blocking/model';
import { planApache } from '@/core/proxies/blocking/apache';
import { planHaproxy } from '@/core/proxies/blocking/haproxy';
import { planNginx } from '@/core/proxies/blocking/nginx';
import { planTraefik } from '@/core/proxies/blocking/traefik';
import type { ProxyConfig, ProxyEngine, ProxySecret } from '@/core/resources/kinds';
import { dockerExec, dockerInspect, dockerPut, dockerSend, dockerSignal } from '@/services/docker/engine';
import type { Reachable } from '@/services/hosts/access';
import { httpCall } from '@/services/net/http';
import type { LiveProxy } from '@/services/proxies/live';
import { liveProxies } from '@/services/proxies/live';
import { proxyHttp } from '@/services/proxies/status';
import type { Applied, PlaceLook } from './model';
import { PlaceError, plannedChange, reloadText, uniqueNotes } from './model';

const ROOT = '0';
const DRAFT = `.${OWN_NAME}-draft`;
const SAID_LINES = 8;

export const pauses = { reload: 1_500, traefik: 1_000 };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type Planner = (source: ProxyFiles, addresses: readonly string[] | null, version: string) => FilePlan;

export function plannerOf(engine: ProxyEngine): Planner | null {
  switch (engine) {
    case 'nginx':
    case 'nginx_plus':
      return planNginx;
    case 'haproxy':
      return planHaproxy;
    case 'apache':
      return planApache;
    case 'traefik':
      return planTraefik;
    default:
      return null;
  }
}

function saidBy(output: string): string {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  const own = lines.filter((line) => /^nginx: /.test(line));
  return (own.length ? own : lines).slice(-SAID_LINES).join('\n');
}

async function run(target: Reachable, live: LiveProxy, command: readonly string[]): Promise<{ code: number; output: string }> {
  return dockerExec(target.docker!, target.platformSecret, live.id, command, { user: ROOT });
}

async function must(target: Reachable, live: LiveProxy, command: readonly string[]): Promise<void> {
  const { code, output } = await run(target, live, command);
  if (code !== 0) throw new PlaceError({ key: 'security.place.problem.command', params: { command: command.join(' '), said: saidBy(output) || String(code) } });
}

async function write(target: Reachable, live: LiveProxy, change: Pick<FileChange, 'path' | 'own'>, text: string | null): Promise<void> {
  if (text === null) return must(target, live, ['rm', '-f', change.path]);
  const folder = folderOf(change.path);
  const name = change.own ? change.path.slice(change.path.lastIndexOf('/') + 1) : DRAFT;
  await dockerPut(target.docker!, target.platformSecret, live.id, folder, [{ name, data: new TextEncoder().encode(text), mode: change.own ? 0o644 : 0o600 }]);
  if (change.own) return;
  try {
    await must(target, live, ['cp', `${folder}/${DRAFT}`, change.path]);
  } finally {
    await run(target, live, ['rm', '-f', `${folder}/${DRAFT}`]).catch(() => undefined);
  }
}

async function tried(target: Reachable, live: LiveProxy, plan: FilePlan): Promise<void> {
  if (!plan.test) return;
  const { code, output } = await run(target, live, plan.test);
  if (code !== 0) throw new PlaceError({ key: 'security.place.problem.refused', params: { command: plan.test.join(' '), said: saidBy(output) } });
  if (plan.shows && !output.includes(plan.shows)) throw new PlaceError({ key: 'security.place.problem.notRead', params: { file: plan.own[0] ?? '' } });
}

async function reloaded(target: Reachable, live: LiveProxy, plan: FilePlan): Promise<void> {
  if ('itself' in plan.reload) return;
  if ('command' in plan.reload) await must(target, live, plan.reload.command);
  else await dockerSignal(target.docker!, target.platformSecret, live.id, plan.reload.signal);
  await pause(pauses.reload);
  const now = await dockerInspect(target.docker!, target.platformSecret, live.id);
  if (now.State?.Running === true && (now.State.StartedAt ?? '') === live.startedAt) return;
  throw new PlaceError({ key: 'security.place.problem.stopped', params: { name: live.name } }, true);
}

/** Writes, tries, loads and looks again; whatever goes wrong on the way, the files are put back as they were. */
async function change(target: Reachable, live: LiveProxy, plan: FilePlan, seen: () => Promise<void> = () => Promise.resolve()): Promise<void> {
  const written: FileChange[] = [];
  try {
    for (const item of plan.changes) {
      written.push(item);
      await write(target, live, item, item.after);
    }
    await tried(target, live, plan);
    await reloaded(target, live, plan);
    await seen();
  } catch (error) {
    let left: string | null = null;
    for (const item of written.reverse()) await write(target, live, item, item.before).catch(() => (left = item.path));
    if (error instanceof PlaceError && error.problem.key === 'security.place.problem.stopped') {
      const now = await dockerInspect(target.docker!, target.platformSecret, live.id).catch(() => null);
      if (now?.State?.Running === false) await dockerSend<null>(target.docker!, target.platformSecret, `/containers/${encodeURIComponent(live.id)}/start`, { method: 'POST' }).catch(() => undefined);
    }
    if (left) throw new PlaceError({ key: 'security.place.problem.notRestored', params: { file: left, name: live.name } }, true);
    throw error;
  }
}

async function seenByTraefik(target: Reachable, addresses: readonly string[]): Promise<void> {
  const config = target.config as ProxyConfig;
  if (!config.statusUrl || !addresses.length) return;
  const url = `${new URL(config.statusUrl).origin}/api/http/routers/${encodeURIComponent(`${OWN_NAME}@file`)}`;
  for (let round = 0; round < 6; round += 1) {
    await pause(pauses.traefik);
    const answer = await httpCall(url, proxyHttp(config, target.secret as ProxySecret)).catch(() => null);
    if (!answer || (answer.status !== 200 && answer.status !== 404)) return;
    if (answer.status === 200) {
      const router = JSON.parse(answer.body) as { status?: string; error?: string[] };
      if (router.status !== 'disabled') return;
      throw new PlaceError({ key: 'security.place.problem.refused', params: { command: 'Traefik', said: (router.error ?? []).join('\n') } });
    }
  }
  throw new PlaceError({ key: 'security.place.problem.traefikUnseen' });
}

async function plansFor(target: Reachable, addresses: readonly string[] | null): Promise<{ live: LiveProxy; plan: FilePlan }[]> {
  const planner = plannerOf((target.config as ProxyConfig).engine);
  if (!planner) throw new PlaceError({ key: 'security.place.problem.engine' });
  return (await liveProxies(target)).map((live) => ({ live, plan: planner(live.source, addresses, live.version) }));
}

function layerNotes(plans: readonly { live: LiveProxy; plan: FilePlan }[]): FilePlan['notes'] {
  const inside = plans.some(({ live, plan }) => plan.own.some((path) => !live.kept(path)));
  return inside ? [{ key: 'security.place.note.inside' }] : [];
}

export async function lookDocker(target: Reachable, addresses: readonly string[]): Promise<PlaceLook> {
  const plans = await plansFor(target, addresses);
  const first = plans[0]?.plan;
  return {
    where: plans.map(({ live }) => live.name),
    problem: plans.length ? (plans.map(({ plan }) => plan.problem).find(Boolean) ?? null) : { key: 'security.place.problem.noContainer' },
    notes: uniqueNotes([...plans.flatMap(({ plan }) => plan.notes), ...layerNotes(plans)]),
    changes: plans.flatMap(({ live, plan }) => plan.changes.map((item) => plannedChange(live.name, item))),
    test: first?.test?.join(' ') ?? null,
    reload: first ? reloadText(first.reload) : null,
  };
}

export async function applyDocker(target: Reachable, addresses: readonly string[], force: boolean): Promise<Applied> {
  const plans = await plansFor(target, addresses);
  if (!plans.length) throw new PlaceError({ key: 'security.place.problem.noContainer' });
  const refusal = plans.map(({ plan }) => plan.problem).find(Boolean);
  if (refusal) throw new PlaceError(refusal);
  const seen = () => ((target.config as ProxyConfig).engine === 'traefik' ? seenByTraefik(target, addresses) : Promise.resolve());
  for (const { live, plan } of plans) if (plan.changes.length || force) await change(target, live, plan, seen);
  if (!force && plans.every(({ plan }) => !plan.changes.length)) await seen();
  return { settled: true, changed: plans.some(({ plan }) => plan.changes.length > 0), notes: uniqueNotes([...plans.flatMap(({ plan }) => plan.notes), ...layerNotes(plans)]) };
}

export async function clearDocker(target: Reachable): Promise<void> {
  for (const { live, plan } of await plansFor(target, null)) if (!plan.problem && plan.changes.length) await change(target, live, plan);
}
