import type { ApiConfig, ClickHouseConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, WebappConfig, ZitadelConfig } from '@/core/resources/kinds';
import { isHttpAddress } from '@/core/resources/kinds';
import type { ResourceDerived } from '@/core/resources/derived';
import type { CheckOutcome, ScanDepth } from '@/core/security/checks';
import { skipped } from '@/core/security/checks';
import type { ZitadelFacts } from '@/core/security/products';
import { adminOutcome, publicRunOutcome, rateLimitOutcome, versionOutcomes, zitadelOutcomes } from '@/core/security/products';
import type { RuntimeFacts } from '@/core/security/runtime';
import { cloudRunFacts, dockerFacts, identityOutcome, instanceFacts, instanceOutcomes, podFacts, runtimeOutcomes } from '@/core/security/runtime';
import type { ProbeFound, SiteFacts } from '@/core/security/sites';
import { FOREIGN_ORIGIN, PROBE_BYTES, SCAN_AGENT, SITE_PROBES, siteOutcomes } from '@/core/security/sites';
import type { ClickHouseUser, NatsFacts, PostgresAccessRule } from '@/core/security/stores';
import { addressOutcome, clickhouseOutcomes, natsOutcomes, postgresOutcomes, redisOutcomes, transportOutcome } from '@/core/security/stores';
import type { VersionProduct } from '@/core/security/versions';
import { describeError } from '@/core/format/errors';
import { varzSchema } from '@/core/nats/monitor';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { containersOf, dockerGet } from '@/services/docker/engine';
import { gcpFetch } from '@/services/gcp/auth';
import { cloudRunPath, cloudRunResource } from '@/services/gcp/run';
import type { Reachable } from '@/services/hosts/access';
import { workloadOf } from '@/services/kubernetes/api';
import { stateOf } from '@/services/live/views';
import { monitorAccess } from '@/services/nats/monitor';
import { isPublicHost } from '@/services/net/address';
import { dialTls, isTunnelledUrl } from '@/services/net/dial';
import type { TlsMaterial } from '@/services/net/http';
import { httpCall, httpJson } from '@/services/net/http';
import { postgresAccess, withClient } from '@/services/postgres/client';
import { proxyConfigReadable, readProxyConfig } from '@/services/proxies/config';
import { RespError, redisCommands } from '@/services/redis/client';
import { inBatches } from '@/services/webapps/read';
import { listAdmins, searchTokens } from '@/services/zitadel/directory';
import { readPolicies } from '@/services/zitadel/monitor';

export interface GatherContext {
  target: Reachable;
  now: number;
  depth: ScanDepth;
  marker: string;
  chosen: ReadonlySet<string>;
}

export interface Gatherer {
  keys: readonly string[];
  run: (context: GatherContext) => Promise<CheckOutcome[]>;
}

function scanAgent(context: GatherContext): string {
  return `${SCAN_AGENT}/${context.marker}`;
}

async function outsideOf(url: string): Promise<boolean | null> {
  if (isTunnelledUrl(url)) return false;
  return isPublicHost(url);
}

