import type { CaddyServer } from '@/core/proxies/blocking/caddy';
import { planCaddy } from '@/core/proxies/blocking/caddy';
import { blockedRanges } from '@/core/proxies/blocking/model';
import type { ProxyConfig, ProxySecret } from '@/core/resources/kinds';
import type { Reachable } from '@/services/hosts/access';
import type { HttpOptions, HttpResult } from '@/services/net/http';
import { httpCall } from '@/services/net/http';
import { proxyHttp } from '@/services/proxies/status';
import type { Applied, PlaceLook } from './model';
import { PlaceError } from './model';

const SERVERS = '/config/apps/http/servers';
const ROUNDS = 60;

function call(target: Reachable, path: string, init: HttpOptions = {}): Promise<HttpResult> {
  const config = target.config as ProxyConfig;
  return httpCall(`${new URL(config.statusUrl).origin}${path}`, { ...proxyHttp(config, target.secret as ProxySecret), ...init });
}

function saidBy(answer: HttpResult): string {
  try {
    return (JSON.parse(answer.body) as { error?: string }).error ?? String(answer.status);
  } catch {
    return `${answer.status} ${answer.body.trim().slice(0, 200)}`.trim();
  }
}

async function serversOf(target: Reachable): Promise<{ servers: Record<string, CaddyServer> | null; tag: string | null }> {
  const answer = await call(target, SERVERS);
  if (answer.status === 401 || answer.status === 403) throw new PlaceError({ key: 'security.place.problem.forbidden', params: { said: saidBy(answer) } });
  if (answer.status < 200 || answer.status >= 300) return { servers: null, tag: null };
  return { servers: JSON.parse(answer.body || 'null') as Record<string, CaddyServer> | null, tag: answer.headers.etag ?? null };
}

export async function lookCaddy(target: Reachable, addresses: readonly string[]): Promise<PlaceLook> {
  const { servers } = await serversOf(target);
  const plan = planCaddy(servers, addresses);
  const added = blockedRanges(addresses);
  return {
    where: plan.servers,
    problem: plan.problem,
    notes: plan.notes,
    changes: plan.steps.map((step) => ({ where: step.server, path: `${SERVERS}/${step.server}/routes`, added: step.method === 'DELETE' ? [] : added, fresh: step.method !== 'PATCH' && step.method !== 'DELETE', gone: step.method === 'DELETE' })),
    test: null,
    reload: null,
  };
}

/** One change at a time, each on what was just read, so that nothing somebody else changes in between is overwritten. */
export async function applyCaddy(target: Reachable, addresses: readonly string[]): Promise<Applied> {
  let changed = false;
  for (let round = 0; round < ROUNDS; round += 1) {
    const { servers, tag } = await serversOf(target);
    const plan = planCaddy(servers, addresses);
    if (plan.problem) throw new PlaceError(plan.problem);
    const step = plan.steps[0];
    if (!step) return { settled: true, changed, notes: plan.notes };
    const answer = await call(target, step.path, {
      method: step.method,
      timeoutMs: 30_000,
      headers: { 'content-type': 'application/json', ...(tag ? { 'if-match': tag } : {}) },
      ...(step.body === undefined ? {} : { body: JSON.stringify(step.body) }),
    });
    if (answer.status === 412) continue;
    if (answer.status < 200 || answer.status >= 300) throw new PlaceError({ key: 'security.place.problem.refused', params: { command: 'Caddy', said: saidBy(answer) } });
    changed = true;
  }
  throw new PlaceError({ key: 'security.place.problem.busy' });
}

export async function clearCaddy(target: Reachable): Promise<void> {
  const { servers } = await serversOf(target);
  if (servers && planCaddy(servers, []).steps.length) await applyCaddy(target, []);
}
