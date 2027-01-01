import type { PrismaClient } from '@prisma/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { linksIn } from '@/core/security/imports/model';
import type { ImportTarget } from '@/core/security/imports/plan';
import { hostsInConfig, importIdentity, importRows, importSummary, lookedAgain } from '@/core/security/imports/plan';
import { readImport } from '@/core/security/imports/read';
import { XmlUnreadable, readXml } from '@/core/security/imports/xml';
import { webappConfigSchema } from '@/core/resources/kinds';
import { isImportedCheck } from '@/core/security/results';
import { areaOfRisk, owaspOfWeakness } from '@/core/security/weaknesses';
import type * as ImportsModule from '@/services/security/imports';
import type * as ScansModule from '@/services/security/scans';
import { translateDynamic } from '@/shared/i18n/translate';
import { connect } from './helpers/api';

const ZAP = JSON.stringify({
  '@version': '2.16.1',
  '@generated': 'Mon, 28 Dec 2026 10:00:00',
  site: [
    {
      '@name': 'https://shop.acme.test',
      '@host': 'shop.acme.test',
      '@port': '443',
      '@ssl': 'true',
      alerts: [
        { pluginid: '40018', alertRef: '40018', alert: 'SQL Injection', name: 'SQL Injection', riskcode: '3', confidence: '2', riskdesc: 'High (Medium)', desc: '<p>SQL injection may be possible.</p>', solution: '<p>Use prepared statements.</p>', reference: '<p>https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html</p>', cweid: '89', instances: [{ uri: 'https://shop.acme.test/products?id=1', method: 'GET', param: 'id', evidence: 'syntax error' }, { uri: 'https://shop.acme.test/orders?id=1', method: 'GET', param: 'id', evidence: '' }] },
        { pluginid: '10038', alertRef: '10038-1', alert: 'CSP Header Not Set', name: 'CSP Header Not Set', riskcode: '2', desc: '<p>No policy.</p>', solution: '<p>Set one.</p>', cweid: '693', instances: [{ uri: 'https://shop.acme.test/', method: 'GET', param: '', evidence: '' }] },
      ],
    },
  ],
});
const LATER_ZAP = JSON.stringify({ ...JSON.parse(ZAP), site: [{ ...JSON.parse(ZAP).site[0], alerts: [JSON.parse(ZAP).site[0].alerts[1]] }] });

const NMAP = `<?xml version="1.0"?><!DOCTYPE nmaprun><nmaprun scanner="nmap" version="7.95" start="1798452000"><scaninfo type="syn" protocol="tcp" numservices="3" services="22,5432-5433"/><host><status state="up"/><address addr="203.0.113.9" addrtype="ipv4"/><hostnames><hostname name="db.acme.test" type="user"/></hostnames><ports><port protocol="tcp" portid="5432"><state state="open"/><service name="postgresql" product="PostgreSQL DB" version="16.1"/></port><port protocol="tcp" portid="22"><state state="closed"/><service name="ssh"/></port></ports></host></nmaprun>`;

const NESSUS = `<?xml version="1.0" ?><NessusClientData_v2><Report name="Acme"><ReportHost name="203.0.113.9"><HostProperties><tag name="host-ip">203.0.113.9</tag></HostProperties><ReportItem port="5432" svc_name="postgresql" protocol="tcp" severity="3" pluginID="900001" pluginName="PostgreSQL is outdated" pluginFamily="Databases"><description>An old release runs.</description><solution>Update it.</solution><risk_factor>High</risk_factor><cvss3_base_score>8.8</cvss3_base_score><cve>CVE-2026-1111</cve><see_also>https://www.postgresql.org/support/security/</see_also></ReportItem></ReportHost></Report></NessusClientData_v2>`;

