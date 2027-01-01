import { describe, expect, it } from 'vitest';
import { bucketIssues, policyIssues } from '@/core/cloudsec/gcp';
import type { CloudScope } from '@/core/cloudsec/model';
import { CLOUD_PARTS } from '@/core/cloudsec/model';
import { parseNginx, walkNginx } from '@/core/proxies/nginx';
import type { ProxyEngine } from '@/core/resources/kinds';
import { SECURITY_CHECKS } from '@/core/security/checks';
import type { AccountRead } from '@/core/security/cloud';
import { bindingsOf, CLOUD_SCAN_CHECKS, cloudOutcome, openBucket } from '@/core/security/cloud';
import { caaOutcome, danglingAlias, isName, mailOutcome, mailProblem, registeredDomain, takeoverOutcome } from '@/core/security/domains';
import type { DomainFacts } from '@/core/security/domains';
import { hostPortsOutcome, sharedPlatform } from '@/core/security/host-ports';
import { inputHit, inputProbes } from '@/core/security/inputs';
import { leaksIn, tokenProblems } from '@/core/security/leaks';
import { librariesIn } from '@/core/security/libraries';
import { cacheProblem, defaultPage, internalNames, ownScripts, pageFindings, pageParts, sameSite } from '@/core/security/pages';
import { pipelineHits, pipelineOutcomes } from '@/core/security/pipelines';
import { configHits, proxyConfigOutcomes } from '@/core/security/proxy-config';
import { TESTING_GUIDE, checksCovering, referencesOf } from '@/core/security/references';
import { branchOutcome, codeAlert, dependencyAlert, repositoryAlertsOutcome, secretAlert } from '@/core/security/repositories';
import type { RepositoryFacts } from '@/core/security/repositories';
import { networkPolicies, networkPolicyOutcome } from '@/core/security/runtime';
import { redisUsers } from '@/core/security/stores';
import { fixedVersion, knownVulnerabilities, ratingSeverity, vulnerableOutcome } from '@/core/security/vulnerabilities';
import { accountRead } from './helpers/security-samples';

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const KEY = ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_');
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (head: unknown, body: unknown) => `${encoded(head)}.${encoded(body)}.c2lnbmF0dXJl`;

describe('standards', () => {
  it('names a standard for every check that has one', () => {
    const without = SECURITY_CHECKS.filter((check) => !referencesOf(check.key).length).map((check) => check.key);
    expect(without).toEqual(['security.backup.missing', 'security.rotation', 'security.personalCredential']);
    for (const check of SECURITY_CHECKS) for (const reference of referencesOf(check.key)) expect([reference.label, reference.url.startsWith('https://')]).toEqual([reference.label, true]);
    expect(SECURITY_CHECKS.flatMap((check) => referencesOf(check.key)).filter((reference) => reference.standard === 'cwe' && !reference.name)).toEqual([]);
  });

  it('knows which checks cover a test of the guide', () => {
    expect(TESTING_GUIDE.length).toBeGreaterThan(8);
    expect(checksCovering('wstg', 'WSTG-INJT-01')).toEqual(['security.web.sql_error']);
    expect(checksCovering('wstg', TESTING_GUIDE.flatMap((group) => group.tests).find((test) => test.name === 'Command Injection')!.id)).toEqual(['security.web.command']);
  });
});

