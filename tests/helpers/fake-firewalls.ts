import { omit } from '@/core/objects/omit';
import type { CloudAnswer, CloudCall } from './fake-cloud';
import { AZURE } from './fake-cloud';

export const REGION = 'eu-central-1';
export const ACCOUNT = '123456789012';
export const WEB_ACL = `arn:aws:wafv2:${REGION}:${ACCOUNT}:regional/webacl/shop-front/0a1b2c3d-1111-4222-8333-444455556666`;
export const EDGE_ACL = `arn:aws:wafv2:us-east-1:${ACCOUNT}:global/webacl/shop-edge/9f8e7d6c-1111-4222-8333-444455556666`;
export const NETWORK = 'acl-0a1b2c3d4e5f60718';

const awsError = (code: string, status = 400): CloudAnswer => ({ status, json: { __type: code, message: `${code} said so` } });
const ec2Error = (code: string): CloudAnswer => ({ status: 400, xml: `<Response><Errors><Error><Code>${code}</Code><Message>${code} said so</Message></Error></Errors></Response>` });

interface FakeRule {
  Name: string;
  Priority: number;
  Action?: Record<string, object>;
  Statement?: unknown;
  [name: string]: unknown;
}

interface FakeSet {
  Name: string;
  Id: string;
  ARN: string;
  IPAddressVersion: string;
  Description: string;
  Addresses: string[];
  lock: number;
}

interface FakeEntry {
  number: number;
  cidr: string;
  action: 'allow' | 'deny';
  protocol?: string;
  egress?: boolean;
}

/** AWS WAF and one network ACL of an account, as far as blocking needs them. */
export class FakeAwsFirewalls {
  acl: { Rules: FakeRule[]; [name: string]: unknown } | null;
  lock = 1;
  sets: FakeSet[] = [];
  entries: FakeEntry[] = [
    { number: 100, cidr: '0.0.0.0/0', action: 'allow' },
    { number: 101, cidr: '::/0', action: 'allow' },
    { number: 32_767, cidr: '0.0.0.0/0', action: 'deny' },
    { number: 32_768, cidr: '::/0', action: 'deny' },
    { number: 100, cidr: '0.0.0.0/0', action: 'allow', egress: true },
  ];
  subnets = ['subnet-1', 'subnet-2'];
  most = 20;
  fails: Record<string, string[]> = {};