function hostText(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

interface StoreAddress {
  url: string;
  shown: string;
  encrypted: boolean;
}

function storeAddress(target: Reachable): StoreAddress | null {
  switch (target.kind) {
    case 'postgres': {
      const config = target.config as PostgresConfig;
      const shown = `${hostText(config.address)}:${config.port}`;
      return { url: `tcp://${shown}`, shown, encrypted: config.sslMode === 'require' || config.sslMode === 'verify-full' };
    }
    case 'redis': {
      const config = target.config as RedisConfig;
      if (!config.address) return null;
      const url = new URL(config.address);
      return { url: `tcp://${url.host}`, shown: url.host, encrypted: url.protocol === 'rediss:' };
    }
    case 'clickhouse': {
      const url = new URL((target.config as ClickHouseConfig).url);
      return { url: url.toString(), shown: url.host, encrypted: url.protocol === 'https:' };
    }
    case 'nats': {
      const config = target.config as NatsConfig;
      const first = config.serverUrl.split(',')[0].trim();
      const url = new URL(first ? (/^[a-z]+:\/\//i.test(first) ? first : `nats://${first}`) : config.monitorUrl);
      return { url: `tcp://${url.host}`, shown: url.host, encrypted: url.protocol === 'tls:' || url.protocol === 'wss:' };
    }
    default:
      return null;
  }
}

const TOOLS = /^(psql|pgadmin|dbeaver|datagrip|navicat|tableplus|beekeeper|pg_dump|pg_dumpall|pg_basebackup|walreceiver|wizmoni)/i;

async function readPostgres(target: Reachable) {
  const config = target.config as PostgresConfig;
  const secret = target.secret as { password?: string; key?: string };
  return withClient(postgresAccess(config, secret), async (client) => {
    const maybe = async <T>(sql: string, map: (rows: Record<string, unknown>[]) => T): Promise<T | null> => {
      try {
        return map((await client.query(sql)).rows as Record<string, unknown>[]);
      } catch {
        return null;
      }
    };
    const settings = (await maybe(`SELECT name, setting FROM pg_settings WHERE name IN ('password_encryption', 'log_connections', 'ssl')`, (rows) => Object.fromEntries(rows.map((row) => [String(row.name), String(row.setting ?? '')])))) ?? {};
    const rules = await maybe(
      `SELECT type, database, user_name, address, netmask, auth_method FROM pg_hba_file_rules WHERE error IS NULL`,
      (rows) =>
        rows.map(
          (row): PostgresAccessRule => ({
            type: String(row.type),
            databases: Array.isArray(row.database) ? row.database.map(String) : [],
            users: Array.isArray(row.user_name) ? row.user_name.map(String) : [],
            address: row.address === null ? null : String(row.address),
            mask: row.netmask === null ? null : String(row.netmask),
            method: String(row.auth_method),
          }),
        ),
    );
    const roles = await maybe(`SELECT rolname, rolsuper, rolcanlogin FROM pg_roles WHERE rolname !~ '^pg_'`, (rows) => rows.map((row) => ({ name: String(row.rolname), superuser: row.rolsuper === true, login: row.rolcanlogin === true })));
    const weakUsers = await maybe(`SELECT rolname FROM pg_authid WHERE rolpassword LIKE 'md5%'`, (rows) => rows.map((row) => String(row.rolname)));
    const clients = await maybe(
      `SELECT a.usename, coalesce(a.application_name, '') AS app, r.rolsuper, count(*)::int AS n FROM pg_stat_activity a JOIN pg_roles r ON r.rolname = a.usename WHERE a.backend_type = 'client backend' AND a.pid <> pg_backend_pid() GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 200`,
      (rows) => rows.map((row) => ({ user: String(row.usename), application: String(row.app), superuser: row.rolsuper === true, count: Number(row.n) })).filter((row) => !TOOLS.test(row.application)),
    );
    const link = await maybe(`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`, (rows) => (rows[0] ? rows[0].ssl === true : null));
    const plainClients = await maybe(
      `SELECT count(*)::int AS n FROM pg_stat_ssl s JOIN pg_stat_activity a USING (pid) WHERE s.ssl IS FALSE AND a.pid <> pg_backend_pid() AND a.client_addr IS NOT NULL AND NOT (a.client_addr <<= '127.0.0.0/8'::inet OR a.client_addr = '::1'::inet)`,
      (rows) => Number(rows[0]?.n ?? 0),
    );
    const databases = (await maybe(`SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT') ORDER BY pg_database_size(datname) DESC LIMIT 10`, (rows) => rows.map((row) => String(row.datname)))) ?? [config.database];
    return { settings, rules, roles, weakUsers, clients, link, plainClients, databases };
  });
}

async function openSchemasOf(target: Reachable, databases: readonly string[]): Promise<string[] | null> {
  const config = target.config as PostgresConfig;
  const secret = target.secret as { password?: string; key?: string };
  let read = 0;
  const open: string[] = [];
  for (const database of databases) {
    try {
      const found = await withClient(postgresAccess(config, secret, database), async (client) => (await client.query(`SELECT has_schema_privilege('public', 'public', 'CREATE') AS open`)).rows[0]?.open === true, 5_000);
      read += 1;
      if (found) open.push(database);
    } catch {
      continue;
    }
  }
  return read ? open : null;
}

const POSTGRES_KEYS = ['security.postgres.trust', 'security.postgres.anywhere', 'security.postgres.weak_hash', 'security.postgres.superusers', 'security.postgres.public_schema', 'security.postgres.logging'];

async function postgresGather(context: GatherContext): Promise<CheckOutcome[]> {
  const { target, chosen } = context;
  const address = storeAddress(target)!;
  const [facts, outside] = await Promise.all([readPostgres(target), outsideOf(address.url)]);
  const openSchemas = chosen.has('security.postgres.public_schema') ? await openSchemasOf(target, facts.databases) : null;
  return [
    ...postgresOutcomes({ settings: facts.settings, rules: facts.rules, roles: facts.roles, weakUsers: facts.weakUsers, clients: facts.clients, plainClients: facts.plainClients, openSchemas }, outside),
    addressOutcome({ address: address.shown, outside, encrypted: facts.link === true, tunnelled: isTunnelledUrl(address.url) }),
    transportOutcome({ encrypted: facts.link ?? address.encrypted, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: facts.settings.ssl ? facts.settings.ssl === 'on' : null, plainClients: facts.plainClients, address: address.shown }),
  ];
}

function pairs(value: unknown): Record<string, string> {
  const list = Array.isArray(value) ? value : [];
  const out: Record<string, string> = {};
  for (let index = 0; index + 1 < list.length; index += 2) out[String(list[index])] = String(list[index + 1]);
  return out;
}

async function redisAnswersAnyone(config: RedisConfig, key: string | undefined): Promise<boolean | null> {
  try {
    const { replies } = await redisCommands({ ...config, username: '' }, { key }, [['PING']]);
    return !(replies[0] instanceof RespError) && replies[0] === 'PONG';
  } catch (error) {
    return error instanceof RespError ? false : null;
  }
}

async function redisGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as RedisConfig;
  const secret = target.secret as { password?: string; key?: string };
  const address = storeAddress(target);
  if (!address) return [];
  const outside = await outsideOf(address.url);
  const [mode, bind, who, account] = (await redisCommands(config, secret, [['CONFIG', 'GET', 'protected-mode'], ['CONFIG', 'GET', 'bind'], ['ACL', 'WHOAMI'], ['ACL', 'GETUSER', 'default']])).replies;
  const user = account instanceof RespError ? null : pairs(account);
  const flags = Array.isArray(account) ? account[account.indexOf('flags') + 1] : null;
  const answersAnyone = await redisAnswersAnyone(config, secret.key);
  return [
    ...redisOutcomes(
      {
        answersAnyone,
        protectedMode: mode instanceof RespError ? null : (pairs(mode)['protected-mode'] ?? null),
        bind: bind instanceof RespError ? null : (pairs(bind).bind ?? null),
        account: user && Object.keys(user).length ? { name: 'default', enabled: Array.isArray(flags) ? flags.includes('on') : true, open: Array.isArray(flags) && flags.includes('nopass'), commands: user.commands ?? '', keys: user.keys ?? '' } : null,
        signedInAs: who instanceof RespError || who === null ? null : String(who),
      },
      outside,
    ),
    addressOutcome({ address: address.shown, outside, encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url) }),
    transportOutcome({ encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: null, plainClients: null, address: address.shown }),
  ];
}

function listOf(value: unknown): string[] {
  return (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]).map(String).filter(Boolean);
}

