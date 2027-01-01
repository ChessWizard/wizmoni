import { varzSchema } from '@/core/nats/monitor';
import type { ResourceDerived } from '@/core/resources/derived';
import type { ClickHouseConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, WebappConfig, ZitadelConfig } from '@/core/resources/kinds';
import type { CheckOutcome } from '@/core/security/checks';
import { skipped } from '@/core/security/checks';
import { INPUT_CHECKS } from '@/core/security/inputs';
import type { ZitadelFacts } from '@/core/security/products';
import { adminOutcome, rateLimitOutcome, versionOutcomes, zitadelOutcomes } from '@/core/security/products';
import { PROXY_CONFIG_CHECKS, proxyConfigOutcomes } from '@/core/security/proxy-config';
import { runtimeOutcomes } from '@/core/security/runtime';
import { PROBE_CHECKS, siteOutcomes } from '@/core/security/sites';
import type { ClickHouseUser, NatsFacts, PostgresAccessRule } from '@/core/security/stores';
import { addressOutcome, clickhouseOutcomes, natsOutcomes, postgresOutcomes, redisOutcomes, redisUsers, transportOutcome } from '@/core/security/stores';
import type { VersionProduct } from '@/core/security/versions';
import { vulnerableOutcome } from '@/core/security/vulnerabilities';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import type { Reachable } from '@/services/hosts/access';
import { stateOf } from '@/services/live/views';
import { monitorAccess } from '@/services/nats/monitor';
import { isTunnelledUrl } from '@/services/net/dial';
import { httpCall, httpJson } from '@/services/net/http';
import { postgresAccess, withClient } from '@/services/postgres/client';
import { proxyConfigReadable, readProxyConfig } from '@/services/proxies/config';
import { RespError, redisCommands } from '@/services/redis/client';
import { listAdmins, searchTokens } from '@/services/zitadel/directory';
import { readPolicies } from '@/services/zitadel/monitor';
import type { GatherContext, Gatherer } from './context';
import { outsideOf, scanAgent } from './context';
import { portsGather } from './port-reads';
import { runtimeRead } from './runtime-reads';
import { readSites, siteTls, sitesOf } from './site-reads';

function hostText(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

export interface StoreAddress {
  url: string;
  shown: string;
  encrypted: boolean;
}

export function storeAddress(target: Pick<Reachable, 'kind' | 'config'>): StoreAddress | null {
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
    const settings = (await maybe(`SELECT name, setting FROM pg_settings WHERE name IN ('password_encryption', 'log_connections', 'ssl', 'ssl_min_protocol_version')`, (rows) => Object.fromEntries(rows.map((row) => [String(row.name), String(row.setting ?? '')])))) ?? {};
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
    const strongRoles = await maybe(
      `SELECT m.rolname AS name, g.rolname AS granted FROM pg_auth_members a JOIN pg_roles m ON m.oid = a.member JOIN pg_roles g ON g.oid = a.roleid WHERE g.rolname IN ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program') AND NOT m.rolsuper AND m.rolname !~ '^pg_'
       UNION ALL SELECT rolname, 'CREATEROLE' FROM pg_roles WHERE rolcreaterole AND rolcanlogin AND NOT rolsuper AND rolname !~ '^pg_'
       UNION ALL SELECT rolname, 'BYPASSRLS' FROM pg_roles WHERE rolbypassrls AND rolcanlogin AND NOT rolsuper AND rolname !~ '^pg_'`,
      (rows) => {
        const held = new Map<string, string[]>();
        for (const row of rows) held.set(String(row.name), [...(held.get(String(row.name)) ?? []), String(row.granted)]);
        return [...held.entries()].map(([name, rights]) => ({ name, rights }));
      },
    );
    const link = await maybe(`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`, (rows) => (rows[0] ? rows[0].ssl === true : null));
    const plainClients = await maybe(
      `SELECT count(*)::int AS n FROM pg_stat_ssl s JOIN pg_stat_activity a USING (pid) WHERE s.ssl IS FALSE AND a.pid <> pg_backend_pid() AND a.client_addr IS NOT NULL AND NOT (a.client_addr <<= '127.0.0.0/8'::inet OR a.client_addr = '::1'::inet)`,
      (rows) => Number(rows[0]?.n ?? 0),
    );
    const databases = (await maybe(`SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT') ORDER BY pg_database_size(datname) DESC LIMIT 10`, (rows) => rows.map((row) => String(row.datname)))) ?? [config.database];
    return { settings, rules, roles, weakUsers, clients, strongRoles, link, plainClients, databases };
  });
}

