import type { MemberKind, ResourceKind } from '../resources/kinds';
import type { Severity } from '../rules/types';
import { severityRank } from '../rules/types';

export const SCAN_AREAS = ['exposure', 'access', 'encryption', 'web', 'configuration', 'updates', 'data', 'secrets', 'attacks'] as const;
export type ScanArea = (typeof SCAN_AREAS)[number];

export const SCAN_DEPTHS = ['quick', 'standard', 'deep'] as const;
export type ScanDepth = (typeof SCAN_DEPTHS)[number];

export const OWASP_RISKS = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10'] as const;
export type OwaspRisk = (typeof OWASP_RISKS)[number];

export const OWASP_URL = 'https://owasp.org/Top10/2025/';

export interface SecurityCheck {
  key: string;
  area: ScanArea;
  kinds: readonly ResourceKind[] | 'project';
  depth: ScanDepth;
  owasp: OwaspRisk | null;
  worst: Severity;
  fixes: number;
  raisedBy: readonly string[];
}

const STORES: readonly ResourceKind[] = ['postgres', 'redis', 'clickhouse', 'nats'];
const OWN_SITES: readonly ResourceKind[] = ['webapp', 'proxy', 'api', 'zitadel'];
const SITES: readonly ResourceKind[] = [...OWN_SITES, 'endpoint'];
const SERVICES: readonly ResourceKind[] = ['worker', 'api', 'webapp', 'proxy', 'zitadel'];
const PLACED: readonly ResourceKind[] = [...STORES, ...SERVICES];

function check(key: string, area: ScanArea, kinds: readonly ResourceKind[] | 'project', depth: ScanDepth, owasp: OwaspRisk | null, worst: Severity, fixes: number, raisedBy: readonly string[] = []): SecurityCheck {
  return { key, area, kinds, depth, owasp, worst, fixes, raisedBy };
}