async function clickhouseGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as ClickHouseConfig;
  const access = clickhouseAccess(config, target.secret);
  const address = storeAddress(target)!;
  const outside = await outsideOf(address.url);
  const users = await chQuery<{ name: string; auth_type: unknown; host_ip: unknown; host_names: unknown; host_names_like: unknown; host_names_regexp: unknown }>(access, 'SELECT name, auth_type, host_ip, host_names, host_names_like, host_names_regexp FROM system.users')
    .then((result) => result.rows.map((row): ClickHouseUser => ({ name: row.name, auth: listOf(row.auth_type), networks: [...listOf(row.host_ip), ...listOf(row.host_names), ...listOf(row.host_names_like), ...listOf(row.host_names_regexp)] })))
    .catch(() => null);
  const answersAnyone = await httpCall(`${config.url.replace(/\/+$/, '')}/?query=${encodeURIComponent('SELECT 1')}`, { tls: access.tls, timeoutMs: 5_000, maxBytes: 4_096, cut: true })
    .then((answer) => answer.status === 200 && answer.body.trim() === '1')
    .catch(() => null);
  const logs = await chQuery<{ name: string }>(access, `SELECT name FROM system.tables WHERE database = 'system' AND name IN ('query_log', 'session_log')`)
    .then((result) => new Set(result.rows.map((row) => row.name)))
    .catch(() => null);
  const logging = await chQuery<{ value: string }>(access, `SELECT value FROM system.settings WHERE name = 'log_queries'`)
    .then((result) => result.rows[0]?.value !== '0')
    .catch(() => true);
  return [
    ...clickhouseOutcomes({ users, answersAnyone, queryLog: logs ? logs.has('query_log') && logging : null, sessionLog: logs ? logs.has('session_log') : null }, outside),
    addressOutcome({ address: address.shown, outside, encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url) }),
    transportOutcome({ encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: null, plainClients: null, address: address.shown }),
  ];
}

