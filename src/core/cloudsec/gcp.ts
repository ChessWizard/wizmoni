import type { ExposedInstance, GceFirewall } from '../security/ports';
import { isWorldRange, lastSegment, parsePorts, targets } from '../security/ports';
import type { BucketFacts } from '../security/cloud';
import { openBucket } from '../security/cloud';
import type { Severity } from '../rules/types';
import type { OpenDoor } from './doors';
import { doorIssues } from './doors';
import type { CloudGuard, CloudIssue, CloudScope } from './model';
import { daysSince, fact, issueOf, moment } from './model';

export const gcpScope = (project: string): CloudScope => ({ cloud: 'gcp', account: project, region: '' });
const console_ = (path: string, project: string): string => `https://console.cloud.google.com/${path}?project=${encodeURIComponent(project)}`;
const part = encodeURIComponent;

export interface GcpBinding {
  role?: string;
  members?: string[];
  condition?: { title?: string; description?: string; expression?: string };
}

export interface GcpPolicy {
  version?: number;
  etag?: string;
  bindings?: GcpBinding[];
  auditConfigs?: { service?: string; auditLogConfigs?: { logType?: string; exemptedMembers?: string[] }[] }[];
}

const EVERYONE = new Set(['allUsers', 'allAuthenticatedUsers']);
const BASIC = /^roles\/(?:owner|editor)$/;
const ACTS_AS = new Set(['roles/iam.serviceAccountTokenCreator', 'roles/iam.serviceAccountUser', 'roles/iam.serviceAccountKeyAdmin', 'roles/iam.serviceAccountOpenIdTokenCreator']);
const PERSONAL = /@(?:gmail|googlemail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\.[a-z.]+$/i;
const MANAGED = /@(?:cloudservices|gcp-sa-[a-z0-9-]+\.iam|[a-z0-9-]+-robot\.iam|cloudcomposer-accounts\.iam)\.gserviceaccount\.com$/;
const ADMINS_MANY = 3;

export const memberName = (member: string): string => member.slice(member.indexOf(':') + 1) || member;
const removal = (binding: GcpBinding, member: string) => ({ id: 'gcp.iam.remove' as const, args: { role: binding.role ?? '', member, condition: binding.condition?.expression ?? '' } });

export function policyIssues(project: string, policy: GcpPolicy): CloudIssue[] {
  const scope = gcpScope(project);
  const url = console_('iam-admin/iam', project);
  const grants = (policy.bindings ?? []).flatMap((binding) => (binding.members ?? []).map((member) => ({ binding, member, role: binding.role ?? '', name: memberName(member) })));
  const issue = (rule: Parameters<typeof issueOf>[1], severity: Severity, { binding, member, role, name }: (typeof grants)[number]) =>
    issueOf(scope, rule, severity, { id: `${member}/${role}`, name, params: { role }, facts: [fact('member', member), fact('role', role), fact('state', binding.condition?.title)], url, repairs: [removal(binding, member)] });
  const owners = grants.filter((grant) => grant.role === 'roles/owner' && grant.member.startsWith('user:'));
  const out = grants.flatMap((grant): CloudIssue[] => {
    if (EVERYONE.has(grant.member)) return [issue('identity.public', 'CRIT', grant)];
    const service = grant.member.startsWith('serviceAccount:');
    if (service && MANAGED.test(grant.member)) return [];
    if (service && BASIC.test(grant.role)) return [issue('identity.wide', 'WARN', grant)];
    if (ACTS_AS.has(grant.role)) return [issue('identity.impersonate', 'WARN', grant)];
    if (grant.member.startsWith('user:') && PERSONAL.test(grant.member)) return [issue('identity.outside', BASIC.test(grant.role) || /admin/i.test(grant.role) ? 'WARN' : 'INFO', grant)];
    return [];
  });
  if (owners.length > ADMINS_MANY) out.push(issueOf(scope, 'identity.admins', 'INFO', { id: 'owners', name: project, params: { count: owners.length }, facts: [fact('members', owners.map((grant) => grant.name).join(', ')), fact('role', 'roles/owner')], url }));
  return out;
}

export function auditIssues(project: string, policy: GcpPolicy): CloudIssue[] {
  const scope = gcpScope(project);
  const url = console_('iam-admin/audit', project);
  const configs = policy.auditConfigs ?? [];
  const everything = configs.find((config) => config.service === 'allServices');
  const kinds = new Set((everything?.auditLogConfigs ?? []).map((config) => config.logType));
  const exempted = [...new Set(configs.flatMap((config) => config.auditLogConfigs?.flatMap((item) => item.exemptedMembers ?? []) ?? []))];
  return [
    ...(kinds.has('DATA_READ') && kinds.has('DATA_WRITE') ? [] : [issueOf(scope, 'logging.data_off', 'INFO', { id: 'data-access', name: project, url })]),
    ...(exempted.length ? [issueOf(scope, 'logging.exempted', 'INFO', { id: 'exempted', name: project, params: { count: exempted.length }, facts: [fact('members', exempted.map(memberName).join(', '))], url })] : []),
  ];
}

export interface IamRecommendation {
  name?: string;
  description?: string;
  etag?: string;
  priority?: string;
  recommenderSubtype?: string;
  lastRefreshTime?: string;
  stateInfo?: { state?: string };
  content?: { operationGroups?: { operations?: { action?: string; path?: string; resource?: string; value?: unknown; pathFilters?: Record<string, string> }[] }[] };
}

const ROLE_PATH = '/iamPolicy/bindings/*/role';
const MEMBER_PATH = '/iamPolicy/bindings/*/members/*';
const CONDITION_PATH = '/iamPolicy/bindings/*/condition/expression';

/** Google's advice about roles whose rights were not used, with the smaller roles it would give instead. */
export function adviceIssues(project: string, list: readonly IamRecommendation[]): CloudIssue[] {
  return list.flatMap((item): CloudIssue[] => {
    const operations = (item.content?.operationGroups ?? []).flatMap((group) => group.operations ?? []);
    const removed = operations.find((operation) => operation.action === 'remove' && operation.path === MEMBER_PATH);
    const role = removed?.pathFilters?.[ROLE_PATH] ?? '';
    const member = removed?.pathFilters?.[MEMBER_PATH] ?? '';
    if (!role || !member || (item.stateInfo?.state ?? 'ACTIVE') !== 'ACTIVE') return [];
    const instead = operations.flatMap((operation) => (operation.action === 'add' && operation.path?.startsWith('/iamPolicy/bindings/*/members/') ? (operation.pathFilters?.[ROLE_PATH] ?? []) : []));
    const own = operations.every((operation) => /^\/\/cloudresourcemanager\.googleapis\.com\/projects\/[^/]+$/.test(operation.resource ?? ''));
    return [
      issueOf(gcpScope(project), 'identity.unused', /P[12]/.test(item.priority ?? '') || BASIC.test(role) ? 'WARN' : 'INFO', {
        id: `${member}/${role}`,
        name: memberName(member),
        params: instead.length ? { role, instead: instead.join(', '), advice: 'msg:cloudsec.advice.smaller' } : { role, advice: 'msg:cloudsec.advice.remove' },
        facts: [fact('member', member), fact('role', role), fact('instead', instead.join(', ')), fact('description', item.description), fact('resource', own ? '' : removed?.resource)],
        url: console_('iam-admin/iam', project),
        at: item.lastRefreshTime ? Date.parse(item.lastRefreshTime) : null,
        repairs: own ? [{ id: 'gcp.iam.replace', args: { role, member, condition: removed?.pathFilters?.[CONDITION_PATH] ?? '', instead: instead.join(','), advice: item.name ?? '', etag: item.etag ?? '' } }] : [],
      }),
    ];
  });
}

export interface GcpServiceAccount {
  email?: string;
  displayName?: string;
  disabled?: boolean;
}

export interface GcpAccountKey {
  name?: string;
  validAfterTime?: string;
  validBeforeTime?: string;
  keyType?: string;
  disabled?: boolean;
}

const UNUSED_AFTER_DAYS = 42;

/** Downloaded keys of service accounts: `used` holds the ids that signed in during the six weeks Cloud Monitoring keeps, or null when that could not be read. */
export function accountKeyIssues(project: string, keys: readonly { email: string; key: GcpAccountKey }[], used: ReadonlySet<string> | null, limitDays: number, now: number): CloudIssue[] {
  return keys.flatMap(({ email, key }): CloudIssue[] => {
    const id = lastSegment(key.name);
    const days = daysSince(key.validAfterTime, now);
    if (!id || days === null) return [];
    const args = { account: email, key: id };
    const draft = {
      id,
      name: `${id.slice(0, 8)}…`,
      params: { owner: email, days },
      facts: [fact('owner', email), moment('created', key.validAfterTime)],
      url: console_(`iam-admin/serviceaccounts/details/${part(email)}/keys`, project),
    };
    if (key.disabled) return [issueOf(gcpScope(project), 'keys.leftover', 'INFO', { ...draft, repairs: [{ id: 'gcp.key.delete', args }] })];
    if (used && !used.has(id) && days > UNUSED_AFTER_DAYS) return [issueOf(gcpScope(project), 'keys.unused', 'WARN', { ...draft, params: { ...draft.params, idle: UNUSED_AFTER_DAYS }, repairs: [{ id: 'gcp.key.disable', args }] })];
    return days > limitDays ? [issueOf(gcpScope(project), 'keys.old', 'WARN', { ...draft, params: { ...draft.params, limit: limitDays }, repairs: [{ id: 'gcp.key.disable', args }] })] : [];
  });
}

export interface AccountInsight {
  insightSubtype?: string;
  stateInfo?: { state?: string };
  observationPeriod?: string;
  content?: { email?: string; lastAuthenticatedTime?: string };
}

export function idleAccountIssues(project: string, insights: readonly AccountInsight[], accounts: readonly GcpServiceAccount[]): CloudIssue[] {
  const known = new Map(accounts.map((account) => [account.email, account]));
  return insights.flatMap(({ insightSubtype, stateInfo, observationPeriod, content }): CloudIssue[] => {
    const email = content?.email ?? '';
    if (insightSubtype !== 'SERVICE_ACCOUNT_USAGE' || (stateInfo?.state ?? 'ACTIVE') !== 'ACTIVE' || !email || known.get(email)?.disabled) return [];
    const days = Math.round(Number.parseFloat(observationPeriod ?? '') / 86_400) || 90;
    return [issueOf(gcpScope(project), 'keys.idle_account', 'INFO', { name: email, params: { days }, facts: [fact('owner', known.get(email)?.displayName), moment('lastUsed', content?.lastAuthenticatedTime)], url: console_(`iam-admin/serviceaccounts/details/${part(email)}`, project), repairs: [{ id: 'gcp.account.disable', args: { account: email } }] })];
  });
}

export interface GcpApiKey {
  name?: string;
  uid?: string;
  displayName?: string;
  createTime?: string;
  restrictions?: { apiTargets?: unknown[]; browserKeyRestrictions?: unknown; serverKeyRestrictions?: unknown; androidKeyRestrictions?: unknown; iosKeyRestrictions?: unknown };
}

export function apiKeyIssues(project: string, keys: readonly GcpApiKey[]): CloudIssue[] {
  return keys.flatMap((key): CloudIssue[] => {
    const id = lastSegment(key.name);
    const { apiTargets, ...callers } = key.restrictions ?? {};
    if (!id || apiTargets?.length || Object.values(callers).some(Boolean)) return [];
    return [issueOf(gcpScope(project), 'keys.api_open', 'WARN', { id, name: key.displayName || id, facts: [moment('created', key.createTime)], url: console_(`apis/credentials/key/${part(id)}`, project), repairs: [{ id: 'gcp.apikey.delete', args: { key: id } }] })];
  });
}

export function firewallIssues(project: string, rules: readonly GceFirewall[], instances: readonly ExposedInstance[] | null): CloudIssue[] {
  const doors = rules.flatMap((rule): OpenDoor[] => {
    const sources = (rule.sourceRanges ?? []).filter(isWorldRange);
    if ((rule.direction ?? 'INGRESS') !== 'INGRESS' || rule.disabled || !sources.length || !rule.allowed?.length) return [];
    const tcp = rule.allowed.filter((entry) => /^(?:tcp|6)$/i.test(entry.IPProtocol)).flatMap((entry) => parsePorts(entry.ports));
    const reached = instances?.filter((instance) => (instance.networkInterfaces ?? []).some((nic) => (nic.accessConfigs?.some((item) => item.natIP) || nic.ipv6AccessConfigs?.length) && targets(rule, instance, nic.network))).length ?? null;
    const applies = rule.targetTags?.length ? rule.targetTags.join(', ') : (rule.targetServiceAccounts ?? []).join(', ');
    return [
      {
        id: rule.name,
        name: rule.name,
        network: lastSegment(rule.network),
        sources,
        all: rule.allowed.some((entry) => entry.IPProtocol.toLowerCase() === 'all'),
        tcp,
        targets: applies,
        reached,
        url: console_(`networking/firewalls/details/${part(rule.name)}`, project),
        repairs: [
          { id: 'gcp.firewall.narrow', args: { rule: rule.name } },
          { id: 'gcp.firewall.disable', args: { rule: rule.name } },
        ],
      },
    ];
  });
  return doorIssues(gcpScope(project), doors);
}

export function bucketIssues(project: string, buckets: readonly BucketFacts[]): CloudIssue[] {
  return buckets.flatMap((bucket): CloudIssue[] => {
    const open = openBucket(bucket);
    if (!open) return [];
    return [
      issueOf(gcpScope(project), 'data.bucket_public', open.writable ? 'CRIT' : 'WARN', {
        name: bucket.name,
        params: { access: `msg:cloudsec.access.${open.writable ? 'write' : 'read'}` },
        facts: [fact('role', [...new Set(open.roles)].join(', '))],
        url: `https://console.cloud.google.com/storage/browser/${part(bucket.name)};tab=permissions?project=${part(project)}`,
        repairs: [{ id: 'gcp.bucket.prevent', args: { bucket: bucket.name } }],
      }),
    ];
  });
}

export interface GcpSqlInstance {
  name?: string;
  region?: string;
  databaseVersion?: string;
  instanceType?: string;
  settings?: {
    settingsVersion?: string;
    deletionProtectionEnabled?: boolean;
    ipConfiguration?: { ipv4Enabled?: boolean; requireSsl?: boolean; sslMode?: string; authorizedNetworks?: { value?: string; name?: string; expirationTime?: string }[] };
    backupConfiguration?: { enabled?: boolean };
  };
}

export function sqlIssues(project: string, instances: readonly GcpSqlInstance[]): CloudIssue[] {
  return instances.flatMap((instance): CloudIssue[] => {
    const { name = '', region = '', databaseVersion = '', instanceType, settings = {} } = instance;
    if (!name) return [];
    const network = settings.ipConfiguration ?? {};
    const world = network.ipv4Enabled ? (network.authorizedNetworks ?? []).map((item) => item.value ?? '').filter(isWorldRange) : [];
    const encrypted = network.sslMode ? network.sslMode !== 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' : network.requireSsl === true;
    const replica = instanceType === 'READ_REPLICA_INSTANCE';
    const args = { instance: name };
    const draft = (rule: string) => ({ name, place: region, facts: [fact('version', databaseVersion), fact('region', region), fact('sources', rule === 'open' ? world.join(', ') : '')], url: console_(`sql/instances/${part(name)}/overview`, project) });
    const issue = (rule: Parameters<typeof issueOf>[1], severity: Severity, id: 'gcp.sql.close' | 'gcp.sql.tls' | 'gcp.sql.backups' | 'gcp.sql.protect') => issueOf(gcpScope(project), rule, severity, { ...draft(world.length ? 'open' : ''), repairs: [{ id, args }] });
    return [
      ...(world.length ? [issue('data.database_open', 'CRIT', 'gcp.sql.close')] : []),
      ...(network.ipv4Enabled && !encrypted ? [issue('data.database_plain', 'WARN', 'gcp.sql.tls')] : []),
      ...(!replica && settings.backupConfiguration?.enabled !== true ? [issue('data.database_backups', 'WARN', 'gcp.sql.backups')] : []),
      ...(!replica && settings.deletionProtectionEnabled !== true ? [issue('data.database_protection', 'INFO', 'gcp.sql.protect')] : []),
    ];
  });
}

export interface GkeCluster {
  name?: string;
  location?: string;
  currentMasterVersion?: string;
  endpoint?: string;
  legacyAbac?: { enabled?: boolean };
  masterAuth?: { username?: string; clientCertificate?: string };
  privateClusterConfig?: { enablePrivateEndpoint?: boolean };
  masterAuthorizedNetworksConfig?: { enabled?: boolean; cidrBlocks?: { cidrBlock?: string }[] };
  controlPlaneEndpointsConfig?: { ipEndpointsConfig?: { enabled?: boolean; enablePublicEndpoint?: boolean; publicEndpoint?: string; authorizedNetworksConfig?: { enabled?: boolean; cidrBlocks?: { cidrBlock?: string }[] } } };
}

export function clusterIssues(project: string, clusters: readonly GkeCluster[]): CloudIssue[] {
  return clusters.flatMap((cluster): CloudIssue[] => {
    const { name = '', location = '' } = cluster;
    if (!name) return [];
    const ip = cluster.controlPlaneEndpointsConfig?.ipEndpointsConfig;
    const open = ip ? ip.enabled !== false && ip.enablePublicEndpoint !== false : cluster.privateClusterConfig?.enablePrivateEndpoint !== true;
    const networks = ip?.authorizedNetworksConfig ?? cluster.masterAuthorizedNetworksConfig;
    const world = !networks?.enabled || (networks.cidrBlocks ?? []).some((block) => isWorldRange(block.cidrBlock ?? ''));
    const draft = { name, id: `${location}/${name}`, place: location, facts: [fact('version', cluster.currentMasterVersion), fact('region', location), fact('address', ip?.publicEndpoint ?? cluster.endpoint)], url: console_(`kubernetes/clusters/details/${part(location)}/${part(name)}/details`, project) };
    return [
      ...(open && world ? [issueOf(gcpScope(project), 'compute.cluster_open', 'WARN', draft)] : []),
      ...(cluster.legacyAbac?.enabled || cluster.masterAuth?.username ? [issueOf(gcpScope(project), 'compute.cluster_legacy', 'CRIT', { ...draft, repairs: cluster.legacyAbac?.enabled ? [{ id: 'gcp.cluster.abac_off', args: { location, cluster: name } }] : [] })] : []),
    ];
  });
}

export interface SccResult {
  finding?: { name?: string; canonicalName?: string; category?: string; severity?: string; findingClass?: string; description?: string; nextSteps?: string; externalUri?: string; resourceName?: string; eventTime?: string; parentDisplayName?: string };
  resource?: { displayName?: string; type?: string };
}

const words = (code: string): string => code.replace(/_/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());

/** Findings of Security Command Center, in Google's own words. */
export function sccIssues(project: string, results: readonly SccResult[]): CloudIssue[] {
  return results.flatMap(({ finding, resource }): CloudIssue[] => {
    if (!finding?.name) return [];
    const own = finding.canonicalName ?? finding.name;
    const threat = finding.findingClass === 'THREAT';
    const severity: Severity = finding.severity === 'CRITICAL' || (threat && finding.severity === 'HIGH') ? 'CRIT' : finding.severity === 'HIGH' || threat ? 'WARN' : 'INFO';
    return [
      issueOf(gcpScope(project), 'provider.finding', severity, {
        id: finding.name,
        name: resource?.displayName || lastSegment(finding.resourceName),
        params: { title: words(finding.category ?? '') },
        facts: [fact('product', finding.parentDisplayName || 'Security Command Center'), fact('class', words(finding.findingClass ?? '')), fact('resource', finding.resourceName), fact('description', [finding.description, finding.nextSteps].filter(Boolean).join('\n\n'))],
        url: finding.externalUri?.startsWith('https://') ? finding.externalUri : console_('security/command-center/findingsv2', project),
        at: finding.eventTime ? Date.parse(finding.eventTime) : null,
        repairs: [...(threat ? [{ id: 'gcp.finding.close' as const, args: { finding: own } }] : []), { id: 'gcp.finding.mute', args: { finding: own } }],
      }),
    ];
  });
}

/** Organization policies a project can switch on for itself. */
export const GCP_GUARDS = [
  'iam.disableServiceAccountKeyCreation',
  'iam.automaticIamGrantsForDefaultServiceAccounts',
  'storage.publicAccessPrevention',
  'sql.restrictPublicIp',
  'sql.restrictAuthorizedNetworks',
  'compute.requireOsLogin',
  'compute.disableSerialPortAccess',
  'compute.requireShieldedVm',
] as const;

export interface OrgPolicy {
  name?: string;
  spec?: { etag?: string; rules?: { enforce?: boolean }[]; reset?: boolean; inheritFromParent?: boolean };
}

export function gcpGuards(policies: readonly { id: string; policy: OrgPolicy | null }[]): CloudGuard[] {
  return policies.map(({ id, policy }) => {
    const on = policy === null ? null : (policy.spec?.rules ?? []).some((rule) => rule.enforce === true);
    return { id, on, repair: on === false ? { id: 'gcp.guard.on', args: { guard: id } } : null };
  });
}
