import type { ResourceKind } from '@/core/resources/kinds';
import type { CheckState } from '@/core/security/checks';
import { SECURITY_CHECKS, securityCheck } from '@/core/security/checks';
import type { GuideSubject } from '@/core/security/guides';
import { importRows } from '@/core/security/imports/plan';
import { readImport } from '@/core/security/imports/read';
import type { OwnCheck } from '@/core/security/own-checks';
import { judge, ownOutcome } from '@/core/security/own-checks';
import type { ReportAttack, ReportData } from '@/core/security/report/model';
import type { ScanResultRow } from '@/core/security/scans';
import { ruleOfResult } from '@/core/security/results';
import { ruleMeta } from '@/core/rules/catalog';
import { SAMPLE_CAMPAIGNS, SAMPLE_NOW, SAMPLE_OUTCOMES, sampleSubjects } from './security-samples';

const RESOURCES: readonly { id: string; name: string; kind: ResourceKind; subject: string }[] = [
  { id: 'res-api', name: 'Orders API', kind: 'api', subject: 'api docker' },
  { id: 'res-shop', name: 'Web shop', kind: 'webapp', subject: 'webapp nextjs docker' },
  { id: 'res-db', name: 'Shop database', kind: 'postgres', subject: 'postgres docker' },
  { id: 'res-cache', name: 'Cache', kind: 'redis', subject: 'redis docker' },
  { id: 'res-events', name: 'Events', kind: 'clickhouse', subject: 'clickhouse docker' },
  { id: 'res-queue', name: 'Queue', kind: 'nats', subject: 'nats docker' },
  { id: 'res-proxy', name: 'Edge proxy', kind: 'proxy', subject: 'nginx docker' },
  { id: 'res-signin', name: 'Sign-in', kind: 'zitadel', subject: 'zitadel docker' },
];

export const REPORT_RESOURCES = RESOURCES;

export function reportSubjects(): Record<string, GuideSubject> {
  const all = sampleSubjects();
  return Object.fromEntries(RESOURCES.map(({ id, name, subject }) => [id, { ...all[subject], name }]));
}

type Told = Pick<ScanResultRow, 'check' | 'state'> & Partial<ScanResultRow>;

export function resultRow(told: Told, index = 0): ScanResultRow {
  const { params = {}, evidence = {}, check } = told;
  const rule = ruleOfResult({ check, params, evidence });
  const known = securityCheck(check);
  return { id: `result-${index}`, resourceId: null, resourceName: '', resourceKind: 'project', area: known?.area ?? 'configuration', subject: '', severity: told.state === 'fail' ? (known?.worst ?? 'WARN') : null, params, evidence, reason: null, at: SAMPLE_NOW, accepted: false, rule, fixes: ruleMeta(rule)?.fixes ?? known?.fixes ?? 0, ...told };
}

const placeOf = (kinds: readonly ResourceKind[] | 'project') => {
  const resource = kinds === 'project' ? undefined : RESOURCES.find((item) => kinds.includes(item.kind));
  return resource ? { resourceId: resource.id, resourceName: resource.name, resourceKind: resource.kind } : { resourceId: null, resourceName: '', resourceKind: 'project' as const };
};

/** One result for every check, all of them failing, as a scan of a project in which everything is wrong would leave them. */
export function failingResults(): ScanResultRow[] {
  return SAMPLE_OUTCOMES.map((outcome, index) => resultRow({ check: outcome.key, state: 'fail', severity: outcome.severity, params: outcome.params, evidence: outcome.evidence, ...placeOf(securityCheck(outcome.key)?.kinds ?? 'project') }, index));
}

const statusPage: OwnCheck<'http'> = {
  id: 'status-page',
  name: 'The status page is not public',
  about: 'The status page shows the names of our servers.',
  fix: '1. Move it behind the sign-in.\n2. Ask for it again without a session.',
  kind: 'http',
  area: 'web',
  severity: 'WARN',
  owasp: 'A01',
  enabled: true,
  resourceIds: [],
  spec: { method: 'GET', path: '/status', headers: [], follow: false, holds: 'all', conditions: [{ target: 'status', path: '', op: 'equals', value: '401' }] },
};

const SHOP = { resourceId: 'res-shop', resourceName: 'Web shop', resourceKind: 'webapp' as const };

const own = ownOutcome(statusPage, judge(statusPage.spec.conditions, 'all', () => ({ found: true, value: 200 })));
export const OWN_RESULT = resultRow({ ...SHOP, check: own.key, state: own.state, severity: own.severity, area: statusPage.area, params: own.params, evidence: { ...own.evidence, address: 'https://shop.acme.dev/status' } }, 900);