interface VarzDoors {
  cluster?: { cluster_port?: number; addr?: string; tls_required?: boolean };
  gateway?: { port?: number; host?: string; tls_required?: boolean };
  leaf?: { port?: number; host?: string; tls_required?: boolean };
  mqtt?: { port?: number; host?: string; tls_timeout?: number; no_auth_user?: string };
  websocket?: { port?: number; host?: string; no_tls?: boolean };
}

async function natsGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as NatsConfig;
  const access = monitorAccess(config, target.secret);
  const base = access.base.endsWith('/') ? access.base : `${access.base}/`;
  const raw = await httpJson<unknown>(new URL('varz', base).toString(), { auth: access.auth, tls: access.tls, timeoutMs: 8_000 });
  const varz = varzSchema.parse(raw);
  const doors = raw as VarzDoors;
  const facts: NatsFacts = {
    authRequired: varz.auth_required,
    tlsRequired: varz.tls_required,
    monitorOpen: await outsideOf(config.monitorUrl),
    doors: [
      ...(doors.cluster?.cluster_port ? [{ name: 'cluster', port: doors.cluster.cluster_port, host: doors.cluster.addr ?? '', tls: doors.cluster.tls_required === true }] : []),
      ...(doors.gateway?.port ? [{ name: 'gateway', port: doors.gateway.port, host: doors.gateway.host ?? '', tls: doors.gateway.tls_required === true }] : []),
      ...(doors.leaf?.port ? [{ name: 'leafnodes', port: doors.leaf.port, host: doors.leaf.host ?? '', tls: doors.leaf.tls_required === true }] : []),
      ...(doors.websocket?.port ? [{ name: 'websocket', port: doors.websocket.port, host: doors.websocket.host ?? '', tls: doors.websocket.no_tls !== true }] : []),
    ],
  };
  const address = storeAddress(target)!;
  const outside = config.serverUrl ? await outsideOf(address.url) : null;
  const out = natsOutcomes(facts, outside ?? facts.monitorOpen);
  if (config.serverUrl) out.push(addressOutcome({ address: address.shown, outside, encrypted: address.encrypted || varz.tls_required, tunnelled: isTunnelledUrl(address.url) }), transportOutcome({ encrypted: address.encrypted || varz.tls_required, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: varz.tls_required, plainClients: null, address: address.shown }));
  else out.push(skipped('security.address.public', 'noAddress'), skipped('security.transport.plain', 'noAddress'));
  return out;
}