const OWN_SCHEMAS = `n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND n.nspname !~ '^pg_temp'`;
const IN_EXTENSION = (catalog: string, id: string) => `EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${id} AND d.deptype = 'e')`;

interface DatabaseReads {
  openSchemas: string[] | null;
  definers: string[] | null;
  publicTables: string[] | null;
  extensions: string[] | null;
}

async function readDatabases(target: Reachable, databases: readonly string[]): Promise<DatabaseReads> {
  const config = target.config as PostgresConfig;
  const secret = target.secret as { password?: string; key?: string };
  const out: DatabaseReads = { openSchemas: null, definers: null, publicTables: null, extensions: null };
  const put = (key: keyof DatabaseReads, items: string[]) => {
    out[key] = [...(out[key] ?? []), ...items];
  };
  for (const database of databases) {
    const prefix = databases.length > 1 ? `${database}: ` : '';
    try {
      await withClient(
        postgresAccess(config, secret, database),
        async (client) => {
          const names = async (sql: string): Promise<string[] | null> => {
            try {
              return ((await client.query(sql)).rows as { name: string }[]).map((row) => `${prefix}${row.name}`);
            } catch {
              return null;
            }
          };
          const open = await names(`SELECT 'public' AS name WHERE has_schema_privilege('public', 'public', 'CREATE')`);
          if (open) put('openSchemas', open.length ? [database] : []);
          const definers = await names(`SELECT n.nspname || '.' || p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.prosecdef AND ${OWN_SCHEMAS} AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%') AND NOT ${IN_EXTENSION('pg_proc', 'p.oid')} ORDER BY 1 LIMIT 100`);
          if (definers) put('definers', definers);
          const tables = await names(`SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND ${OWN_SCHEMAS} AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a WHERE a.grantee = 0) AND NOT ${IN_EXTENSION('pg_class', 'c.oid')} ORDER BY 1 LIMIT 100`);
          if (tables) put('publicTables', tables);
          const extensions = await names(`SELECT extname AS name FROM pg_extension WHERE extname IN ('plpython3u', 'plpython2u', 'plpythonu', 'plperlu', 'pltclu', 'file_fdw', 'dblink', 'adminpack') UNION SELECT lanname FROM pg_language WHERE NOT lanpltrusted AND lanname NOT IN ('internal', 'c') ORDER BY 1`);
          if (extensions) put('extensions', extensions.map((item) => (prefix ? `${item.slice(prefix.length)} (${database})` : item)));
        },
        8_000,
      );
    } catch {
      continue;
    }
  }
  return out;
}

const DATABASE_KEYS = ['security.postgres.public_schema', 'security.postgres.definer', 'security.postgres.public_tables', 'security.postgres.extensions'];
const POSTGRES_KEYS = ['security.postgres.trust', 'security.postgres.anywhere', 'security.postgres.weak_hash', 'security.postgres.superusers', 'security.postgres.logging', 'security.postgres.server_files', 'security.postgres.tls_version', ...DATABASE_KEYS];

