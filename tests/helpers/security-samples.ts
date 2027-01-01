import { credentialIssues, eksIssues, instanceIssues, roleIssues, trailIssues } from '@/core/cloudsec/aws';
import { accountKeyIssues, apiKeyIssues, bucketIssues, policyIssues, sccIssues, sqlIssues } from '@/core/cloudsec/gcp';
import type { CloudIssue, CloudScope, PartReading } from '@/core/cloudsec/model';
import { CLOUD_PARTS } from '@/core/cloudsec/model';
import type { Severity } from '@/core/rules/types';
import type { AttackStage, AttackType } from '@/core/security/attacks';
import type { Campaign } from '@/core/security/campaigns';
import { attackOutcome } from '@/core/security/campaigns';
import type { CheckOutcome } from '@/core/security/checks';
import { SECURITY_CHECKS, failed } from '@/core/security/checks';
import type { AccountRead } from '@/core/security/cloud';
import { CLOUD_SCAN_CHECKS, cloudOutcome } from '@/core/security/cloud';
import { caaOutcome, mailOutcome, takeoverOutcome } from '@/core/security/domains';
import type { GuideFacts, GuideSubject } from '@/core/security/guides';
import { NO_SUBJECT, guideSubject } from '@/core/security/guides';
import { hostPortsOutcome } from '@/core/security/host-ports';
import type { InputHit } from '@/core/security/inputs';
import { pageFindings } from '@/core/security/pages';
import { pipelineOutcomes } from '@/core/security/pipelines';
import type { ZitadelFacts } from '@/core/security/products';
import { adminOutcome, backupOutcome, publicRunOutcome, rateLimitOutcome, versionOutcomes, zitadelOutcomes } from '@/core/security/products';
import { proxyConfigOutcomes } from '@/core/security/proxy-config';
import { raisedOutcome } from '@/core/security/raised';
import { branchOutcome, repositoryAlertsOutcome } from '@/core/security/repositories';
import type { ResultParams } from '@/core/security/results';
import type { RuntimeFacts } from '@/core/security/runtime';
import { instanceOutcomes, networkPolicyOutcome, runtimeOutcomes } from '@/core/security/runtime';
import type { SiteFacts } from '@/core/security/sites';
import { FOREIGN_ORIGIN, PROBE_CHECKS, SITE_PROBES, siteOutcomes } from '@/core/security/sites';
import { addressOutcome, clickhouseOutcomes, natsOutcomes, postgresOutcomes, redisOutcomes, transportOutcome } from '@/core/security/stores';
import { vulnerableOutcome } from '@/core/security/vulnerabilities';
import { apiConfigSchema, clickhouseConfigSchema, natsConfigSchema, postgresConfigSchema, proxyConfigSchema, redisConfigSchema, webappConfigSchema, workerConfigSchema, zitadelConfigSchema } from '@/core/resources/kinds';

const site = 'https://shop.acme.dev';
const DAY = 86_400_000;
export const SAMPLE_NOW = Date.parse('2026-06-15T09:00:00Z');

const raised = (rule: string, params: ResultParams, severity: Severity = 'WARN', check = rule): CheckOutcome => raisedOutcome(check, [{ id: 'f1', rule, severity, params }], 'Shop');