export function sitesOf(target: Reachable): string[] {
  switch (target.kind) {
    case 'webapp':
      return [(target.config as WebappConfig).url || (target.config as WebappConfig).health.target].filter((url) => isHttpAddress(url));
    case 'proxy':
      return (target.config as ProxyConfig).sites.map((site) => site.url).filter((url) => isHttpAddress(url)).slice(0, 10);
    case 'api':
      return [(target.config as ApiConfig).health.target].filter((url) => isHttpAddress(url));
    case 'zitadel':
      return [(target.config as ZitadelConfig).url];
    case 'endpoint': {
      const url = (target.config as { target: string }).target;
      return isHttpAddress(url) ? [url] : [];
    }
    default:
      return [];
  }
}

function siteTls(target: Reachable): TlsMaterial {
  const config = target.config as { siteTls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean }; tls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean }; health?: { tls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean } } };
  const tls = config.siteTls ?? config.health?.tls ?? config.tls ?? {};
  return { ca: tls.ca, cert: tls.cert, serverName: tls.serverName, insecure: true, key: target.secret.healthKey ?? target.secret.key };
}

function oldProtocols(url: string): Promise<string[] | null> {
  const place = new URL(url);
  const port = Number(place.port) || 443;
  const host = place.hostname.replace(/^\[|\]$/g, '');
  const accepts = (version: 'TLSv1' | 'TLSv1.1') =>
    new Promise<boolean | null>((resolve) => {
      let settled = false;
      const done = (value: boolean | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(value);
      };
      const timer = setTimeout(() => done(null), 6_000);
      const socket = dialTls({ host, port }, { servername: /^[\d.:]+$/.test(host) ? undefined : host, minVersion: version, maxVersion: version, ciphers: 'DEFAULT:@SECLEVEL=0', rejectUnauthorized: false });
      socket.once('secureConnect', () => done(true));
      socket.once('error', (error: NodeJS.ErrnoException) => done(/^(ECONN|ENOTFOUND|EAI|ETIMEDOUT|EHOST)/.test(error.code ?? '') ? null : false));
    });
  return Promise.all([accepts('TLSv1'), accepts('TLSv1.1')]).then(([one, two]) => (one === null && two === null ? null : [...(one ? ['TLS 1.0'] : []), ...(two ? ['TLS 1.1'] : [])]));
}

async function plainAnswer(url: string, agent: string): Promise<SiteFacts['plain']> {
  const place = new URL(url);
  if (place.port && place.port !== '443') return null;
  try {
    const answer = await httpCall(`http://${place.hostname}${place.pathname}`, { headers: { 'user-agent': agent }, timeoutMs: 5_000, maxBytes: 4_096, cut: true });
    return { status: answer.status, location: String(answer.headers.location ?? '') };
  } catch {
    return 'closed';
  }
}

async function probesOf(url: string, target: Reachable, agent: string): Promise<SiteFacts['probes']> {
  const base = new URL(url);
  const tls = siteTls(target);
  const found: ProbeFound[] = [];
  let failures = 0;
  await inBatches(SITE_PROBES, 4, async (probe) => {
    try {
      const answer = await httpCall(`${base.origin}${probe.path}`, { method: probe.method, headers: { 'user-agent': agent, accept: '*/*' }, tls, timeoutMs: 6_000, maxBytes: PROBE_BYTES, cut: true });
      if (probe.hit({ status: answer.status, headers: answer.headers, body: answer.body })) found.push({ id: probe.id, check: probe.check, path: probe.path, severity: probe.severity });
    } catch {
      failures += 1;
    }
  });
  return { found, asked: SITE_PROBES.length, failed: failures };
}