export const ZAP_REPORT = JSON.stringify({
  '@programName': 'ZAP',
  '@version': '2.16.1',
  '@generated': 'Mon, 15 Jun 2026 08:00:00',
  site: [
    {
      '@name': 'https://shop.acme.dev',
      '@host': 'shop.acme.dev',
      '@port': '443',
      '@ssl': 'true',
      alerts: [
        {
          pluginid: '10098',
          alertRef: '10098',
          name: 'Cross-Domain Misconfiguration',
          riskcode: '2',
          desc: '<p>Web browser data loading may be possible from other sites.</p>',
          instances: [{ uri: 'https://shop.acme.dev/api/cart', method: 'GET', evidence: 'Access-Control-Allow-Origin: *' }, { uri: 'https://shop.acme.dev/api/prices', method: 'GET', evidence: 'Access-Control-Allow-Origin: *' }],
          count: '2',
          solution: '<p>Name the sites that may read the answers.</p>',
          reference: '<p>https://owasp.org/www-project-secure-headers/</p>',
          cweid: '264',
        },
      ],
    },
  ],
});

const [zap] = importRows(readImport(ZAP_REPORT, 'zap.json'), [{ id: SHOP.resourceId, name: SHOP.resourceName, kind: 'webapp', hosts: [{ host: 'shop.acme.dev', port: 443 }], names: [] }], { mapping: {}, notes: true });
export const IMPORTED_RESULT = resultRow({ ...SHOP, check: zap.check, state: 'fail', severity: zap.severity, area: zap.area, subject: zap.subject, params: zap.params, evidence: zap.evidence }, 901);

const STATES: readonly { check: string; state: CheckState; reason: string | null }[] = [
  { check: 'security.postgres.tls_version', state: 'pass', reason: null },
  { check: 'security.postgres.logging', state: 'error', reason: 'privilege' },
  { check: 'security.web.graphql', state: 'skip', reason: 'notApplicable' },
  { check: 'security.web.cors', state: 'pass', reason: null },
  { check: 'security.web.jwt', state: 'pass', reason: null },
  { check: 'security.mail.spoofing', state: 'pass', reason: null },
  { check: 'security.cloud.sql', state: 'skip', reason: 'noAccount' },
];

/** A scan as teams see them: some problems, some points that passed, some that could not be read, one risk they live with. */
export function usualResults(): ScanResultRow[] {
  const all = failingResults();
  const kept = ['security.postgres.anywhere', 'security.postgres.extensions', 'security.web.headers', 'security.web.sql_error', 'security.redis.no_password', 'security.proxy.tls', 'security.version.vulnerable', 'security.pipeline.untrusted', 'security.certificate', 'security.web.libraries'];
  const failing = all.filter((row) => kept.includes(row.check));
  const headers = failing.find((row) => row.check === 'security.web.headers')!;
  const shop = { ...headers, id: 'result-shop', resourceId: 'res-shop', resourceName: 'Web shop', resourceKind: 'webapp' as const };
  const accepted = { ...all.find((row) => row.check === 'security.redis.commands')!, accepted: true };
  return [...failing, shop, accepted, OWN_RESULT, IMPORTED_RESULT, ...STATES.map((item, index) => resultRow({ ...item, ...placeOf(SECURITY_CHECKS.find((known) => known.key === item.check)!.kinds) }, 500 + index))];
}

export const REPORT_ATTACKS: readonly ReportAttack[] = SAMPLE_CAMPAIGNS.map(({ id, type, stage, severity, status, startedAt, lastSeenAt, requests, peakPerMinute, addresses, sources, routes, answers, partial }) => ({
  ...{ id, type, stage, severity, status, startedAt, lastSeenAt, endedAt: null, requests, peakPerMinute, addresses, sources, routes, answers, partial },
  resourceId: 'res-proxy',
  resourceName: 'Edge proxy',
}));

export function reportData(change: Partial<ReportData> = {}): ReportData {
  return {
    subject: 'scan',
    name: 'security.scan.dailyName',
    project: 'Acme Shop',
    link: 'https://console.acme.test/p/acme-shop/security/scans/run-1',
    at: SAMPLE_NOW,
    timeZone: 'Europe/Istanbul',
    run: { id: 'run-1', trigger: 'schedule', status: 'PARTIAL', depth: 'standard', startedAt: SAMPLE_NOW - 95_000, finishedAt: SAMPLE_NOW, resources: 8, checks: 114, opened: 3, resolved: 1, by: null, source: null, error: null },
    contents: 'all',
    results: usualResults(),
    attacks: REPORT_ATTACKS.slice(0, 2),
    attacksSince: SAMPLE_NOW - 86_400_000,
    blocks: [{ address: '192.0.2.44/32', method: 'gcp_firewall', place: 'acme-shop', status: 'ACTIVE', standing: 'ACTIVE', reason: 'SQL injection', by: 'wizard@acme.dev', createdAt: SAMPLE_NOW - 3_600_000, expiresAt: SAMPLE_NOW + 86_400_000, error: null }],
    risks: [{ check: 'security.redis.commands', rule: 'security.redis.commands', title: 'Dangerous Redis commands are allowed', resourceName: 'Cache', severity: 'INFO', note: 'Only reachable inside the cluster.', by: 'Grace', at: SAMPLE_NOW - 5 * 86_400_000, until: SAMPLE_NOW + 85 * 86_400_000 }],
    subjects: reportSubjects(),
    ...change,
  };
}