describe('known vulnerabilities', () => {
  it('finds them in an old version and none in the newest', () => {
    const old = knownVulnerabilities('postgres', '17.1');
    expect(old.length).toBeGreaterThan(20);
    expect(old.every((item) => item.url.startsWith('https://'))).toBe(true);
    const fixed = fixedVersion('postgres', '17.1');
    expect(fixed).toMatch(/^17\./);
    expect(knownVulnerabilities('postgres', fixed ?? '')).toEqual([]);
  });

  it('grades by rating, and higher when attackers already use it', () => {
    expect([ratingSeverity('CRITICAL'), ratingSeverity('HIGH'), ratingSeverity('LOW'), ratingSeverity('LOW', true)]).toEqual(['CRIT', 'WARN', 'INFO', 'CRIT']);
    expect(vulnerableOutcome('nginx', '1.24.0')).toMatchObject({ state: 'fail', severity: 'CRIT', params: { product: 'msg:scan.product.nginx', version: '1.24.0' } });
    expect([vulnerableOutcome('nginx', '1.24').reason, vulnerableOutcome(null, '1.0.0').reason, vulnerableOutcome('redis', null).reason]).toEqual(['noVersion', 'unknownProduct', 'noVersion']);
  });
});

describe('pages', () => {
  const page = `<!doctype html><html><head>
    <script src="/app.js"></script><script src="https://cdn.example.net/chart.js"></script>
    <script src="https://cdn.example.net/safe.js" integrity="sha384-x"></script><script src="https://www.googletagmanager.com/gtm.js"></script>
    <link rel="stylesheet" href="http://static.shop.example.com/site.css"></head>
    <body><img src="http://img.shop.example.com/a.png"><!-- <script src="http://old.example.com/x.js"></script> -->
    <a href="/products?category=1&amp;page=2">x</a><a href="https://other.example.org/?a=1">y</a>
    <form action="/login"><input name="user"><input type="password" name="pw"></form>
    <form action="/search"><input name="q"></form></body></html>`;
  const find = (over: Partial<Parameters<typeof pageFindings>[0]> = {}) => pageFindings({ url: 'https://shop.example.com/', headers: { 'content-type': 'text/html' }, body: page, scripts: [], now: NOW, ...over });

  it('reads what a page loads, sends and links to', () => {
    const parts = pageParts(page, 'https://shop.example.com/');
    expect(parts.scripts).toHaveLength(4);
    expect(parts.mixed).toEqual([{ url: 'http://static.shop.example.com/site.css', active: true }, { url: 'http://img.shop.example.com/a.png', active: false }]);
    expect(parts.queries).toEqual([{ path: '/products', names: ['category', 'page'] }, { path: '/search', names: ['q'] }]);
    expect(ownScripts(page, 'https://shop.example.com/', 5)).toEqual(['https://shop.example.com/app.js']);
  });

  it('reports foreign scripts without a check, but not services that change their files daily', () => {
    expect(find().scripts).toMatchObject({ unpinned: ['https://cdn.example.net/chart.js'], login: true });
    expect(find().forms).toEqual([{ action: 'https://shop.example.com/login', problem: 'get' }]);
    expect([sameSite('https://a.shop.com.tr/', 'https://b.shop.com.tr/'), sameSite('https://a.com.tr/', 'https://b.com.tr/'), sameSite('https://one.run.app/', 'https://two.run.app/')]).toEqual([true, false, false]);
  });

  it('sees passwords in a page a shared cache may keep', () => {
    expect(cacheProblem({}, true)?.what).toBe('login');
    expect(cacheProblem({ 'cache-control': 'no-store' }, true)).toBeNull();
    expect(cacheProblem({ 'cache-control': 'public, max-age=60', 'set-cookie': ['session=1; Path=/'] }, false)?.what).toBe('session');
    expect(cacheProblem({ 'cache-control': 'public, max-age=60', 'set-cookie': ['theme=dark'] }, false)).toBeNull();
  });

  it('finds internal addresses and default pages', () => {
    expect(internalNames({ 'x-backend-server': 'web-3.internal' }, ['fetch("http://10.0.3.4:8080/api")', 'version 10.0.3.4'])).toEqual(['x-backend-server: web-3.internal', 'http://10.0.3.4:8080']);
    expect([defaultPage('<title>Welcome to nginx!</title>'), defaultPage('<title>Shop</title>')]).toEqual(['nginx', null]);
  });

  it('finds keys in scripts and never keeps them', () => {
    const found = find({ scripts: [{ url: 'https://shop.example.com/app.js', body: `const k="${KEY}"; const d="postgres://app:h4rdpw@db.acme.dev/shop"; const s="postgres://user:password@localhost/x"` }] });
    expect(found.leaks.map((leak) => [leak.kind, leak.where, leak.severity])).toEqual([['Stripe secret key', '/app.js', 'CRIT'], ['Database address with a password', '/app.js', 'CRIT']]);
    expect(JSON.stringify(found.leaks)).not.toContain('4eC39HqLyjWDarjtT1zdp7dc');
    expect(JSON.stringify(found.leaks)).not.toContain('h4rdpw');
    expect(leaksIn('AKIA is a prefix', '/')).toEqual([]);
  });

  it('grades tokens by signature and end', () => {
    const soon = Math.round(NOW / 1000) + 600;
    const words = (value: string) => tokenProblems(`x="${value}"`, '/', NOW).map((item) => item.what);
    expect(words(token({ alg: 'none' }, { sub: '1', exp: soon }))).toEqual(['unsigned']);
    expect(words(token({ alg: 'HS256' }, { sub: '1' }))).toEqual(['endless']);
    expect(words(token({ alg: 'HS256' }, { sub: '1', exp: soon + 200 * 86_400 }))).toEqual(['long']);
    expect(words(token({ alg: 'RS256' }, { sub: '1', exp: soon }))).toEqual([]);
  });

  it('knows a library by its address or its banner', () => {
    const found = librariesIn([{ url: 'https://cdn.example.net/jquery-1.12.4.min.js', body: null }, { url: 'https://shop.example.com/v.js', body: '/*! jQuery v3.7.1 | (c) */' }]);
    expect(found.map((item) => [item.name, item.version, item.problems.length > 0])).toEqual([['jQuery', '1.12.4', true], ['jQuery', '3.7.1', false]]);
  });
});