async function readSite(url: string, target: Reachable, context: GatherContext): Promise<SiteFacts> {
  const agent = scanAgent(context);
  const tls = siteTls(target);
  const outside = await outsideOf(url);
  const deep = context.depth === 'deep' && target.kind !== 'endpoint' && SITE_PROBES.some((probe) => context.chosen.has(probe.check));
  let current = url;
  try {
    let answer = await httpCall(current, { headers: { 'user-agent': agent, origin: FOREIGN_ORIGIN, accept: 'text/html, */*' }, tls, timeoutMs: 10_000, maxBytes: 512 * 1024, cut: true });
    for (let hop = 0; hop < 3 && answer.status >= 300 && answer.status < 400 && answer.headers.location; hop += 1) {
      const next = new URL(String(answer.headers.location), current);
      if (next.hostname !== new URL(current).hostname) break;
      current = next.toString();
      answer = await httpCall(current, { headers: { 'user-agent': agent, origin: FOREIGN_ORIGIN, accept: 'text/html, */*' }, tls, timeoutMs: 10_000, maxBytes: 512 * 1024, cut: true });
    }
    const secure = current.startsWith('https:');
    return {
      url: current,
      outside,
      error: null,
      status: answer.status,
      headers: answer.headers,
      plain: secure && context.chosen.has('security.web.https') ? await plainAnswer(current, agent) : null,
      oldProtocols: secure && context.chosen.has('security.web.tls') ? await oldProtocols(current) : null,
      probes: deep ? await probesOf(current, target, agent) : null,
    };
  } catch (error) {
    return { url, outside, error: describeError(error).slice(0, 300), status: null, headers: {}, plain: null, oldProtocols: null, probes: null };
  }
}

async function siteGather(context: GatherContext): Promise<CheckOutcome[]> {
  const urls = sitesOf(context.target);
  const facts = await inBatches(urls, 3, (url) => readSite(url, context.target, context));
  return siteOutcomes(context.target.kind, facts, context.chosen);
}

async function runtimeFacts(target: Reachable): Promise<{ facts: RuntimeFacts[]; extra: CheckOutcome[] } | null> {
  const { host } = target;
  if (target.docker) {
    const containers = await containersOf(target.docker, target.platformSecret);
    const running = containers.filter((item) => item.State === 'running');
    const picked = (running.length ? running : containers).slice(0, 5);
    const facts = await Promise.all(picked.map(async (item) => dockerFacts(await dockerGet<unknown>(target.docker!, target.platformSecret, `/containers/${encodeURIComponent(item.Id)}/json`))));
    return { facts, extra: [skipped('security.run.identity', 'platform')] };
  }
  if (target.kube) {
    const workload = await workloadOf(target.kube, target.platformSecret);
    return { facts: podFacts(workload.spec?.template?.spec, workload.metadata?.name ?? target.name), extra: [skipped('security.run.identity', 'platform')] };
  }
  if (host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool') {
    const kind = host.type === 'cloud_run_service' ? 'service' : 'workerPool';
    const service = await cloudRunResource(target.credentialId, host, kind);
    const template = (service.template ?? {}) as { serviceAccount?: string };
    const extra: CheckOutcome[] = [identityOutcome(template.serviceAccount ?? '', true, true)];
    if (target.kind === 'worker') {
      if (kind === 'workerPool') extra.push(skipped('security.run.public', 'platform'));
      else {
        const ingress = (service.ingress as string | undefined) ?? 'INGRESS_TRAFFIC_ALL';
        const anyone = await gcpFetch<{ bindings?: { role: string; members?: string[] }[] }>(target.credentialId, `https://run.googleapis.com/v2/${cloudRunPath(host, kind)}:getIamPolicy`, { quotaProject: host.project })
          .then((policy) => (policy.bindings ?? []).some((binding) => /run\.(invoker|admin)$/.test(binding.role) && (binding.members ?? []).some((member) => member === 'allUsers' || member === 'allAuthenticatedUsers')))
          .catch(() => null);
        extra.push(publicRunOutcome({ ingressAll: ingress === 'INGRESS_TRAFFIC_ALL', anyone }));
      }
    }
    return { facts: cloudRunFacts(service), extra };
  }
  if (host.type === 'gce') {
    const instance = await gcpFetch<unknown>(target.credentialId, `https://compute.googleapis.com/compute/v1/projects/${host.project}/zones/${host.zone}/instances/${host.instance}`, { quotaProject: host.project });
    return { facts: [], extra: instanceOutcomes(target.kind, instanceFacts(instance)) };
  }
  return null;
}

