import standards from './data/standards.json';

export const STANDARDS = ['cwe', 'wstg', 'api', 'docker', 'kubernetes', 'attack'] as const;
export type StandardKey = (typeof STANDARDS)[number];

export const STANDARD_NAMES: Record<StandardKey, string> = {
  cwe: 'CWE',
  wstg: 'OWASP Web Security Testing Guide',
  api: 'OWASP API Security Top 10 2023',
  docker: 'CIS Docker Benchmark 1.6.0',
  kubernetes: 'CIS Kubernetes Benchmark 1.10',
  attack: 'MITRE ATT&CK',
};

export interface Reference {
  standard: StandardKey;
  id: string;
  label: string;
  name: string;
  url: string;
}

const API_RISKS: Record<string, string> = {
  '1': 'Broken Object Level Authorization',
  '2': 'Broken Authentication',
  '3': 'Broken Object Property Level Authorization',
  '4': 'Unrestricted Resource Consumption',
  '5': 'Broken Function Level Authorization',
  '6': 'Unrestricted Access to Sensitive Business Flows',
  '7': 'Server Side Request Forgery',
  '8': 'Security Misconfiguration',
  '9': 'Improper Inventory Management',
  '10': 'Unsafe Consumption of APIs',
};

const TECHNIQUES: Record<string, string> = {
  T1078: 'Valid Accounts',
  'T1078.004': 'Valid Accounts: Cloud Accounts',
  T1110: 'Brute Force',
  'T1110.003': 'Brute Force: Password Spraying',
  'T1110.004': 'Brute Force: Credential Stuffing',
  T1133: 'External Remote Services',
  T1190: 'Exploit Public-Facing Application',
  T1499: 'Endpoint Denial of Service',
  'T1499.002': 'Endpoint Denial of Service: Service Exhaustion Flood',
  T1530: 'Data from Cloud Storage',
  T1552: 'Unsecured Credentials',
  T1557: 'Adversary-in-the-Middle',
  T1595: 'Active Scanning',
  'T1595.002': 'Active Scanning: Vulnerability Scanning',
  'T1595.003': 'Active Scanning: Wordlist Scanning',
  T1611: 'Escape to Host',
};