describe('harmless input probes', () => {
  const marker = 'abcdef123456';
  const probes = inputProbes([{ path: '/products', names: ['category'] }, { path: '/account/delete', names: ['id'] }, { path: '/x', names: ['logout'] }], marker);
  const html = (body: string) => ({ status: 200, headers: { 'content-type': 'text/html' }, body });
  const hitOf = (check: string, path: string, answer: Parameters<typeof inputHit>[1], before = '') => inputHit(probes.find((item) => item.check === check && item.path.startsWith(path))!, answer, marker, before);

  it('leaves out addresses that sound like they change something', () => {
    expect(probes.some((probe) => /delete|logout/.test(probe.path))).toBe(false);
    expect(probes.every((probe) => probe.path.startsWith('/'))).toBe(true);
    expect(probes.length).toBeLessThan(60);
  });

  it('tells reflected markup from escaped markup', () => {
    expect(hitOf('security.web.reflection', '/products', html(`<p>wzabcdef120"'><i></p>`))).toMatchObject({ severity: 'CRIT', what: 'category' });
    expect(hitOf('security.web.reflection', '/products', html('<p>wzabcdef120&quot;&#39;&gt;&lt;i&gt;</p>'))).toBeNull();
    expect(hitOf('security.web.reflection', '/products', { ...html(`wzabcdef120"'><i>`), headers: { 'content-type': 'application/json' } })).toBeNull();
    expect(hitOf('security.web.reflection', '/products', { ...html(`wzabcdef120"'><i>`), headers: { 'content-type': 'text/html', 'content-security-policy': "script-src 'self'" } })?.severity).toBe('WARN');
  });

  it('sees a calculated formula, never the formula itself', () => {
    expect(hitOf('security.web.template', '/products', html('wzabcdef1208827'))?.severity).toBe('CRIT');
    expect(hitOf('security.web.template', '/products', html('wzabcdef120{{91*97}}'))).toBeNull();
    expect(hitOf('security.web.command', '/products', html('PING 1\nwzabcdef1208827\n'))?.severity).toBe('CRIT');
    expect(hitOf('security.web.command', '/products', html(';echo wzabcdef120$((91*97))'))).toBeNull();
  });

  it('knows a database error that was not there before', () => {
    const error = html('You have an error in your SQL syntax near');
    expect(hitOf('security.web.sql_error', '/products', error)?.severity).toBe('CRIT');
    expect(hitOf('security.web.sql_error', '/products', error, error.body)).toBeNull();
  });

  it('sees files, headers and host names that should not be there', () => {
    expect(hitOf('security.web.traversal', '/', html('root:x:0:0:root:/root:/bin/sh'))?.what).toBe('/etc/passwd');
    expect(hitOf('security.web.splitting', '/', { ...html(''), headers: { 'x-security-check': 'wzabcdef12' } })?.severity).toBe('WARN');
    expect(hitOf('security.web.host_header', '/', { status: 302, headers: { location: 'https://security-check.example/login' }, body: '' })?.what).toBe('Location');
  });
});