async function runtimeGather(context: GatherContext): Promise<CheckOutcome[]> {
  const read = await runtimeFacts(context.target);
  if (!read) return ['security.container.privileged', 'security.container.root', 'security.container.limits', 'security.container.ports', 'security.container.env', 'security.container.image', 'security.run.identity', 'security.run.public', 'security.instance.settings'].map((key) => skipped(key, 'noHost'));
  return [...runtimeOutcomes(context.target.kind, read.facts), ...read.extra];
}

async function adminGather(context: GatherContext): Promise<CheckOutcome[]> {
  const { target } = context;
  if (target.kind === 'proxy') {
    const config = target.config as ProxyConfig;
    if (!config.statusUrl) return [skipped('security.admin.open', 'noAddress')];
    const outside = await outsideOf(config.statusUrl);
    const answers = await httpCall(config.statusUrl, { headers: { 'user-agent': scanAgent(context) }, tls: siteTls(target), timeoutMs: 6_000, maxBytes: 64 * 1024, cut: true })
      .then((answer) => answer.status >= 200 && answer.status < 300)
      .catch(() => null);
    return [adminOutcome({ address: new URL(config.statusUrl).host, outside, guarded: config.statusAuth.mode !== 'none' && answers === false, answers, controls: ['caddy', 'traefik', 'envoy', 'haproxy'].includes(config.engine) })];
  }
  const config = target.config as ZitadelConfig;
  const base = new URL(config.url);
  const outside = await outsideOf(config.url);
  const answers = await httpCall(`${base.origin}/debug/metrics`, { headers: { 'user-agent': scanAgent(context) }, timeoutMs: 6_000, maxBytes: 64 * 1024, cut: true })
    .then((answer) => answer.status === 200 && /^# (HELP|TYPE)/m.test(answer.body))
    .catch(() => null);
  return [adminOutcome({ address: `${base.host}/debug/metrics`, outside, guarded: false, answers, controls: false })];
}

async function zitadelGather({ target, now }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as ZitadelConfig;
  if (!target.secret.token) return ['security.zitadel.login', 'security.zitadel.admins', 'security.zitadel.tokens'].map((key) => skipped(key, 'noToken'));
  const facts: ZitadelFacts = {
    policies: await readPolicies(config, target.secret).catch(() => null),
    admins: await listAdmins(config, target.secret).then((admins) => admins.map((admin) => ({ login: admin.login, roles: admin.roles }))).catch(() => null),
    tokens: await searchTokens(config, target.secret, { limit: 200 }).then((tokens) => tokens.map((token) => ({ id: token.id, type: token.type, expiresAt: token.expiresAt, createdAt: token.createdAt }))).catch(() => null),
  };
  return zitadelOutcomes(facts, now);
}

async function proxyGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  if (!proxyConfigReadable(target)) return [skipped('security.proxy.rate_limit', 'noConfig')];
  return [rateLimitOutcome((await readProxyConfig(target)).files)];
}

function versionOfState(target: Reachable, derived: ResourceDerived | null): { product: VersionProduct | null; version: string | null } {
  if (!derived) return { product: null, version: null };
  const value = derived as unknown as { version?: string | null; server?: { version?: string | null } };
  const version = value.version ?? value.server?.version ?? null;
  switch (target.kind) {
    case 'postgres':
    case 'clickhouse':
    case 'nats':
    case 'zitadel':
      return { product: target.kind, version };
    case 'redis':
      return { product: 'redis', version };
    case 'proxy': {
      const engine = (target.config as ProxyConfig).engine;
      const product = engine === 'nginx' || engine === 'nginx_plus' ? 'nginx' : engine === 'other' ? null : engine;
      return { product, version: engine === 'nginx_plus' ? null : version };
    }
    default:
      return { product: null, version: null };
  }
}