async function postgresGather(context: GatherContext): Promise<CheckOutcome[]> {
  const { target, chosen } = context;
  const address = storeAddress(target)!;
  const [facts, outside] = await Promise.all([readPostgres(target), outsideOf(address.url)]);
  const inside = await readDatabases(target, DATABASE_KEYS.some((key) => chosen.has(key)) ? facts.databases : []);
  return [
    ...postgresOutcomes({ settings: facts.settings, rules: facts.rules, roles: facts.roles, weakUsers: facts.weakUsers, clients: facts.clients, plainClients: facts.plainClients, strongRoles: facts.strongRoles, ...inside }, outside),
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

const REDIS_SWITCHES = new Set(['enable-debug-command', 'enable-module-command', 'enable-protected-configs']);

async function redisGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as RedisConfig;
  const secret = target.secret as { password?: string; key?: string };
  const address = storeAddress(target);
  if (!address) return [];
  const outside = await outsideOf(address.url);
  const [mode, bind, who, account, users, switches] = (await redisCommands(config, secret, [['CONFIG', 'GET', 'protected-mode'], ['CONFIG', 'GET', 'bind'], ['ACL', 'WHOAMI'], ['ACL', 'GETUSER', 'default'], ['ACL', 'LIST'], ['CONFIG', 'GET', 'enable-*']])).replies;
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
        users: Array.isArray(users) ? redisUsers(users.map(String)) : null,
        commands: switches instanceof RespError ? null : Object.fromEntries(Object.entries(pairs(switches)).filter(([name]) => REDIS_SWITCHES.has(name))),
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
  const strongUsers = await chQuery<{ name: string }>(access, `SELECT DISTINCT user_name AS name FROM system.grants WHERE user_name IS NOT NULL AND access_type IN ('ALL', 'ACCESS MANAGEMENT', 'CREATE USER', 'ROLE ADMIN') AND database IS NULL AND NOT is_partial_revoke ORDER BY name LIMIT 200`)
    .then((result) => result.rows.map((row) => row.name))
    .catch(() => null);
  const limits = await chQuery<{ name: string; value: string }>(access, `SELECT name, value FROM system.settings WHERE name IN ('max_memory_usage', 'max_execution_time', 'max_rows_to_read')`)
    .then((result) => Object.fromEntries(result.rows.map((row) => [row.name, row.value])))
    .catch(() => null);
  return [
    ...clickhouseOutcomes({ users, answersAnyone, queryLog: logs ? logs.has('query_log') && logging : null, sessionLog: logs ? logs.has('session_log') : null, strongUsers, limits }, outside),
    addressOutcome({ address: address.shown, outside, encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url) }),
    transportOutcome({ encrypted: address.encrypted, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: null, plainClients: null, address: address.shown }),
  ];
}

interface VarzDoors {
  cluster?: { cluster_port?: number; addr?: string; tls_required?: boolean };
  gateway?: { port?: number; host?: string; tls_required?: boolean };
  leaf?: { port?: number; host?: string; tls_required?: boolean };
  mqtt?: { port?: number; host?: string; tls_timeout?: number; no_auth_user?: string };
  websocket?: { port?: number; host?: string; no_tls?: boolean; no_auth_user?: string };
}

async function natsGather({ target }: GatherContext): Promise<CheckOutcome[]> {
  const config = target.config as NatsConfig;
  const access = monitorAccess(config, target.secret);
  const base = access.base.endsWith('/') ? access.base : `${access.base}/`;
  const raw = await httpJson<unknown>(new URL('varz', base).toString(), { auth: access.auth, tls: access.tls, timeoutMs: 8_000 });
  const varz = varzSchema.parse(raw);
  const doors = raw as VarzDoors;
  const accounts = await httpJson<{ accounts?: string[] }>(new URL('accountz', base).toString(), { auth: access.auth, tls: access.tls, timeoutMs: 8_000 })
    .then((body) => (Array.isArray(body.accounts) ? body.accounts.map(String) : null))
    .catch(() => null);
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
    accounts,
    openUsers: [...(doors.mqtt?.no_auth_user ? [`mqtt: ${doors.mqtt.no_auth_user}`] : []), ...(doors.websocket?.no_auth_user ? [`websocket: ${doors.websocket.no_auth_user}`] : [])],
  };
  const address = storeAddress(target)!;
  const outside = config.serverUrl ? await outsideOf(address.url) : null;
  const out = natsOutcomes(facts, outside ?? facts.monitorOpen);
  if (config.serverUrl) out.push(addressOutcome({ address: address.shown, outside, encrypted: address.encrypted || varz.tls_required, tunnelled: isTunnelledUrl(address.url) }), transportOutcome({ encrypted: address.encrypted || varz.tls_required, tunnelled: isTunnelledUrl(address.url), outside, serverOffers: varz.tls_required, plainClients: null, address: address.shown }));
  else out.push(skipped('security.address.public', 'noAddress'), skipped('security.transport.plain', 'noAddress'));
  return out;
}

async function siteGather(context: GatherContext): Promise<CheckOutcome[]> {
  return siteOutcomes(context.target.kind, await readSites(context.target, context), context.chosen);
}

