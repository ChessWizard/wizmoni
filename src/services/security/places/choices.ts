import { awsHome } from '@/core/aws/places';
import { xmlList, xmlText, xmlTrue } from '@/core/aws/xml';
import { AZURE_API, readAzureId } from '@/core/azure/places';
import type { CloudPlaceKind } from '@/core/security/cloud-places';
import { isFrontDoorPolicy, isWafPolicyId } from '@/core/security/cloud-places';
import { awsJson, awsPages } from '@/services/aws/client';
import { azurePages } from '@/services/azure/client';
import { queryList } from '@/services/cloud/inventory';
import { armorPolicies, networkNames } from '@/services/gcp/firewall';

const MOST = 300;

export interface PlaceChoice {
  id: string;
  name: string;
  detail: string;
  used: number | null;
}

type Reader = (credentialId: string | null, account: string) => Promise<PlaceChoice[]>;

const plain = (names: readonly string[]): PlaceChoice[] => names.map((name) => ({ id: name, name, detail: '', used: null }));

/** What the readings that worked found together; only when none did, the first reason is passed on. */
async function eitherOf(readings: readonly Promise<PlaceChoice[]>[]): Promise<PlaceChoice[]> {
  const done = await Promise.allSettled(readings);
  const found = done.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []));
  if (!found.length) throw (done[0] as PromiseRejectedResult).reason;
  return found.flat();
}

const webAcls: Reader = (credentialId, region) => {
  const list = async (scope: 'REGIONAL' | 'CLOUDFRONT', place: string, detail: string) => {
    const found = await awsPages((NextMarker) => awsJson<{ WebACLs?: { Name: string; ARN: string }[]; NextMarker?: string }>({ credentialId, region: place }, 'waf', 'ListWebACLs', { Scope: scope, Limit: 100, NextMarker }), (page) => page.WebACLs, (page) => page.NextMarker, MOST);
    return found.map((acl): PlaceChoice => ({ id: acl.ARN, name: acl.Name, detail, used: null }));
  };
  return eitherOf([list('REGIONAL', region, region), list('CLOUDFRONT', awsHome(region), 'CloudFront')]);
};

const networkAcls: Reader = async (credentialId, region) => {
  const found = await queryList({ credentialId, region }, 'ec2', 'DescribeNetworkAcls', 'networkAclSet', { MaxResults: 200 });
  return found.slice(0, MOST).map((acl): PlaceChoice => {
    const id = xmlText(acl, 'networkAclId');
    const title = xmlText(xmlList(acl, 'tagSet').find((tag) => xmlText(tag, 'key') === 'Name'), 'value');
    return { id, name: title || id, detail: [title ? id : '', xmlText(acl, 'vpcId'), xmlTrue(acl, 'default') ? 'default' : ''].filter(Boolean).join(' · '), used: xmlList(acl, 'associationSet').length };
  });
};

interface Listed {
  id?: string;
  name?: string;
  properties?: Record<string, unknown>;
}

const USES = ['subnets', 'networkInterfaces', 'applicationGateways', 'applicationGatewayForContainers', 'httpListeners', 'pathBasedRules', 'frontendEndpointLinks', 'routingRuleLinks', 'securityPolicyLinks'];

async function azureList(credentialId: string | null, subscription: string, type: string, version: string): Promise<PlaceChoice[]> {
  const found = await azurePages<Listed>(credentialId, `/subscriptions/${encodeURIComponent(subscription)}/providers/Microsoft.Network/${type}`, { version }, MOST);
  return found.flatMap(({ id, name, properties = {} }): PlaceChoice[] => {
    if (!id || !name) return [];
    const front = isWafPolicyId(id) ? (isFrontDoorPolicy(id) ? 'Front Door' : 'Application Gateway') : '';
    const used = USES.reduce((sum, field) => sum + (Array.isArray(properties[field]) ? (properties[field] as unknown[]).length : 0), 0);
    return [{ id, name, detail: [readAzureId(id)?.group ?? '', front].filter(Boolean).join(' · '), used }];
  });
}

const READERS: Record<CloudPlaceKind, Reader> = {
  gcp_firewall: async (credentialId, project) => plain(await networkNames(credentialId, project)),
  cloud_armor: async (credentialId, project) => plain(await armorPolicies(credentialId, project)),
  aws_waf: webAcls,
  aws_acl: networkAcls,
  azure_nsg: (credentialId, subscription) => azureList(credentialId, subscription, 'networkSecurityGroups', AZURE_API.network),
  azure_waf: (credentialId, subscription) =>
    eitherOf([azureList(credentialId, subscription, 'ApplicationGatewayWebApplicationFirewallPolicies', AZURE_API.gatewayWaf), azureList(credentialId, subscription, 'frontDoorWebApplicationFirewallPolicies', AZURE_API.frontDoorWaf)]),
};

/** What could be blocked in: the networks, lists and policies an account holds, those in use first. */
export async function placeChoices(kind: CloudPlaceKind, credentialId: string | null, account: string): Promise<PlaceChoice[]> {
  const found = await READERS[kind](credentialId, account);
  return found.sort((a, b) => (b.used ?? 0) - (a.used ?? 0) || a.name.localeCompare(b.name));
}
