import { maskLength } from '../net/cidr';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped } from './checks';

export function listed(items: readonly string[], shown = 5): string {
  const unique = [...new Set(items.filter(Boolean))];
  return unique.length > shown ? `${unique.slice(0, shown).join(', ')} +${unique.length - shown}` : unique.join(', ');
}

export interface PostgresAccessRule {
  type: string;
  databases: string[];
  users: string[];
  address: string | null;
  mask: string | null;
  method: string;
}

export interface PostgresFacts {
  settings: Record<string, string>;
  rules: PostgresAccessRule[] | null;
  roles: { name: string; superuser: boolean; login: boolean }[] | null;
  weakUsers: string[] | null;
  clients: { user: string; application: string; superuser: boolean; count: number }[] | null;
  plainClients: number | null;
  openSchemas: string[] | null;
  strongRoles: { name: string; rights: string[] }[] | null;
  definers: string[] | null;
  publicTables: string[] | null;
  extensions: string[] | null;
}

const OLD_TLS = /^(TLSv1|TLSv1\.1|)$/i;
const TLS_OFF = /^(off|false|no|0)$/i;

function isLoopback(address: string | null): boolean {
  return address !== null && (/^127\./.test(address) || /^(::1(\/128)?|localhost|samehost)$/i.test(address));
}

function isAnywhere(rule: PostgresAccessRule): boolean {
  return rule.address === 'all' || rule.address === '0.0.0.0/0' || rule.address === '::/0' || ((rule.address === '0.0.0.0' || rule.address === '::') && (rule.mask === '0.0.0.0' || rule.mask === '::' || rule.mask === null));
}

