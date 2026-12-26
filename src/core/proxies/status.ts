import type { StatusClass } from '../apis/derive';
import type { PromSample } from '../metrics/prometheus';
import { promBuckets, promGroup, promMax, promSum } from '../metrics/prometheus';
import type { ProxyEngine } from '../resources/kinds';

export type ClassCounts = Partial<Record<StatusClass, number>>;

export interface ProxyRouteReading {
  key: string;
  name: string;
  level: 'entry' | 'route' | 'service';
  requests: number | null;
  byClass: ClassCounts;
  bytesOut: number | null;
  meanMs: number | null;
  sessions: number | null;
  limit: number | null;
}

export interface ProxyBackendReading {
  key: string;
  pool: string;
  address: string;
  up: boolean | null;
  state: string;
  active: number | null;
  requests: number | null;
  failures: number | null;
  meanMs: number | null;
  weight: number | null;
  downSec: number | null;
}

export interface ProxyReading {
  engine: ProxyEngine;
  version: string | null;
  uptimeSec: number | null;
  connections: { active: number | null; reading: number | null; writing: number | null; waiting: number | null; limit: number | null };
  accepted: number | null;
  handled: number | null;
  requests: number | null;
  byClass: ClassCounts | null;
  bytesIn: number | null;
  bytesOut: number | null;
  buckets: Record<string, number> | null;
  durationMs: { sum: number; count: number } | null;
  workers: { busy: number; idle: number } | null;
  routes: ProxyRouteReading[];
  backends: ProxyBackendReading[];
  certificates: { name: string; validTo: number }[];
  configOk: boolean | null;
}

export function emptyReading(engine: ProxyEngine): ProxyReading {
  return {
    engine,
    version: null,
    uptimeSec: null,
    connections: { active: null, reading: null, writing: null, waiting: null, limit: null },
    accepted: null,
    handled: null,
    requests: null,
    byClass: null,
    bytesIn: null,
    bytesOut: null,
    buckets: null,
    durationMs: null,
    workers: null,
    routes: [],
    backends: [],
    certificates: [],
    configOk: null,
  };
}

const LISTED = 200;

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function classOf(code: string): StatusClass | null {
  const first = code.trim()[0];
  return first === '1' || first === '2' ? '2xx' : first === '3' ? '3xx' : first === '4' ? '4xx' : first === '5' ? '5xx' : null;
}

function classesOf(codes: Iterable<[string, number]>): ClassCounts | null {
  const out: ClassCounts = {};
  for (const [code, count] of codes) {
    const item = classOf(code);
    if (item) out[item] = (out[item] ?? 0) + count;
  }
  return Object.keys(out).length ? out : null;
}

export function parseStubStatus(text: string): ProxyReading | null {
  const active = /Active connections:\s*(\d+)/i.exec(text);
  const counters = /server accepts handled requests(?: request_time)?\s+(\d+)\s+(\d+)\s+(\d+)/i.exec(text);
  if (!active || !counters) return null;
  const states = /Reading:\s*(\d+)\s*Writing:\s*(\d+)\s*Waiting:\s*(\d+)/i.exec(text);
  return {
    ...emptyReading('nginx'),
    connections: { active: Number(active[1]), reading: number(states?.[1]), writing: number(states?.[2]), waiting: number(states?.[3]), limit: null },
    accepted: Number(counters[1]),
    handled: Number(counters[2]),
    requests: Number(counters[3]),
  };
}

interface PlusZone {
  requests?: number;
  responses?: Record<string, number>;
  received?: number;
  sent?: number;
}

interface PlusPeer {
  name?: string;
  server?: string;
  state?: string;
  active?: number;
  requests?: number;
  fails?: number;
  unavail?: number;
  response_time?: number;
  weight?: number;
  downtime?: number;
  max_conns?: number;
}

export interface NginxPlusParts {
  nginx?: { version?: string; build?: string; load_timestamp?: string } | null;
  connections?: { accepted?: number; dropped?: number; active?: number; idle?: number } | null;
  requests?: { total?: number; current?: number } | null;
  zones?: Record<string, PlusZone> | null;
  upstreams?: Record<string, { peers?: PlusPeer[] }> | null;
}

