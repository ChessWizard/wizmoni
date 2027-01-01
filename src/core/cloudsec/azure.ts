import { coversEverything } from '../azure/postgres';
import type { FirewallRule, FlexibleServer } from '../azure/postgres';
import type { AzureCloud } from '../azure/places';
import { azurePortal } from '../azure/places';
import type { PortRange } from '../security/ports';
import { isWorldRange } from '../security/ports';
import type { Severity } from '../rules/types';
import type { OpenDoor } from './doors';
import { doorIssues } from './doors';
import type { CloudIssue, CloudScope } from './model';
import { fact, issueOf, moment } from './model';

export interface AzureScope extends CloudScope {
  portal: AzureCloud;
}

export const azureScope = (subscription: string, portal: AzureCloud): AzureScope => ({ cloud: 'azure', account: subscription, region: '', portal });
const lastOf = (id: string | undefined): string => (id ?? '').split('/').pop() ?? '';
const same = (a: string | undefined, b: string | undefined): boolean => Boolean(a) && a?.toLowerCase() === b?.toLowerCase();

const OWNER = 'Owner';
const POWERFUL: Record<string, string> = {
  '8e3af657-a8ff-443c-a75c-2fe8c4bcb635': OWNER,
  'b24988ac-6180-42a0-ab88-20f7382dd24c': 'Contributor',
  '18d7d88d-d35e-4fb5-a5c3-7773c20a72d9': 'User Access Administrator',
  'f58310d9-a9f6-439a-9e8d-f62e7b41a168': 'Role Based Access Control Administrator',
};
const GIVES_RIGHTS = /Administrator$/;
const ADMINS_MANY = 3;

export interface RoleAssignment {
  id?: string;
  properties?: { scope?: string; roleDefinitionId?: string; principalId?: string; principalType?: string; condition?: string; createdOn?: string };
}

function wideAssignments(account: string, assignments: readonly RoleAssignment[]) {
  const subscription = `/subscriptions/${account}`;
  return assignments.flatMap(({ id, properties = {} }) => {
    const role = POWERFUL[lastOf(properties.roleDefinitionId).toLowerCase()];
    const everywhere = same(properties.scope, subscription) || properties.scope === '/' || /^\/providers\/Microsoft\.Management\/managementGroups\//i.test(properties.scope ?? '');
    return id && role && everywhere ? [{ id, role, own: same(properties.scope, subscription), ...properties }] : [];
  });
}

export const wideRoles = (account: string, assignments: readonly RoleAssignment[]): string[] => [...new Set(wideAssignments(account, assignments).map((item) => item.role))];

/** Roles that reach the whole subscription; a role on one group or one resource is left out. */
export function assignmentIssues(scope: AzureScope, assignments: readonly RoleAssignment[]): CloudIssue[] {
  const url = azurePortal(scope.portal, `/subscriptions/${scope.account}`).replace(/overview$/, 'users');
  const wide = wideAssignments(scope.account, assignments);
  const owners = wide.filter((item) => item.role === OWNER && item.principalType === 'User');
  const out = wide.flatMap((item): CloudIssue[] => {
    const service = item.principalType === 'ServicePrincipal';
    const outside = item.principalType === 'ForeignGroup';
    if (!service && !outside) return [];
    return [
      issueOf(scope, outside ? 'identity.outside' : GIVES_RIGHTS.test(item.role) ? 'identity.impersonate' : 'identity.wide', 'WARN', {
        id: item.id,
        name: item.principalId ?? '',
        params: { role: item.role },
        facts: [fact('member', `${item.principalType} ${item.principalId ?? ''}`), fact('role', item.role), fact('resource', item.scope), moment('created', item.createdOn)],
        url,
        repairs: item.own ? [{ id: 'azure.role.remove', args: { assignment: item.id } }] : [],
      }),
    ];
  });
  if (owners.length > ADMINS_MANY) out.push(issueOf(scope, 'identity.admins', 'INFO', { id: 'owners', name: scope.account, params: { count: owners.length }, facts: [fact('members', owners.map((item) => item.principalId).join(', ')), fact('role', OWNER)], url }));
  return out;
}