const REFERENCES: Record<string, string> = {
  'security.exposure': 'cwe:668 wstg:CONF-01 attack:T1133',
  'security.address.public': 'cwe:668 wstg:CONF-01 attack:T1133',
  'security.host.ports': 'cwe:668 wstg:CONF-01 wstg:INFO-04 attack:T1133 attack:T1595',
  'security.admin.open': 'cwe:306 wstg:CONF-04 api:8',
  'security.container.ports': 'cwe:668 docker:5.9 docker:5.14 kubernetes:5.2.13',
  'security.run.public': 'cwe:284 api:5',
  'security.web.consoles': 'cwe:306 wstg:CONF-04 wstg:INFO-04 attack:T1595.003',
  'security.dns.takeover': 'cwe:284 wstg:CONF-08',
  'security.cloud.buckets': 'cwe:732 cwe:319 wstg:CONF-09 wstg:CONF-07 attack:T1530',
  'security.cloud.sql': 'cwe:668 cwe:319 wstg:CONF-01 attack:T1133',
  'security.cloud.compute': 'cwe:668 cwe:918 attack:T1133 attack:T1552',

  'security.postgres.trust': 'cwe:306',
  'security.postgres.anywhere': 'cwe:284',
  'security.postgres.weak_hash': 'cwe:916 wstg:CRYP-04',
  'security.postgres.superusers': 'cwe:250',
  'security.postgres.public_schema': 'cwe:732',
  'security.postgres.server_files': 'cwe:250',
  'security.postgres.definer': 'cwe:426 cwe:250',
  'security.postgres.public_tables': 'cwe:732',
  'security.redis.no_password': 'cwe:306',
  'security.redis.full_access': 'cwe:250',
  'security.redis.users': 'cwe:250 cwe:1391',
  'security.clickhouse.no_password': 'cwe:306',
  'security.clickhouse.anywhere': 'cwe:284',
  'security.clickhouse.weak_hash': 'cwe:916 cwe:256 wstg:CRYP-04',
  'security.clickhouse.rights': 'cwe:250',
  'security.nats.no_auth': 'cwe:306',
  'security.nats.open_links': 'cwe:319 cwe:306',
  'security.nats.accounts': 'cwe:653',
  'security.zitadel.login': 'cwe:308 cwe:307 cwe:521 wstg:ATHN-02 wstg:ATHN-06 wstg:ATHN-10 wstg:IDNT-02 wstg:IDNT-04 api:2',
  'security.zitadel.admins': 'cwe:250 wstg:IDNT-01',
  'security.zitadel.tokens': 'cwe:613 wstg:SESS-07 api:2',
  'security.run.identity': 'cwe:250 attack:T1078.004',
  'security.kubernetes.token': 'cwe:250 wstg:CONF-07 kubernetes:5.1.5 kubernetes:5.1.6',
  'security.cloud.roles': 'cwe:250 cwe:308 attack:T1078.004',
  'security.cloud.keys': 'cwe:324 cwe:798 attack:T1078.004 attack:T1552',
  'security.cloud.logging': 'cwe:778',
  'security.cloud.provider': 'cwe:693',
  'security.web.forms': 'cwe:598 cwe:319 wstg:CRYP-03',

  'security.transport.plain': 'cwe:319 wstg:CRYP-03 attack:T1557',
  'security.web.https': 'cwe:319 wstg:CRYP-03 attack:T1557',
  'security.web.tls': 'cwe:326 wstg:CRYP-01',
  'security.certificate': 'cwe:295 cwe:297 wstg:CRYP-01 attack:T1557',
  'security.web.mixed': 'cwe:319 wstg:CRYP-03',
  'security.tls.ciphers': 'cwe:327 wstg:CRYP-01',
  'security.dns.caa': 'cwe:295',
  'security.postgres.tls_version': 'cwe:326',
  'security.proxy.tls': 'cwe:326 cwe:327 wstg:CRYP-01',

  'security.web.headers': 'cwe:1021 cwe:693 wstg:CONF-06 wstg:CONF-10 wstg:CONF-12 wstg:CLNT-08 api:8',
  'security.web.cookies': 'cwe:614 cwe:1004 cwe:1275 wstg:SESS-02 wstg:SESS-09',
  'security.web.cors': 'cwe:942 wstg:CLNT-07 api:8',
  'security.web.disclosure': 'cwe:200 wstg:INFO-02 wstg:INFO-08',
  'security.web.source_maps': 'cwe:540 wstg:INFO-05',
  'security.web.development': 'cwe:489 wstg:CONF-02',
  'security.web.files': 'cwe:538 cwe:552 wstg:CONF-03 attack:T1595.003',
  'security.web.debug': 'cwe:489 cwe:215 wstg:CONF-02 api:8 api:9',
  'security.web.listing': 'cwe:548 wstg:CONF-02',
  'security.web.errors': 'cwe:209 wstg:ERRH-01 api:8',
  'security.web.redirects': 'cwe:601 wstg:INJT-24',
  'security.web.methods': 'cwe:749 wstg:CONF-05',
  'security.web.scripts': 'cwe:353 cwe:829',
  'security.web.cache': 'cwe:525 wstg:ATHN-05',
  'security.web.internal': 'cwe:200 wstg:INFO-05',
  'security.web.jwt': 'cwe:347 cwe:613 wstg:SESS-10 wstg:CRYP-04 api:2',
  'security.web.graphql': 'cwe:200 wstg:APIT-08 api:8 api:9',
  'security.web.host_header': 'cwe:644 wstg:INJT-21',
  'security.web.reflection': 'cwe:79 wstg:CLNT-01 wstg:CLNT-03',
  'security.web.sql_error': 'cwe:89 wstg:INJT-01 attack:T1190',
  'security.web.template': 'cwe:1336 wstg:INJT-07 attack:T1190',
  'security.web.command': 'cwe:78 wstg:INJT-06 attack:T1190',
  'security.web.traversal': 'cwe:22 wstg:ATHZ-01 attack:T1190',
  'security.web.splitting': 'cwe:113 wstg:INJT-19',

  'security.container.privileged': 'cwe:250 docker:5.4 docker:5.5 docker:5.6 docker:5.16 docker:5.22 docker:5.32 kubernetes:5.2.2 kubernetes:5.2.3 kubernetes:5.2.9 kubernetes:5.2.12 kubernetes:5.7.2 attack:T1611',
  'security.container.root': 'cwe:250 docker:4.1 kubernetes:5.2.7',
  'security.container.limits': 'cwe:770 docker:5.11 api:4',
  'security.container.env': 'cwe:526 wstg:CONF-07 kubernetes:5.4.1 attack:T1552',
  'security.container.writable': 'cwe:732 wstg:CONF-07 docker:5.13',
  'security.container.privilege_gain': 'cwe:250 docker:5.26 kubernetes:5.2.6',
  'security.container.namespaces': 'cwe:653 docker:5.10 docker:5.17 docker:5.21 docker:5.31 kubernetes:5.2.4 kubernetes:5.2.5 attack:T1611',
  'security.kubernetes.network': 'cwe:653 wstg:CONF-01 kubernetes:5.3.2',
  'security.instance.settings': 'cwe:1188',
  'security.proxy.rate_limit': 'cwe:770 cwe:307 wstg:APIT-06 api:4',
  'security.proxy.paths': 'cwe:22 wstg:ATHZ-01',
  'security.proxy.injection': 'cwe:113 cwe:918 wstg:INJT-19 wstg:INJT-23 api:7',
  'security.proxy.trust': 'cwe:290',
  'security.proxy.status': 'cwe:306 cwe:200 wstg:CONF-04',
  'security.proxy.logs': 'cwe:778',
  'security.postgres.logging': 'cwe:778',
  'security.postgres.extensions': 'cwe:250',
  'security.redis.commands': 'cwe:749',
  'security.clickhouse.logging': 'cwe:778',
  'security.clickhouse.limits': 'cwe:770',
  'security.logs.unreadable': 'cwe:778',
  'security.web.default_page': 'cwe:1188 wstg:CONF-02',
  'security.mail.spoofing': 'cwe:290',
  'security.pipeline.rights': 'cwe:250',
  'security.pipeline.untrusted': 'cwe:94 cwe:829',
  'security.repository.branch': 'cwe:284',

  'security.version.unsupported': 'cwe:1104 wstg:CONF-01',
  'security.version.behind': 'cwe:1395',
  'security.version.vulnerable': 'cwe:1395 wstg:CONF-01 attack:T1190',
  'security.container.image': 'cwe:1357',
  'security.web.libraries': 'cwe:1395 cwe:1104 wstg:INFO-08',
  'security.pipeline.actions': 'cwe:829 cwe:1357',
  'security.repository.alerts': 'cwe:1395 cwe:798 attack:T1552',

  'security.backup.plain': 'cwe:311',
  'security.expiry': 'cwe:324',
  'security.web.leak': 'cwe:540 cwe:798 wstg:INFO-05 attack:T1552',

  'security.attack.exploit': 'attack:T1190',
  'security.attack.probe': 'attack:T1595.002 attack:T1595.003',
  'security.attack.login': 'cwe:307 attack:T1110 attack:T1110.003 attack:T1110.004',
  'security.attack.flood': 'cwe:770 attack:T1499.002',
  'security.attack.bots': 'attack:T1595',
  'security.attack.identity': 'attack:T1078',
  'security.attack.breach': 'attack:T1190 attack:T1078',
};

