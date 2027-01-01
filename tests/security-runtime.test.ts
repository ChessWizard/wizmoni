import { describe, expect, it } from 'vitest';
import { adminOutcome, backupOutcome, publicRunOutcome, rateLimitOutcome, versionOutcomes, zitadelOutcomes } from '@/core/security/products';
import { cloudRunFacts, dockerFacts, identityOutcome, instanceFacts, instanceOutcomes, looseTag, podFacts, runtimeOutcomes, secretNames, strongRights } from '@/core/security/runtime';
import { ERROR_SIGNS, FOREIGN_ORIGIN, SITE_PROBES, corsProblem, siteName, siteOutcomes } from '@/core/security/sites';
import type { ProbeAnswer, SiteFacts } from '@/core/security/sites';
import { addressOutcome, clickhouseOutcomes, listed, natsOutcomes, postgresOutcomes, redisOutcomes, ruleText, transportOutcome } from '@/core/security/stores';
import type { PostgresAccessRule, PostgresFacts } from '@/core/security/stores';
import { compareVersions, versionParts, versionState } from '@/core/security/versions';
import type { VersionProduct } from '@/core/security/versions';

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const find = (list: { key: string; state: string; severity: string | null; params: Record<string, string | number>; evidence: Record<string, unknown> }[], key: string) => list.find((item) => item.key === key);

describe('versions', () => {
  it.each([
    ['1.2.10', '1.2.9', 1],
    ['17', '17.0.0', 0],
    ['v7.2.4', '7.4', -1],
  ])('compares %s with %s', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });

  it('reads the number out of a banner', () => {
    expect(versionParts('PostgreSQL 16.4 (Debian 16.4-1)')).toEqual([16, 4]);
  });

  it.each<[VersionProduct, string, boolean | null, boolean]>([
    ['postgres', '18.7', true, false],
    ['postgres', '18.1', true, true],
    ['postgres', '18', true, false],
    ['postgres', '14.25', false, false],
    ['postgres', '9.4.1', false, false],
    ['postgres', '22.0', null, false],
    ['redis', '8.12.0', true, true],
    ['redis', '7.2.4', true, true],
    ['nats', '2.10.11', false, false],
    ['nats', '2.16.0', null, false],
    ['nginx', '1.27.5-alpine', false, false],
    ['caddy', '2.11.9', true, false],
  ])('%s %s: supported %s, behind %s', (product, version, supported, behind) => {
    expect(versionState(product, version, NOW)).toMatchObject({ supported, behind });
  });

  it('keeps a line supported through its last day', () => {
    expect(versionState('redis', '8.8.6', Date.UTC(2027, 0, 29, 23, 0))?.supported).toBe(true);
    expect(versionState('redis', '8.8.6', Date.UTC(2027, 0, 30, 1, 0))?.supported).toBe(false);
  });

  it('answers nothing without a number', () => {
    expect([versionState('redis', '', NOW), versionState('redis', 'latest', NOW)]).toEqual([null, null]);
  });

  it('turns a state into two outcomes', () => {
    expect(versionOutcomes('postgres', '14.1', NOW).map((item) => [item.state, item.severity])).toEqual([['fail', 'WARN'], ['fail', 'INFO']]);
    expect(versionOutcomes('postgres', null, NOW).map((item) => item.reason)).toEqual(['noVersion', 'noVersion']);
    expect(versionOutcomes(null, '1.0', NOW).map((item) => item.reason)).toEqual(['unknownProduct', 'unknownProduct']);
    expect(versionOutcomes('nats', '2.16.0', NOW).map((item) => item.state)).toEqual(['skip', 'skip']);
  });
});