describe('nginx reader', () => {
  it('reads blocks, quotes, comments and variables', () => {
    const tree = parseNginx(`# c\nhttp {\n  log_format main '$remote_addr "$request" {x}';\n  server { listen 80; location ~ ^/a{2}$ { return 200 "ok;"; } set $x "\${uri}"; }\n}\n`);
    expect(tree).toHaveLength(1);
    const server = tree[0].block?.find((item) => item.name === 'server');
    expect(server?.line).toBe(4);
    const names: string[] = [];
    walkNginx(tree, (directive) => names.push(directive.name));
    expect(names).toContain('log_format');
    expect(names).toContain('set');
  });

  it('survives lua blocks and broken files', () => {
    expect(parseNginx('server { content_by_lua_block { local t = { a = "}" ; } } listen 80; }')).toBeTruthy();
    expect(parseNginx('server { listen 80;')).toHaveLength(1);
    expect(parseNginx('} } ;')).toEqual([]);
  });
});

describe('proxy configuration', () => {
  const checksOf = (engine: ProxyEngine, text: string, path = '/etc/x.conf') => [...new Set(configHits(engine, [{ path, text }]).map((hit) => `${hit.check.replace('security.proxy.', '')}:${hit.severity}`))];

  it.each<[string, string, string[]]>([
    ['old protocols', 'server { ssl_protocols TLSv1 TLSv1.2; ssl_ciphers HIGH:!aNULL:!MD5; }', ['tls:WARN']],
    ['weak ciphers', 'server { ssl_ciphers HIGH:RC4-SHA:RC4; }', ['tls:WARN']],
    ['a leaking alias', 'server { location /static { alias /srv/static/; } }', ['paths:CRIT']],
    ['a safe alias', 'server { location /static/ { alias /srv/static/; } }', []],
    ['a file list', 'server { location /files/ { autoindex on; } }', ['paths:WARN']],
    ['a root of the disk', 'server { root /etc; }', ['paths:CRIT']],
    ['a target from the request', 'server { location /p { proxy_pass http://$arg_host; } }', ['injection:CRIT']],
    ['a fixed target', 'server { location /p { proxy_pass http://backend$request_uri; } }', []],
    ['a line break in a redirect', 'server { return 302 https://x$uri; }', ['injection:WARN']],
    ['trust in everyone', 'http { set_real_ip_from 0.0.0.0/0; }', ['trust:WARN']],
    ['an open status page', 'server { location /status { stub_status; } }', ['status:INFO']],
    ['a guarded status page', 'server { location /status { stub_status; allow 127.0.0.1; deny all; } }', []],
    ['an open api', 'server { location /api { api write=on; } }', ['status:CRIT']],
    ['no log', 'http { access_log off; server { location /health { access_log off; } } }', ['logs:INFO']],
  ])('nginx: %s', (_name, text, expected) => {
    expect(checksOf('nginx', text)).toEqual(expected);
  });

  it('reads the other engines', () => {
    expect(checksOf('haproxy', 'global\n  log stdout format raw local0\n  ssl-default-bind-options ssl-min-ver TLSv1.0\nfrontend stats\n  stats enable\n  stats uri /stats\n')).toEqual(['tls:WARN', 'status:WARN']);
    expect(checksOf('haproxy', 'global\n  log stdout format raw local0\nfrontend stats\n  stats enable\n  stats auth a:b\n')).toEqual([]);
    expect(checksOf('traefik', 'api:\n  insecure: true\nentryPoints:\n  web:\n    forwardedHeaders:\n      insecure: true\naccessLog: {}\n', '/etc/traefik/traefik.yml')).toEqual(['status:CRIT', 'trust:WARN']);
    expect(checksOf('caddy', '{\n  admin 0.0.0.0:2019\n}\nshop.example.com {\n  log\n  file_server browse\n}\n', '/etc/caddy/Caddyfile')).toEqual(['status:CRIT', 'paths:WARN']);
    expect(checksOf('apache', 'SSLProtocol all -SSLv3\nOptions Indexes FollowSymLinks\n<Location "/server-status">\nSetHandler server-status\n</Location>\nCustomLog logs/access.log combined\n', '/etc/apache2/apache2.conf')).toEqual(['tls:WARN', 'paths:WARN', 'status:WARN']);
    expect(checksOf('envoy', 'admin:\n  address:\n    socket_address: { address: 0.0.0.0, port_value: 9901 }\naccess_log: []\n', '/etc/envoy/envoy.yaml')).toEqual(['status:WARN']);
  });

  it('skips what it cannot read and says so', () => {
    expect(proxyConfigOutcomes('nginx', null).every((item) => item.reason === 'noConfig')).toBe(true);
    expect(proxyConfigOutcomes('haproxy', [{ path: '/h.cfg', text: 'global\n  log x local0\n' }]).find((item) => item.key === 'security.proxy.paths')?.reason).toBe('notApplicable');
    expect(proxyConfigOutcomes('other', [{ path: '/x', text: 'a' }]).every((item) => item.state === 'skip')).toBe(true);
  });
});