const TRIVY = JSON.stringify({
  SchemaVersion: 2,
  CreatedAt: '2026-12-28T10:00:00Z',
  ArtifactName: 'registry.acme.test/shop/web:1.4.2',
  ArtifactType: 'container_image',
  Results: [
    {
      Target: 'package-lock.json',
      Class: 'lang-pkgs',
      Type: 'npm',
      Vulnerabilities: [
        { VulnerabilityID: 'CVE-2026-2001', PkgName: 'left-pad', InstalledVersion: '1.0.0', FixedVersion: '1.0.4, 2.0.1', Severity: 'HIGH', Title: 'Bad padding', Description: 'Text.', PrimaryURL: 'https://avd.aquasec.com/nvd/cve-2026-2001' },
        { VulnerabilityID: 'CVE-2026-2002', PkgName: 'left-pad', InstalledVersion: '1.0.0', FixedVersion: '1.0.6', Severity: 'CRITICAL', Title: 'Worse padding', Description: 'Text.' },
        { VulnerabilityID: 'CVE-2026-2003', PkgName: 'right-pad', InstalledVersion: '3.1.0', Severity: 'MEDIUM', Title: 'No fix yet', Description: 'Text.' },
      ],
    },
    { Target: 'config/.env', Class: 'secret', Secrets: [{ RuleID: 'generic-token', Category: 'general', Severity: 'HIGH', Title: 'Token in a file', StartLine: 3, EndLine: 3, Match: 'TOKEN=****' }] },
  ],
});

const SARIF = JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'Semgrep OSS', semanticVersion: '1.99.0', rules: [{ id: 'js.eval', name: 'eval', shortDescription: { text: 'eval with input' }, fullDescription: { text: 'eval runs text as code.' }, help: { text: 'Remove eval.' }, helpUri: 'https://acme.test/eval', properties: { tags: ['CWE-95: Eval Injection'], 'security-severity': '9.1' } }] } }, results: [{ ruleId: 'js.eval', level: 'error', message: { text: 'eval(req.query.x)' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'src/app.js' }, region: { startLine: 12 } } }] }] }] });

const TESTSSL = '"id","fqdn/ip","port","severity","finding","cve","cwe"\n"SSLv3","shop.acme.test/203.0.113.7","443","OK","not offered","",""\n"TLS1","shop.acme.test/203.0.113.7","443","LOW","offered (deprecated)","",""\n"heartbleed","shop.acme.test/203.0.113.7","443","CRITICAL","VULNERABLE","CVE-2014-0160","CWE-119"\n';

const NUCLEI = `${JSON.stringify({ 'template-id': 'git-config', info: { name: 'Git Config', severity: 'medium', description: 'The repository can be read.', remediation: 'Block /.git.', classification: { 'cwe-id': ['cwe-200'] } }, host: 'https://shop.acme.test', 'matched-at': 'https://shop.acme.test/.git/config', timestamp: '2026-12-28T10:00:00Z' })}\n`;

const TABLE = 'Bulgu;Önem Derecesi;Adres;Açıklama;Öneri\nYetki kontrolü eksik;Yüksek;https://shop.acme.test/api/orders/7;Başkasının siparişi okunuyor.;Sahibini denetleyin.\nBilgi sızıyor;Düşük;https://shop.acme.test/;Sürüm görünüyor.;Başlığı kaldırın.\n';

const TARGETS: ImportTarget[] = [
  { id: 'shop', name: 'Shop', kind: 'webapp', hosts: [{ host: 'shop.acme.test', port: 443 }], names: ['Shop', 'shop-web'] },
  { id: 'edge', name: 'Edge', kind: 'proxy', hosts: [{ host: 'www.acme.test', port: 443 }], names: ['Edge'] },
  { id: 'web', name: 'Web', kind: 'worker', hosts: [], names: ['Web', 'registry.acme.test/shop/web:1.4.1'] },
  { id: 'db', name: 'Orders', kind: 'postgres', hosts: [{ host: '203.0.113.9', port: 5432 }], names: ['Orders'] },
  { id: 'cache', name: 'Cache', kind: 'redis', hosts: [{ host: '203.0.113.9', port: 6379 }], names: ['Cache'] },
];

const say = (key: string, params?: Record<string, string | number>) => translateDynamic('en', key, params, '');