export const SECURITY_CHECKS: readonly SecurityCheck[] = [
  check('security.exposure', 'exposure', 'project', 'standard', 'A02', 'CRIT', 3, ['security.exposure']),
  check('security.address.public', 'exposure', STORES, 'quick', 'A02', 'CRIT', 3),
  check('security.admin.open', 'exposure', ['proxy', 'nats', 'zitadel'], 'standard', 'A02', 'CRIT', 2, ['nats.monitor.public']),
  check('security.container.ports', 'exposure', PLACED, 'standard', 'A02', 'WARN', 2),
  check('security.run.public', 'exposure', ['worker'], 'standard', 'A01', 'WARN', 2),
  check('security.host.ports', 'exposure', [...STORES, ...OWN_SITES], 'deep', 'A02', 'CRIT', 3),
  check('security.web.consoles', 'exposure', OWN_SITES, 'deep', 'A02', 'CRIT', 3),
  check('security.dns.takeover', 'exposure', 'project', 'standard', 'A01', 'CRIT', 2),
  check('security.cloud.buckets', 'exposure', 'project', 'standard', 'A01', 'CRIT', 3),
  check('security.cloud.sql', 'exposure', 'project', 'standard', 'A02', 'CRIT', 3),
  check('security.cloud.compute', 'exposure', 'project', 'standard', 'A02', 'CRIT', 3),

  check('security.postgres.trust', 'access', ['postgres'], 'standard', 'A07', 'CRIT', 2),
  check('security.postgres.anywhere', 'access', ['postgres'], 'standard', 'A01', 'WARN', 2),
  check('security.postgres.weak_hash', 'access', ['postgres'], 'standard', 'A04', 'WARN', 2),
  check('security.postgres.superusers', 'access', ['postgres'], 'standard', 'A01', 'WARN', 3),
  check('security.postgres.public_schema', 'access', ['postgres'], 'standard', 'A01', 'WARN', 1),
  check('security.postgres.server_files', 'access', ['postgres'], 'standard', 'A01', 'WARN', 2),
  check('security.postgres.definer', 'access', ['postgres'], 'standard', 'A01', 'WARN', 2),
  check('security.postgres.public_tables', 'access', ['postgres'], 'standard', 'A01', 'WARN', 2),
  check('security.redis.no_password', 'access', ['redis'], 'standard', 'A07', 'CRIT', 2, ['redis.auth.off']),
  check('security.redis.full_access', 'access', ['redis'], 'standard', 'A01', 'INFO', 2),
  check('security.redis.users', 'access', ['redis'], 'standard', 'A07', 'WARN', 2),
  check('security.clickhouse.no_password', 'access', ['clickhouse'], 'standard', 'A07', 'CRIT', 2),
  check('security.clickhouse.anywhere', 'access', ['clickhouse'], 'standard', 'A01', 'WARN', 2),
  check('security.clickhouse.weak_hash', 'access', ['clickhouse'], 'standard', 'A04', 'WARN', 2),
  check('security.clickhouse.rights', 'access', ['clickhouse'], 'standard', 'A01', 'WARN', 2),
  check('security.nats.no_auth', 'access', ['nats'], 'standard', 'A07', 'CRIT', 2),
  check('security.nats.open_links', 'access', ['nats'], 'standard', 'A07', 'WARN', 2),
  check('security.nats.accounts', 'access', ['nats'], 'standard', 'A01', 'WARN', 2),
  check('security.zitadel.login', 'access', ['zitadel'], 'quick', 'A07', 'WARN', 3, ['zitadel.policies.weak']),
  check('security.zitadel.admins', 'access', ['zitadel'], 'standard', 'A01', 'WARN', 2),
  check('security.zitadel.tokens', 'access', ['zitadel'], 'standard', 'A07', 'WARN', 2),
  check('security.run.identity', 'access', [...PLACED, 'machine'], 'standard', 'A01', 'WARN', 2),
  check('security.kubernetes.token', 'access', PLACED, 'standard', 'A01', 'INFO', 2),
  check('security.cloud.roles', 'access', 'project', 'standard', 'A01', 'CRIT', 3),
  check('security.web.forms', 'access', SITES, 'standard', 'A04', 'CRIT', 2),

  check('security.transport.plain', 'encryption', STORES, 'quick', 'A04', 'CRIT', 2, ['redis.transit.plaintext', 'nats.client.plaintext']),
  check('security.web.https', 'encryption', SITES, 'standard', 'A04', 'CRIT', 2),
  check('security.web.tls', 'encryption', SITES, 'standard', 'A04', 'WARN', 2),
  check('security.web.mixed', 'encryption', SITES, 'standard', 'A04', 'WARN', 2),
  check('security.tls.ciphers', 'encryption', SITES, 'standard', 'A04', 'WARN', 2),
  check('security.postgres.tls_version', 'encryption', ['postgres'], 'standard', 'A04', 'WARN', 2),
  check('security.proxy.tls', 'encryption', ['proxy'], 'standard', 'A04', 'WARN', 2),
  check('security.dns.caa', 'encryption', 'project', 'standard', 'A04', 'INFO', 2),
  check('security.certificate', 'encryption', [...PLACED, 'endpoint'], 'quick', 'A04', 'CRIT', 2, ['cert.invalid', 'cert.weak', 'cert.expiry', 'endpoint.cert_expiring', 'api.cert_expiring', 'proxy.cert_expiring']),

  check('security.web.headers', 'web', SITES, 'standard', 'A02', 'WARN', 2, ['webapp.headers.missing']),
  check('security.web.cookies', 'web', SITES, 'standard', 'A02', 'WARN', 2),
  check('security.web.cors', 'web', SITES, 'standard', 'A01', 'CRIT', 2),
  check('security.web.disclosure', 'web', SITES, 'standard', 'A02', 'INFO', 2),
  check('security.web.source_maps', 'web', ['webapp'], 'quick', 'A02', 'INFO', 1, ['webapp.source_maps.public']),
  check('security.web.development', 'web', ['webapp'], 'quick', 'A02', 'WARN', 1, ['webapp.development_build']),
  check('security.web.files', 'web', OWN_SITES, 'deep', 'A02', 'CRIT', 3),
  check('security.web.debug', 'web', OWN_SITES, 'deep', 'A02', 'CRIT', 2),
  check('security.web.listing', 'web', OWN_SITES, 'deep', 'A01', 'WARN', 2),
  check('security.web.errors', 'web', OWN_SITES, 'deep', 'A10', 'WARN', 2),
  check('security.web.redirects', 'web', OWN_SITES, 'deep', 'A01', 'WARN', 2),
  check('security.web.methods', 'web', OWN_SITES, 'deep', 'A02', 'INFO', 1),
  check('security.web.scripts', 'web', SITES, 'standard', 'A08', 'WARN', 2),
  check('security.web.cache', 'web', SITES, 'standard', 'A02', 'WARN', 2),
  check('security.web.internal', 'web', SITES, 'standard', 'A02', 'INFO', 2),
  check('security.web.jwt', 'web', SITES, 'standard', 'A07', 'CRIT', 3),
  check('security.web.graphql', 'web', OWN_SITES, 'deep', 'A02', 'WARN', 2),
  check('security.web.host_header', 'web', OWN_SITES, 'deep', 'A05', 'WARN', 2),
  check('security.web.reflection', 'web', OWN_SITES, 'deep', 'A05', 'CRIT', 3),
  check('security.web.sql_error', 'web', OWN_SITES, 'deep', 'A05', 'CRIT', 3),
  check('security.web.template', 'web', OWN_SITES, 'deep', 'A05', 'CRIT', 2),
  check('security.web.command', 'web', OWN_SITES, 'deep', 'A05', 'CRIT', 3),
  check('security.web.traversal', 'web', OWN_SITES, 'deep', 'A01', 'CRIT', 3),
  check('security.web.splitting', 'web', OWN_SITES, 'deep', 'A05', 'WARN', 2),

  check('security.container.privileged', 'configuration', PLACED, 'standard', 'A02', 'CRIT', 3),
  check('security.container.root', 'configuration', ['worker', 'api', 'webapp', 'zitadel'], 'standard', 'A02', 'INFO', 2),
  check('security.container.limits', 'configuration', PLACED, 'standard', 'A06', 'INFO', 1),
  check('security.container.env', 'configuration', SERVICES, 'standard', 'A02', 'INFO', 2),
  check('security.container.writable', 'configuration', SERVICES, 'standard', 'A02', 'INFO', 2),
  check('security.container.privilege_gain', 'configuration', PLACED, 'standard', 'A02', 'INFO', 1),
  check('security.container.namespaces', 'configuration', PLACED, 'standard', 'A02', 'WARN', 2),
  check('security.kubernetes.network', 'configuration', PLACED, 'standard', 'A02', 'INFO', 2),
  check('security.instance.settings', 'configuration', [...PLACED, 'machine'], 'standard', 'A02', 'WARN', 3),
  check('security.proxy.rate_limit', 'configuration', ['proxy'], 'standard', 'A06', 'INFO', 2),
  check('security.proxy.paths', 'configuration', ['proxy'], 'standard', 'A01', 'CRIT', 3),
  check('security.proxy.injection', 'configuration', ['proxy'], 'standard', 'A05', 'CRIT', 2),
  check('security.proxy.trust', 'configuration', ['proxy'], 'standard', 'A02', 'WARN', 2),
  check('security.proxy.status', 'configuration', ['proxy'], 'standard', 'A02', 'WARN', 2),
  check('security.proxy.logs', 'configuration', ['proxy'], 'standard', 'A09', 'INFO', 1),
  check('security.postgres.logging', 'configuration', ['postgres'], 'standard', 'A09', 'INFO', 1),
  check('security.postgres.extensions', 'configuration', ['postgres'], 'standard', 'A02', 'INFO', 2),
  check('security.redis.commands', 'configuration', ['redis'], 'standard', 'A02', 'WARN', 1),
  check('security.clickhouse.logging', 'configuration', ['clickhouse'], 'standard', 'A09', 'INFO', 1),
  check('security.clickhouse.limits', 'configuration', ['clickhouse'], 'standard', 'A06', 'INFO', 2),
  check('security.web.default_page', 'configuration', SITES, 'standard', 'A02', 'INFO', 2),
  check('security.mail.spoofing', 'configuration', 'project', 'standard', 'A07', 'WARN', 3),
  check('security.pipeline.rights', 'configuration', 'project', 'standard', 'A08', 'WARN', 2),
  check('security.pipeline.untrusted', 'configuration', 'project', 'standard', 'A08', 'CRIT', 3),
  check('security.cloud.logging', 'configuration', 'project', 'standard', 'A09', 'WARN', 3),
  check('security.cloud.provider', 'configuration', 'project', 'standard', 'A02', 'CRIT', 2),
  check('security.repository.branch', 'configuration', 'project', 'standard', 'A08', 'WARN', 2),
  check('security.logs.unreadable', 'configuration', OWN_SITES, 'quick', 'A09', 'INFO', 2),

  check('security.version.unsupported', 'updates', [...STORES, 'proxy', 'webapp', 'zitadel'], 'quick', 'A03', 'WARN', 2),
  check('security.version.behind', 'updates', [...STORES, 'proxy', 'webapp', 'zitadel'], 'quick', 'A03', 'INFO', 2),
  check('security.version.vulnerable', 'updates', [...STORES, 'proxy', 'webapp', 'zitadel'], 'quick', 'A03', 'CRIT', 3),
  check('security.container.image', 'updates', PLACED, 'standard', 'A03', 'INFO', 2),
  check('security.web.libraries', 'updates', SITES, 'standard', 'A03', 'WARN', 2),
  check('security.pipeline.actions', 'updates', 'project', 'standard', 'A03', 'WARN', 2),
  check('security.repository.alerts', 'updates', 'project', 'standard', 'A03', 'CRIT', 3),

  check('security.backup.missing', 'data', [...STORES, 'zitadel'], 'quick', 'A08', 'WARN', 2, ['backup.unprotected', 'backup.failing']),
  check('security.backup.plain', 'data', 'project', 'quick', 'A04', 'WARN', 2),

  check('security.expiry', 'secrets', 'project', 'quick', 'A07', 'CRIT', 3, ['security.expiry']),
  check('security.rotation', 'secrets', 'project', 'quick', 'A07', 'WARN', 3, ['security.rotation']),
  check('security.personalCredential', 'secrets', 'project', 'quick', 'A07', 'WARN', 3, ['security.personalCredential']),
  check('security.cloud.keys', 'secrets', 'project', 'standard', 'A07', 'CRIT', 3),
  check('security.web.leak', 'secrets', SITES, 'standard', 'A07', 'CRIT', 3),

  check('security.attack.exploit', 'attacks', OWN_SITES, 'standard', 'A05', 'CRIT', 3),
  check('security.attack.probe', 'attacks', OWN_SITES, 'standard', 'A02', 'WARN', 2),
  check('security.attack.login', 'attacks', [...OWN_SITES, ...STORES], 'standard', 'A07', 'CRIT', 3),
  check('security.attack.flood', 'attacks', OWN_SITES, 'standard', 'A06', 'CRIT', 3),
  check('security.attack.bots', 'attacks', OWN_SITES, 'standard', null, 'INFO', 2),
  check('security.attack.identity', 'attacks', ['zitadel'], 'standard', 'A01', 'CRIT', 3),
  check('security.attack.breach', 'attacks', [...OWN_SITES, ...STORES], 'standard', 'A09', 'CRIT', 4),
];