function namesText(names: readonly string[]): string {
  return names.map((name) => (/[\s,"]/.test(name) ? `"${name.replace(/"/g, '""')}"` : name)).join(',');
}

function addressText(rule: PostgresAccessRule): string {
  const bits = rule.mask === null || !rule.address || rule.address.includes('/') ? null : maskLength(rule.mask);
  return bits === null ? (rule.address ?? '') : `${rule.address}/${bits}`;
}

/** One line of pg_hba.conf, with the size of the network written the way the file wants it. */
export function ruleText(rule: PostgresAccessRule): string {
  return [rule.type, namesText(rule.databases), namesText(rule.users), addressText(rule), rule.method].filter(Boolean).join(' ');
}

export function postgresOutcomes(facts: PostgresFacts, reachedOutside: boolean | null): CheckOutcome[] {
  const out: CheckOutcome[] = [];
  const { rules, settings } = facts;
  if (rules === null) {
    out.push(skipped('security.postgres.trust', 'privilege'), skipped('security.postgres.anywhere', 'privilege'));
  } else {
    const trusting = rules.filter((rule) => rule.method === 'trust' && rule.type !== 'local' && !isLoopback(rule.address));
    const clear = rules.filter((rule) => rule.method === 'password' && rule.type !== 'local' && rule.type !== 'hostssl' && !isLoopback(rule.address));
    out.push(
      trusting.length || clear.length
        ? failed('security.postgres.trust', trusting.length ? 'CRIT' : 'WARN', { count: trusting.length + clear.length, items: listed([...trusting, ...clear].map(ruleText), 3) }, { rules: [...trusting, ...clear].slice(0, 20).map(ruleText) })
        : passed('security.postgres.trust', { rules: rules.length }),
    );
    const open = rules.filter((rule) => isAnywhere(rule) && rule.method !== 'reject');
    out.push(open.length ? failed('security.postgres.anywhere', reachedOutside ? 'WARN' : 'INFO', { count: open.length, items: listed(open.map(ruleText), 3) }, { rules: open.slice(0, 20).map(ruleText) }) : passed('security.postgres.anywhere', { rules: rules.length }));
  }

  const hashing = settings.password_encryption ?? '';
  const old = /^(md5|on|true|yes|1)$/i.test(hashing);
  if (!hashing && facts.weakUsers === null) out.push(skipped('security.postgres.weak_hash', 'privilege'));
  else if (old || facts.weakUsers?.length) out.push(failed('security.postgres.weak_hash', 'WARN', { count: facts.weakUsers?.length ?? 0, users: listed(facts.weakUsers ?? []), setting: hashing }, { setting: hashing, users: facts.weakUsers?.slice(0, 50) ?? null }));
  else out.push(passed('security.postgres.weak_hash', { setting: hashing, usersRead: facts.weakUsers !== null }));

  if (facts.clients === null && facts.roles === null) out.push(skipped('security.postgres.superusers', 'privilege'));
  else {
    const strong = (facts.clients ?? []).filter((client) => client.superuser);
    const superusers = (facts.roles ?? []).filter((role) => role.superuser && role.login).map((role) => role.name);
    if (strong.length) out.push(failed('security.postgres.superusers', 'WARN', { count: strong.reduce((sum, client) => sum + client.count, 0), users: listed(strong.map((client) => client.user)), items: listed(strong.map((client) => client.application || client.user)) }, { clients: strong.slice(0, 20), superusers: superusers.slice(0, 50) }));
    else out.push(passed('security.postgres.superusers', { superusers: superusers.slice(0, 50) }));
  }

  if (facts.openSchemas === null) out.push(skipped('security.postgres.public_schema', 'privilege'));
  else out.push(facts.openSchemas.length ? failed('security.postgres.public_schema', 'WARN', { count: facts.openSchemas.length, items: listed(facts.openSchemas) }, { schemas: facts.openSchemas.slice(0, 50) }) : passed('security.postgres.public_schema'));

  if (facts.strongRoles === null) out.push(skipped('security.postgres.server_files', 'privilege'));
  else out.push(facts.strongRoles.length ? failed('security.postgres.server_files', facts.strongRoles.some((role) => role.rights.some((right) => /^pg_/.test(right))) ? 'WARN' : 'INFO', { count: facts.strongRoles.length, items: listed(facts.strongRoles.map((role) => `${role.name} (${role.rights.join(', ')})`), 3), role: facts.strongRoles[0].name, right: facts.strongRoles[0].rights[0] }, { roles: facts.strongRoles.slice(0, 50) }) : passed('security.postgres.server_files'));

  if (facts.definers === null) out.push(skipped('security.postgres.definer', 'privilege'));
  else out.push(facts.definers.length ? failed('security.postgres.definer', 'WARN', { count: facts.definers.length, items: listed(facts.definers, 3), name: facts.definers[0] }, { functions: facts.definers.slice(0, 50) }) : passed('security.postgres.definer'));

  if (facts.publicTables === null) out.push(skipped('security.postgres.public_tables', 'privilege'));
  else out.push(facts.publicTables.length ? failed('security.postgres.public_tables', 'WARN', { count: facts.publicTables.length, items: listed(facts.publicTables, 4), name: facts.publicTables[0] }, { tables: facts.publicTables.slice(0, 50) }) : passed('security.postgres.public_tables'));

  if (facts.extensions === null) out.push(skipped('security.postgres.extensions', 'privilege'));
  else out.push(facts.extensions.length ? failed('security.postgres.extensions', 'INFO', { count: facts.extensions.length, items: listed(facts.extensions), name: facts.extensions[0].split(' ')[0] }, { extensions: facts.extensions }) : passed('security.postgres.extensions'));

  const oldest = settings.ssl_min_protocol_version;
  if (oldest === undefined) out.push(skipped('security.postgres.tls_version', 'privilege'));
  else if (TLS_OFF.test(settings.ssl ?? '')) out.push(skipped('security.postgres.tls_version', 'noTls'));
  else out.push(OLD_TLS.test(oldest) ? failed('security.postgres.tls_version', 'WARN', { version: oldest || 'TLSv1' }, { ssl_min_protocol_version: oldest }) : passed('security.postgres.tls_version', { ssl_min_protocol_version: oldest }));

  const logging = settings.log_connections;
  if (logging === undefined) out.push(skipped('security.postgres.logging', 'privilege'));
  else out.push(/^(off|false|no|0|)$/i.test(logging) ? failed('security.postgres.logging', 'INFO', { setting: 'log_connections' }, { log_connections: logging }) : passed('security.postgres.logging', { log_connections: logging }));
  return out;
}

export interface TransportFacts {
  encrypted: boolean;
  tunnelled: boolean;
  outside: boolean | null;
  serverOffers: boolean | null;
  plainClients: number | null;
  address: string;
}

export function transportOutcome(facts: TransportFacts): CheckOutcome {
  const key = 'security.transport.plain';
  const evidence = { encrypted: facts.encrypted, tunnelled: facts.tunnelled, plainClients: facts.plainClients, serverOffersTls: facts.serverOffers };
  if (facts.encrypted && !facts.plainClients) return passed(key, evidence);
  if (facts.outside && !facts.encrypted && !facts.tunnelled) return failed(key, 'CRIT', { address: facts.address, clients: facts.plainClients ?? 0 }, evidence);
  if (facts.plainClients) return failed(key, facts.outside ? 'WARN' : 'INFO', { address: facts.address, clients: facts.plainClients }, evidence);
  if (facts.tunnelled) return passed(key, evidence);
  return facts.encrypted ? passed(key, evidence) : failed(key, 'INFO', { address: facts.address, clients: 0 }, evidence);
}

export function addressOutcome(facts: { address: string; outside: boolean | null; encrypted: boolean; tunnelled: boolean }): CheckOutcome {
  const key = 'security.address.public';
  if (facts.tunnelled) return passed(key, { tunnelled: true });
  if (facts.outside === null) return skipped(key, 'unresolved');
  return facts.outside ? failed(key, facts.encrypted ? 'WARN' : 'CRIT', { address: facts.address }, { encrypted: facts.encrypted }) : passed(key, { address: facts.address });
}

export interface RedisFacts {
  answersAnyone: boolean | null;
  protectedMode: string | null;
  bind: string | null;
  account: { name: string; enabled: boolean; open: boolean; commands: string; keys: string } | null;
  signedInAs: string | null;
  users: RedisUser[] | null;
  commands: Record<string, string> | null;
}

export interface RedisUser {
  name: string;
  enabled: boolean;
  open: boolean;
  everything: boolean;
}

export function redisUsers(lines: readonly string[]): RedisUser[] {
  return lines.flatMap((line) => {
    const words = line.trim().split(/\s+/);
    if (words[0] !== 'user' || !words[1]) return [];
    return [{ name: words[1], enabled: words.includes('on'), open: words.includes('nopass'), everything: words.includes('~*') && words.includes('+@all') }];
  });
}

export function redisOutcomes(facts: RedisFacts, outside: boolean | null): CheckOutcome[] {
  const evidence = { protectedMode: facts.protectedMode, bind: facts.bind };
  const out: CheckOutcome[] = [];
  if (facts.answersAnyone === null) out.push(skipped('security.redis.no_password', 'unreadable'));
  else out.push(facts.answersAnyone ? failed('security.redis.no_password', outside ? 'CRIT' : 'WARN', { bind: facts.bind ?? '', protectedMode: facts.protectedMode ?? '' }, evidence) : passed('security.redis.no_password', evidence));
  if (!facts.account) out.push(skipped('security.redis.full_access', 'privilege'));
  else {
    const everything = /\+@all/.test(facts.account.commands) && !/-@(dangerous|admin)/.test(facts.account.commands) && /(^|\s|~)\*/.test(facts.account.keys);
    out.push(facts.account.enabled && everything && (facts.signedInAs === null || facts.signedInAs === facts.account.name) ? failed('security.redis.full_access', 'INFO', { user: facts.account.name }, { commands: facts.account.commands.slice(0, 200), keys: facts.account.keys.slice(0, 200) }) : passed('security.redis.full_access', { signedInAs: facts.signedInAs }));
  }
  if (facts.users === null) out.push(skipped('security.redis.users', 'privilege'));
  else {
    const named = facts.users.filter((user) => user.enabled && user.name !== 'default');
    const open = named.filter((user) => user.open);
    const strong = named.filter((user) => user.everything && !user.open);
    if (open.length || strong.length > 1) out.push(failed('security.redis.users', open.length ? 'WARN' : 'INFO', { count: open.length + strong.length, items: listed([...open.map((user) => `${user.name} (nopass)`), ...strong.map((user) => `${user.name} (+@all ~*)`)]), user: (open[0] ?? strong[0]).name }, { withoutPassword: open.map((user) => user.name), fullRights: strong.map((user) => user.name) }));
    else out.push(passed('security.redis.users', { users: named.length }));
  }
  const switches = Object.entries(facts.commands ?? {});
  if (!switches.length) out.push(skipped('security.redis.commands', facts.commands === null ? 'privilege' : 'notApplicable'));
  else {
    const on = switches.filter(([, value]) => value !== 'no');
    out.push(on.length ? failed('security.redis.commands', on.some(([, value]) => value === 'yes') ? 'WARN' : 'INFO', { count: on.length, items: on.map(([name, value]) => `${name} ${value}`).join(', '), name: on[0][0] }, Object.fromEntries(on)) : passed('security.redis.commands', Object.fromEntries(switches)));
  }
  return out;
}

export interface ClickHouseUser {
  name: string;
  auth: string[];
  networks: string[];
}

export interface ClickHouseFacts {
  users: ClickHouseUser[] | null;
  answersAnyone: boolean | null;
  queryLog: boolean | null;
  sessionLog: boolean | null;
  strongUsers: string[] | null;
  limits: Record<string, string> | null;
}

const CLEAR_PASSWORD = 'plaintext_password';
const OLD_HASH = 'double_sha1_password';

export function clickhouseOutcomes(facts: ClickHouseFacts, outside: boolean | null): CheckOutcome[] {
  const out: CheckOutcome[] = [];
  const open = facts.users?.filter((user) => user.auth.includes('no_password') && user.networks.some((network) => !isLocalNetwork(network))) ?? [];
  if (facts.users === null && facts.answersAnyone === null) out.push(skipped('security.clickhouse.no_password', 'privilege'));
  else if (facts.answersAnyone || open.length) {
    const names = facts.answersAnyone ? ['default', ...open.map((user) => user.name)] : open.map((user) => user.name);
    out.push(failed('security.clickhouse.no_password', outside === false && !facts.answersAnyone ? 'WARN' : 'CRIT', { users: listed(names), count: new Set(names).size }, { users: names.slice(0, 50), answeredWithoutSignIn: facts.answersAnyone }));
  } else out.push(passed('security.clickhouse.no_password', { usersRead: facts.users !== null }));

  if (facts.users === null) out.push(skipped('security.clickhouse.anywhere', 'privilege'));
  else {
    const anywhere = facts.users.filter((user) => user.networks.some((network) => network === '::/0' || network === '0.0.0.0/0'));
    out.push(anywhere.length ? failed('security.clickhouse.anywhere', outside ? 'WARN' : 'INFO', { users: listed(anywhere.map((user) => user.name)), count: anywhere.length }, { users: anywhere.slice(0, 50).map((user) => user.name) }) : passed('security.clickhouse.anywhere', { users: facts.users.length }));
  }

  if (facts.users === null) out.push(skipped('security.clickhouse.weak_hash', 'privilege'));
  else {
    const clear = facts.users.filter((user) => user.auth.includes(CLEAR_PASSWORD));
    const old = facts.users.filter((user) => user.auth.includes(OLD_HASH) && !clear.includes(user));
    out.push(clear.length || old.length ? failed('security.clickhouse.weak_hash', clear.length ? 'WARN' : 'INFO', { count: clear.length + old.length, users: listed([...clear.map((user) => `${user.name} (${CLEAR_PASSWORD})`), ...old.map((user) => `${user.name} (${OLD_HASH})`)]), user: [...clear, ...old][0].name }, { plain: clear.map((user) => user.name), sha1: old.map((user) => user.name) }) : passed('security.clickhouse.weak_hash', { users: facts.users.length }));
  }

  if (facts.strongUsers === null) out.push(skipped('security.clickhouse.rights', 'privilege'));
  else {
    const strong = new Set(facts.strongUsers);
    const reachable = (facts.users ?? []).filter((user) => strong.has(user.name) && user.networks.some((network) => network === '::/0' || network === '0.0.0.0/0'));
    if (reachable.length) out.push(failed('security.clickhouse.rights', 'WARN', { count: reachable.length, users: listed(reachable.map((user) => user.name)), user: reachable[0].name }, { strong: facts.strongUsers.slice(0, 50), fromAnywhere: reachable.map((user) => user.name) }));
    else out.push(strong.size > 3 ? failed('security.clickhouse.rights', 'INFO', { count: strong.size, users: listed(facts.strongUsers), user: facts.strongUsers[0] }, { strong: facts.strongUsers.slice(0, 50) }) : passed('security.clickhouse.rights', { strong: facts.strongUsers }));
  }

  if (facts.limits === null || !Object.keys(facts.limits).length) out.push(skipped('security.clickhouse.limits', 'privilege'));
  else {
    const none = Object.entries(facts.limits).filter(([, value]) => Number(value) === 0).map(([name]) => name);
    out.push(none.includes('max_memory_usage') || none.length === Object.keys(facts.limits).length ? failed('security.clickhouse.limits', 'INFO', { count: none.length, items: none.join(', ') }, facts.limits) : passed('security.clickhouse.limits', facts.limits));
  }

  if (facts.queryLog === null) out.push(skipped('security.clickhouse.logging', 'privilege'));
  else {
    const missing = [...(facts.queryLog ? [] : ['query_log']), ...(facts.sessionLog === false ? ['session_log'] : [])];
    out.push(missing.length ? failed('security.clickhouse.logging', 'INFO', { items: missing.join(', ') }, { missing }) : passed('security.clickhouse.logging'));
  }
  return out;
}

function isLocalNetwork(network: string): boolean {
  const address = network.split('/')[0];
  return address === '::1' || /^127\./.test(address) || address === 'localhost';
}

export interface NatsFacts {
  authRequired: boolean;
  tlsRequired: boolean;
  monitorOpen: boolean | null;
  doors: { name: string; port: number; host: string; tls: boolean }[];
  accounts: string[] | null;
  openUsers: string[];
}

export function natsOutcomes(facts: NatsFacts, outside: boolean | null): CheckOutcome[] {
  const out: CheckOutcome[] = [];
  out.push(facts.authRequired ? passed('security.nats.no_auth') : failed('security.nats.no_auth', outside ? 'CRIT' : 'WARN', {}, { tlsRequired: facts.tlsRequired }));
  const plain = facts.doors.filter((door) => door.port > 0 && !door.tls);
  out.push(
    plain.length
      ? failed('security.nats.open_links', plain.some((door) => door.name !== 'cluster') ? 'WARN' : 'INFO', { items: listed(plain.map((door) => `${door.name}:${door.port}`)), count: plain.length }, { doors: plain })
      : passed('security.nats.open_links', { doors: facts.doors }),
  );
  const named = facts.accounts?.filter((name) => name !== '$G' && name !== '$SYS') ?? [];
  if (facts.openUsers.length) out.push(failed('security.nats.accounts', 'WARN', { count: facts.openUsers.length, items: listed(facts.openUsers.map((item) => `no_auth_user ${item}`)) }, { openUsers: facts.openUsers, accounts: facts.accounts }));
  else if (facts.accounts === null) out.push(skipped('security.nats.accounts', 'unreadable'));
  else out.push(named.length ? passed('security.nats.accounts', { accounts: named.length }) : failed('security.nats.accounts', 'INFO', { count: 1, items: '$G' }, { accounts: facts.accounts }));
  return out;
}