describe('domains', () => {
  it.each([
    ['www.shop.example', null],
    ['www.acme.com', 'acme.com'],
    ['a.b.acme.com.tr', 'acme.com.tr'],
    ['acme.co.uk', 'acme.co.uk'],
    ['shop-1.a.run.app', null],
    ['10.0.0.1', null],
    ['db.internal', null],
  ])('%s is registered as %s', (host, expected) => {
    expect(registeredDomain(host)).toBe(expected);
  });

  const facts = (over: Partial<DomainFacts> = {}): DomainFacts => ({ domain: 'acme.com', spf: ['v=spf1 include:_spf.example.net -all'], dmarc: ['v=DMARC1; p=reject'], mail: true, caa: { issue: ['letsencrypt.org'], at: 'acme.com' }, error: null, ...over });

  it('judges how a domain protects its name in emails', () => {
    expect([isName('acme.com'), isName('acme'), mailProblem(facts())]).toEqual([true, false, null]);
    expect(mailProblem(facts({ spf: ['x'], dmarc: [] }))?.what).toEqual(['spfMissing', 'dmarcMissing']);
    expect(mailProblem(facts({ spf: ['v=spf1 +all'], dmarc: ['v=DMARC1;p=none'] }))?.what).toEqual(['spfOpen', 'dmarcWatching']);
    expect(mailOutcome([facts({ dmarc: ['v=DMARC1; p=none'] })]).severity).toBe('INFO');
    expect(mailOutcome([facts({ spf: [] })]).severity).toBe('WARN');
    expect([mailOutcome([]).state, mailOutcome([facts()]).state, mailOutcome([facts({ spf: null, error: 'timeout' })]).state]).toEqual(['skip', 'pass', 'error']);
    expect([caaOutcome([facts()]).state, caaOutcome([facts({ caa: 'none' })]).severity, caaOutcome([facts({ caa: null })]).state]).toEqual(['pass', 'INFO', 'error']);
  });

  it('sees names that point to nothing', () => {
    expect(danglingAlias({ host: 'old.acme.com', target: 'acme.github.io', resolves: true, body: "There isn't a GitHub Pages site here." })?.service).toBe('GitHub Pages');
    expect(danglingAlias({ host: 'old.acme.com', target: 'acme.github.io', resolves: true, body: '<h1>Shop</h1>' })).toBeNull();
    expect(takeoverOutcome([{ host: 'a.acme.com', target: 'gone.example.net', resolves: false, body: null }]).severity).toBe('WARN');
    expect(takeoverOutcome([{ host: 'a.acme.com', target: 'gone.azurewebsites.net', resolves: false, body: null }]).severity).toBe('CRIT');
    expect(takeoverOutcome([{ host: 'a.acme.com', target: null, resolves: null, body: null }]).state).toBe('pass');
  });
});

