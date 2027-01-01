import type { BlockNote } from './model';
import { OWN_NAME, blockedRanges } from './model';

export interface CaddyRoute {
  '@id'?: string;
  match?: Record<string, unknown>[];
  handle?: Record<string, unknown>[];
  terminal?: boolean;
}

export interface CaddyServer {
  listen?: string[];
  routes?: CaddyRoute[] | null;
  trusted_proxies?: unknown;
}

export interface CaddyStep {
  method: 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  server: string;
}

export interface CaddyPlan {
  problem: BlockNote | null;
  notes: BlockNote[];
  steps: CaddyStep[];
  servers: string[];
}

export function caddyId(server: string): string {
  return `${OWN_NAME}-${server.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

export function caddyRoute(server: string, addresses: readonly string[], visitor: boolean): CaddyRoute {
  return {
    '@id': caddyId(server),
    match: [{ [visitor ? 'client_ip' : 'remote_ip']: { ranges: blockedRanges(addresses) } }],
    handle: [{ handler: 'static_response', abort: true }],
    terminal: true,
  };
}

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => same(item, b[index]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].every((key) => same(left[key], right[key]));
  }
  return a === b;
}

/** The calls to Caddy's own API that put one refusing route in front of the routes of every server, keep it current, or take it away. */
export function planCaddy(servers: Readonly<Record<string, CaddyServer>> | null, addresses: readonly string[]): CaddyPlan {
  const names = Object.keys(servers ?? {}).sort();
  if (!servers || !names.length) return { problem: { key: 'security.place.problem.caddyServers' }, notes: [], steps: [], servers: [] };
  const some = blockedRanges(addresses).length > 0;
  const steps: CaddyStep[] = [];
  for (const name of names) {
    const server = servers[name];
    const id = caddyId(name);
    const routes = server.routes ?? [];
    const at = routes.findIndex((route) => route['@id'] === id);
    const base = `/config/apps/http/servers/${encodeURIComponent(name)}/routes`;
    if (!some) {
      if (at >= 0) steps.push({ method: 'DELETE', path: `/id/${id}`, server: name });
      continue;
    }
    const wanted = caddyRoute(name, addresses, Boolean(server.trusted_proxies));
    if (at === 0) {
      if (!same(routes[0], wanted)) steps.push({ method: 'PATCH', path: `/id/${id}`, body: wanted, server: name });
      continue;
    }
    if (at > 0) steps.push({ method: 'DELETE', path: `/id/${id}`, server: name });
    if (server.routes) steps.push({ method: 'PUT', path: `${base}/0`, body: wanted, server: name });
    else steps.push({ method: 'PUT', path: base, body: [wanted], server: name });
  }
  const plain = names.filter((name) => !servers[name].trusted_proxies);
  return { problem: null, notes: plain.length ? [{ key: 'security.place.note.caddyVisitor', code: { lang: 'caddy', file: 'Caddyfile', text: '{\n    servers {\n        trusted_proxies static YOUR_BALANCER_NETWORK\n    }\n}' } }] : [], steps, servers: names };
}