describe('data servers', () => {
  const rule = (over: Partial<PostgresAccessRule>): PostgresAccessRule => ({ type: 'host', databases: ['all'], users: ['all'], address: '192.0.2.0', mask: '255.255.255.0', method: 'scram-sha-256', ...over });
  const facts = (over: Partial<PostgresFacts>): PostgresFacts => ({ settings: { password_encryption: 'scram-sha-256', log_connections: 'on', ssl: 'on', ssl_min_protocol_version: 'TLSv1.2' }, rules: [], roles: [], weakUsers: [], clients: [], plainClients: 0, openSchemas: [], strongRoles: [], definers: [], publicTables: [], extensions: [], ...over });

  it('lists a few and counts the rest, without repeats or blanks', () => {
    expect(listed(['a', 'b', 'a', '', 'c'], 2)).toBe('a, b +1');
  });

  it.each([
    [{ method: 'trust' }, 'CRIT'],
    [{ method: 'password' }, 'WARN'],
    [{ method: 'password', type: 'hostssl' }, null],
    [{ method: 'trust', type: 'local', address: null }, null],
    [{ method: 'trust', address: '127.0.0.1' }, null],
    [{ method: 'trust', address: '::1' }, null],
    [{ method: 'trust', address: 'localhost', mask: null }, null],
  ])('grades the rule %j as %s', (over, severity) => {
    expect(find(postgresOutcomes(facts({ rules: [rule(over)] }), false), 'security.postgres.trust')?.severity).toBe(severity);
  });

  it.each([
    [{}, 'host all all 192.0.2.0/24 scram-sha-256'],
    [{ address: '2001:db8::', mask: 'ffff:ffff::' }, 'host all all 2001:db8::/32 scram-sha-256'],
    [{ address: 'all', mask: null }, 'host all all all scram-sha-256'],
    [{ type: 'local', address: null, mask: null, method: 'peer' }, 'local all all peer'],
    [{ databases: ['shop', 'old shop'], users: ['app', 'a,b'] }, 'host shop,"old shop" app,"a,b" 192.0.2.0/24 scram-sha-256'],
  ])('writes the rule %j the way the file wants it', (over, text) => {
    expect(ruleText(rule(over))).toBe(text);
  });

  it.each([
    [{ address: 'all', mask: null }, 'fail'],
    [{ address: '0.0.0.0', mask: '0.0.0.0' }, 'fail'],
    [{ address: '::', mask: '::' }, 'fail'],
    [{ address: 'all', method: 'reject' }, 'pass'],
    [{}, 'pass'],
  ])('sees an open door in %j: %s', (over, state) => {
    expect(find(postgresOutcomes(facts({ rules: [rule(over)] }), true), 'security.postgres.anywhere')?.state).toBe(state);
  });

  it('skips what it may not read and passes what is fine', () => {
    const hidden = postgresOutcomes(facts({ settings: {}, rules: null, roles: null, weakUsers: null, clients: null, openSchemas: null, strongRoles: null, definers: null, publicTables: null, extensions: null }), null);
    expect(hidden.every((item) => item.state === 'skip')).toBe(true);
    expect(postgresOutcomes(facts({}), false).every((item) => item.state === 'pass')).toBe(true);
    expect(find(postgresOutcomes(facts({ settings: { password_encryption: 'md5', log_connections: '' } }), false), 'security.postgres.weak_hash')?.state).toBe('fail');
  });

  it.each([
    [{ encrypted: false, tunnelled: false, outside: true, plainClients: null }, 'CRIT'],
    [{ encrypted: false, tunnelled: false, outside: false, plainClients: null }, 'INFO'],
    [{ encrypted: true, tunnelled: false, outside: true, plainClients: 2 }, 'WARN'],
    [{ encrypted: true, tunnelled: false, outside: true, plainClients: 0 }, null],
    [{ encrypted: false, tunnelled: true, outside: true, plainClients: null }, null],
  ])('grades transport %j as %s', (over, severity) => {
    expect(transportOutcome({ serverOffers: null, address: 'db.example.com', ...over }).severity).toBe(severity);
  });

  it('grades a public address', () => {
    const base = { address: 'db.example.com', outside: true, encrypted: false, tunnelled: false };
    expect([addressOutcome(base).severity, addressOutcome({ ...base, encrypted: true }).severity, addressOutcome({ ...base, outside: null }).state, addressOutcome({ ...base, tunnelled: true }).state]).toEqual(['CRIT', 'WARN', 'skip', 'pass']);
  });

  it.each([
    ['+@all', '~*', 'fail'],
    ['+@all -@dangerous', '~*', 'pass'],
    ['+@all', '~app:*', 'pass'],
    ['+get +set', '~*', 'pass'],
  ])('reads Redis rights %s %s: %s', (commands, keys, state) => {
    const account = { name: 'default', enabled: true, open: false, commands, keys };
    expect(find(redisOutcomes({ answersAnyone: false, protectedMode: 'yes', bind: '', account, signedInAs: 'default', users: null, commands: null }, false), 'security.redis.full_access')?.state).toBe(state);
  });

  it('grades ClickHouse users by where they may come from', () => {
    const users = [{ name: 'default', auth: ['no_password'], networks: ['127.0.0.1', '::1'] }];
    const rest = { strongUsers: null, limits: null };
    expect(clickhouseOutcomes({ users, answersAnyone: false, queryLog: true, sessionLog: true, ...rest }, true).map((item) => item.state)).toEqual(['pass', 'pass', 'pass', 'skip', 'skip', 'pass']);
    const open = clickhouseOutcomes({ users: [{ ...users[0], networks: ['::/0'] }], answersAnyone: true, queryLog: false, sessionLog: false, ...rest }, true);
    expect(open.filter((item) => item.state === 'fail').map((item) => item.severity)).toEqual(['CRIT', 'WARN', 'INFO']);
    expect(open[0].params).toEqual({ users: 'default', count: 1 });
  });

  it('grades how ClickHouse keeps passwords, rights and limits', () => {
    const anywhere = ['::/0'];
    const out = clickhouseOutcomes({ users: [{ name: 'app', auth: ['plaintext_password'], networks: anywhere }, { name: 'old', auth: ['double_sha1_password'], networks: ['10.0.0.0/8'] }, { name: 'new', auth: ['sha256_password'], networks: anywhere }], answersAnyone: false, queryLog: true, sessionLog: true, strongUsers: ['app', 'old'], limits: { max_memory_usage: '0', max_execution_time: '60' } }, true);
    expect(find(out, 'security.clickhouse.weak_hash')).toMatchObject({ severity: 'WARN', params: { count: 2, user: 'app' } });
    expect(find(out, 'security.clickhouse.rights')).toMatchObject({ severity: 'WARN', params: { count: 1, users: 'app' } });
    expect(find(out, 'security.clickhouse.limits')).toMatchObject({ severity: 'INFO', params: { items: 'max_memory_usage' } });
  });

  it('grades NATS doors', () => {
    const [auth, links] = natsOutcomes({ authRequired: false, tlsRequired: false, monitorOpen: null, accounts: ['$G'], openUsers: [], doors: [{ name: 'cluster', port: 6222, host: '', tls: false }, { name: 'gateway', port: 0, host: '', tls: false }] }, true);
    expect([auth.severity, links.severity, links.params.count]).toEqual(['CRIT', 'INFO', 1]);
    const accounts = (over: { accounts: string[] | null; openUsers: string[] }) => find(natsOutcomes({ authRequired: true, tlsRequired: true, monitorOpen: false, doors: [], ...over }, false), 'security.nats.accounts');
    expect(accounts({ accounts: ['$G', '$SYS'], openUsers: [] })?.severity).toBe('INFO');
    expect(accounts({ accounts: ['$G', 'SHOP'], openUsers: [] })?.state).toBe('pass');
    expect(accounts({ accounts: ['SHOP'], openUsers: ['mqtt: guest'] })?.severity).toBe('WARN');
    expect(accounts({ accounts: null, openUsers: [] })?.state).toBe('skip');
  });
});