describe('cloud accounts', () => {
  const scope: CloudScope = { cloud: 'gcp', account: 'acme-prod', region: '' };
  const bucket = (role: string) => ({ name: 'uploads', prevention: false, bindings: bindingsOf({ bindings: [{ role, members: ['allUsers'] }] }) });
  const unreachable = (denied: boolean): AccountRead => ({ label: 'acme-prod', reading: null, error: 'no', denied });
  const nothing = Object.fromEntries(CLOUD_PARTS.map((part) => [part, { count: 0 }]));

  it('finds open buckets', () => {
    expect(openBucket(bucket('roles/storage.objectAdmin'))?.writable).toBe(true);
    expect(openBucket({ ...bucket('roles/storage.objectAdmin'), prevention: true })).toBeNull();
    const judge = (role: string) => cloudOutcome('security.cloud.buckets', [accountRead(scope, bucketIssues('acme-prod', [bucket(role)]))]);
    expect(judge('roles/storage.objectAdmin')).toMatchObject({ state: 'fail', severity: 'CRIT', params: { count: 1, items: 'uploads' }, evidence: { accounts: ['acme-prod'], found: [{ rule: 'cloud:data.bucket_public', cloud: 'gcp', repair: { id: 'gcp.bucket.prevent', args: { bucket: 'uploads' }, account: 'acme-prod' } }] } });
    expect(judge('roles/storage.objectViewer').severity).toBe('WARN');
  });

  it('tells a clean account from an empty one and from one it could not read', () => {
    const judge = (reads: AccountRead[]) => cloudOutcome('security.cloud.buckets', reads);
    expect([judge([]).reason, judge([unreachable(true)]).reason, judge([unreachable(false)]).state]).toEqual(['noAccount', 'privilege', 'error']);
    expect([judge([accountRead(scope, [])]).state, judge([accountRead(scope, [], nothing)]).reason]).toEqual(['pass', 'notApplicable']);
    expect(judge([accountRead(scope, []), unreachable(true)])).toMatchObject({ state: 'pass', evidence: { accounts: ['acme-prod'], unread: ['acme-prod'] } });
    expect(judge([accountRead(scope, [], { storage: { state: 'off' }, vaults: { state: 'off' } })]).reason).toBe('notApplicable');
    expect(cloudOutcome('security.cloud.logging', [accountRead(scope, [], nothing)]).state).toBe('pass');
  });

  it('leaves accepted risks out and gives each weakness to one check', () => {
    const issues = [...policyIssues('acme-prod', { bindings: [{ role: 'roles/viewer', members: ['allUsers'] }] }), ...bucketIssues('acme-prod', [bucket('roles/storage.objectViewer')])];
    const reads = [accountRead(scope, issues)];
    expect(CLOUD_SCAN_CHECKS.filter((key) => cloudOutcome(key, reads).state === 'fail')).toEqual(['security.cloud.roles', 'security.cloud.buckets']);
    expect(cloudOutcome('security.cloud.roles', reads, new Set([issues[0].key])).state).toBe('pass');
  });
});

