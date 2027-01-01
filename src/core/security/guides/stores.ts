import { cloudAddress, cloudParameters, cloudRedisPassword, cloudRestart, cloudTransport } from './clouds';
import type { GuideBuilder, GuideCode, GuideDraft, GuideLink, GuideSubject } from './model';
import { code, dottedName, hostName, named, options, portOf, quoted, records, shell, slug, sqlName, textOf, words } from './model';
import { compose, composeUp, containerName, firewall, kubectl, onKubernetes, restart, vmFlags } from './places';

const RELOAD = 'SELECT pg_reload_conf();';

const DOCS = {
  hba: { name: 'PostgreSQL: pg_hba.conf', url: 'https://www.postgresql.org/docs/current/auth-pg-hba-conf.html' },
  scram: { name: 'PostgreSQL: password authentication', url: 'https://www.postgresql.org/docs/current/auth-password.html' },
  roles: { name: 'PostgreSQL: predefined roles', url: 'https://www.postgresql.org/docs/current/predefined-roles.html' },
  privileges: { name: 'PostgreSQL: privileges', url: 'https://www.postgresql.org/docs/current/ddl-priv.html' },
  schemas: { name: 'PostgreSQL: schemas and privileges', url: 'https://www.postgresql.org/docs/current/ddl-schemas.html' },
  functions: { name: 'PostgreSQL: writing SECURITY DEFINER functions safely', url: 'https://www.postgresql.org/docs/current/sql-createfunction.html' },
  postgresTls: { name: 'PostgreSQL: secure connections with SSL', url: 'https://www.postgresql.org/docs/current/ssl-tcp.html' },
  postgresLogging: { name: 'PostgreSQL: what to log', url: 'https://www.postgresql.org/docs/current/runtime-config-logging.html' },
  extensions: { name: 'PostgreSQL: DROP EXTENSION', url: 'https://www.postgresql.org/docs/current/sql-dropextension.html' },
  redisSecurity: { name: 'Redis: security', url: 'https://redis.io/docs/latest/operate/oss_and_stack/management/security/' },
  redisAcl: { name: 'Redis: access control lists', url: 'https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/' },
  redisTls: { name: 'Redis: TLS', url: 'https://redis.io/docs/latest/operate/oss_and_stack/management/security/encryption/' },
  clickhouseUsers: { name: 'ClickHouse: users and roles', url: 'https://clickhouse.com/docs/concepts/features/security/access-rights' },
  clickhouseXml: { name: 'ClickHouse: users settings', url: 'https://clickhouse.com/docs/concepts/features/configuration/settings/settings-users' },
  clickhouseTls: { name: 'ClickHouse: configuring TLS', url: 'https://clickhouse.com/docs/concepts/features/security/tls/configuring-tls' },
  clickhouseLog: { name: 'ClickHouse: query_log', url: 'https://clickhouse.com/docs/reference/system-tables/query_log' },
  clickhouseLimits: { name: 'ClickHouse: query complexity limits', url: 'https://clickhouse.com/docs/concepts/features/configuration/settings/query-complexity' },
  natsAuth: { name: 'NATS: authentication', url: 'https://docs.nats.io/learn/security/authentication-basics' },
  natsRights: { name: 'NATS: authorization', url: 'https://docs.nats.io/learn/security/authorization' },
  natsAccounts: { name: 'NATS: accounts', url: 'https://docs.nats.io/learn/security/accounts-and-multitenancy' },
  natsTls: { name: 'NATS: TLS', url: 'https://docs.nats.io/learn/security/encryption' },
} as const;

const psql = (body: string): GuideCode => code('psql', 'sql', body);