describe('containers and machines', () => {
  it('finds secrets by name, not their references', () => {
    const pairs = (names: string[]) => names.map((name) => ({ name, value: 'x1' }));
    const secret = ['PASSWORD', 'DB_PASS', 'API_KEY', 'APIKEY', 'AWS_SECRET_ACCESS_KEY', 'JWT_SECRET'];
    expect(secretNames(pairs(secret))).toEqual(secret);
    expect(secretNames(pairs(['PASSWORD_FILE', 'TOKEN_TTL', 'AWS_ACCESS_KEY_ID', 'SECRET_NAME', 'COMPASS_MODE', 'PATH']))).toEqual([]);
    expect(secretNames([{ name: 'PASSWORD', value: '' }])).toEqual([]);
  });

  it('judges a connection address by whether it carries a password', () => {
    expect(secretNames([{ name: 'DATABASE_URL', value: 'postgres://db.example.com/shop' }])).toEqual([]);
    expect(secretNames([{ name: 'DATABASE_URL', value: 'postgres://app:pw@db.example.com/shop' }])).toEqual(['DATABASE_URL']);
  });

  it.each([
    ['PGPASSWORD', 'x1'],
    ['REDIS_URL', 'redis://:pw@cache.example.com:6379'],
  ])('finds the password in %s', (name, value) => {
    expect(secretNames([{ name, value }])).toEqual([name]);
  });

  const inspect = {
    Name: '/demo-shop-db',
    Config: { Image: 'postgres:17.5', User: '', Env: ['POSTGRES_PASSWORD=a=b', 'EMPTY'] },
    HostConfig: { Privileged: false, NetworkMode: 'bridge', Memory: 0, CapAdd: ['CAP_SYS_ADMIN'], SecurityOpt: ['seccomp=unconfined'], Binds: ['/var/run/docker.sock:/var/run/docker.sock', 'data:/var/lib/postgresql'] },
    NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }, { HostIp: '::', HostPort: '5432' }], '8080/tcp': null } },
  };

  it('reads a docker inspect', () => {
    expect(dockerFacts(inspect)).toMatchObject({ name: 'demo-shop-db', user: '', capabilities: ['SYS_ADMIN'], unconfined: true, memoryLimit: false, hostPaths: ['/var/run/docker.sock'], plainSecrets: ['POSTGRES_PASSWORD'] });
    expect(dockerFacts(inspect).published).toHaveLength(2);
    expect(dockerFacts(null)).toMatchObject({ name: '', published: [], plainSecrets: [], memoryLimit: null });
  });

  it('counts one port published on IPv4 and IPv6 once', () => {
    expect(find(runtimeOutcomes('postgres', [dockerFacts(inspect)]), 'security.container.ports')?.params).toMatchObject({ items: '5432', count: 1 });
  });

  it('reads a pod and a Cloud Run service', () => {
    const [pod] = podFacts({ hostNetwork: true, securityContext: { runAsNonRoot: true }, volumes: [{ name: 'h', hostPath: { path: '/' } }], containers: [{ name: 'app', image: 'registry.example.com:5000/app', volumeMounts: [{ name: 'h' }], env: [{ name: 'TOKEN', valueFrom: {} }] }] }, 'demo');
    expect(pod).toMatchObject({ user: 'nonroot', hostNetwork: true, hostPaths: ['/'], plainSecrets: [], memoryLimit: false });
    expect(strongRights(pod).full).toBe(true);
    const run = runtimeOutcomes('api', cloudRunFacts({ template: { containers: [{ image: 'app:1.2', env: [{ name: 'API_KEY', value: 'k' }] }] } }));
    expect(run.filter((item) => item.state !== 'skip').map((item) => [item.key, item.state])).toEqual([['security.container.env', 'fail'], ['security.container.image', 'pass']]);
    expect(find(run, 'security.container.env')?.severity).toBe('WARN');
    expect(runtimeOutcomes('api', [])).toEqual([]);
  });

  it('treats the docker socket as control of the whole machine', () => {
    const facts = dockerFacts({ Config: { Image: 'app:1' }, HostConfig: { Binds: ['/var/run/docker.sock:/var/run/docker.sock'] } });
    expect(find(runtimeOutcomes('worker', [facts]), 'security.container.privileged')?.severity).toBe('CRIT');
  });

  it('expects a proxy to publish web ports', () => {
    const facts = dockerFacts({ Config: { Image: 'nginx:1.31' }, HostConfig: { PortBindings: { '80/tcp': [{ HostPort: '80' }], '443/tcp': [{ HostPort: '443' }] } } });
    expect(find(runtimeOutcomes('proxy', [facts]), 'security.container.ports')?.state).toBe('pass');
    expect(find(runtimeOutcomes('proxy', [facts]), 'security.container.root')?.state).toBe('skip');
  });

  it.each([
    ['nginx', true],
    ['nginx:latest', true],
    ['registry.example.com:5000/app', true],
    ['registry.example.com:5000/app:1.2', false],
    ['app@sha256:abc', false],
    ['sha256:abc', false],
    ['', false],
  ])('calls the tag of %j loose: %s', (image, expected) => {
    expect(looseTag(image)).toBe(expected);
  });

  it('grades a machine and its account', () => {
    const facts = instanceFacts({ name: 'db-1', metadata: { items: [{ key: 'serial-port-enable', value: 'TRUE' }] }, networkInterfaces: [{ accessConfigs: [{ natIP: '203.0.113.4' }] }], serviceAccounts: [{ email: '123-compute@developer.gserviceaccount.com', scopes: ['https://www.googleapis.com/auth/cloud-platform'] }] });
    expect(instanceOutcomes('redis', facts).map((item) => item.severity)).toEqual(['WARN', 'WARN']);
    expect(identityOutcome('svc@demo.iam.gserviceaccount.com', true).state).toBe('pass');
    expect(identityOutcome('', true, true).state).toBe('fail');
  });
});