describe('repositories and workflows', () => {
  const github = (text: string) => pipelineHits({ host: 'github', repository: 'acme/shop', path: '.github/workflows/ci.yml', text });

  it('finds moving actions, wide rights and strangers’ text', () => {
    const hits = github(`on: pull_request_target\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: \${{ github.event.pull_request.head.sha }}\n      - uses: someone/tool@main\n      - uses: someone/pinned@${'a'.repeat(40)}\n      - run: echo "\${{ github.event.pull_request.title }}"\n`);
    expect(hits.map((hit) => `${hit.check.replace('security.pipeline.', '')}:${hit.severity}`)).toEqual(['actions:WARN', 'rights:WARN', 'untrusted:CRIT', 'untrusted:CRIT']);
    expect(hits[0].line).toBe(9);
  });

  it('leaves a careful workflow alone', () => {
    expect(github(`on: push\npermissions:\n  contents: read\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@v4\n      - run: echo "$TITLE"\n        env:\n          TITLE: \${{ github.event.pull_request.title }}\n`)).toEqual([]);
    expect(github('not: [valid')).toEqual([]);
  });

  it('reads GitLab files', () => {
    const hits = pipelineHits({ host: 'gitlab', repository: 'acme/shop', path: '.gitlab-ci.yml', text: `include:\n  - remote: https://example.com/ci.yml\n  - component: gitlab.com/a/b@1.0\n  - local: /x.yml\nimage: node:latest\nbuild:\n  image: node:22.1\n  script: [make]\n` });
    expect(hits.map((hit) => [hit.what, hit.severity])).toEqual([['https://example.com/ci.yml', 'WARN'], ['gitlab.com/a/b@1.0', 'INFO'], ['node:latest', 'INFO']]);
  });

  it('says when there is nothing to judge', () => {
    const keys = new Set(['security.pipeline.actions', 'security.pipeline.rights', 'security.pipeline.untrusted']);
    expect(pipelineOutcomes({ repositories: 0, files: [], errors: [] }, keys).map((item) => item.reason)).toEqual(['noRepository', 'noRepository', 'noRepository']);
    expect(pipelineOutcomes({ repositories: 1, files: [], errors: ['acme/shop: 403'] }, keys)[0].state).toBe('error');
    expect(pipelineOutcomes({ repositories: 1, files: [{ host: 'gitlab', repository: 'a', path: '.gitlab-ci.yml', text: 'build:\n  script: [x]\n' }], errors: [] }, keys).map((item) => item.state)).toEqual(['pass', 'skip', 'skip']);
  });

  it('reads the alerts of the code host without their secrets', () => {
    const facts: RepositoryFacts = {
      repository: 'acme/shop',
      branch: 'main',
      guarded: false,
      error: null,
      alerts: [
        dependencyAlert({ dependency: { package: { name: 'lodash' }, manifest_path: 'package-lock.json' }, security_advisory: { cve_id: 'CVE-2021-23337', summary: 'Command injection' }, security_vulnerability: { severity: 'high', first_patched_version: { identifier: '4.17.21' } }, html_url: 'https://example.com/1' }),
        codeAlert({ rule: { id: 'js/sql-injection', security_severity_level: 'critical', description: 'Database query built from user input' }, most_recent_instance: { location: { path: 'src/a.js', start_line: 12 } }, html_url: 'https://example.com/2' }),
        secretAlert({ secret_type_display_name: 'Stripe API key', secret: KEY, html_url: 'https://example.com/3' }),
      ],
    };
    const outcome = repositoryAlertsOutcome([facts]);
    expect(outcome).toMatchObject({ severity: 'CRIT', params: { count: 3, dependencies: 1, code: 1, secrets: 1, places: 'acme/shop' } });
    expect(JSON.stringify(outcome)).not.toContain(KEY);
    expect(repositoryAlertsOutcome([{ ...facts, alerts: [] }]).state).toBe('pass');
    expect(repositoryAlertsOutcome([{ ...facts, alerts: null }]).reason).toBe('noAlerts');
    expect([branchOutcome([facts]).severity, branchOutcome([{ ...facts, guarded: true }]).state, branchOutcome([]).reason]).toEqual(['WARN', 'pass', 'noRepository']);
  });
});