const NEXT_CHUNK = /(?:src|href)="([^"]*\/_next\/static\/chunks\/[^"]*\.js)[^"]*"/g;
const NEXT_VERSION = /window\.next\s*=\s*\{\s*version\s*:\s*"(\d+\.\d+\.\d+[^"]{0,20})"/;

async function nextVersion(target: Reachable, agent: string): Promise<string | null> {
  const [url] = sitesOf(target);
  if (!url) return null;
  const options = { headers: { 'user-agent': agent, accept: '*/*' }, tls: siteTls(target), timeoutMs: 8_000, cut: true };
  const page = await httpCall(url, { ...options, maxBytes: 1024 * 1024 });
  const chunks = [...new Set([...page.body.matchAll(NEXT_CHUNK)].map((match) => match[1]))];
  const likely = [...chunks.filter((path) => /\/main/.test(path)), ...chunks.filter((path) => !/\/main/.test(path))].slice(0, 12);
  for (const path of likely) {
    const answer = await httpCall(new URL(path, url).toString(), { ...options, maxBytes: 2 * 1024 * 1024 }).catch(() => null);
    const version = answer ? NEXT_VERSION.exec(answer.body)?.[1] : null;
    if (version) return version;
  }
  return null;
}

async function versionGather(context: GatherContext): Promise<CheckOutcome[]> {
  const { target, now } = context;
  const state = await stateOf(target.id);
  if (target.kind === 'webapp') {
    const framework = (state.derived as { web?: { framework?: string | null } | null } | null)?.web?.framework ?? (target.config as WebappConfig).framework;
    if (framework !== 'nextjs') return versionOutcomes(null, null, now);
    return versionOutcomes('nextjs', await nextVersion(target, scanAgent(context)).catch(() => null), now);
  }
  const { product, version } = versionOfState(target, state.derived);
  return versionOutcomes(product, version, now);
}

const STORE_KEYS = ['security.address.public', 'security.transport.plain'];
const SITE_KEYS = ['security.web.https', 'security.web.tls', 'security.web.headers', 'security.web.cookies', 'security.web.cors', 'security.web.disclosure', 'security.web.files', 'security.web.debug', 'security.web.listing', 'security.web.errors', 'security.web.redirects', 'security.web.methods'];
const RUNTIME_KEYS = ['security.container.ports', 'security.run.public', 'security.run.identity', 'security.container.privileged', 'security.container.root', 'security.container.limits', 'security.container.env', 'security.instance.settings', 'security.container.image'];

const BY_KIND: Partial<Record<Reachable['kind'], Gatherer>> = {
  postgres: { keys: [...POSTGRES_KEYS, ...STORE_KEYS], run: postgresGather },
  redis: { keys: ['security.redis.no_password', 'security.redis.full_access', ...STORE_KEYS], run: redisGather },
  clickhouse: { keys: ['security.clickhouse.no_password', 'security.clickhouse.anywhere', 'security.clickhouse.logging', ...STORE_KEYS], run: clickhouseGather },
  nats: { keys: ['security.nats.no_auth', 'security.nats.open_links', ...STORE_KEYS], run: natsGather },
};

export function gatherersFor(kind: Reachable['kind']): Gatherer[] {
  const own = BY_KIND[kind];
  return [
    ...(own ? [own] : []),
    ...(['webapp', 'proxy', 'api', 'zitadel', 'endpoint'].includes(kind) ? [{ keys: SITE_KEYS, run: siteGather }] : []),
    ...(kind === 'endpoint' || kind === 'machine' ? [] : [{ keys: RUNTIME_KEYS, run: runtimeGather }]),
    ...(kind === 'proxy' || kind === 'zitadel' ? [{ keys: ['security.admin.open'], run: adminGather }] : []),
    ...(kind === 'zitadel' ? [{ keys: ['security.zitadel.login', 'security.zitadel.admins', 'security.zitadel.tokens'], run: zitadelGather }] : []),
    ...(kind === 'proxy' ? [{ keys: ['security.proxy.rate_limit'], run: proxyGather }] : []),
    { keys: ['security.version.unsupported', 'security.version.behind'], run: versionGather },
  ];
}