describe('websites', () => {
  const probe = (path: string) => SITE_PROBES.find((item) => item.path === path)!;
  const answer = (over: Partial<ProbeAnswer>): ProbeAnswer => ({ status: 200, headers: {}, body: '', ...over });
  const spa = answer({ headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>demo-shop</title>\n-- \nSET x' });

  it.each([
    ['/.env', 'DB_PASSWORD=x'],
    ['/.git/HEAD', 'ref: refs/heads/main\n'],
    ['/dump.sql', '-- dump\nCREATE TABLE a();'],
    ['/uploads/', '<title>Index of /uploads</title>'],
    ['/metrics', '# HELP up up\n'],
  ])('finds %s', (path, body) => {
    expect(probe(path).hit(answer({ body }))).toBe(true);
    expect(probe(path).hit(answer({ status: 404, body }))).toBe(false);
  });

  it('is not fooled by a single page app that answers everything', () => {
    expect(SITE_PROBES.filter((item) => item.method === 'GET' && item.hit(spa)).map((item) => item.path)).toEqual([]);
  });

  it.each([
    [302, `${FOREIGN_ORIGIN}/`, true],
    [301, '//security-check.example/x', true],
    [302, `/login?next=${encodeURIComponent(FOREIGN_ORIGIN)}`, false],
    [302, 'https://security-check.example.com/', false],
    [200, `${FOREIGN_ORIGIN}/`, false],
  ])('%i to %s leaves the site: %s', (status, location, expected) => {
    expect(probe('//security-check.example/%2f..').hit(answer({ status, headers: { location } }))).toBe(expected);
  });

  it('knows a stack trace from a plain error', () => {
    expect(ERROR_SIGNS.test('Error: x\n    at run (/app/server.js:10:5)')).toBe(true);
    expect(ERROR_SIGNS.test('Page not found. Please look at our catalogue (page 2).')).toBe(false);
  });

  it('judges cross origin answers and names a site', () => {
    expect(corsProblem({ 'access-control-allow-origin': FOREIGN_ORIGIN, 'access-control-allow-credentials': 'true' })).toEqual({ any: true, credentials: true });
    expect(corsProblem({ 'access-control-allow-origin': '*' })).toBeNull();
    expect([siteName('https://shop.example.com:8443/a'), siteName('nonsense')]).toEqual(['shop.example.com:8443', 'nonsense']);
  });

  const site = (over: Partial<SiteFacts> = {}): SiteFacts => ({ url: 'https://shop.example.com', outside: true, error: null, status: 200, headers: {}, plain: 'closed', oldProtocols: [], probes: { found: [], asked: 10, failed: 0 }, ciphers: null, page: null, inputs: null, ...over });
  const chosen = new Set(['security.web.https', 'security.web.tls', 'security.web.cors', 'security.web.cookies', 'security.web.files']);
  const states = (facts: SiteFacts[]) => siteOutcomes('webapp', facts, chosen).map((item) => item.state);

  it('skips without an address, errs without an answer, passes a clean site', () => {
    expect(states([])).toEqual(['skip', 'skip', 'skip', 'skip', 'skip']);
    expect(states([site({ error: 'timeout', status: null, oldProtocols: null, probes: null })])).toEqual(['pass', 'error', 'error', 'error', 'error']);
    expect(states([site()])).toEqual(['pass', 'pass', 'pass', 'pass', 'pass']);
    expect(siteOutcomes('webapp', [site()], new Set())).toEqual([]);
  });

  it('grades plain HTTP, old protocols, session cookies and found files', () => {
    const out = siteOutcomes('webapp', [site({ plain: { status: 200, location: '' }, oldProtocols: ['TLSv1'], headers: { 'set-cookie': 'session=1; Path=/' }, probes: { found: [{ id: 'env', check: 'security.web.files', path: '/.env', severity: 'CRIT' }], asked: 10, failed: 0 } })], chosen);
    expect(out.map((item) => item.severity)).toEqual(['WARN', 'WARN', 'WARN', null, 'CRIT']);
    expect(siteOutcomes('webapp', [site({ plain: { status: 301, location: 'https://shop.example.com/' } })], chosen)[0].state).toBe('pass');
  });
});

describe('products', () => {
  it('grades the sign-in server', () => {
    expect(zitadelOutcomes({ policies: null, admins: null, tokens: null }, NOW).map((item) => item.state)).toEqual(['skip', 'skip', 'skip']);
    const out = zitadelOutcomes({ policies: null, admins: Array.from({ length: 4 }, (_, i) => ({ login: `a${i}@example.com`, roles: ['IAM_OWNER'] })), tokens: [{ id: '1', type: 'pat', expiresAt: null, createdAt: null }, { id: '2', type: 'key', expiresAt: NOW + 1000, createdAt: null }] }, NOW);
    expect([out[1].state, out[2].params]).toEqual(['fail', { count: 1, total: 2 }]);
  });

  it.each([
    ['limit_req zone=login burst=5;', 'pass'],
    ['# limit_req zone=login;', 'fail'],
    ['middlewares:\n  rl:\n    rateLimit:\n      average: 10', 'pass'],
    ['server { listen 80; }', 'fail'],
  ])('finds a rate limit in %j: %s', (text, state) => {
    expect(rateLimitOutcome([{ text }]).state).toBe(state);
  });

  it('skips a proxy without configuration', () => {
    expect([rateLimitOutcome(null).state, rateLimitOutcome([]).state]).toEqual(['skip', 'skip']);
  });

  it('grades admin addresses, public workers and backups', () => {
    const admin = { address: 'https://admin.example.com', outside: true, guarded: false, answers: true, controls: true };
    expect([adminOutcome(admin).severity, adminOutcome({ ...admin, controls: false }).severity, adminOutcome({ ...admin, guarded: true }).state, adminOutcome({ ...admin, answers: null }).state]).toEqual(['CRIT', 'WARN', 'pass', 'error']);
    expect([publicRunOutcome({ ingressAll: true, anyone: true }).state, publicRunOutcome({ ingressAll: false, anyone: true }).state, publicRunOutcome({ ingressAll: true, anyone: null }).state]).toEqual(['fail', 'pass', 'skip']);
    expect([backupOutcome('ok', NOW, NOW).state, backupOutcome('waiting', null, NOW).state, backupOutcome('failing', NOW - 3 * 86_400_000, NOW).evidence.days]).toEqual(['pass', 'skip', 3]);
  });
});