const pageText = (extra: string) => `<!doctype html><html><head><title>Welcome to nginx!</title><script src="https://cdn.widgets.dev/widget.js?v=2&t=1"></script><script src="/js/jquery-3.4.1.min.js"></script></head><body><img src="http://cdn.acme.dev/logo.png"><script src="http://cdn.acme.dev/app.js"></script><form action="http://shop.acme.dev/login" method="post"><input type="password" name="password"></form><a href="http://10.0.0.12:8080/admin">admin</a>${extra}</body></html>`;
const unsigned = [{ alg: 'none', typ: 'JWT' }, { sub: '42' }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
const awsKey = ['AKIA', 'QWERTYUIOPASDFGH'].join('');

function siteFacts(url: string): SiteFacts {
  const headers = { 'content-type': 'text/html', server: 'nginx/1.24.0', 'x-powered-by': 'Express', 'cache-control': 'public, max-age=600', 'set-cookie': ['sid=1; Path=/'], 'access-control-allow-origin': FOREIGN_ORIGIN, 'access-control-allow-credentials': 'true' };
  const secure = url.startsWith('https:');
  const input = (check: InputHit['check'], path: string, what: string): InputHit => ({ check, path, what, severity: 'WARN' });
  return {
    url,
    outside: true,
    error: null,
    status: 200,
    headers,
    plain: secure ? { status: 200, location: '' } : null,
    oldProtocols: secure ? ['TLSv1', 'TLSv1.1'] : null,
    probes: { found: secure ? PROBE_CHECKS.map((check) => SITE_PROBES.find((probe) => probe.check === check)!).map(({ id, check, path, severity }) => ({ id, check, path, severity })) : [], asked: 80, failed: 0 },
    ciphers: secure ? { accepted: ['tripleDes', 'noForwardSecrecy'], modern: false } : null,
    page: pageFindings({ url, headers, body: pageText(`<script>const token = "${unsigned}.x"; const key = "${awsKey}";</script>`), scripts: [], now: SAMPLE_NOW }),
    inputs: {
      found: secure
        ? [
            input('security.web.host_header', '/?security-check=wz1', 'x-forwarded-host'),
            input('security.web.reflection', '/search?q=wz1', 'q'),
            input('security.web.sql_error', '/products?id=1%27', 'id'),
            input('security.web.template', '/hello?name=wz1', 'name'),
            input('security.web.command', '/ping?host=wz1', 'host'),
            input('security.web.traversal', '/files?name=x', '/etc/passwd'),
            input('security.web.splitting', '/wz1%0d%0aX-Security-Check:%20wz1', 'X-Security-Check'),
          ]
        : [],
      asked: 40,
      failed: 0,
    },
  };
}

const container = (extra: Partial<RuntimeFacts>): RuntimeFacts => ({
  platform: 'docker',
  name: 'orders-api',
  image: 'ghcr.io/acme/orders:latest',
  user: 'root',
  privileged: true,
  hostNetwork: false,
  hostPid: true,
  hostPaths: ['/var/run/docker.sock'],
  capabilities: ['SYS_ADMIN'],
  unconfined: true,
  memoryLimit: false,
  published: [{ port: 5432, inside: 5432, address: '0.0.0.0' }],
  plainSecrets: ['DATABASE_PASSWORD', 'STRIPE_SECRET_KEY'],
  writableRoot: true,
  gainsRights: true,
  shares: ['host IPC', '/dev/fuse'],
  token: null,
  ...extra,
});

const nginxFile = {
  path: '/etc/nginx/nginx.conf',
  text: 'http {\n  access_log off;\n  set_real_ip_from 0.0.0.0/0;\n  server {\n    listen 443 ssl;\n    ssl_protocols TLSv1 TLSv1.1 TLSv1.2;\n    location /static { alias /srv/static/; }\n    location /go { proxy_pass http://$arg_host; }\n    location /status { stub_status; }\n  }\n}\n',
};

const workflow = {
  host: 'github' as const,
  repository: 'acme/shop',
  path: '.github/workflows/ci.yml',
  text: 'on: pull_request_target\npermissions: write-all\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: acme-tools/setup@main\n      - run: echo "${{ github.event.pull_request.title }}"\n',
};

const campaign = (type: AttackType, path: string, stage: AttackStage = 'attempt'): Campaign => ({
  id: `attack-${type}`,
  type,
  severity: stage === 'attempt' ? 'WARN' : 'CRIT',
  stage,
  status: 'ACTIVE',
  startedAt: SAMPLE_NOW - 3 * 3_600_000,
  lastSeenAt: SAMPLE_NOW - 60_000,
  requests: 420,
  peakPerMinute: 60,
  addresses: 2,
  sources: [
    { address: '192.0.2.44', requests: 400, agent: 'sqlmap/1.8', firstAt: SAMPLE_NOW - 3 * 3_600_000, lastAt: SAMPLE_NOW - 60_000 },
    { address: '2001:db8::7', requests: 20, agent: '', firstAt: SAMPLE_NOW - 3_600_000, lastAt: SAMPLE_NOW - 120_000 },
  ],
  routes: [{ method: 'GET', path, requests: 420, answered: stage === 'attempt' ? 0 : 3 }],
  answers: { ok: stage === 'attempt' ? 0 : 3, redirect: 0, refused: 400, failed: 17 },
  detail: {},
  partial: false,
  readUntil: SAMPLE_NOW,
});

export const SAMPLE_CAMPAIGNS: readonly Campaign[] = [
  campaign('sqli', '/products', 'answered'),
  campaign('scanner', '/wp-login.php'),
  campaign('bruteforce', '/login'),
  campaign('flood', '/'),
  campaign('bots', '/products'),
  campaign('identity', '/ui/login'),
  campaign('command', '/ping', 'breach'),
];

const accountPart = (part: PartReading['part']): PartReading => ({ part, source: null, state: 'read', count: 3, more: false, message: null, needs: '' });

/** A cloud account in which every part could be read. */
export const accountRead = (scope: CloudScope, issues: CloudIssue[], parts: Partial<Record<PartReading['part'], Partial<PartReading>>> = {}): AccountRead => ({
  label: scope.region ? `${scope.account} · ${scope.region}` : scope.account,
  error: null,
  denied: false,
  reading: { ...scope, title: scope.region ? `${scope.account} · ${scope.region}` : scope.account, at: SAMPLE_NOW, issues, guards: [], parts: CLOUD_PARTS.map((part) => ({ ...accountPart(part), ...parts[part] })) },
});

const ago = (days: number): string => new Date(SAMPLE_NOW - days * DAY).toISOString();
const inAws: CloudScope = { cloud: 'aws', account: '123456789012', region: 'eu-central-1' };
const accounts: AccountRead[] = [
  accountRead({ cloud: 'gcp', account: 'acme-shop', region: '' }, [
    ...policyIssues('acme-shop', {
      bindings: [
        { role: 'roles/viewer', members: ['allUsers'] },
        { role: 'roles/editor', members: ['serviceAccount:orders@acme-shop.iam.gserviceaccount.com'] },
        { role: 'roles/owner', members: ['wizard', 'grace', 'linus', 'margaret'].map((name) => `user:${name}@acme.dev`) },
      ],
    }),
    ...accountKeyIssues('acme-shop', [{ email: 'orders@acme-shop.iam.gserviceaccount.com', key: { name: 'projects/acme-shop/serviceAccounts/orders/keys/3f9a1c7e5b20', validAfterTime: ago(412) } }], new Set(), 90, SAMPLE_NOW),
    ...apiKeyIssues('acme-shop', [{ name: 'projects/1/locations/global/keys/maps', displayName: 'Maps' }]),
    ...bucketIssues('acme-shop', [{ name: 'acme-uploads', prevention: false, bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] }]),
    ...sqlIssues('acme-shop', [{ name: 'orders-main', settings: { ipConfiguration: { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0' }] } } }]),
    ...sccIssues('acme-shop', [{ finding: { name: 'projects/1/sources/2/locations/global/findings/f1', category: 'OPEN_REDIS_PORT', severity: 'HIGH', findingClass: 'MISCONFIGURATION' }, resource: { displayName: 'allow-redis' } }]),
  ]),
  accountRead(inAws, [
    ...credentialIssues(inAws, [{ user: '<root_account>', password: true, mfa: false, keys: [] }], new Map(), [], 90, SAMPLE_NOW),
    ...roleIssues(inAws, []),
    ...instanceIssues(inAws, [{ instanceId: 'i-0a1b2c3d', ipAddress: '203.0.113.20', instanceState: { name: 'running' }, metadataOptions: { httpTokens: 'optional', httpEndpoint: 'enabled' } }]),
    ...eksIssues(inAws, [{ name: 'shop', resourcesVpcConfig: { endpointPublicAccess: true, publicAccessCidrs: ['0.0.0.0/0'] } }]),
    ...trailIssues(inAws, []),
  ]),
];
const domain = { domain: 'acme.dev', spf: [], dmarc: ['v=DMARC1; p=none'], mail: true, caa: 'none' as const, error: null };
const sites = [siteFacts(site), siteFacts('http://old.acme.dev')];
const alert = { dependency: { name: 'lodash', title: 'Prototype pollution', rating: 'high', place: 'package-lock.json', fixed: '4.17.21' }, secret: { name: 'Slack token', title: 'Slack token', rating: 'critical', place: '', fixed: null } } as const;

/** What the checks themselves say about made-up facts in which everything is wrong. */
const OUTCOMES: readonly CheckOutcome[] = [
  ...postgresOutcomes(
    {
      settings: { password_encryption: 'md5', ssl: 'on', ssl_min_protocol_version: 'TLSv1', log_connections: 'off' },
      rules: [
        { type: 'host', databases: ['all'], users: ['all'], address: '10.0.0.0', mask: '255.0.0.0', method: 'trust' },
        { type: 'host', databases: ['shop'], users: ['web user'], address: '192.0.2.0', mask: '255.255.255.0', method: 'password' },
        { type: 'hostssl', databases: ['shop'], users: ['app'], address: '::', mask: '::', method: 'cert' },
      ],
      roles: [{ name: 'postgres', superuser: true, login: true }],
      weakUsers: ['app', 'Reporting'],
      clients: [{ user: 'postgres', application: 'orders-api', superuser: true, count: 4 }],
      plainClients: 3,
      openSchemas: ['shop', 'Old Shop'],
      strongRoles: [{ name: 'app', rights: ['pg_execute_server_program', 'CREATEROLE'] }],
      definers: ['public.close_order', 'shop: Billing.charge'],
      publicTables: ['public.orders', 'archive: public.old_orders'],
      extensions: ['dblink', 'postgres_fdw (shop)'],
    },
    true,
  ),
  ...redisOutcomes(
    {
      answersAnyone: true,
      protectedMode: 'no',
      bind: '0.0.0.0',
      account: { name: 'default', enabled: true, open: false, commands: '+@all', keys: '~*' },
      signedInAs: 'default',
      users: [
        { name: 'cache', enabled: true, open: true, everything: false },
        { name: 'worker', enabled: true, open: false, everything: true },
      ],
      commands: { 'enable-debug-command': 'yes', 'enable-module-command': 'local', 'enable-protected-configs': 'no' },
    },
    true,
  ),
  ...clickhouseOutcomes(
    {
      users: [
        { name: 'reports', auth: ['plaintext_password'], networks: ['::/0'] },
        { name: 'etl', auth: ['double_sha1_password'], networks: ['10.0.0.0/8'] },
      ],
      answersAnyone: true,
      queryLog: false,
      sessionLog: false,
      strongUsers: ['reports'],
      limits: { max_memory_usage: '0', max_execution_time: '0' },
    },
    true,
  ),
  ...natsOutcomes(
    {
      authRequired: false,
      tlsRequired: false,
      monitorOpen: true,
      doors: [
        { name: 'cluster', port: 6222, host: '0.0.0.0', tls: false },
        { name: 'leafnodes', port: 7422, host: '0.0.0.0', tls: false },
        { name: 'gateway', port: 7222, host: '0.0.0.0', tls: false },
        { name: 'websocket', port: 8443, host: '0.0.0.0', tls: false },
      ],
      accounts: ['$G'],
      openUsers: ['guest'],
    },
    true,
  ),
  transportOutcome({ encrypted: false, tunnelled: false, outside: true, serverOffers: false, plainClients: 3, address: '203.0.113.10:5432' }),
  addressOutcome({ address: '203.0.113.10:5432', outside: true, encrypted: true, tunnelled: false }),
  ...runtimeOutcomes('api', [container({})]),
  runtimeOutcomes('worker', [container({ platform: 'kubernetes', token: { account: 'default', mounted: true } })]).find((outcome) => outcome.key === 'security.kubernetes.token')!,
  networkPolicyOutcome([{ name: 'web-only', labels: { app: 'web' }, anyPod: false }], { app: 'orders' }, 'shop'),
  ...instanceOutcomes('postgres', { name: 'shop-db-1', outside: ['203.0.113.10'], serialPort: true, osLogin: false, projectKeys: true, secureBoot: false, account: '123-compute@developer.gserviceaccount.com', broadScope: true }),
  ...zitadelOutcomes(
    {
      policies: { forceMfa: false, maxPasswordAttempts: 0, minPasswordLength: 6, allowRegister: true, ignoreUnknownUsernames: false, impersonation: true } as ZitadelFacts['policies'],
      admins: ['wizard', 'grace', 'linus', 'margaret', 'ken'].map((login) => ({ login: `${login}@acme.dev`, roles: ['IAM_OWNER'] })),
      tokens: [
        { id: '1234', type: 'pat', expiresAt: null, createdAt: SAMPLE_NOW - 400 * DAY },
        { id: '5678', type: 'key', expiresAt: SAMPLE_NOW + 30 * DAY, createdAt: SAMPLE_NOW - DAY },
      ],
    },
    SAMPLE_NOW,
  ),
  rateLimitOutcome([nginxFile]),
  ...versionOutcomes('postgres', '12.4', SAMPLE_NOW).slice(0, 1),
  versionOutcomes('nginx', '1.28.0', SAMPLE_NOW)[1],
  vulnerableOutcome('traefik', '3.1.0'),
  adminOutcome({ address: 'http://203.0.113.10:8222', outside: true, guarded: false, answers: true, controls: false }),
  publicRunOutcome({ ingressAll: true, anyone: true }),
  backupOutcome('none', null, SAMPLE_NOW),
  mailOutcome([domain]),
  caaOutcome([domain]),
  takeoverOutcome([{ host: 'old.acme.dev', target: 'acme.github.io', resolves: true, body: "There isn't a GitHub Pages site here." }]),
  ...CLOUD_SCAN_CHECKS.map((key) => cloudOutcome(key, accounts)),
  ...pipelineOutcomes({ repositories: 1, files: [workflow], errors: [] }, new Set(['security.pipeline.actions', 'security.pipeline.rights', 'security.pipeline.untrusted'])),
  ...proxyConfigOutcomes('nginx', [nginxFile]),
  repositoryAlertsOutcome([{ repository: 'acme/shop', branch: 'main', guarded: false, error: null, alerts: [{ kind: 'dependency', ...alert.dependency, url: 'https://github.com/acme/shop/security/dependabot/1' }, { kind: 'secret', ...alert.secret, url: 'https://github.com/acme/shop/security/secret-scanning/2' }] }]),
  branchOutcome([{ repository: 'acme/shop', branch: 'main', guarded: false, alerts: null, error: null }]),
  hostPortsOutcome([{ host: '203.0.113.10', skipped: null, open: [5432, 6379], asked: 40 }]),
  ...siteOutcomes('webapp', sites, new Set(SECURITY_CHECKS.map((check) => check.key))),
  raisedOutcome('security.exposure', [
    { id: 'f1', rule: 'security.exposure', severity: 'WARN', params: { name: 'shop-web-1', account: 'acme-shop', ports: '8080', rule: 'allow-web', count: 1 } },
    { id: 'f2', rule: 'security.exposure', severity: 'CRIT', params: { name: 'shop-db-1', account: 'acme-shop', ports: '22, 5432', rule: 'allow-all', count: 2 } },
  ]),
  raised('cert.expiry', { address: 'shop.acme.dev:443', days: 6, validTo: '2026-06-21', issuer: "Let's Encrypt E7", subject: 'CN=shop.acme.dev' }, 'WARN', 'security.certificate'),
  raised('webapp.source_maps.public', { count: 3, example: 'https://shop.acme.dev/js/app.js.map' }, 'WARN', 'security.web.source_maps'),
  raised('webapp.development_build', { framework: 'msg:web.framework.nextjs' }, 'WARN', 'security.web.development'),
  raised('security.expiry', { name: 'Billing key', account: 'acme-shop', date: '2026-06-20', days: 5 }),
  raised('security.rotation', { name: 'Billing key', account: 'acme-shop', age: 400, limit: 90 }),
  raised('security.personalCredential', { name: 'Monitoring', account: 'acme-shop' }),
  failed('security.backup.plain', 'WARN', { count: 1, items: 'Nightly' }, { targets: [{ name: 'Nightly' }] }),
  failed('security.logs.unreadable', 'INFO', { reason: 'msg:scan.reason.noHost' }, {}),
  ...['exploit', 'probe', 'login', 'flood', 'bots', 'identity', 'breach'].map((kind) => attackOutcome(`security.attack.${kind}`, SAMPLE_CAMPAIGNS, { lines: 120_000, partial: false, hours: 24 })),
];

/** Every built-in check at the moment it finds something. */
export const SAMPLE_OUTCOMES: readonly CheckOutcome[] = OUTCOMES.filter((outcome) => outcome.state === 'fail');

export const SECURITY_SAMPLES: Record<string, GuideFacts> = Object.fromEntries(SAMPLE_OUTCOMES.map(({ key, params, evidence }) => [key, { params, evidence }]));

const kubernetes = { apiUrl: 'https://10.0.0.1', namespace: 'shop', workload: 'deployment', name: 'orders', container: 'api' };
const docker = { container: 'orders-1', composeProject: 'shop', composeService: 'orders' };
const gce = { project: 'acme-shop', zone: 'europe-west1-b', instance: 'shop-db-1', disks: [] };
const aws = { region: 'eu-central-1', cluster: 'shop', name: 'orders' };
const azure = { subscription: '11111111-2222-4333-8444-555555555555', group: 'shop', name: 'orders' };

/** The same kinds of resources on every place they can run in. */
export function sampleSubjects(): Record<string, GuideSubject> {
  const hosts = { docker: { host: 'docker', docker }, compose: { host: 'docker', docker: { composeProject: 'shop', composeService: 'orders' } }, systemd: { host: 'docker', docker: { container: 'orders.service', unit: true } }, kubernetes: { host: 'kubernetes', kubernetes }, statefulset: { host: 'kubernetes', kubernetes: { ...kubernetes, workload: 'statefulset', container: '' } }, gce: { host: 'gce', gce }, other: {} };
  const out: Record<string, GuideSubject> = { nothing: NO_SUBJECT };
  for (const [place, host] of Object.entries(hosts)) {
    out[`postgres ${place}`] = guideSubject({ name: 'Shop database', kind: 'postgres', config: postgresConfigSchema.parse({ address: '203.0.113.10', port: 5432, ...host }) });
    out[`redis ${place}`] = guideSubject({ name: 'Cache', kind: 'redis', config: redisConfigSchema.parse({ address: 'redis://203.0.113.11:6379', ...host }) });
    out[`clickhouse ${place}`] = guideSubject({ name: 'Events', kind: 'clickhouse', config: clickhouseConfigSchema.parse({ url: 'http://203.0.113.12:8123', ...host }) });
    out[`nats ${place}`] = guideSubject({ name: 'Queue', kind: 'nats', config: natsConfigSchema.parse({ serverUrl: 'nats://203.0.113.13:4222', monitorUrl: 'http://203.0.113.13:8222', ...host }) });
    out[`zitadel ${place}`] = guideSubject({ name: 'Sign-in', kind: 'zitadel', config: zitadelConfigSchema.parse({ url: 'https://auth.acme.dev', ...host }) }, ['traefik']);
    for (const engine of ['nginx', 'nginx_plus', 'apache', 'caddy', 'traefik', 'haproxy', 'envoy', 'other']) out[`${engine} ${place}`] = guideSubject({ name: 'Edge proxy', kind: 'proxy', config: proxyConfigSchema.parse({ engine, sites: [{ url: site }], ...host }) });
  }
  for (const [place, host] of Object.entries({ ec2: { host: 'aws_ec2', aws }, ecs: { host: 'aws_ecs', aws }, vm: { host: 'azure_vm', azure }, app: { host: 'azure_container_app', azure } })) {
    out[`postgres ${place}`] = guideSubject({ name: 'Shop database', kind: 'postgres', config: postgresConfigSchema.parse({ address: '203.0.113.10', port: 5432, ...host }) });
    out[`redis ${place}`] = guideSubject({ name: 'Cache', kind: 'redis', config: redisConfigSchema.parse({ address: 'redis://203.0.113.11:6379', ...host }) });
    out[`clickhouse ${place}`] = guideSubject({ name: 'Events', kind: 'clickhouse', config: clickhouseConfigSchema.parse({ url: 'http://203.0.113.12:8123', ...host }) });
    out[`nats ${place}`] = guideSubject({ name: 'Queue', kind: 'nats', config: natsConfigSchema.parse({ serverUrl: 'nats://203.0.113.13:4222', monitorUrl: 'http://203.0.113.13:8222', ...host }) });
    out[`nginx ${place}`] = guideSubject({ name: 'Edge proxy', kind: 'proxy', config: proxyConfigSchema.parse({ engine: 'nginx', sites: [{ url: site }], ...host }) });
  }
  for (const [place, host] of Object.entries({ 'cloud sql': { host: 'cloud_sql', cloudSql: { project: 'acme-shop', instance: 'shop' } }, rds: { host: 'aws_rds', aws }, flexible: { host: 'azure_postgres', azure } })) {
    out[`postgres ${place}`] = guideSubject({ name: 'Shop database', kind: 'postgres', config: postgresConfigSchema.parse({ address: '203.0.113.10', port: 5432, ...host }) });
  }
  for (const [place, platform] of Object.entries({ elasticache: { platform: 'aws_elasticache', aws }, azure: { platform: 'azure_redis', azure } })) {
    out[`redis ${place}`] = guideSubject({ name: 'Sessions', kind: 'redis', config: redisConfigSchema.parse({ address: 'redis://203.0.113.11:6379', ...platform }) });
  }
  out.memorystore = guideSubject({ name: 'Sessions', kind: 'redis', config: redisConfigSchema.parse({ platform: 'gcp_memorystore', memorystore: { project: 'acme-shop', region: 'europe-west1', instance: 'sessions' } }) });
  const cloudRun = { project: 'acme-shop', region: 'europe-west1', name: 'orders' };
  for (const [place, platform] of Object.entries({ run: { platform: 'cloud_run_service', cloudRun }, kubernetes: { platform: 'kubernetes', kubernetes }, docker: { platform: 'docker', docker }, none: {} })) {
    out[`api ${place}`] = guideSubject({ name: 'Orders API', kind: 'api', config: apiConfigSchema.parse({ health: { target: 'https://api.acme.dev/health' }, ...platform }) }, ['caddy']);
    for (const framework of ['auto', 'nextjs', 'vue']) out[`webapp ${framework} ${place}`] = guideSubject({ name: 'Web shop', kind: 'webapp', config: webappConfigSchema.parse({ url: site, framework, ...platform }) }, framework === 'vue' ? ['nginx', 'traefik'] : []);
  }
  for (const [place, platform] of Object.entries({ pool: { platform: 'cloud_run_worker_pool', cloudRun }, job: { platform: 'cloud_run_job', cloudRun }, cronjob: { platform: 'kubernetes', kubernetes: { ...kubernetes, workload: 'cronjob' } }, docker: { platform: 'docker', docker } })) out[`worker ${place}`] = guideSubject({ name: 'Mailer', kind: 'worker', config: workerConfigSchema.parse(platform) });
  const served = { ecs: { platform: 'aws_ecs', aws }, lambda: { platform: 'aws_lambda', aws }, app: { platform: 'azure_container_app', azure }, site: { platform: 'azure_app_service', azure: { ...azure, name: 'orders/staging' } } };
  for (const [place, platform] of Object.entries(served)) {
    out[`api ${place}`] = guideSubject({ name: 'Orders API', kind: 'api', config: apiConfigSchema.parse({ health: { target: 'https://api.acme.dev/health' }, ...platform }) }, []);
    out[`webapp auto ${place}`] = guideSubject({ name: 'Web shop', kind: 'webapp', config: webappConfigSchema.parse({ url: site, framework: 'auto', ...platform }) }, []);
  }
  for (const [place, platform] of Object.entries({ ...served, task: { platform: 'aws_ecs_task', aws }, azurejob: { platform: 'azure_container_job', azure } })) out[`worker ${place}`] = guideSubject({ name: 'Orders worker', kind: 'worker', config: workerConfigSchema.parse(platform) });
  return out;
}