export interface NsgRule {
  id?: string;
  name?: string;
  properties?: { protocol?: string; access?: string; priority?: number; direction?: string; sourceAddressPrefix?: string; sourceAddressPrefixes?: string[]; destinationPortRange?: string; destinationPortRanges?: string[] };
}

export interface NetworkGroup {
  id?: string;
  name?: string;
  properties?: { securityRules?: NsgRule[]; subnets?: { id?: string }[] };
}

export interface AzureFace {
  id?: string;
  properties?: { networkSecurityGroup?: { id?: string }; ipConfigurations?: { properties?: { publicIPAddress?: { id?: string }; subnet?: { id?: string } } }[] };
}

const EVERY_PORT: PortRange = { from: 0, to: 65_535 };
const anywhere = (source: string): boolean => source === '*' || /^(?:internet|any)$/i.test(source) || isWorldRange(source);
const sourcesOf = (rule: NsgRule): string[] => [rule.properties?.sourceAddressPrefix ?? '', ...(rule.properties?.sourceAddressPrefixes ?? [])].filter(Boolean);
const covers = (outer: PortRange, inner: PortRange): boolean => outer.from <= inner.from && outer.to >= inner.to;
const meets = (a: PortRange, b: PortRange): boolean => a.from <= b.to && b.from <= a.to;

export function nsgPorts(rule: NsgRule): PortRange[] {
  const { destinationPortRange = '', destinationPortRanges = [] } = rule.properties ?? {};
  return [destinationPortRange, ...destinationPortRanges].filter(Boolean).flatMap((text) => {
    if (text === '*') return [EVERY_PORT];
    const [from, to = from] = text.split('-').map(Number);
    return Number.isFinite(from) && Number.isFinite(to) ? [{ from, to }] : [];
  });
}

/** The rules of a group that let the internet in, without the ports a stronger rule already refuses. */
export function openRules(group: NetworkGroup): { rule: NsgRule; ports: PortRange[] }[] {
  const inbound = (group.properties?.securityRules ?? []).filter((rule) => rule.properties?.direction === 'Inbound' && /^(?:\*|tcp)$/i.test(rule.properties.protocol ?? '') && sourcesOf(rule).some(anywhere));
  const refused = inbound.filter((rule) => rule.properties?.access === 'Deny');
  return inbound
    .filter((rule) => rule.properties?.access === 'Allow')
    .map((rule) => ({ rule, ports: nsgPorts(rule).filter((range) => !refused.some((deny) => (deny.properties?.priority ?? 0) < (rule.properties?.priority ?? 0) && nsgPorts(deny).some((blocked) => covers(blocked, range)))) }))
    .filter((item) => item.ports.length);
}

/** Azure asks two groups, that of the subnet and that of the network card, and both have to let a connection in. */
function reachedBy(group: NetworkGroup, ports: readonly PortRange[], groups: readonly NetworkGroup[], faces: readonly AzureFace[]): number {
  return faces.filter((face) => {
    const settings = face.properties?.ipConfigurations ?? [];
    if (!settings.some((item) => item.properties?.publicIPAddress?.id)) return false;
    const subnets = settings.map((item) => item.properties?.subnet?.id);
    const around = groups.filter((item) => same(item.id, face.properties?.networkSecurityGroup?.id) || (item.properties?.subnets ?? []).some((subnet) => subnets.some((id) => same(id, subnet.id))));
    if (!around.some((item) => same(item.id, group.id))) return false;
    return around.filter((item) => !same(item.id, group.id)).every((other) => openRules(other).some((open) => open.ports.some((range) => ports.some((port) => meets(range, port)))));
  }).length;
}