const BY_KEY = new Map(SECURITY_CHECKS.map((item) => [item.key, item]));

export function securityCheck(key: string): SecurityCheck | undefined {
  return BY_KEY.get(key);
}

export function isSecurityCheck(key: string): boolean {
  return BY_KEY.has(key);
}

const COVERED = new Set(SECURITY_CHECKS.flatMap((item) => item.raisedBy));

export function areaOfRule(ruleKey: string): ScanArea | null {
  return BY_KEY.get(ruleKey)?.area ?? (COVERED.has(ruleKey) ? (SECURITY_CHECKS.find((item) => item.raisedBy.includes(ruleKey))?.area ?? null) : null);
}

export function owaspOfRule(ruleKey: string): OwaspRisk | null {
  return BY_KEY.get(ruleKey)?.owasp ?? SECURITY_CHECKS.find((item) => item.raisedBy.includes(ruleKey))?.owasp ?? null;
}

export function withinDepth(check: Pick<SecurityCheck, 'depth'>, depth: ScanDepth): boolean {
  return SCAN_DEPTHS.indexOf(check.depth) <= SCAN_DEPTHS.indexOf(depth);
}

export interface CheckScope {
  depth: ScanDepth;
  areas: readonly ScanArea[];
  off: readonly string[];
}

export function chosenChecks(scope: CheckScope): SecurityCheck[] {
  return SECURITY_CHECKS.filter((item) => withinDepth(item, scope.depth) && (!scope.areas.length || scope.areas.includes(item.area)) && !scope.off.includes(item.key));
}