  constructor(readonly arn = WEB_ACL) {
    this.acl = {
      Name: arn.split('/')[2],
      Id: arn.split('/')[3],
      ARN: arn,
      Capacity: 712,
      LabelNamespace: `awswaf:${ACCOUNT}:webacl:shop:`,
      ManagedByFirewallManager: false,
      DefaultAction: { Allow: {} },
      TokenDomains: ['shop.example.com'],
      CaptchaConfig: { ImmunityTimeProperty: { ImmunityTime: 300 } },
      VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'shop' },
      Rules: [
        { Name: 'common', Priority: 0, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: { VendorName: 'AWS', Name: 'AWSManagedRulesCommonRuleSet' } } },
        { Name: 'bots', Priority: 1, Action: { Block: {} }, Statement: { GeoMatchStatement: { CountryCodes: ['AQ'] } } },
        { Name: 'rate', Priority: 7, Action: { Block: {} }, Statement: { RateBasedStatement: { Limit: 2000, AggregateKeyType: 'IP' } } },
      ],
    };
  }

  order(): [string, number][] {
    return [...(this.acl?.Rules ?? [])].sort((a, b) => a.Priority - b.Priority).map((rule) => [rule.Name, rule.Priority]);
  }

  held(version: 4 | 6): string[] {
    return this.sets.find((set) => set.IPAddressVersion === `IPV${version}`)?.Addresses ?? [];
  }

  denied(): string[] {
    return this.entries.filter((entry) => entry.action === 'deny' && !entry.egress && entry.number < 32_767).sort((a, b) => a.number - b.number).map((entry) => `${entry.number} ${entry.cidr}`);
  }

  answer = (call: CloudCall): CloudAnswer | undefined => {
    const failure = this.fails[call.action]?.shift();
    if (failure) return call.url.hostname.startsWith('ec2') ? ec2Error(failure) : awsError(failure);
    if (call.url.hostname.startsWith('wafv2')) return this.waf(call.action, call.json);
    return call.url.hostname.startsWith('ec2') ? this.ec2(call.action, call.form) : undefined;
  };

  private waf(action: string, input: Record<string, unknown>): CloudAnswer | undefined {
    const set = this.sets.find((item) => item.Id === input.Id);
    const shown = ({ lock: _lock, ...rest }: FakeSet) => rest;
    switch (action) {
      case 'ListWebACLs':
        return { json: { WebACLs: this.acl && (input.Scope === 'CLOUDFRONT') === this.arn.includes(':global/') ? [{ Name: this.acl.Name, Id: this.acl.Id, ARN: this.arn }] : [] } };
      case 'GetWebACL':
        return this.acl ? { json: { WebACL: structuredClone(this.acl), LockToken: `acl-${this.lock}` } } : awsError('WAFNonexistentItemException');
      case 'UpdateWebACL': {
        if (!this.acl || input.LockToken !== `acl-${this.lock}`) return awsError('WAFOptimisticLockException');
        const document = omit(input, 'Scope', 'LockToken');
        this.lock += 1;
        this.acl = { ARN: this.arn, Capacity: 714, LabelNamespace: this.acl.LabelNamespace, ...document } as unknown as FakeAwsFirewalls['acl'];
        return { json: { NextLockToken: `acl-${this.lock}` } };
      }
      case 'ListIPSets':
        return { json: { IPSets: this.sets.map(({ Name, Id, ARN }) => ({ Name, Id, ARN })) } };
      case 'CreateIPSet': {
        const id = `set-${this.sets.length + 1}`;
        const made: FakeSet = { Name: String(input.Name), Id: id, ARN: `${this.arn.split('/')[0].replace(/webacl$/, '')}/ipset/${String(input.Name)}/${id}`, IPAddressVersion: String(input.IPAddressVersion), Description: String(input.Description), Addresses: input.Addresses as string[], lock: 1 };
        this.sets.push(made);
        return { json: { Summary: { Name: made.Name, Id: made.Id, ARN: made.ARN, LockToken: `${id}-1` } } };
      }
      case 'GetIPSet':
        return set ? { json: { IPSet: shown(set), LockToken: `${set.Id}-${set.lock}` } } : awsError('WAFNonexistentItemException');
      case 'UpdateIPSet':
      case 'DeleteIPSet': {
        if (!set) return awsError('WAFNonexistentItemException');
        if (input.LockToken !== `${set.Id}-${set.lock}`) return awsError('WAFOptimisticLockException');
        if (action === 'UpdateIPSet') {
          set.lock += 1;
          set.Addresses = input.Addresses as string[];
          return { json: { NextLockToken: `${set.Id}-${set.lock}` } };
        }
        if (JSON.stringify(this.acl?.Rules ?? []).includes(set.ARN)) return awsError('WAFAssociatedItemException');
        this.sets = this.sets.filter((item) => item !== set);
        return { json: {} };
      }
      default:
        return undefined;
    }
  }

  private ec2(action: string, form: URLSearchParams): CloudAnswer | undefined {
    const number = Number(form.get('RuleNumber'));
    switch (action) {
      case 'DescribeNetworkAcls': {
        const asked = form.get('NetworkAclId.1');
        if (asked && asked !== NETWORK) return ec2Error('InvalidNetworkAclID.NotFound');
        const entries = this.entries.map((entry) => `<item><ruleNumber>${entry.number}</ruleNumber><protocol>${entry.protocol ?? '-1'}</protocol><ruleAction>${entry.action}</ruleAction><egress>${entry.egress === true}</egress><${entry.cidr.includes(':') ? 'ipv6CidrBlock' : 'cidrBlock'}>${entry.cidr}</${entry.cidr.includes(':') ? 'ipv6CidrBlock' : 'cidrBlock'}></item>`).join('');
        const used = this.subnets.map((subnet) => `<item><networkAclAssociationId>aclassoc-1</networkAclAssociationId><subnetId>${subnet}</subnetId></item>`).join('');
        return { xml: `<DescribeNetworkAclsResponse><networkAclSet><item><networkAclId>${NETWORK}</networkAclId><vpcId>vpc-1</vpcId><default>false</default><entrySet>${entries}</entrySet><associationSet>${used}</associationSet><tagSet><item><key>Name</key><value>public</value></item></tagSet></item></networkAclSet></DescribeNetworkAclsResponse>` };
      }
      case 'CreateNetworkAclEntry': {
        const inbound = this.entries.filter((entry) => !entry.egress && entry.number < 32_767);
        if (inbound.length >= this.most) return ec2Error('NetworkAclEntryLimitExceeded');
        if (inbound.some((entry) => entry.number === number)) return ec2Error('NetworkAclEntryAlreadyExists');
        this.entries.push({ number, cidr: form.get('CidrBlock') ?? form.get('Ipv6CidrBlock') ?? '', action: form.get('RuleAction') as 'deny', protocol: form.get('Protocol') ?? '', egress: form.get('Egress') === 'true' });
        return { xml: '<CreateNetworkAclEntryResponse><return>true</return></CreateNetworkAclEntryResponse>' };
      }
      case 'DeleteNetworkAclEntry':
        this.entries = this.entries.filter((entry) => entry.egress || entry.number !== number);
        return { xml: '<DeleteNetworkAclEntryResponse><return>true</return></DeleteNetworkAclEntryResponse>' };
      default:
        return undefined;
    }
  }
}