export function nsgIssues(scope: AzureScope, groups: readonly NetworkGroup[], faces: readonly AzureFace[] | null): CloudIssue[] {
  const doors = groups.flatMap((group) =>
    openRules(group).map(({ rule, ports }): OpenDoor => {
      const args = { rule: rule.id ?? '' };
      return {
        id: args.rule,
        name: `${group.name ?? ''}/${rule.name ?? ''}`,
        network: group.name ?? '',
        sources: sourcesOf(rule).filter(anywhere),
        all: ports.some((range) => covers(range, { from: 1, to: 65_535 })),
        tcp: ports,
        targets: '',
        reached: faces ? reachedBy(group, ports, groups, faces) : null,
        url: group.id ? azurePortal(scope.portal, group.id) : null,
        repairs: [
          { id: 'azure.nsg.narrow', args },
          { id: 'azure.nsg.deny', args },
        ],
      };
    }),
  );
  return doorIssues(scope, doors);
}

export interface StorageAccount {
  id?: string;
  name?: string;
  location?: string;
  properties?: { allowBlobPublicAccess?: boolean; supportsHttpsTrafficOnly?: boolean; minimumTlsVersion?: string };
}

export interface BlobContainer {
  name?: string;
  properties?: { publicAccess?: string };
}

export const publicContainers = (containers: readonly BlobContainer[]): string[] => containers.filter((item) => item.properties?.publicAccess && item.properties.publicAccess !== 'None').map((item) => item.name ?? '');

export function storageIssues(scope: AzureScope, accounts: readonly StorageAccount[], open: ReadonlyMap<string, readonly string[]>): CloudIssue[] {
  return accounts.flatMap(({ id = '', name = '', location = '', properties = {} }): CloudIssue[] => {
    if (!id || !name) return [];
    const shown = open.get(id) ?? [];
    const draft = { id, name, place: location, url: azurePortal(scope.portal, id) };
    const args = { account: id };
    return [
      ...(properties.allowBlobPublicAccess && shown.length ? [issueOf(scope, 'data.bucket_public', 'WARN', { ...draft, params: { access: 'msg:cloudsec.access.read' }, facts: [fact('resource', shown.slice(0, 20).join(', ')), fact('region', location)], repairs: [{ id: 'azure.storage.private', args }] })] : []),
      ...(properties.supportsHttpsTrafficOnly === false ? [issueOf(scope, 'data.storage_plain', 'WARN', { ...draft, facts: [fact('version', properties.minimumTlsVersion), fact('region', location)], repairs: [{ id: 'azure.storage.tls', args }] })] : []),
    ];
  });
}

export interface KeyVault {
  id?: string;
  name?: string;
  location?: string;
  properties?: { enableSoftDelete?: boolean; enablePurgeProtection?: boolean };
}

export function vaultIssues(scope: AzureScope, vaults: readonly KeyVault[]): CloudIssue[] {
  return vaults.flatMap(({ id = '', name = '', location = '', properties = {} }) => (id && !properties.enablePurgeProtection ? [issueOf(scope, 'data.vault_unprotected', properties.enableSoftDelete === false ? 'WARN' : 'INFO', { id, name, place: location, facts: [fact('region', location)], url: azurePortal(scope.portal, id) })] : []));
}

const AZURE_ONLY = '0.0.0.0';