describe('reading result files', () => {
  it.each([
    ['ZAP', ZAP, 'zap.json', { tool: 'zap', version: '2.16.1', places: [{ key: 'host:shop.acme.test', ports: [443] }] }, [0, 2, 1, 0, 0]],
    ['Nmap', NMAP, 'scan.xml', { tool: 'nmap', version: '7.95', places: [{ key: 'host:db.acme.test', also: ['203.0.113.9'], ports: [22, 5432, 5433] }] }, [0, 0, 0, 1, 0]],
    ['Nessus', NESSUS, 'a.nessus', { tool: 'nessus', places: [{ key: 'host:203.0.113.9', ports: null }] }, [0, 1, 0, 0, 0]],
    ['Trivy', TRIVY, 'trivy.json', { tool: 'trivy', places: [{ key: 'artifact:registry.acme.test/shop/web:1.4.2', ports: null }] }, [1, 2, 1, 0, 0]],
    ['SARIF', SARIF, 'semgrep.sarif', { tool: 'sarif', name: 'Semgrep OSS', version: '1.99.0', places: [{ key: '' }] }, [1, 0, 0, 0, 0]],
    ['testssl CSV', TESTSSL, 'tls.csv', { tool: 'testssl', places: [{ key: 'host:shop.acme.test', also: ['203.0.113.7'], ports: [443] }] }, [1, 0, 0, 1, 0]],
    ['Nuclei', NUCLEI, 'nuclei.jsonl', { tool: 'nuclei', places: [{ key: 'host:shop.acme.test', ports: [443] }] }, [0, 0, 1, 0, 0]],
    ['a table in Turkish', TABLE, 'sizma-testi.csv', { tool: 'table' }, [0, 1, 0, 1, 0]],
  ])('knows %s by its shape', (_name, source, file, expected, ratings) => {
    const report = readImport(source, file);
    expect(report).toMatchObject(expected);
    expect(Object.values(importSummary(report, []).ratings)).toEqual(ratings);
  });

  it.each([
    ['', 'security.import.error.empty'],
    ['hello', 'security.import.error.unknown'],
    ['{"a":1}', 'security.import.error.unknown'],
    ['{"a":', 'security.import.error.unreadable'],
    ['<html></html>', 'security.import.error.unknown'],
    ['<nmaprun><host>', 'security.import.error.unreadable'],
    ['a,b\n1,2\n', 'security.import.error.columns'],
  ])('refuses %j', (source, error) => {
    expect(() => readImport(source, 'x')).toThrow(error);
  });

  it('never expands what an XML file declares', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "${'x'.repeat(100)}"><!ENTITY y SYSTEM "file:///etc/passwd">]><a><b>&x;&y;&amp;</b></a>`;
    const seen: string[] = [];
    readXml(bomb, { take: new Set(['b']), onNode: (node) => seen.push(node.text) });
    expect(seen.join('')).not.toContain('xxxx');
    expect(seen.join('')).toContain('&');
    expect(() => readXml('<a>'.repeat(300), { take: new Set(['b']), onNode: () => {} })).toThrow(XmlUnreadable);
  });

  it('keeps brackets that belong to a link', () => {
    expect(linksIn('See https://acme.test/a_(b), (https://acme.test/c) and https://acme.test/d.')).toEqual(['https://acme.test/a_(b)', 'https://acme.test/c', 'https://acme.test/d']);
  });

  it('puts weaknesses where OWASP puts them', () => {
    expect([['89'], ['79'], ['862'], ['0', '798'], ['9999']].map(owaspOfWeakness)).toEqual(['A05', 'A05', 'A01', 'A07', null]);
    expect([areaOfRisk('A01', 'web'), areaOfRisk(null, 'web')]).toEqual(['access', 'web']);
  });
});

describe('from findings to results', () => {
  const rows = (source: string, file: string, over: Partial<Parameters<typeof importRows>[2]> = {}) => importRows(readImport(source, file), TARGETS, { mapping: {}, notes: false, ...over });

  it('finds the addresses a configuration names', () => {
    expect(hostsInConfig({ url: 'https://Shop.acme.test/x', health: { target: '' }, sites: [{ url: 'http://a.test:8080' }], address: '10.0.0.4', port: 5432, note: 'see b.test', serverUrl: 'nats://n1:4222, nats://n2:4222' })).toEqual([
      { host: 'shop.acme.test', port: 443 },
      { host: 'a.test', port: 8080 },
      { host: '10.0.0.4', port: 5432 },
      { host: 'n1', port: 4222 },
      { host: 'n2', port: 4222 },
    ]);
  });

  it('puts the places of one rule into one row of the right resource', () => {
    const [sql, policy] = rows(ZAP, 'zap.json');
    expect(sql).toMatchObject({ resourceId: 'shop', check: 'import.zap.40018', area: 'web', severity: 'CRIT', params: { rule: 'security.import', name: 'SQL Injection', count: 2, owasp: 'A05', tool: 'ZAP' }, evidence: { fix: 'Use prepared statements.', cwe: ['89'] } });
    expect(sql.evidence.places).toHaveLength(2);
    expect(policy).toMatchObject({ check: 'import.zap.10038-1', severity: 'WARN' });
    expect([sql, policy].every((row) => isImportedCheck(row.check))).toBe(true);
  });

  it('uses the port to tell two resources on one machine apart', () => {
    expect(rows(NMAP, 'n.xml')[0]).toMatchObject({ resourceId: 'db', area: 'exposure', severity: 'INFO' });
    expect(say(String(rows(NMAP, 'n.xml')[0].params.name))).toBe('Port 5432 is open (postgresql)');
    expect(rows(NESSUS, 'n.nessus')[0]).toMatchObject({ resourceId: 'db', area: 'updates', severity: 'CRIT', params: { owasp: 'A03' }, evidence: { cve: ['CVE-2026-1111'], cvss: 8.8 } });
    expect(rows(NMAP.replaceAll('5432', '5433'), 'n.xml')[0]).toMatchObject({ resourceId: null, subject: 'db.acme.test' });
  });

  it('gives the site behind an address to the application, and its certificate to the proxy in front', () => {
    const front: ImportTarget[] = [...TARGETS, { id: 'door', name: 'Door', kind: 'proxy', hosts: [{ host: 'shop.acme.test', port: 443 }], names: ['Door'] }];
    const at = (source: string, file: string) => importRows(readImport(source, file), front, { mapping: {}, notes: false })[0].resourceId;
    expect([at(ZAP, 'z'), at(TESTSSL, 't.csv')]).toEqual(['shop', 'door']);
  });

  it('puts the holes of a package together and names the version that closes them', () => {
    const [left, right, token] = rows(TRIVY, 'trivy.json');
    expect(left).toMatchObject({ resourceId: 'web', check: 'import.trivy.pkg:left-pad@1.0.0', area: 'updates', severity: 'CRIT', params: { count: 2, owasp: 'A03' }, evidence: { cve: ['CVE-2026-2001', 'CVE-2026-2002'] } });
    expect(say(String(left.params.name))).toBe('left-pad 1.0.0: 2 known vulnerabilities');
    expect(say(String(left.evidence.fix))).toBe('Update left-pad from 1.0.0 to 1.0.6 or later, then build and deploy again.');
    expect(say(String(right.evidence.fix))).toContain('no version of right-pad');
    expect(token).toMatchObject({ area: 'secrets', severity: 'CRIT', params: { owasp: 'A07' } });
  });

  it('follows the chosen places, and leaves out what was set aside', () => {
    expect(rows(ZAP, 'z', { mapping: { 'host:shop.acme.test': 'edge' } }).map((row) => row.resourceId)).toEqual(['edge', 'edge']);
    expect(rows(ZAP, 'z', { mapping: { 'host:shop.acme.test': 'skip' } })).toEqual([]);
    expect(rows(ZAP, 'z', { mapping: { 'host:shop.acme.test': null } })[0]).toMatchObject({ resourceId: null, subject: 'shop.acme.test' });
    expect(importSummary(readImport(TRIVY, 't'), TARGETS).places).toEqual([expect.objectContaining({ label: 'registry.acme.test/shop/web:1.4.2', goesTo: ['web'], findings: 4, worst: 'critical' })]);
  });

  it('takes silence for a fix only where the tool looked again', () => {
    const evidence = (source: string, file: string) => rows(source, file)[0].evidence;
    const again = (source: string, file: string) => lookedAgain(readImport(source, file));
    expect(again(NMAP, 'n')(evidence(NMAP, 'n'))).toBe(true);
    expect(again(NMAP.replace('services="22,5432-5433"', 'services="1-1024"'), 'n')(evidence(NMAP, 'n'))).toBe(false);
    expect(again(NMAP.replace('name="db.acme.test"', 'name="old.acme.test"'), 'n')({ from: ['host:203.0.113.9|5432'] })).toBe(true);
    expect(again(ZAP.replaceAll('https://shop.acme.test', 'https://shop.acme.test:8443'), 'z')(evidence(ZAP, 'z'))).toBe(false);
    expect(again(TRIVY.replace('web:1.4.2', 'web:1.5.0'), 't')(evidence(TRIVY, 't'))).toBe(true);
    expect(again(TRIVY.replace('shop/web:1.4.2', 'shop/worker:1.4.2'), 't')(evidence(TRIVY, 't'))).toBe(false);
    expect(again(SARIF, 's')(evidence(SARIF, 's'))).toBe(true);
    expect([{}, { from: [] }, { from: ['*'] }].map(again(ZAP, 'z'))).toEqual([false, false, false]);
  });

  it('names rows of a table by their title, unless they carry a real number', () => {
    const table = (id: string) => `Bulgu No;Bulgu;Önem\n${id};Yetki eksik;Yüksek\n`;
    expect(rows(table('1'), 'a.csv')[0].check).toBe('import.table.yetki-eksik');
    expect(rows(table('ACME-2026-01'), 'a.csv')[0].check).toBe('import.table.ACME-2026-01');
  });

  it('keeps the results of different SARIF tools apart', () => {
    expect(importIdentity(readImport(SARIF, 's'))).toBe('import.sarif.semgrep-oss');
    expect(rows(SARIF, 's')[0]).toMatchObject({ check: 'import.sarif.semgrep-oss.js.eval', severity: 'CRIT', params: { owasp: 'A05', place: 'src/app.js:12' } });
  });
});

describe('importing into a project', () => {
  let prisma: PrismaClient;
  let imports: typeof ImportsModule;
  let scans: typeof ScansModule;

  beforeAll(async () => {
    prisma = await connect();
    imports = await import('@/services/security/imports');
    scans = await import('@/services/security/scans');
  });

  async function project(): Promise<{ id: string; shop: string }> {
    const { id } = await prisma.project.create({ data: { slug: `import-${Math.random().toString(36).slice(2, 10)}`, name: 'Acme' } });
    const shop = await prisma.resource.create({ data: { projectId: id, name: 'Shop', kind: 'webapp', config: webappConfigSchema.parse({ url: 'https://shop.acme.test' }) } });
    return { id, shop: shop.id };
  }

  const take = (id: string, source: string, over: Partial<ImportsModule.ImportRequest> = {}) => imports.importResults(id, { source, fileName: 'zap.json', mapping: {}, notes: false, settle: true, userId: null, ...over });
  const open = async (id: string) => (await prisma.finding.findMany({ where: { projectId: id, ruleKey: 'security.import', status: 'OPEN' } })).map((item) => item.subject).sort();

  it('shows what is in the file before anything is kept', async () => {
    const { id, shop } = await project();
    const preview = await imports.previewImport(id, ZAP, 'zap.json');
    expect(preview).toMatchObject({ results: 2, missing: 0, cut: 0, mapping: {}, summary: { tool: 'zap', places: [{ key: 'host:shop.acme.test', goesTo: [shop], findings: 3, worst: 'high' }] } });
    expect(await prisma.securityScanRun.count({ where: { projectId: id } })).toBe(0);
  });

  it('opens findings, and a newer file of the same tool answers the ones that are gone', async () => {
    const { id, shop } = await project();
    const first = await take(id, ZAP);
    expect(first.run).toMatchObject({ trigger: 'import', status: 'SUCCEEDED', failed: 2, crit: 1, warn: 1, opened: 2, resources: 1, source: { tool: 'zap', file: 'zap.json' } });
    expect(await open(id)).toEqual(['import.zap.10038-1', 'import.zap.40018']);
    expect((await scans.securityPosture(id)).plan.map((step) => [step.check, step.term])).toEqual([['import.zap.40018', 'now'], ['import.zap.10038-1', 'week']]);

    expect(await imports.previewImport(id, LATER_ZAP, 'later.json')).toMatchObject({ results: 1, missing: 1 });
    const kept = await take(id, LATER_ZAP, { settle: false });
    expect(kept.run).toMatchObject({ passed: 0, failed: 1 });
    expect(await open(id)).toHaveLength(2);

    const second = await take(id, LATER_ZAP);
    expect(second.run).toMatchObject({ passed: 1, failed: 1, resolved: 1 });
    expect(await open(id)).toEqual(['import.zap.10038-1']);
    const results = await scans.latestResults(id);
    expect(results.find((row) => row.check === 'import.zap.40018')).toMatchObject({ state: 'pass', resourceId: shop });

    expect(await imports.deleteImport(id, second.run.id)).toEqual({ name: second.run.name });
    expect(await open(id)).toEqual(['import.zap.10038-1', 'import.zap.40018']);
    expect(await imports.deleteImport(id, 'nothing')).toBeNull();
  });

  it('keeps results older than the scans it would forget', async () => {
    const { id } = await project();
    const { run } = await take(id, ZAP);
    const old = new Date(Date.now() - 200 * 86_400_000);
    await prisma.securityScanRun.update({ where: { id: run.id }, data: { startedAt: old } });
    await prisma.securityScanResult.updateMany({ where: { runId: run.id }, data: { at: old } });
    await scans.securityRetention();
    expect((await scans.latestResults(id)).map((row) => row.check).sort()).toEqual(['import.zap.10038-1', 'import.zap.40018']);
    await prisma.securityScanRun.update({ where: { id: run.id }, data: { startedAt: new Date(Date.now() - 500 * 86_400_000) } });
    await scans.securityRetention();
    expect(await scans.latestResults(id)).toEqual([]);
  });

  it('ignores a mapping to a resource of another project', async () => {
    const { id, shop } = await project();
    const other = await project();
    const { run } = await take(id, ZAP, { mapping: { 'host:shop.acme.test': other.shop } });
    const rows = await prisma.securityScanResult.findMany({ where: { runId: run.id } });
    expect(new Set(rows.map((row) => row.resourceId))).toEqual(new Set([shop]));
  });

  it('remembers where a place went, and moves its results along', async () => {
    const { id, shop } = await project();
    await take(id, ZAP);
    await take(id, ZAP, { mapping: { 'host:shop.acme.test': null } });
    expect((await imports.previewImport(id, ZAP, 'zap.json')).mapping).toEqual({ 'host:shop.acme.test': null });
    const failing = (await scans.latestResults(id)).filter((row) => row.state === 'fail');
    expect(failing.map((row) => [row.resourceId, row.subject])).toEqual([[null, 'shop.acme.test'], [null, 'shop.acme.test']]);
    expect(await prisma.finding.count({ where: { projectId: id, resourceId: shop, status: 'OPEN' } })).toBe(0);
    expect(await prisma.finding.count({ where: { projectId: id, resourceId: null, status: 'OPEN' } })).toBe(2);
    await take(id, LATER_ZAP, { mapping: { 'host:shop.acme.test': 'skip' } });
    expect(await prisma.finding.count({ where: { projectId: id, resourceId: null, status: 'OPEN' } })).toBe(2);
  });

  it('answers everything when the tool looked again and found nothing', async () => {
    const { id } = await project();
    await take(id, SARIF, { fileName: 'semgrep.sarif' });
    expect(await open(id)).toEqual(['import.sarif.semgrep-oss.js.eval']);
    const clean = JSON.stringify({ ...JSON.parse(SARIF), runs: [{ ...JSON.parse(SARIF).runs[0], results: [] }] });
    const { run } = await take(id, clean, { fileName: 'semgrep.sarif' });
    expect(run).toMatchObject({ failed: 0, passed: 1, resolved: 1 });
    expect(await open(id)).toEqual([]);
  });
});