export const GUIDE_URL = 'https://wstg.owasp.org/latest/';
const WEAKNESSES = standards.weaknesses as Record<string, string>;

export interface GuideTest {
  id: string;
  name: string;
  url: string;
}

export interface GuideCategory {
  id: string;
  name: string;
  tests: GuideTest[];
}

export const TESTING_GUIDE: readonly GuideCategory[] = standards.testingGuide.map((category) => ({
  id: category.id,
  name: category.name,
  tests: category.tests.map(([id, name, path]) => ({ id, name, url: `${GUIDE_URL}${path}/` })),
}));

const GUIDE_TESTS = new Map(TESTING_GUIDE.flatMap((category) => category.tests.map((test): [string, GuideTest] => [test.id, test])));

export function weakness(id: string): Reference {
  return { standard: 'cwe', id, label: `CWE-${id}`, name: WEAKNESSES[id] ?? '', url: `https://cwe.mitre.org/data/definitions/${id}.html` };
}

function referenceOf(part: string): Reference | null {
  const at = part.indexOf(':');
  const id = part.slice(at + 1);
  switch (part.slice(0, at)) {
    case 'cwe':
      return weakness(id);
    case 'wstg': {
      const test = GUIDE_TESTS.get(`WSTG-${id}`);
      return test ? { standard: 'wstg', id: test.id, label: test.id, name: test.name, url: test.url } : null;
    }
    case 'api':
      return { standard: 'api', id, label: `API${id}:2023`, name: API_RISKS[id] ?? '', url: 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/' };
    case 'docker':
      return { standard: 'docker', id, label: `CIS Docker ${id}`, name: '', url: 'https://www.cisecurity.org/benchmark/docker' };
    case 'kubernetes':
      return { standard: 'kubernetes', id, label: `CIS Kubernetes ${id}`, name: '', url: 'https://www.cisecurity.org/benchmark/kubernetes' };
    case 'attack':
      return { standard: 'attack', id, label: id, name: TECHNIQUES[id] ?? '', url: `https://attack.mitre.org/techniques/${id.replace('.', '/')}/` };
    default:
      return null;
  }
}

const HELD = new Map(Object.entries(REFERENCES).map(([key, text]) => [key, text.split(' ').flatMap((part) => referenceOf(part) ?? [])]));

export const referenceText = (reference: Reference): string => (reference.name ? `${reference.label} ${reference.name}` : reference.label);

export function referencesOf(check: string): readonly Reference[] {
  return HELD.get(check) ?? [];
}

export function checksCovering(standard: StandardKey, id: string): string[] {
  return [...HELD.entries()].filter(([, references]) => references.some((item) => item.standard === standard && item.id === id)).map(([key]) => key);
}