export function readNginxPlus(parts: NginxPlusParts, now: number): ProxyReading {
  const zones = Object.entries(parts.zones ?? {});
  const codes: [string, number][] = zones.flatMap(([, zone]) => Object.entries(zone.responses ?? {}).filter(([code]) => /^\dxx$/.test(code)));
  const loaded = Date.parse(parts.nginx?.load_timestamp ?? '');
  const accepted = number(parts.connections?.accepted);
  return {
    ...emptyReading('nginx_plus'),
    version: parts.nginx?.version ? `${parts.nginx.version}${parts.nginx.build ? ` (${parts.nginx.build})` : ''}` : null,
    uptimeSec: Number.isFinite(loaded) ? Math.max(0, (now - loaded) / 1000) : null,
    connections: { active: number(parts.connections?.active), reading: null, writing: null, waiting: number(parts.connections?.idle), limit: null },
    accepted,
    handled: accepted === null ? null : accepted - (parts.connections?.dropped ?? 0),
    requests: number(parts.requests?.total),
    byClass: classesOf(codes),
    bytesIn: zones.length ? zones.reduce((total, [, zone]) => total + (zone.received ?? 0), 0) : null,
    bytesOut: zones.length ? zones.reduce((total, [, zone]) => total + (zone.sent ?? 0), 0) : null,
    routes: zones.slice(0, LISTED).map(([name, zone]) => ({
      key: `entry:${name}`,
      name,
      level: 'entry' as const,
      requests: number(zone.requests),
      byClass: classesOf(Object.entries(zone.responses ?? {}).filter(([code]) => /^\dxx$/.test(code))) ?? {},
      bytesOut: number(zone.sent),
      meanMs: null,
      sessions: null,
      limit: null,
    })),
    backends: Object.entries(parts.upstreams ?? {})
      .flatMap(([pool, upstream]) =>
        (upstream.peers ?? []).map((peer) => ({
          key: `${pool}/${peer.server ?? peer.name ?? ''}`,
          pool,
          address: peer.server ?? peer.name ?? '',
          up: peer.state ? !['down', 'unavail', 'unhealthy'].includes(peer.state) : null,
          state: peer.state ?? '',
          active: number(peer.active),
          requests: number(peer.requests),
          failures: number((peer.fails ?? 0) + (peer.unavail ?? 0)),
          meanMs: number(peer.response_time),
          weight: number(peer.weight),
          downSec: peer.downtime === undefined ? null : peer.downtime / 1000,
        })),
      )
      .slice(0, LISTED),
  };
}

export function isTraefikMetric(name: string): boolean {
  return /^traefik_(entrypoint_(requests_total|request_duration_seconds_(bucket|sum|count)|requests_bytes_total|responses_bytes_total)|router_(requests_total|request_duration_seconds_(sum|count)|responses_bytes_total)|service_(requests_total|request_duration_seconds_(sum|count)|responses_bytes_total|server_up)|open_connections|config_last_reload_success|config_last_reload_failure|tls_certs_not_after)$/.test(name) || name === 'process_start_time_seconds';
}

function meanMsOf(samples: readonly PromSample[], base: string, where: (labels: Record<string, string>) => boolean): number | null {
  const sum = promSum(samples, `${base}_sum`, where);
  const count = promSum(samples, `${base}_count`, where);
  return sum !== null && count ? (sum / count) * 1000 : null;
}

function promRoutes(samples: readonly PromSample[], level: ProxyRouteReading['level'], base: string, label: string): ProxyRouteReading[] {
  const names = [...promGroup(samples, `${base}_requests_total`, label).entries()].filter(([name]) => name).sort((a, b) => b[1] - a[1]);
  return names.slice(0, LISTED).map(([name, total]) => {
    const mine = (labels: Record<string, string>) => labels[label] === name;
    const codes = samples.filter((sample) => sample.name === `${base}_requests_total` && mine(sample.labels)).map((sample): [string, number] => [sample.labels.code ?? '', sample.value]);
    return { key: `${level}:${name}`, name, level, requests: total, byClass: classesOf(codes) ?? {}, bytesOut: promSum(samples, `${base}_responses_bytes_total`, mine), meanMs: meanMsOf(samples, `${base}_request_duration_seconds`, mine), sessions: null, limit: null };
  });
}