describe('ports, users and policies', () => {
  it('leaves shared platforms alone', () => {
    expect([sharedPlatform(['shop.example.com', 'x.cloudfront.net'], {}), sharedPlatform([], { 'cf-ray': '1' }), sharedPlatform(['shop.example.com'], { server: 'nginx' })]).toEqual([true, true, false]);
    const clouds = ['shop.happyfield-1a2b3c4d.westeurope.azurecontainerapps.io.', 'abc123.lambda-url.eu-central-1.on.aws', 'a1b2c3.execute-api.eu-central-1.amazonaws.com', 'shop-1234.eu-central-1.elb.amazonaws.com', 'shop-1234.cn-north-1.elb.amazonaws.com.cn', 'files.s3.eu-central-1.amazonaws.com', 'site.s3-website-eu-west-1.amazonaws.com', 'acme.z6.web.core.windows.net'];
    expect(clouds.filter((name) => !sharedPlatform([name], {}))).toEqual([]);
    expect(['ec2-3-120-1-2.eu-central-1.compute.amazonaws.com', 'shop.westeurope.cloudapp.azure.com', 'notazure-api.net'].filter((name) => sharedPlatform([name], {}))).toEqual([]);
    expect(hostPortsOutcome([{ host: 'a', skipped: 'shared', open: [], asked: 0 }]).reason).toBe('sharedPlatform');
    expect(hostPortsOutcome([{ host: 'a', skipped: 'private', open: [], asked: 0 }]).reason).toBe('privateAddress');
  });

  it('grades open ports by what is behind them', () => {
    expect(hostPortsOutcome([{ host: 'a', skipped: null, open: [22, 6379], asked: 40 }])).toMatchObject({ severity: 'CRIT', params: { count: 2, port: 22, service: 'SSH' } });
    expect(hostPortsOutcome([{ host: 'a', skipped: null, open: [22], asked: 40 }]).severity).toBe('INFO');
    expect(hostPortsOutcome([{ host: 'a', skipped: null, open: [], asked: 40 }]).state).toBe('pass');
  });

  it('reads Redis users and Kubernetes network policies', () => {
    expect(redisUsers(['user default off sanitize-payload ~* &* +@all', 'user guest on nopass ~* +get', 'broken'])).toEqual([{ name: 'default', enabled: false, open: false, everything: true }, { name: 'guest', enabled: true, open: true, everything: false }]);
    const policies = networkPolicies({ items: [{ metadata: { name: 'web' }, spec: { podSelector: { matchLabels: { app: 'web' } } } }, { metadata: { name: 'other' }, spec: { podSelector: { matchExpressions: [{ key: 'a' }] } } }] });
    expect(networkPolicyOutcome(policies, { app: 'web', tier: 'x' }, 'shop').state).toBe('pass');
    expect(networkPolicyOutcome(policies, { app: 'api' }, 'shop')).toMatchObject({ state: 'fail', params: { namespace: 'shop', count: 2 } });
    expect(networkPolicyOutcome(networkPolicies({ items: [{ spec: { podSelector: {} } }] }), {}, 'shop').state).toBe('pass');
    expect(networkPolicyOutcome(null, {}, 'shop').reason).toBe('privilege');
  });
});