function hbaLines(rules: readonly string[], change: (parts: readonly string[]) => string[]): string {
  return rules
    .map((rule) => rule.match(/(?:"[^"]*"|\S)+/g) ?? [])
    .filter((parts) => parts.length >= 5 && parts[0] !== 'local')
    .map((parts) => change(parts).join('  '))
    .filter((line, index, all) => all.indexOf(line) === index)
    .slice(0, 12)
    .join('\n');
}

const users = (value: unknown, most = 8): string[] => words(value).slice(0, most);

const ownAddress = (subject: GuideSubject, fallback: string): { host: string; port: string } => ({ host: quoted(hostName(`tcp://${subject.address}`) || 'YOUR_SERVER'), port: portOf(subject.address) || fallback });

/** The names of a list that may carry the database in front, such as "shop: public.orders". */
function perDatabase(items: readonly string[], statement: (name: string) => string): string {
  const groups = new Map<string, string[]>();
  for (const item of items.slice(0, 20)) {
    const at = item.indexOf(': ');
    const database = at < 0 ? '' : item.slice(0, at);
    groups.set(database, [...(groups.get(database) ?? []), at < 0 ? item : item.slice(at + 2)]);
  }
  return [...groups].map(([database, names]) => `${database ? `\\connect ${sqlName(database)}\n` : ''}${names.map(statement).join('\n')}`).join('\n\n');
}

function parameters(subject: GuideSubject, settings: Readonly<Record<string, string>>): { change: GuideCode[]; links: GuideLink[] } {
  const cloud = cloudParameters(subject, settings);
  if (cloud) return { change: cloud.change ?? [], links: cloud.links ?? [] };
  return { change: [psql(`${Object.entries(settings).map(([name, value]) => `ALTER SYSTEM SET ${name} = '${value}';`).join('\n')}\n${RELOAD}`)], links: [] };
}

export const postgresGuides: Record<string, GuideBuilder> = {
  'security.postgres.trust': (_subject, { evidence }) => ({
    change: [psql('SELECT rolname FROM pg_authid WHERE rolcanlogin AND rolpassword IS NULL;'), code('hba', 'conf', hbaLines(words(evidence.rules), (parts) => [...parts.slice(0, -1), 'scram-sha-256']) || 'hostssl  all  all  YOUR_NETWORK  scram-sha-256')],
    apply: [psql(RELOAD)],
    verify: [psql("SELECT line_number, type, database, user_name, address, auth_method\nFROM pg_hba_file_rules\nWHERE auth_method IN ('trust', 'password') AND type <> 'local';")],
    care: 'scram',
    links: [DOCS.hba, DOCS.scram],
  }),
  'security.postgres.anywhere': (_subject, { evidence }) => ({
    change: [code('hba', 'conf', hbaLines(words(evidence.rules), (parts) => ['hostssl', ...parts.slice(1, -2), 'YOUR_NETWORK', /^(trust|password|md5)$/.test(parts.at(-1) ?? '') ? 'scram-sha-256' : (parts.at(-1) ?? 'scram-sha-256')]) || 'hostssl  all  all  YOUR_NETWORK  scram-sha-256')],
    apply: [psql(RELOAD)],
    verify: [psql("SELECT line_number, type, database, user_name, address, netmask, auth_method\nFROM pg_hba_file_rules\nWHERE address IN ('all', '0.0.0.0', '::');")],
    care: 'address',
    links: [DOCS.hba],
  }),
  'security.postgres.weak_hash': (subject, { evidence }) => ({
    change: [...parameters(subject, { password_encryption: 'scram-sha-256' }).change, psql((users(evidence.users).length ? users(evidence.users) : ['YOUR_USER']).map((name) => `\\password ${sqlName(name)}`).join('\n'))],
    verify: [psql("SELECT rolname FROM pg_authid WHERE rolpassword LIKE 'md5%';")],
    care: 'scram',
    links: [DOCS.scram],
  }),
  'security.postgres.superusers': (subject) => {
    const app = sqlName(slug(subject.name).replace(/-/g, '_').concat('_app'));
    return {
      change: [
        psql(
          `CREATE ROLE ${app} LOGIN;\n\\password ${app}\n\n\\connect YOUR_DATABASE\nGRANT USAGE ON SCHEMA public TO ${app};\nGRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${app};\nGRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${app};\nALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${app};\nALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${app};`,
        ),
      ],
      verify: [psql("SELECT a.usename, a.application_name, count(*)\nFROM pg_stat_activity a JOIN pg_roles r ON r.rolname = a.usename\nWHERE r.rolsuper AND a.backend_type = 'client backend'\nGROUP BY 1, 2;")],
      care: 'ownSuperuser',
      links: [DOCS.privileges],
    };
  },
  'security.postgres.public_schema': (_subject, { evidence }) => ({
    change: [psql((words(evidence.schemas).length ? words(evidence.schemas).slice(0, 10) : ['YOUR_DATABASE']).map((name) => `\\connect ${name === 'YOUR_DATABASE' ? name : sqlName(name)}\nREVOKE CREATE ON SCHEMA public FROM PUBLIC;`).join('\n\n')), psql('GRANT CREATE ON SCHEMA public TO YOUR_MIGRATION_USER;')],
    verify: [psql("SELECT has_schema_privilege('public', 'public', 'CREATE');")],
    care: 'databaseRights',
    links: [DOCS.schemas],
  }),
  'security.postgres.server_files': (_subject, { evidence }) => ({
    change: [
      psql(
        records(evidence.roles)
          .slice(0, 12)
          .flatMap((role) => words(role.rights).map((right) => (/^pg_/.test(right) ? `REVOKE ${right} FROM ${sqlName(textOf(role.name))};` : `ALTER ROLE ${sqlName(textOf(role.name))} NO${right};`)))
          .join('\n') || 'REVOKE pg_execute_server_program FROM YOUR_USER;',
      ),
    ],
    verify: [psql("SELECT m.rolname, g.rolname\nFROM pg_auth_members a JOIN pg_roles m ON m.oid = a.member JOIN pg_roles g ON g.oid = a.roleid\nWHERE g.rolname IN ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program');")],
    care: 'databaseRights',
    links: [DOCS.roles],
  }),
  'security.postgres.definer': (_subject, { evidence }) => ({
    change: [psql(perDatabase(words(evidence.functions), (name) => `ALTER FUNCTION ${dottedName(name)} SET search_path = ${sqlName(name.split('.')[0])}, pg_temp;\nREVOKE EXECUTE ON FUNCTION ${dottedName(name)} FROM PUBLIC;`) || 'ALTER FUNCTION YOUR_FUNCTION SET search_path = YOUR_SCHEMA, pg_temp;')],
    verify: [psql("SELECT p.oid::regprocedure, p.proconfig\nFROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace\nWHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema');")],
    care: 'functions',
    links: [DOCS.functions],
  }),
  'security.postgres.public_tables': (_subject, { evidence }) => ({
    change: [psql(perDatabase(words(evidence.tables), (name) => `REVOKE ALL ON ${dottedName(name)} FROM PUBLIC;`) || 'REVOKE ALL ON YOUR_TABLE FROM PUBLIC;'), psql('GRANT SELECT ON YOUR_TABLE TO YOUR_USER;')],
    verify: [psql("SELECT table_schema, table_name, privilege_type\nFROM information_schema.role_table_grants\nWHERE grantee = 'PUBLIC' AND table_schema NOT IN ('pg_catalog', 'information_schema');")],
    care: 'databaseRights',
    links: [DOCS.privileges],
  }),
  'security.postgres.tls_version': (subject) => {
    const { change, links } = parameters(subject, { ssl_min_protocol_version: 'TLSv1.2' });
    return { change, verify: [psql('SELECT version, count(*) FROM pg_stat_ssl WHERE ssl GROUP BY 1;')], care: 'oldClients', links: [DOCS.postgresTls, ...links] };
  },
  'security.postgres.logging': (subject) => {
    const { change, links } = parameters(subject, { log_connections: 'on', log_disconnections: 'on' });
    return { change, verify: [psql('SHOW log_connections;')], care: 'nothing', links: [DOCS.postgresLogging, ...links] };
  },
  'security.postgres.extensions': (_subject, { evidence }) => {
    const items = words(evidence.extensions).map((item) => /^(\S+)(?: \((.+)\))?$/.exec(item)).flatMap((match) => (match ? [{ name: match[1], database: match[2] ?? '' }] : []));
    const groups = [...new Set(items.map((item) => item.database))];
    const fdw = items.find((item) => /_fdw$/.test(item.name));
    return {
      change: [
        psql(groups.map((database) => `${database ? `\\connect ${sqlName(database)}\n` : ''}${items.filter((item) => item.database === database).map((item) => `DROP EXTENSION ${sqlName(item.name)};`).join('\n')}`).join('\n\n') || 'DROP EXTENSION YOUR_EXTENSION;'),
        ...(fdw ? [psql(`REVOKE USAGE ON FOREIGN DATA WRAPPER ${sqlName(fdw.name)} FROM PUBLIC;`)] : []),
      ],
      verify: [psql('SELECT extname, extversion FROM pg_extension ORDER BY 1;')],
      care: 'extension',
      links: [DOCS.extensions],
    };
  },
};

const redisApply = (subject: GuideSubject): GuideCode[] => restart(subject, 'redis');

const redisCli = (body: string): GuideCode => code('redisCli', 'redis', body);

export const redisGuides: Record<string, GuideBuilder> = {
  'security.redis.no_password': (subject) => {
    const cloud = cloudRedisPassword(subject);
    const { host, port } = ownAddress(subject, '6379');
    return {
      change: cloud?.change ?? [redisCli('CONFIG SET requirepass NEW_PASSWORD'), code('redis', 'conf', 'requirepass NEW_PASSWORD\nprotected-mode yes\nbind 127.0.0.1 YOUR_PRIVATE_ADDRESS')],
      apply: redisApply(subject),
      verify: [shell(`redis-cli -h ${host} -p ${port} ping`)],
      care: 'redisClients',
      links: cloud?.links ?? [DOCS.redisSecurity],
    };
  },
  'security.redis.full_access': (subject, { params }) => ({
    change: [redisCli(`ACL SETUSER ${slug(subject.name)}-app on >NEW_PASSWORD ~YOUR_PREFIX:* &YOUR_PREFIX:* +@all -@dangerous -@admin`), redisCli(`ACL SETUSER ${named(textOf(params.user) || 'default', 'user', 'YOUR_USER')} off\nCONFIG REWRITE\nACL SAVE`)],
    verify: [redisCli('ACL LIST')],
    care: 'redisClients',
    links: [DOCS.redisAcl],
  }),
  'security.redis.users': (_subject, { evidence }) => {
    const open = users(evidence.withoutPassword);
    const strong = users(evidence.fullRights);
    return {
      change: [
        ...(open.length ? [redisCli(open.map((name) => `ACL SETUSER ${named(name, 'user', 'YOUR_USER')} resetpass >NEW_PASSWORD`).join('\n'))] : []),
        ...(strong.length ? [redisCli(strong.map((name) => `ACL SETUSER ${named(name, 'user', 'YOUR_USER')} resetkeys ~YOUR_PREFIX:* -@dangerous -@admin`).join('\n'))] : []),
        redisCli('CONFIG REWRITE\nACL SAVE'),
      ],
      verify: [redisCli('ACL LIST')],
      care: 'redisClients',
      links: [DOCS.redisAcl],
    };
  },
  'security.redis.commands': (subject, { evidence }) => {
    const names = Object.entries(evidence).filter(([name, value]) => /^enable-/.test(name) && value !== 'no').map(([name]) => name);
    return {
      change: [code('redis', 'conf', (names.length ? names : ['enable-debug-command', 'enable-module-command', 'enable-protected-configs']).map((name) => `${name} no`).join('\n'))],
      apply: redisApply(subject),
      verify: [redisCli('CONFIG GET enable-*')],
      care: 'redisRestart',
      links: [DOCS.redisSecurity],
    };
  },
};

const clickhouse = (body: string): GuideCode => code('clickhouse', 'sql', body);
const usersXml = (name: string, lines: string): GuideCode => code('clickhouseUsers', 'xml', `<clickhouse>\n  <users>\n    <${name}>\n${lines}\n    </${name}>\n  </users>\n</clickhouse>`);
const xmlName = (name: string) => (/^[A-Za-z_][\w.-]*$/.test(name) ? name : 'YOUR_USER');
const HASH = shell('printf %s "NEW_PASSWORD" | sha256sum', 'value');

export const clickhouseGuides: Record<string, GuideBuilder> = {
  'security.clickhouse.no_password': (_subject, { evidence }) => {
    const names = users(evidence.users);
    const first = names[0] ?? 'default';
    return {
      change: [
        HASH,
        ...options([
          clickhouse((names.length ? names : ['default']).map((name) => `ALTER USER ${sqlName(name)} IDENTIFIED WITH sha256_password BY 'NEW_PASSWORD';`).join('\n')),
          usersXml(xmlName(first), `      <password remove="1"/>\n      <password_sha256_hex>YOUR_HASH</password_sha256_hex>\n      <networks replace="replace">\n${first === 'default' ? '        <ip>127.0.0.1</ip>\n        <ip>::1</ip>' : '        <ip>YOUR_NETWORK</ip>'}\n      </networks>`),
        ]),
      ],
      verify: [clickhouse("SELECT name, auth_type, host_ip FROM system.users WHERE has(auth_type, 'no_password');")],
      care: 'clickhouse',
      links: [DOCS.clickhouseUsers, DOCS.clickhouseXml],
    };
  },
  'security.clickhouse.anywhere': (_subject, { evidence }) => {
    const names = users(evidence.users);
    return {
      change: options([clickhouse((names.length ? names : ['YOUR_USER']).map((name) => `ALTER USER ${name === 'YOUR_USER' ? name : sqlName(name)} HOST IP 'YOUR_NETWORK';`).join('\n')), usersXml(xmlName(names[0] ?? 'YOUR_USER'), '      <networks replace="replace">\n        <ip>YOUR_NETWORK</ip>\n      </networks>')]),
      verify: [clickhouse('SELECT name, host_ip, host_names FROM system.users;')],
      care: 'address',
      links: [DOCS.clickhouseUsers, DOCS.clickhouseXml],
    };
  },
  'security.clickhouse.weak_hash': (_subject, { evidence }) => {
    const names = [...users(evidence.plain), ...users(evidence.sha1)];
    return {
      change: [HASH, ...options([clickhouse((names.length ? names : ['YOUR_USER']).map((name) => `ALTER USER ${name === 'YOUR_USER' ? name : sqlName(name)} IDENTIFIED WITH sha256_password BY 'NEW_PASSWORD';`).join('\n')), usersXml(xmlName(names[0] ?? 'YOUR_USER'), '      <password remove="1"/>\n      <password_double_sha1_hex remove="1"/>\n      <password_sha256_hex>YOUR_HASH</password_sha256_hex>')])],
      verify: [clickhouse('SELECT name, auth_type FROM system.users;')],
      care: 'clickhouse',
      links: [DOCS.clickhouseUsers, DOCS.clickhouseXml],
    };
  },
  'security.clickhouse.rights': (_subject, { params, evidence }) => {
    const name = users(evidence.fromAnywhere)[0] ?? (textOf(params.user) || 'YOUR_USER');
    const shown = name === 'YOUR_USER' ? name : sqlName(name);
    return {
      change: [clickhouse(`SHOW GRANTS FOR ${shown};\nREVOKE ALL ON *.* FROM ${shown};\nGRANT SELECT, INSERT ON YOUR_DATABASE.* TO ${shown};`)],
      verify: [clickhouse(`SHOW GRANTS FOR ${shown};`)],
      care: 'databaseRights',
      links: [DOCS.clickhouseUsers],
    };
  },
  'security.clickhouse.limits': () => ({
    change: options([clickhouse('CREATE SETTINGS PROFILE IF NOT EXISTS limits SETTINGS max_memory_usage = 10000000000, max_execution_time = 60 TO ALL;'), code('clickhouseUsers', 'xml', '<clickhouse>\n  <profiles>\n    <default>\n      <max_memory_usage>10000000000</max_memory_usage>\n      <max_execution_time>60</max_execution_time>\n    </default>\n  </profiles>\n</clickhouse>')]),
    verify: [clickhouse("SELECT name, value FROM system.settings WHERE name IN ('max_memory_usage', 'max_execution_time');")],
    care: 'clickhouse',
    links: [DOCS.clickhouseLimits],
  }),
  'security.clickhouse.logging': (subject, { evidence }) => {
    const tables = words(evidence.missing).filter((name) => /^[a-z_]+$/.test(name));
    return {
      change: [
        code(
          'clickhouseServer',
          'xml',
          `<clickhouse>\n${(tables.length ? tables : ['query_log', 'session_log']).map((name) => `  <${name}>\n    <database>system</database>\n    <table>${name}</table>\n    <partition_by>toYYYYMM(event_date)</partition_by>\n    <ttl>event_date + INTERVAL 30 DAY DELETE</ttl>\n    <flush_interval_milliseconds>7500</flush_interval_milliseconds>\n  </${name}>`).join('\n')}\n</clickhouse>`,
        ),
      ],
      apply: restart(subject, 'clickhouse-server'),
      verify: [clickhouse("SELECT name FROM system.tables WHERE database = 'system' AND name IN ('query_log', 'session_log');")],
      care: 'clickhouse',
      links: [DOCS.clickhouseLog],
    };
  },
};

const nats = (body: string): GuideCode => code('nats', 'conf', body);

function natsReload(subject: GuideSubject): GuideCode[] {
  const { host } = subject;
  if (host.type === 'docker' && !host.unit) return [shell(`docker kill --signal HUP ${containerName(subject)}`)];
  if (onKubernetes(subject)) return [shell(`${kubectl(subject)} exec ${quoted(host.type === 'kubernetes' ? `${host.workload}/${host.name || 'YOUR_WORKLOAD'}` : 'YOUR_WORKLOAD')} -- nats-server --signal reload`)];
  return cloudRestart(subject) ?? [shell('nats-server -t -c /etc/nats/nats-server.conf\nsudo nats-server --signal reload')];
}

export function natsRestart(subject: GuideSubject): GuideCode[] {
  const { host } = subject;
  return host.type === 'docker' || host.type === 'kubernetes' ? restart(subject, 'nats-server') : cloudRestart(subject) ?? [shell('nats-server -t -c /etc/nats/nats-server.conf\nsudo systemctl restart nats-server')];
}

/** Keeps the monitoring page of NATS off public networks, the way the server runs. */
export function natsMonitor(subject: GuideSubject): Pick<GuideDraft, 'change' | 'apply'> {
  const { host } = subject;
  if (host.type === 'docker' && !host.unit) return { change: [compose(subject, 'ports:\n  - "4222:4222"\n  - "127.0.0.1:8222:8222"')], apply: [composeUp(subject)] };
  if (host.type === 'kubernetes') return { change: [shell(`${kubectl(subject)} get services\n${kubectl(subject)} patch service YOUR_MONITORING_SERVICE --patch '{"spec":{"type":"ClusterIP"}}'`)], apply: [] };
  return { change: [code('nats', 'conf', 'http: "YOUR_PRIVATE_ADDRESS:8222"')], apply: natsRestart(subject) };
}

export const natsGuides: Record<string, GuideBuilder> = {
  'security.nats.no_auth': (subject) => ({
    change: [shell('nats server passwd', 'value'), nats('authorization {\n  users = [\n    {\n      user: "YOUR_APP"\n      password: "YOUR_HASH"\n      permissions: {\n        publish: ["YOUR_SUBJECTS.>", "$JS.API.>", "$JS.ACK.>"]\n        subscribe: ["YOUR_SUBJECTS.>", "_INBOX.>"]\n      }\n    }\n  ]\n}')],
    apply: natsReload(subject),
    verify: [shell(`nats --server nats://${subject.address || 'YOUR_SERVER:4222'} rtt`)],
    care: 'natsRestart',
    links: [DOCS.natsAuth, DOCS.natsRights],
  }),
  'security.nats.open_links': (subject, { evidence }) => {
    const doors = records(evidence.doors).map((door) => ({ name: textOf(door.name), port: textOf(door.port) }));
    const block = (name: string) => (/leaf/i.test(name) ? 'leafnodes' : /gateway/i.test(name) ? 'gateway' : /websocket/i.test(name) ? 'websocket' : /mqtt/i.test(name) ? 'mqtt' : 'cluster');
    const own = doors.length ? doors : [{ name: 'cluster', port: '6222' }];
    return {
      change: [
        nats(
          own
            .map((door) => {
              const name = block(door.name);
              const between = name === 'cluster' || name === 'gateway' || name === 'leafnodes';
              return `${name} {\n${name === 'gateway' ? '  name: "YOUR_CLUSTER"\n' : ''}  port: ${door.port || 6222}\n  tls {\n    cert_file: "/etc/nats/tls/server.crt"\n    key_file: "/etc/nats/tls/server.key"\n    ca_file: "/etc/nats/tls/ca.crt"\n  }${between ? '\n  authorization {\n    user: "YOUR_USER"\n    password: "NEW_PASSWORD"\n  }' : ''}\n}`;
            })
            .join('\n\n'),
        ),
      ],
      apply: natsRestart(subject),
      verify: [shell(own.map((door) => `openssl s_client -connect ${hostName(`tcp://${subject.address}`) || 'YOUR_SERVER'}:${door.port || 6222} </dev/null | openssl x509 -noout -subject -dates`).join('\n'))],
      care: 'natsRestart',
      links: [DOCS.natsTls],
    };
  },
  'security.nats.accounts': (subject) => ({
    change: [nats('accounts {\n  YOUR_APP {\n    jetstream: enabled\n    users: [\n      { user: "YOUR_APP", password: "YOUR_HASH" }\n    ]\n  }\n  SYS {\n    users: [\n      { user: "admin", password: "YOUR_HASH" }\n    ]\n  }\n}\n\nsystem_account: SYS')],
    apply: natsRestart(subject),
    verify: [shell('nats server report accounts')],
    care: 'natsAccounts',
    links: [DOCS.natsAccounts],
  }),
};

const TLS_LINES: Partial<Record<string, (subject: GuideSubject) => { change: GuideCode[]; apply: GuideCode[]; verify: string; link: { name: string; url: string } }>> = {
  postgres: () => ({
    change: [psql(`ALTER SYSTEM SET ssl = 'on';\nALTER SYSTEM SET ssl_cert_file = '/etc/postgresql/tls/server.crt';\nALTER SYSTEM SET ssl_key_file = '/etc/postgresql/tls/server.key';\nALTER SYSTEM SET ssl_min_protocol_version = 'TLSv1.2';\n${RELOAD}`), code('app', 'env', 'DATABASE_URL=postgresql://YOUR_USER:YOUR_PASSWORD@YOUR_SERVER:5432/YOUR_DATABASE?sslmode=verify-full&sslrootcert=/etc/ssl/ca.crt'), code('hba', 'conf', 'hostssl    all  all  YOUR_NETWORK  scram-sha-256\nhostnossl  all  all  all           reject')],
    apply: [],
    verify: ' -starttls postgres',
    link: DOCS.postgresTls,
  }),
  redis: (subject) => ({
    change: [code('redis', 'conf', 'tls-port 6379\nport 0\ntls-cert-file /etc/redis/tls/server.crt\ntls-key-file /etc/redis/tls/server.key\ntls-ca-cert-file /etc/redis/tls/ca.crt\ntls-auth-clients optional'), code('app', 'env', 'REDIS_URL=rediss://YOUR_USER:YOUR_PASSWORD@YOUR_SERVER:6379')],
    apply: redisApply(subject),
    verify: '',
    link: DOCS.redisTls,
  }),
  clickhouse: (subject) => ({
    change: [
      code(
        'clickhouseServer',
        'xml',
        '<clickhouse>\n  <https_port>8443</https_port>\n  <tcp_port_secure>9440</tcp_port_secure>\n  <http_port remove="1"/>\n  <tcp_port remove="1"/>\n  <openSSL>\n    <server>\n      <certificateFile>/etc/clickhouse-server/tls/server.crt</certificateFile>\n      <privateKeyFile>/etc/clickhouse-server/tls/server.key</privateKeyFile>\n      <disableProtocols>sslv2,sslv3,tlsv1,tlsv1_1</disableProtocols>\n      <preferServerCiphers>true</preferServerCiphers>\n    </server>\n  </openSSL>\n</clickhouse>',
      ),
    ],
    apply: restart(subject, 'clickhouse-server'),
    verify: '',
    link: DOCS.clickhouseTls,
  }),
  nats: (subject) => ({
    change: [nats('tls {\n  cert_file: "/etc/nats/tls/server.crt"\n  key_file: "/etc/nats/tls/server.key"\n  ca_file: "/etc/nats/tls/ca.crt"\n}'), code('app', 'env', 'NATS_URL=tls://YOUR_SERVER:4222')],
    apply: natsRestart(subject),
    verify: '',
    link: DOCS.natsTls,
  }),
};

export const transportGuide: GuideBuilder = (subject, facts) => {
  const lines = TLS_LINES[subject.kind ?? '']?.(subject);
  if (!lines) return {};
  const cloud = cloudTransport(subject);
  const address = textOf(facts.params.address) || subject.address || 'YOUR_SERVER:5432';
  return {
    change: cloud ? (cloud.change ?? []) : lines.change,
    apply: cloud ? (cloud.apply ?? []) : lines.apply,
    verify: [shell(`openssl s_client -connect ${quoted(address)}${lines.verify} </dev/null`)],
    care: 'tls',
    links: cloud ? cloud.links : [lines.link],
  };
};

export const addressGuide: GuideBuilder = (subject, { params }) => {
  const address = textOf(params.address) || subject.address;
  const port = portOf(address) || 'YOUR_PORT';
  const { host } = subject;
  const cloud = cloudAddress(subject, port);
  const verify = [shell(`nc -vz -w 5 ${quoted(hostName(`tcp://${address}`) || 'YOUR_SERVER')} ${port}`)];
  if (cloud) return { ...cloud, verify, care: ['address', 'watched'] };
  const change: GuideCode[] =
    host.type === 'gce'
      ? [shell(`gcloud compute firewall-rules create ${slug(subject.name)}-from-own-network${host.project ? ` --project=${quoted(host.project)}` : ' --project=YOUR_PROJECT'} --network=YOUR_NETWORK_NAME --direction=INGRESS --allow=tcp:${port} --source-ranges=YOUR_NETWORK`, 'gcloud'), shell(`gcloud compute instances delete-access-config ${quoted(host.instance || 'YOUR_MACHINE')}${vmFlags(subject)}`, 'gcloud')]
      : host.type === 'docker' && !host.unit
        ? [compose(subject, `ports:\n  - "127.0.0.1:${port}:${port}"`)]
        : host.type === 'kubernetes'
          ? [shell(`${kubectl(subject)} get services\n${kubectl(subject)} patch service ${quoted(host.name || 'YOUR_SERVICE')} --patch '{"spec":{"type":"ClusterIP"}}'`)]
          : [shell(firewall(port), 'server')];
  return {
    change,
    apply: host.type === 'docker' && !host.unit ? [composeUp(subject)] : [],
    verify,
    care: [host.type === 'gce' ? 'machine' : 'address', 'watched'],
    links: host.type === 'gce' ? [{ name: 'Google Cloud: VPC firewall rules', url: 'https://docs.cloud.google.com/firewall/docs/using-firewalls' }] : host.type === 'docker' ? [{ name: 'Docker: packet filtering and firewalls', url: 'https://docs.docker.com/engine/network/packet-filtering-firewalls/' }] : [],
  };
};