export function readTraefik(samples: readonly PromSample[], version: string | null, now: number): ProxyReading {
  const entry = 'traefik_entrypoint';
  const started = promMax(samples, 'process_start_time_seconds');
  const codes = samples.filter((sample) => sample.name === `${entry}_requests_total`).map((sample): [string, number] => [sample.labels.code ?? '', sample.value]);
  const sum = promSum(samples, `${entry}_request_duration_seconds_sum`);
  const count = promSum(samples, `${entry}_request_duration_seconds_count`);
  const buckets = promBuckets(samples, `${entry}_request_duration_seconds`);
  const reload = { ok: promMax(samples, 'traefik_config_last_reload_success'), failed: promMax(samples, 'traefik_config_last_reload_failure') };
  return {
    ...emptyReading('traefik'),
    version,
    uptimeSec: started === null ? null : Math.max(0, now / 1000 - started),
    connections: { active: promSum(samples, 'traefik_open_connections'), reading: null, writing: null, waiting: null, limit: null },
    requests: promSum(samples, `${entry}_requests_total`),
    byClass: classesOf(codes),
    bytesIn: promSum(samples, `${entry}_requests_bytes_total`),
    bytesOut: promSum(samples, `${entry}_responses_bytes_total`),
    buckets: Object.keys(buckets).length ? buckets : null,
    durationMs: sum !== null && count !== null ? { sum: sum * 1000, count } : null,
    routes: [...promRoutes(samples, 'entry', entry, 'entrypoint'), ...promRoutes(samples, 'route', 'traefik_router', 'router'), ...promRoutes(samples, 'service', 'traefik_service', 'service')].slice(0, LISTED),
    backends: samples
      .filter((sample) => sample.name === 'traefik_service_server_up')
      .slice(0, LISTED)
      .map((sample) => ({ key: `${sample.labels.service}/${sample.labels.url}`, pool: sample.labels.service ?? '', address: sample.labels.url ?? '', up: sample.value === 1, state: sample.value === 1 ? 'up' : 'down', active: null, requests: null, failures: null, meanMs: null, weight: null, downSec: null })),
    certificates: samples
      .filter((sample) => sample.name === 'traefik_tls_certs_not_after')
      .slice(0, LISTED)
      .map((sample) => ({ name: sample.labels.cn || sample.labels.sans || sample.labels.serial || '', validTo: sample.value * 1000 })),
    configOk: reload.ok !== null && reload.ok <= 1 && reload.failed === null ? reload.ok === 1 : reload.failed !== null && reload.ok !== null ? reload.ok >= reload.failed : null,
  };
}

export function isCaddyMetric(name: string): boolean {
  return /^caddy_(http_(requests_total|requests_in_flight|request_errors_total|request_duration_seconds_(bucket|sum|count)|response_size_bytes_sum|request_size_bytes_sum)|reverse_proxy_upstreams_healthy|config_last_reload_successful)$/.test(name) || name === 'process_start_time_seconds';
}

const CADDY_ANSWERS = new Set(['reverse_proxy', 'file_server', 'static_response', 'error', 'php', 'metrics', 'acme_server']);