export function checksForKind(kind: ResourceKind | MemberKind, scope?: CheckScope): SecurityCheck[] {
  return (scope ? chosenChecks(scope) : SECURITY_CHECKS).filter((item) => item.kinds !== 'project' && (item.kinds as readonly string[]).includes(kind));
}

export function projectChecks(scope?: CheckScope): SecurityCheck[] {
  return (scope ? chosenChecks(scope) : SECURITY_CHECKS).filter((item) => item.kinds === 'project');
}

export const CHECK_STATES = ['fail', 'error', 'pass', 'skip'] as const;
export type CheckState = (typeof CHECK_STATES)[number];

export interface CheckOutcome {
  key: string;
  state: CheckState;
  severity: Severity | null;
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
  reason: string | null;
}

export function passed(key: string, evidence: Record<string, unknown> = {}): CheckOutcome {
  return { key, state: 'pass', severity: null, params: {}, evidence, reason: null };
}

export function failed(key: string, severity: Severity, params: Record<string, string | number>, evidence: Record<string, unknown> = {}): CheckOutcome {
  return { key, state: 'fail', severity, params, evidence, reason: null };
}

export function skipped(key: string, reason: string): CheckOutcome {
  return { key, state: 'skip', severity: null, params: {}, evidence: {}, reason };
}

export function unreadable(key: string, error: string): CheckOutcome {
  return { key, state: 'error', severity: null, params: {}, evidence: {}, reason: error.slice(0, 500) };
}

export function worstOf(severities: readonly (Severity | null)[]): Severity | null {
  return severities.reduce<Severity | null>((worst, item) => (item && (!worst || severityRank(item) > severityRank(worst)) ? item : worst), null);
}