const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/Microsoft.Network`;
export const NSG = `${GROUP}/networkSecurityGroups/web`;
export const GATEWAY_POLICY = `${GROUP}/ApplicationGatewayWebApplicationFirewallPolicies/front`;
export const DOOR_POLICY = `${GROUP}/frontDoorWebApplicationFirewallPolicies/edge`;

interface FakeNsgRule {
  name: string;
  properties: Record<string, unknown>;
}

export function nsgRule(name: string, priority: number, over: Record<string, unknown> = {}): FakeNsgRule {
  return { name, properties: { priority, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourceAddressPrefix: '*', sourcePortRange: '*', destinationAddressPrefix: '*', destinationPortRange: '443', ...over } };
}

/** A network security group and two WAF policies of a subscription; changes are done at once, or after as many looks as `slow` says. */
export class FakeAzureFirewalls {
  group: FakeNsgRule[] = [nsgRule('https', 200)];
  users: { subnets: unknown[]; networkInterfaces: unknown[] } = { subnets: [{ id: 'subnet' }], networkInterfaces: [] };
  policies: Record<string, Record<string, unknown>> = {
    [GATEWAY_POLICY.toLowerCase()]: {
      id: GATEWAY_POLICY,
      name: 'front',
      type: 'Microsoft.Network/ApplicationGatewayWebApplicationFirewallPolicies',
      etag: 'W/"1"',
      location: 'westeurope',
      tags: { team: 'shop' },
      properties: {
        provisioningState: 'Succeeded',
        resourceState: 'Enabled',
        applicationGateways: [{ id: 'gateway' }],
        policySettings: { state: 'Enabled', mode: 'Prevention', maxRequestBodySizeInKb: 128 },
        managedRules: { managedRuleSets: [{ ruleSetType: 'Microsoft_DefaultRuleSet', ruleSetVersion: '2.1' }] },
        customRules: [
          { name: 'office', priority: 1, ruleType: 'MatchRule', action: 'Allow', matchConditions: [{ matchVariables: [{ variableName: 'RemoteAddr' }], operator: 'IPMatch', matchValues: ['198.51.100.0/24'] }] },
          { name: 'countries', priority: 20, ruleType: 'MatchRule', action: 'Block', matchConditions: [{ matchVariables: [{ variableName: 'RemoteAddr' }], operator: 'GeoMatch', matchValues: ['AQ'] }] },
        ],
      },
    },
    [DOOR_POLICY.toLowerCase()]: {
      id: DOOR_POLICY,
      name: 'edge',
      type: 'Microsoft.Network/frontdoorwebapplicationfirewallpolicies',
      location: 'Global',
      sku: { name: 'Premium_AzureFrontDoor' },
      properties: { policySettings: { enabledState: 'Enabled', mode: 'Prevention', requestBodyCheck: 'Enabled' }, managedRules: { managedRuleSets: [] }, customRules: { rules: [] }, securityPolicyLinks: [{ id: 'link' }] },
    },
  };
  slow = 0;
  ends = 'Succeeded';
  fails: { status: number; code: string }[] = [];
  private left = 0;

  rules(id: string): Record<string, unknown>[] {
    const { customRules } = this.policies[id.toLowerCase()].properties as { customRules: Record<string, unknown>[] | { rules: Record<string, unknown>[] } };
    return Array.isArray(customRules) ? customRules : customRules.rules;
  }

  properties(id: string): Record<string, unknown> {
    return this.policies[id.toLowerCase()].properties as Record<string, unknown>;
  }

  sources(name: string): unknown {
    return this.group.find((rule) => rule.name === name)?.properties.sourceAddressPrefixes;
  }

  answer = (call: CloudCall): CloudAnswer | undefined => {
    if (call.url.pathname.endsWith('/oauth2/v2.0/token')) return { json: { access_token: 'azure-token', expires_in: 3600 } };
    if (call.url.pathname.endsWith('/operations/1')) {
      this.left -= 1;
      return { json: this.left > 0 ? { status: 'InProgress' } : { status: this.ends, ...(this.ends === 'Failed' ? { error: { code: 'GatewayBroken', message: 'The gateway could not be updated.' } } : {}) } };
    }
    const path = decodeURIComponent(call.url.pathname).toLowerCase();
    if (call.method === 'GET') return this.read(path);
    const failure = this.fails.shift();
    if (failure) return { status: failure.status, json: { error: { code: failure.code, message: `${failure.code} said so` } } };
    if (!this.write(call.method, path, call.json)) return undefined;
    this.left = this.slow;
    const headers: Record<string, string> = this.slow ? { 'azure-asyncoperation': 'https://management.azure.com/subscriptions/x/providers/Microsoft.Network/locations/westeurope/operations/1?api-version=2024-05-01' } : {};
    return { status: this.slow ? 201 : 200, json: {}, headers };
  };

  private read(path: string): CloudAnswer | undefined {
    const group = { id: NSG, name: 'web', properties: { securityRules: structuredClone(this.group), ...this.users } };
    if (path === NSG.toLowerCase()) return { json: group };
    if (this.policies[path]) return { json: structuredClone(this.policies[path]) };
    if (path.endsWith('/providers/microsoft.network/networksecuritygroups')) return { json: { value: [group, { id: `${GROUP}/networkSecurityGroups/old`, name: 'old', properties: {} }] } };
    const listed = Object.entries(this.policies).filter(([id]) => id.slice(0, id.lastIndexOf('/')).split('/').pop() === path.split('/').pop());
    return path.split('/').length === 6 && listed.length ? { json: { value: listed.map(([, policy]) => policy) } } : undefined;
  }

  private write(method: string, path: string, body: Record<string, unknown>): boolean {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (path.startsWith(`${NSG.toLowerCase()}/securityrules/`)) {
      this.group = this.group.filter((rule) => rule.name !== name);
      if (method === 'PUT') this.group.push({ name, properties: body.properties as Record<string, unknown> });
      return true;
    }
    if (!this.policies[path] || method !== 'PUT') return false;
    this.policies[path] = body;
    return true;
  }
}