export function serverIssues(scope: AzureScope, servers: readonly { server: FlexibleServer; rules: readonly FirewallRule[] | null; tls: boolean | null }[]): CloudIssue[] {
  return servers.flatMap(({ server, rules, tls }): CloudIssue[] => {
    const { id = '', name = '', location = '', properties = {} } = server;
    if (!id || !name) return [];
    const open = properties.network?.publicNetworkAccess === 'Enabled';
    const world = open && rules !== null && coversEverything(rules);
    const azure = open && !world && (rules ?? []).some((rule) => rule.properties?.startIpAddress === AZURE_ONLY && rule.properties.endIpAddress === AZURE_ONLY);
    const wide = (rules ?? []).filter((rule) => coversEverything([rule]));
    const draft = { id, name, place: location, facts: [fact('version', `PostgreSQL ${properties.version ?? ''}`.trim()), fact('address', properties.fullyQualifiedDomainName), fact('sources', (world ? wide : []).map((rule) => `${rule.properties?.startIpAddress}–${rule.properties?.endIpAddress}`).join(', '))], url: azurePortal(scope.portal, id) };
    return [
      ...(world ? [issueOf(scope, 'data.database_open', 'CRIT', { ...draft, repairs: wide.length === 1 ? [{ id: 'azure.db.close', args: { rule: `${id}/firewallRules/${wide[0].name ?? ''}` } }] : [] })] : []),
      ...(azure ? [issueOf(scope, 'data.database_public', 'INFO', { ...draft, params: { behind: 'msg:cloudsec.database.azure' } })] : []),
      ...(tls === false ? [issueOf(scope, 'data.database_plain', 'WARN', draft)] : []),
    ];
  });
}

export interface AksCluster {
  id?: string;
  name?: string;
  location?: string;
  properties?: { kubernetesVersion?: string; fqdn?: string; enableRBAC?: boolean; disableLocalAccounts?: boolean; apiServerAccessProfile?: { enablePrivateCluster?: boolean; authorizedIPRanges?: string[] } };
}

export function aksIssues(scope: AzureScope, clusters: readonly AksCluster[]): CloudIssue[] {
  return clusters.flatMap(({ id = '', name = '', location = '', properties = {} }): CloudIssue[] => {
    if (!id || !name) return [];
    const access = properties.apiServerAccessProfile;
    const world = !access?.enablePrivateCluster && (!access?.authorizedIPRanges?.length || access.authorizedIPRanges.some(isWorldRange));
    const draft = { id, name, place: location, facts: [fact('version', properties.kubernetesVersion), fact('address', properties.fqdn), fact('region', location)], url: azurePortal(scope.portal, id) };
    return [...(world ? [issueOf(scope, 'compute.cluster_open', 'WARN', draft)] : []), ...(properties.enableRBAC === false ? [issueOf(scope, 'compute.cluster_legacy', 'CRIT', draft)] : [])];
  });
}

export interface WebApp {
  id?: string;
  name?: string;
  location?: string;
  kind?: string;
  properties?: { httpsOnly?: boolean; state?: string; defaultHostName?: string };
}

export function webAppIssues(scope: AzureScope, apps: readonly WebApp[]): CloudIssue[] {
  return apps.flatMap(({ id = '', name = '', location = '', properties = {} }) => (id && properties.httpsOnly === false && properties.state !== 'Stopped' ? [issueOf(scope, 'compute.app_plain', 'WARN', { id, name, place: location, facts: [fact('address', properties.defaultHostName), fact('region', location)], url: azurePortal(scope.portal, id), repairs: [{ id: 'azure.app.https', args: { app: id } }] })] : []));
}

export interface DiagnosticSetting {
  name?: string;
  properties?: { storageAccountId?: string; workspaceId?: string; eventHubAuthorizationRuleId?: string; marketplacePartnerId?: string; logs?: { enabled?: boolean }[] };
}

export function loggingIssues(scope: AzureScope, settings: readonly DiagnosticSetting[]): CloudIssue[] {
  if (settings.some((item) => item.properties?.logs?.some((log) => log.enabled))) return [];
  return [issueOf(scope, 'logging.off', 'INFO', { id: 'activity', name: 'Activity log', url: azurePortal(scope.portal, `/subscriptions/${scope.account}`).replace(/overview$/, 'eventlogs') })];
}

export interface DefenderPlan {
  name?: string;
  properties?: { pricingTier?: string };
}