export function readCaddy(samples: readonly PromSample[], upstreams: { address?: string; num_requests?: number; fails?: number }[] | null, now: number): ProxyReading {
  const started = promMax(samples, 'process_start_time_seconds');
  const entry = (labels: Record<string, string>) => labels.handler === undefined || labels.handler === 'subroute' || labels.handler === '';
  const counted = samples.filter((sample) => sample.name === 'caddy_http_request_duration_seconds_count' || sample.name === 'caddy_http_requests_total');
  const handlers = new Set(counted.map((sample) => sample.labels.handler ?? ''));
  const busiest = [...handlers].map((handler): [string, number] => [handler, counted.reduce((total, sample) => (sample.labels.handler === handler ? total + sample.value : total), 0)]).sort((a, b) => b[1] - a[1])[0]?.[0];
  const answering = [...handlers].some((handler) => CADDY_ANSWERS.has(handler));
  const where = handlers.has('subroute') || handlers.has('') ? entry : answering ? (labels: Record<string, string>) => CADDY_ANSWERS.has(labels.handler ?? '') : (labels: Record<string, string>) => labels.handler === busiest;
  const codes = samples.filter((sample) => sample.name === 'caddy_http_request_duration_seconds_count' && where(sample.labels)).map((sample): [string, number] => [sample.labels.code ?? '', sample.value]);
  const buckets = promBuckets(samples, 'caddy_http_request_duration_seconds', where);
  const sum = promSum(samples, 'caddy_http_request_duration_seconds_sum', where);
  const count = promSum(samples, 'caddy_http_request_duration_seconds_count', where);
  const healthy = new Map(samples.filter((sample) => sample.name === 'caddy_reverse_proxy_upstreams_healthy').map((sample) => [sample.labels.upstream ?? '', sample.value === 1]));
  const addresses = [...new Set([...healthy.keys(), ...(upstreams ?? []).map((item) => item.address ?? '')])].filter(Boolean);
  const servers = [...new Set(samples.filter((sample) => sample.name === 'caddy_http_request_duration_seconds_count' && where(sample.labels)).map((sample) => sample.labels.server ?? ''))].filter(Boolean);
  const reload = promMax(samples, 'caddy_config_last_reload_successful');
  return {
    ...emptyReading('caddy'),
    uptimeSec: started === null ? null : Math.max(0, now / 1000 - started),
    connections: { active: promSum(samples, 'caddy_http_requests_in_flight', where), reading: null, writing: null, waiting: null, limit: null },
    requests: count ?? promSum(samples, 'caddy_http_requests_total', where),
    byClass: classesOf(codes),
    bytesIn: promSum(samples, 'caddy_http_request_size_bytes_sum', where),
    bytesOut: promSum(samples, 'caddy_http_response_size_bytes_sum', where),
    buckets: Object.keys(buckets).length ? buckets : null,
    durationMs: sum !== null && count !== null ? { sum: sum * 1000, count } : null,
    routes: servers.map((server) => {
      const mine = (labels: Record<string, string>) => labels.server === server && where(labels);
      return {
        key: `entry:${server}`,
        name: server,
        level: 'entry' as const,
        requests: promSum(samples, 'caddy_http_request_duration_seconds_count', mine),
        byClass: classesOf(samples.filter((sample) => sample.name === 'caddy_http_request_duration_seconds_count' && mine(sample.labels)).map((sample): [string, number] => [sample.labels.code ?? '', sample.value])) ?? {},
        bytesOut: promSum(samples, 'caddy_http_response_size_bytes_sum', mine),
        meanMs: meanMsOf(samples, 'caddy_http_request_duration_seconds', mine),
        sessions: null,
        limit: null,
      };
    }),
    backends: addresses.slice(0, LISTED).map((address) => {
      const live = (upstreams ?? []).find((item) => item.address === address);
      const up = healthy.has(address) ? (healthy.get(address) ?? null) : live ? (live.fails ?? 0) === 0 : null;
      return { key: `/${address}`, pool: '', address, up, state: up === null ? '' : up ? 'healthy' : 'unhealthy', active: number(live?.num_requests), requests: null, failures: null, meanMs: null, weight: null, downSec: null };
    }),
    configOk: reload === null ? null : reload === 1,
  };
}

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const head = lines.shift();
  if (!head) return [];
  const names = head.replace(/^#\s*/, '').split(',');
  return lines.map((line) => {
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (quoted) {
        if (char === '"' && line[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') {
        cells.push(cell);
        cell = '';
      } else cell += char;
    }
    cells.push(cell);
    return Object.fromEntries(names.map((name, index) => [name, cells[index] ?? '']).filter(([name]) => name));
  });
}

function haproxyClasses(row: Record<string, string>): ClassCounts {
  const out: ClassCounts = {};
  for (const code of ['1xx', '2xx', '3xx', '4xx', '5xx']) {
    const count = number(row[`hrsp_${code}`]);
    const item = classOf(code);
    if (count !== null && item) out[item] = (out[item] ?? 0) + count;
  }
  return out;
}

export function readHaproxy(csv: string): ProxyReading | null {
  const rows = parseCsv(csv).filter((row) => row.pxname && row.svname);
  if (!rows.length) return null;
  const fronts = rows.filter((row) => row.svname === 'FRONTEND');
  const backs = rows.filter((row) => row.svname === 'BACKEND');
  const servers = rows.filter((row) => row.svname !== 'FRONTEND' && row.svname !== 'BACKEND' && !/^LISTEN|^sock-/i.test(row.svname));
  const total = (list: Record<string, string>[], field: string) => {
    const values = list.map((row) => number(row[field])).filter((value): value is number => value !== null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  const byClass = fronts.map(haproxyClasses).reduce<ClassCounts>((sum, item) => {
    for (const [code, count] of Object.entries(item) as [StatusClass, number][]) sum[code] = (sum[code] ?? 0) + count;
    return sum;
  }, {});
  const route = (row: Record<string, string>, level: ProxyRouteReading['level']): ProxyRouteReading => ({
    key: `${level}:${row.pxname}`,
    name: row.pxname,
    level,
    requests: number(row.req_tot) ?? number(row.stot),
    byClass: haproxyClasses(row),
    bytesOut: number(row.bout),
    meanMs: number(row.ttime),
    sessions: number(row.scur),
    limit: number(row.slim),
  });
  return {
    ...emptyReading('haproxy'),
    connections: { active: total(fronts, 'scur'), reading: null, writing: null, waiting: total(backs, 'qcur'), limit: total(fronts, 'slim') },
    accepted: total(fronts, 'conn_tot'),
    requests: total(fronts, 'req_tot') ?? total(fronts, 'stot'),
    byClass: Object.keys(byClass).length ? byClass : null,
    bytesIn: total(fronts, 'bin'),
    bytesOut: total(fronts, 'bout'),
    routes: [...fronts.map((row) => route(row, 'entry')), ...backs.map((row) => route(row, 'service'))].slice(0, LISTED),
    backends: servers.slice(0, LISTED).map((row) => {
      const state = row.status ?? '';
      return {
        key: `${row.pxname}/${row.svname}`,
        pool: row.pxname,
        address: row.addr || row.svname,
        up: /^(UP|OPEN|no check)/i.test(state) ? true : /^(DOWN|NOLB|MAINT|DRAIN)/i.test(state) ? /^(NOLB|DRAIN)/i.test(state) : null,
        state,
        active: number(row.scur),
        requests: number(row.stot),
        failures: number((number(row.econ) ?? 0) + (number(row.eresp) ?? 0)),
        meanMs: number(row.rtime),
        weight: number(row.weight),
        downSec: number(row.downtime),
      };
    }),
  };
}

export function isEnvoyMetric(name: string): boolean {
  return /^envoy_(server_(uptime|live|days_until_first_cert_expiring|total_connections)|http_downstream_(rq_total|rq_xx|rq_completed|cx_active|cx_total|cx_rx_bytes_total|cx_tx_bytes_total|rq_time_(bucket|sum|count))|cluster_(upstream_rq_total|upstream_rq_xx|membership_healthy|membership_total|upstream_cx_active|upstream_rq_time_(sum|count)|upstream_cx_connect_fail)|listener_manager_listener_create_failure)$/.test(name);
}

interface EnvoyHost {
  address?: { socket_address?: { address?: string; port_value?: number } };
  stats?: { name?: string; value?: string | number }[];
  health_status?: Record<string, unknown> & { eds_health_status?: string };
  weight?: number;
}

export function readEnvoy(samples: readonly PromSample[], clusters: { cluster_statuses?: { name?: string; host_statuses?: EnvoyHost[] }[] } | null, version: string | null, now: number): ProxyReading {
  const http = 'envoy_http_downstream';
  const own = (labels: Record<string, string>) => labels.envoy_http_conn_manager_prefix !== 'admin';
  const label = 'envoy_http_conn_manager_prefix';
  const codes = samples.filter((sample) => sample.name === `${http}_rq_xx` && own(sample.labels)).map((sample): [string, number] => [sample.labels.envoy_response_code_class ?? '', sample.value]);
  const days = promMax(samples, 'envoy_server_days_until_first_cert_expiring');
  const sum = promSum(samples, `${http}_rq_time_sum`, own);
  const count = promSum(samples, `${http}_rq_time_count`, own);
  const buckets = promBuckets(samples, `${http}_rq_time`, own);
  const entries = [...promGroup(samples.filter((sample) => own(sample.labels)), `${http}_rq_total`, label).entries()].filter(([name]) => name);
  const pools = [...promGroup(samples, 'envoy_cluster_upstream_rq_total', 'envoy_cluster_name').entries()].filter(([name]) => name).sort((a, b) => b[1] - a[1]);
  return {
    ...emptyReading('envoy'),
    version,
    uptimeSec: promMax(samples, 'envoy_server_uptime'),
    connections: { active: promSum(samples, `${http}_cx_active`, own), reading: null, writing: null, waiting: null, limit: null },
    accepted: promSum(samples, `${http}_cx_total`, own),
    requests: promSum(samples, `${http}_rq_total`, own),
    byClass: classesOf(codes),
    bytesIn: promSum(samples, `${http}_cx_rx_bytes_total`, own),
    bytesOut: promSum(samples, `${http}_cx_tx_bytes_total`, own),
    buckets: Object.keys(buckets).length ? Object.fromEntries(Object.entries(buckets).map(([bound, value]) => [/inf/i.test(bound) ? bound : String(Number(bound) / 1000), value])) : null,
    durationMs: sum !== null && count !== null ? { sum, count } : null,
    routes: [
      ...entries.map(([name, total]) => ({
        key: `entry:${name}`,
        name,
        level: 'entry' as const,
        requests: total,
        byClass: classesOf(samples.filter((sample) => sample.name === `${http}_rq_xx` && sample.labels[label] === name).map((sample): [string, number] => [sample.labels.envoy_response_code_class ?? '', sample.value])) ?? {},
        bytesOut: promSum(samples, `${http}_cx_tx_bytes_total`, (labels) => labels[label] === name),
        meanMs: null,
        sessions: promSum(samples, `${http}_cx_active`, (labels) => labels[label] === name),
        limit: null,
      })),
      ...pools.map(([name, total]) => {
        const mine = (labels: Record<string, string>) => labels.envoy_cluster_name === name;
        const spent = promSum(samples, 'envoy_cluster_upstream_rq_time_sum', mine);
        const answered = promSum(samples, 'envoy_cluster_upstream_rq_time_count', mine);
        return {
          key: `service:${name}`,
          name,
          level: 'service' as const,
          requests: total,
          byClass: classesOf(samples.filter((sample) => sample.name === 'envoy_cluster_upstream_rq_xx' && mine(sample.labels)).map((sample): [string, number] => [sample.labels.envoy_response_code_class ?? '', sample.value])) ?? {},
          bytesOut: null,
          meanMs: spent !== null && answered ? spent / answered : null,
          sessions: promSum(samples, 'envoy_cluster_upstream_cx_active', mine),
          limit: null,
        };
      }),
    ].slice(0, LISTED),
    backends: (clusters?.cluster_statuses ?? [])
      .flatMap((cluster) =>
        (cluster.host_statuses ?? []).map((host) => {
          const socket = host.address?.socket_address;
          const address = socket?.address ? `${socket.address}:${socket.port_value ?? ''}` : '';
          const stat = (name: string) => number(host.stats?.find((item) => item.name === name)?.value);
          const { eds_health_status: eds, ...failed } = host.health_status ?? {};
          const broken = Object.keys(failed).filter((key) => failed[key] === true);
          const up = !broken.length && (!eds || eds === 'HEALTHY' || eds === 'UNKNOWN');
          return { key: `${cluster.name}/${address}`, pool: cluster.name ?? '', address, up, state: up ? 'healthy' : (broken[0] ?? eds ?? 'unhealthy'), active: stat('rq_active'), requests: stat('rq_total'), failures: stat('cx_connect_fail'), meanMs: null, weight: number(host.weight), downSec: null };
        }),
      )
      .slice(0, LISTED),
    certificates: days !== null && days < 10_000 ? [{ name: 'envoy', validTo: now + days * 86_400_000 }] : [],
  };
}

export function readApache(text: string): ProxyReading | null {
  const values = new Map(
    text
      .split('\n')
      .map((line) => /^([A-Za-z][\w /]*):\s*(.+)$/.exec(line.trim()))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => [match[1].toLowerCase(), match[2].trim()]),
  );
  const get = (name: string) => number(values.get(name));
  if (get('total accesses') === null && get('busyworkers') === null) return null;
  const board = values.get('scoreboard') ?? '';
  const count = (char: string) => board.split(char).length - 1;
  const kilobytes = get('total kbytes');
  const duration = get('total duration');
  const accesses = get('total accesses');
  const busy = get('busyworkers');
  const idle = get('idleworkers');
  return {
    ...emptyReading('apache'),
    version: values.get('serverversion') ?? null,
    uptimeSec: get('serveruptimeseconds') ?? get('uptime'),
    connections: { active: get('connstotal') ?? busy, reading: board ? count('R') : null, writing: get('connsasyncwriting') ?? (board ? count('W') : null), waiting: get('connsasynckeepalive') ?? (board ? count('K') : null), limit: board ? board.length : null },
    requests: accesses,
    bytesOut: kilobytes === null ? null : kilobytes * 1024,
    durationMs: duration !== null && accesses !== null ? { sum: duration, count: accesses } : null,
    workers: busy !== null && idle !== null ? { busy, idle } : null,
  };
}

export interface StatusAddress {
  part: 'main' | 'version' | 'upstreams' | 'clusters' | 'info' | 'plus';
  url: string;
  optional: boolean;
}

function withPath(base: URL, path: string, search = ''): string {
  return `${base.origin}${path}${search}`;
}

export function statusAddresses(engine: ProxyEngine, address: string): StatusAddress[] {
  const url = new URL(address);
  const bare = url.pathname === '/' || url.pathname === '';
  switch (engine) {
    case 'nginx_plus':
      return [{ part: 'plus', url: withPath(url, (bare ? '/api' : url.pathname).replace(/\/+$/, '')), optional: false }];
    case 'traefik':
      return [
        { part: 'main', url: withPath(url, bare ? '/metrics' : url.pathname, url.search), optional: false },
        { part: 'version', url: withPath(url, '/api/version'), optional: true },
      ];
    case 'caddy':
      return [
        { part: 'main', url: withPath(url, bare ? '/metrics' : url.pathname, url.search), optional: false },
        { part: 'upstreams', url: withPath(url, '/reverse_proxy/upstreams'), optional: true },
      ];
    case 'haproxy': {
      const path = (bare ? '/stats' : url.pathname).replace(/;.*$/, '').replace(/\/+$/, '');
      return [{ part: 'main', url: withPath(url, `${path || ''};csv`), optional: false }];
    }
    case 'envoy':
      return [
        { part: 'main', url: withPath(url, bare ? '/stats/prometheus' : url.pathname, url.search || (bare ? '?usedonly' : '')), optional: false },
        { part: 'clusters', url: withPath(url, '/clusters', '?format=json'), optional: true },
        { part: 'info', url: withPath(url, '/server_info'), optional: true },
      ];
    case 'apache':
      return [{ part: 'main', url: withPath(url, bare ? '/server-status' : url.pathname, '?auto'), optional: false }];
    default:
      return [{ part: 'main', url: url.toString(), optional: false }];
  }
}

export const DEFAULT_STATUS: Record<ProxyEngine, { port: number; path: string } | null> = {
  nginx: { port: 8080, path: '/stub_status' },
  nginx_plus: { port: 8080, path: '/api' },
  traefik: { port: 8080, path: '/metrics' },
  caddy: { port: 2019, path: '/metrics' },
  haproxy: { port: 8404, path: '/stats' },
  envoy: { port: 9901, path: '/stats/prometheus' },
  apache: { port: 80, path: '/server-status' },
  other: null,
};