async function runtimeGather(context: GatherContext): Promise<CheckOutcome[]> {
  const read = await runtimeRead(context.target);
  const nowhere = context.target.kind === 'machine' ? 'notApplicable' : 'noHost';
  if (read === null || read === 'managed') return RUNTIME_KEYS.map((key) => skipped(key, read ? 'platform' : nowhere));
  const said = new Set(read.extra.map((outcome) => outcome.key));
  return [...runtimeOutcomes(context.target.kind, read.facts).filter((outcome) => !said.has(outcome.key)), ...read.extra];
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
  if (!proxyConfigReadable(target)) return [skipped('security.proxy.rate_limit', 'noConfig'), ...proxyConfigOutcomes('other', null)];
  const { files } = await readProxyConfig(target);
  return [rateLimitOutcome(files), ...proxyConfigOutcomes((target.config as ProxyConfig).engine, files.filter((file) => !file.hidden))];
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

function allVersionOutcomes(product: VersionProduct | null, version: string | null, now: number): CheckOutcome[] {
  return [...versionOutcomes(product, version, now), vulnerableOutcome(product, version)];
}

async function versionGather(context: GatherContext): Promise<CheckOutcome[]> {
  const { target, now } = context;
  const state = await stateOf(target.id);
  if (target.kind === 'webapp') {
    const framework = (state.derived as { web?: { framework?: string | null } | null } | null)?.web?.framework ?? (target.config as WebappConfig).framework;
    if (framework !== 'nextjs') return allVersionOutcomes(null, null, now);
    return allVersionOutcomes('nextjs', await nextVersion(target, scanAgent(context)).catch(() => null), now);
  }
  const { product, version } = versionOfState(target, state.derived);
  return allVersionOutcomes(product, version, now);
}

const STORE_KEYS = ['security.address.public', 'security.transport.plain'];
const PAGE_KEYS = ['security.web.mixed', 'security.web.forms', 'security.web.scripts', 'security.web.cache', 'security.web.internal', 'security.web.jwt', 'security.web.leak', 'security.web.libraries', 'security.web.default_page'];
const SITE_KEYS = ['security.web.https', 'security.web.tls', 'security.tls.ciphers', 'security.web.headers', 'security.web.cookies', 'security.web.cors', 'security.web.disclosure', ...PAGE_KEYS, ...PROBE_CHECKS, ...INPUT_CHECKS];
const RUNTIME_KEYS = ['security.container.ports', 'security.run.public', 'security.run.identity', 'security.container.privileged', 'security.container.root', 'security.container.limits', 'security.container.env', 'security.container.writable', 'security.container.privilege_gain', 'security.container.namespaces', 'security.kubernetes.token', 'security.kubernetes.network', 'security.instance.settings', 'security.container.image'];

const BY_KIND: Partial<Record<Reachable['kind'], Gatherer>> = {
  postgres: { keys: [...POSTGRES_KEYS, ...STORE_KEYS], run: postgresGather },
  redis: { keys: ['security.redis.no_password', 'security.redis.full_access', 'security.redis.users', 'security.redis.commands', ...STORE_KEYS], run: redisGather },
  clickhouse: { keys: ['security.clickhouse.no_password', 'security.clickhouse.anywhere', 'security.clickhouse.weak_hash', 'security.clickhouse.rights', 'security.clickhouse.limits', 'security.clickhouse.logging', ...STORE_KEYS], run: clickhouseGather },
  nats: { keys: ['security.nats.no_auth', 'security.nats.open_links', 'security.nats.accounts', ...STORE_KEYS], run: natsGather },
};

export function gatherersFor(kind: Reachable['kind']): Gatherer[] {
  const own = BY_KIND[kind];
  return [
    ...(own ? [own] : []),
    ...(['webapp', 'proxy', 'api', 'zitadel', 'endpoint'].includes(kind) ? [{ keys: SITE_KEYS, run: siteGather }] : []),
    ...(kind === 'endpoint' ? [] : [{ keys: RUNTIME_KEYS, run: runtimeGather }]),
    ...(kind === 'proxy' || kind === 'zitadel' ? [{ keys: ['security.admin.open'], run: adminGather }] : []),
    ...(kind === 'zitadel' ? [{ keys: ['security.zitadel.login', 'security.zitadel.admins', 'security.zitadel.tokens'], run: zitadelGather }] : []),
    ...(kind === 'proxy' ? [{ keys: ['security.proxy.rate_limit', ...PROXY_CONFIG_CHECKS], run: proxyGather }] : []),
    { keys: ['security.version.unsupported', 'security.version.behind', 'security.version.vulnerable'], run: versionGather },
    { keys: ['security.host.ports'], run: (context) => portsGather(context, storeAddress(context.target)?.url ?? null) },
  ];
}