export function defenderIssues(scope: AzureScope, plans: readonly DefenderPlan[]): CloudIssue[] {
  return plans.some((plan) => plan.properties?.pricingTier === 'Standard') ? [] : [issueOf(scope, 'logging.detector_off', 'INFO', { id: 'defender', name: 'Defender for Cloud', url: azurePortal(scope.portal, `/subscriptions/${scope.account}`).replace(/overview$/, 'security') })];
}

export interface DefenderAlert {
  id?: string;
  properties?: { alertDisplayName?: string; alertType?: string; description?: string; severity?: string; status?: string; compromisedEntity?: string; timeGeneratedUtc?: string; startTimeUtc?: string; remediationSteps?: string[]; alertUri?: string; productName?: string };
}

const ALERT_SEVERITY: Record<string, Severity> = { High: 'CRIT', Medium: 'WARN' };

export function alertIssues(scope: AzureScope, alerts: readonly DefenderAlert[]): CloudIssue[] {
  return alerts.flatMap(({ id = '', properties = {} }): CloudIssue[] => {
    if (!id || (properties.status && properties.status !== 'Active')) return [];
    return [
      issueOf(scope, 'provider.finding', ALERT_SEVERITY[properties.severity ?? ''] ?? 'INFO', {
        id,
        name: properties.compromisedEntity ?? '',
        params: { title: properties.alertDisplayName ?? '' },
        facts: [fact('product', properties.productName ?? 'Defender for Cloud'), fact('class', properties.alertType), fact('description', [properties.description, ...(properties.remediationSteps ?? [])].filter(Boolean).join('\n\n'))],
        url: properties.alertUri?.startsWith('https://') ? properties.alertUri : azurePortal(scope.portal, `/subscriptions/${scope.account}`).replace(/overview$/, 'security'),
        at: Date.parse(properties.timeGeneratedUtc ?? properties.startTimeUtc ?? '') || null,
        repairs: [{ id: 'azure.alert.dismiss', args: { alert: id } }],
      }),
    ];
  });
}

export interface Assessment {
  name?: string;
  properties?: { displayName?: string; status?: { code?: string; description?: string }; resourceDetails?: { Id?: string; id?: string } };
}

export interface AssessmentKind {
  name?: string;
  properties?: { displayName?: string; severity?: string; description?: string; remediationDescription?: string };
}

const plainText = (html: string | undefined): string => (html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();

/** Defender for Cloud repeats one recommendation for every resource it holds for, so they are told as one. */
export function assessmentIssues(scope: AzureScope, assessments: readonly Assessment[], kinds: readonly AssessmentKind[]): CloudIssue[] {
  const about = new Map(kinds.map((kind) => [kind.name, kind.properties ?? {}]));
  const open = new Map<string, { title: string; resources: string[] }>();
  for (const { name = '', properties = {} } of assessments) {
    if (!name || properties.status?.code !== 'Unhealthy') continue;
    const known = open.get(name) ?? { title: properties.displayName ?? about.get(name)?.displayName ?? name, resources: [] };
    known.resources.push(lastOf(properties.resourceDetails?.Id ?? properties.resourceDetails?.id));
    open.set(name, known);
  }
  return [...open].map(([id, { title, resources }]) => {
    const kind = about.get(id);
    const [first = '', ...rest] = [...new Set(resources.filter(Boolean))];
    return issueOf(scope, 'provider.finding', kind?.severity === 'High' ? 'WARN' : 'INFO', {
      id: `assessment/${id}`,
      name: rest.length ? `${first} +${rest.length}` : first,
      params: { title },
      facts: [fact('product', 'Defender for Cloud'), fact('resource', [first, ...rest].slice(0, 20).join(', ')), fact('description', [plainText(kind?.description), plainText(kind?.remediationDescription)].filter(Boolean).join('\n\n'))],
      url: azurePortal(scope.portal, `/subscriptions/${scope.account}`).replace(/overview$/, 'security'),
    });
  });
}
