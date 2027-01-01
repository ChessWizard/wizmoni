import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeConfigOf, placeSetupSchema, placeTitle } from '@/core/security/block-places';
import type { PlaceSetup } from '@/core/security/block-places';
import { cloudPlaceName, freeInFront, letsIn, readWebAcl, seatsInFront } from '@/core/security/cloud-places';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { pauses as awsPauses } from '@/services/security/places/aws';
import { pauses as azurePauses } from '@/services/security/places/azure';
import { placeChoices } from '@/services/security/places/choices';
import { driverOf } from '@/services/security/places/driver';
import { problemOf } from '@/services/security/places/model';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';
import { DOOR_POLICY, EDGE_ACL, FakeAwsFirewalls, FakeAzureFirewalls, GATEWAY_POLICY, NETWORK, NSG, REGION, WEB_ACL, nsgRule } from './helpers/fake-firewalls';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const google: FakeCredential = { id: 'google', projectId: 'p1', name: 'Shop on Google', kind: 'gcp-metadata', secret: null, meta: { project: 'acme-shop' }, createdAt: new Date(0) };
vi.mock('@/services/db/client', () => ({ prisma: { get credential() { return credentialTable([google, awsCredential('aws'), azureCredential('azure')]).credential; } } }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const [FOUR, OTHER, SIX] = ['203.0.113.9', '198.51.100.0/28', '2001:db8::9'];
const NOW = 1;

function use(answer: (call: CloudCall) => CloudAnswer | undefined) {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  return cloud;
}

async function driver(setup: PlaceSetup) {
  const found = await driverOf({ id: 'place', kind: setup.kind, resourceId: null, config: placeConfigOf(setup) });
  return {
    ...found,
    put: (wanted: readonly string[], gone: readonly string[] = []) => found.apply({ wanted, gone, force: false, now: NOW }),
    problem: (wanted: readonly string[]) => found.apply({ wanted, gone: [], force: false, now: NOW }).then(() => null, (error: unknown) => problemOf(error)),
    take: (gone: readonly string[]) => found.clear(gone, NOW),
  };
}

const waf = (policy = WEB_ACL) => driver({ kind: 'aws_waf', credentialId: 'aws', account: REGION, policy });
const list = () => driver({ kind: 'aws_acl', credentialId: 'aws', account: REGION, network: NETWORK });
const group = () => driver({ kind: 'azure_nsg', credentialId: 'azure', account: AZURE.subscription, network: NSG });
const policy = (id = GATEWAY_POLICY) => driver({ kind: 'azure_waf', credentialId: 'azure', account: AZURE.subscription, policy: id });

beforeEach(() => {
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
  awsPauses.waf = 0;
  azurePauses.everyMs = 0;
  azurePauses.mostMs = 200;
});
afterEach(() => vi.unstubAllGlobals());

describe('naming and numbering places in a cloud', () => {
  it('accepts the ids of what it can block in, and nothing else', () => {
    const fits = (setup: unknown) => placeSetupSchema.safeParse(setup).success;
    expect([fits({ kind: 'aws_waf', credentialId: 'aws', account: REGION, policy: WEB_ACL }), fits({ kind: 'aws_waf', credentialId: 'aws', account: REGION, policy: EDGE_ACL })]).toEqual([true, true]);
    expect([fits({ kind: 'aws_acl', credentialId: 'aws', account: REGION, network: NETWORK }), fits({ kind: 'azure_nsg', credentialId: 'azure', account: AZURE.subscription, network: NSG })]).toEqual([true, true]);
    expect([GATEWAY_POLICY, DOOR_POLICY].map((id) => fits({ kind: 'azure_waf', credentialId: 'azure', account: AZURE.subscription, policy: id }))).toEqual([true, true]);
    expect([
      fits({ kind: 'aws_waf', credentialId: null, account: REGION, policy: WEB_ACL }),
      fits({ kind: 'aws_waf', credentialId: 'aws', account: 'nowhere', policy: WEB_ACL }),
      fits({ kind: 'aws_waf', credentialId: 'aws', account: REGION, policy: WEB_ACL.replace('webacl', 'rulegroup') }),
      fits({ kind: 'aws_acl', credentialId: 'aws', account: REGION, network: 'acl-1/../x' }),
      fits({ kind: 'azure_nsg', credentialId: 'azure', account: AZURE.subscription, network: GATEWAY_POLICY }),
      fits({ kind: 'azure_waf', credentialId: 'azure', account: 'shop', policy: GATEWAY_POLICY }),
      fits({ kind: 'azure_waf', credentialId: 'azure', account: AZURE.subscription, policy: NSG }),
    ]).toEqual(Array(7).fill(false));
  });

  it('says where a place is in a few words', () => {
    expect([cloudPlaceName('aws_waf', REGION, WEB_ACL), cloudPlaceName('aws_waf', REGION, EDGE_ACL), cloudPlaceName('aws_acl', REGION, NETWORK), cloudPlaceName('azure_nsg', AZURE.subscription, NSG), cloudPlaceName('cloud_armor', 'acme-shop', 'edge')]).toEqual([
      'eu-central-1 · shop-front',
      'CloudFront · shop-edge',
      `eu-central-1 · ${NETWORK}`,
      'shop · web',
      'acme-shop · edge',
    ]);
    expect(placeTitle({ kind: 'azure_waf', name: '', resourceName: null, account: AZURE.subscription, network: '', policy: GATEWAY_POLICY }, () => '')).toBe('shop · front');
    expect(readWebAcl(EDGE_ACL)).toMatchObject({ scope: 'CLOUDFRONT', region: 'us-east-1', name: 'shop-edge' });
  });

  it('finds numbers in front and moves the others as little as possible', () => {
    expect(seatsInFront([0, 1, 7], [], 1, 0)).toEqual({ own: [0], moved: new Map([[0, 1], [1, 2]]) });
    expect(seatsInFront([5, 9], [], 2, 1)).toEqual({ own: [1, 2], moved: new Map() });
    expect(seatsInFront([1, 3, 4], [2], 1, 1)).toEqual({ own: [3], moved: new Map([[3, 4], [4, 5]]) });
    expect(seatsInFront([1, 3], [2], 0, 1)).toEqual({ own: [], moved: new Map() });
    expect(seatsInFront(Array.from({ length: 100 }, (_, index) => index + 1), [], 1, 1, 100)).toBeNull();
    expect([freeInFront([1, 3], 6, 3, 1), freeInFront([100], 100, 1, 100), freeInFront([], 1, 0, 1)]).toEqual([[2, 4, 5], null, []]);
    expect([letsIn('*', []), letsIn('Internet', [FOUR]), letsIn('0.0.0.0/0', [FOUR]), letsIn('0.0.0.0/0', [SIX]), letsIn('10.0.0.0/8', [FOUR]), letsIn('VirtualNetwork', [FOUR]), letsIn('203.0.113.0/24', [FOUR])]).toEqual([true, true, true, false, false, false, true]);
  });
});

describe('AWS WAF', () => {
  it('puts one rule with two address sets in front of the others and leaves every other setting alone', async () => {
    const account = new FakeAwsFirewalls();
    const before = structuredClone(account.acl!);
    const cloud = use(account.answer);
    const place = await waf();
    expect(await place.put([FOUR, SIX])).toEqual({ settled: true, changed: true, notes: [] });
    expect([account.held(4), account.held(6)]).toEqual([['203.0.113.9/32'], ['2001:db8::9/128']]);
    expect(account.order()).toEqual([['wizmoni-blocked', 0], ['common', 1], ['bots', 2], ['rate', 7]]);
    expect(account.acl!.Rules.find((rule) => rule.Name === 'wizmoni-blocked')).toEqual({
      Name: 'wizmoni-blocked',
      Priority: 0,
      Action: { Block: {} },
      Statement: { OrStatement: { Statements: account.sets.map((set) => ({ IPSetReferenceStatement: { ARN: set.ARN } })) } },
      VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'wizmoni-blocked' },
    });
    for (const name of ['DefaultAction', 'TokenDomains', 'CaptchaConfig', 'VisibilityConfig']) expect(account.acl![name]).toEqual(before[name]);
    const [sent] = cloud.of('UpdateWebACL');
    expect(sent.json).toMatchObject({ Name: 'shop-front', Scope: 'REGIONAL', LockToken: 'acl-1' });
    for (const name of ['ARN', 'Capacity', 'LabelNamespace', 'ManagedByFirewallManager']) expect(sent.json).not.toHaveProperty(name);
    expect(account.acl!.Rules.filter((rule) => rule.Name !== 'wizmoni-blocked').map(({ Priority: _, ...rest }) => rest)).toEqual(before.Rules.map(({ Priority: _, ...rest }) => rest));
  });

  it('changes only the set once the rule is there, and nothing while all is in place', async () => {
    const account = new FakeAwsFirewalls();
    const cloud = use(account.answer);
    const place = await waf();
    await place.put([FOUR]);
    cloud.calls.length = 0;
    expect(await place.put([FOUR])).toEqual({ settled: true, changed: false, notes: [] });
    await place.put([FOUR, OTHER]);
    expect(await place.put([OTHER], [FOUR])).toMatchObject({ settled: true, changed: true });
    expect(account.held(4)).toEqual(['198.51.100.0/28']);
    expect(cloud.calls.filter((call) => /^(Update|Create|Delete)/.test(call.action)).map((call) => call.action)).toEqual(['UpdateIPSet', 'UpdateIPSet']);
  });

  it('shows beforehand what is added, what moves and what it costs', async () => {
    const cloud = use(new FakeAwsFirewalls().answer);
    const place = await waf();
    const look = await place.look([FOUR]);
    expect(look.where).toEqual(['eu-central-1 · shop-front']);
    expect(look.changes.map((change) => [change.path, change.added, change.fresh])).toEqual([
      ['wizmoni-blocked-ipv4-shop-front-0a1b2c3d', ['203.0.113.9/32'], true],
      ['wizmoni-blocked-ipv6-shop-front-0a1b2c3d', [], true],
      ['shop-front · wizmoni-blocked', [], true],
    ]);
    expect(look.notes).toEqual([{ key: 'security.place.note.moves', params: { count: 2 } }, { key: 'security.place.note.wafPrice' }]);
    expect(cloud.calls.some((call) => /^(Update|Create|Delete)/.test(call.action))).toBe(false);
  });

  it('works on CloudFront from the region AWS keeps it in', async () => {
    const account = new FakeAwsFirewalls(EDGE_ACL);
    const cloud = use(account.answer);
    await (await waf(EDGE_ACL)).put([FOUR]);
    expect(new Set(cloud.calls.map((call) => call.url.hostname))).toEqual(new Set(['wafv2.us-east-1.amazonaws.com']));
    expect(new Set(cloud.calls.map((call) => call.json.Scope))).toEqual(new Set(['CLOUDFRONT']));
    expect(account.held(4)).toEqual(['203.0.113.9/32']);
  });

  it('names a rule that is not its own, one that only counts, and a web ACL that is gone', async () => {
    const account = new FakeAwsFirewalls();
    use(account.answer);
    const place = await waf();
    account.acl!.Rules.push({ Name: 'wizmoni-blocked', Priority: 40, Action: { Block: {} }, Statement: { GeoMatchStatement: {} } });
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.foreignRule', params: { name: 'wizmoni-blocked' } });
    account.acl!.Rules.pop();
    await place.put([FOUR]);
    account.acl!.Rules.find((rule) => rule.Name === 'wizmoni-blocked')!.Action = { Count: {} };
    expect(await place.problem([FOUR])).toMatchObject({ key: 'security.place.problem.disabledRule' });
    account.acl = null;
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.missing', params: { name: 'shop-front' } });
  });

  it('says which rules let somebody in before the list is looked at', async () => {
    const account = new FakeAwsFirewalls();
    use(account.answer);
    const place = await waf();
    await place.put([FOUR]);
    account.acl!.Rules.push({ Name: 'office', Priority: -1, Action: { Allow: {} } });
    expect((await place.put([FOUR])).notes).toEqual([{ key: 'security.place.note.before', params: { names: 'office' } }]);
  });

  it('starts over when somebody else changed it in between, and waits when AWS does not know the new sets yet', async () => {
    const account = new FakeAwsFirewalls();
    use(account.answer);
    const place = await waf();
    account.fails.UpdateWebACL = ['WAFOptimisticLockException'];
    expect(await place.put([FOUR])).toMatchObject({ settled: true, changed: true });
    expect(account.sets).toHaveLength(2);
    const other = new FakeAwsFirewalls();
    other.fails.UpdateWebACL = ['WAFUnavailableEntityException'];
    use(other.answer);
    expect(await place.put([FOUR])).toEqual({ settled: false, changed: true, notes: [] });
    expect(await place.put([FOUR])).toMatchObject({ settled: true, changed: true });
    expect(other.order()[0]).toEqual(['wizmoni-blocked', 0]);
  });

  it('takes the rule and the sets away again, unless somebody else uses them', async () => {
    const account = new FakeAwsFirewalls();
    use(account.answer);
    const place = await waf();
    await place.put([FOUR, SIX]);
    await place.take([FOUR, SIX]);
    expect([account.order(), account.sets]).toEqual([[['common', 1], ['bots', 2], ['rate', 7]], []]);
    await place.put([FOUR]);
    account.sets[0].Addresses.push('192.0.2.1/32');
    await place.take([FOUR]);
    expect([account.held(4), account.order()[0][0]]).toEqual([['192.0.2.1/32'], 'wizmoni-blocked']);
  });

  it('leaves the empty sets behind rather than failing while AWS still holds on to them', async () => {
    const account = new FakeAwsFirewalls();
    use(account.answer);
    const place = await waf();
    await place.put([FOUR]);
    account.fails.DeleteIPSet = Array(8).fill('WAFAssociatedItemException');
    await place.take([FOUR]);
    expect([account.sets.map((set) => set.Addresses), account.order().some(([name]) => name === 'wizmoni-blocked')]).toEqual([[[], []], false]);
  });

  it('repeats a refusal in the words of AWS', async () => {
    const account = new FakeAwsFirewalls();
    account.fails.GetWebACL = ['AccessDeniedException'];
    use(account.answer);
    expect(await (await waf()).problem([FOUR])).toMatchObject({ key: 'security.place.problem.forbidden', params: { said: expect.stringContaining('AccessDeniedException') } });
  });
});

describe('a network ACL of AWS', () => {
  it('adds deny entries in front of the ones that let everybody in, and takes only its own out', async () => {
    const account = new FakeAwsFirewalls();
    account.entries.push({ number: 2, cidr: '192.0.2.7/32', action: 'deny' }, { number: 5, cidr: '192.0.2.0/24', action: 'deny', protocol: '6' });
    const cloud = use(account.answer);
    const place = await list();
    expect(await place.put([FOUR, SIX])).toEqual({ settled: true, changed: true, notes: [] });
    expect(account.denied()).toEqual(['1 203.0.113.9/32', '2 192.0.2.7/32', '3 2001:db8::9/128', '5 192.0.2.0/24']);
    const [four, six] = cloud.of('CreateNetworkAclEntry').map((call) => call.form);
    expect([four.get('Protocol'), four.get('Egress'), four.get('CidrBlock'), six.get('CidrBlock'), six.get('Ipv6CidrBlock')]).toEqual(['-1', 'false', '203.0.113.9/32', null, '2001:db8::9/128']);
    expect(await place.put([FOUR, SIX])).toMatchObject({ changed: false });
    await place.put([SIX], [FOUR]);
    await place.take([SIX]);
    expect(account.denied()).toEqual(['2 192.0.2.7/32', '5 192.0.2.0/24']);
  });

  it('says when there is no number left in front, when it is full and when nothing uses it', async () => {
    const account = new FakeAwsFirewalls();
    account.subnets = [];
    use(account.answer);
    const place = await list();
    const look = await place.look([FOUR, OTHER]);
    expect([look.changes, look.notes]).toEqual([[{ where: NETWORK, path: `${NETWORK} · 1, 2`, added: ['203.0.113.9/32', '198.51.100.0/28'], fresh: true, gone: false }], [{ key: 'security.place.note.unused', params: { name: NETWORK } }]]);
    account.most = 2;
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.aclFull', params: { name: NETWORK, count: 40 } });
    account.most = 20;
    account.entries.push({ number: 1, cidr: '0.0.0.0/0', action: 'allow' });
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.noRoom', params: { name: '1' } });
    expect(await place.problem([SIX])).toBeNull();
  });
});

describe('a network security group of Azure', () => {
  it('keeps one deny rule per IP version in front of the first rule open to everybody', async () => {
    const cloudOf = new FakeAzureFirewalls();
    cloudOf.group = [nsgRule('inside', 100, { sourceAddressPrefix: 'VirtualNetwork' }), nsgRule('https', 200), nsgRule('out', 100, { direction: 'Outbound' })];
    const cloud = use(cloudOf.answer);
    const place = await group();
    expect(await place.put([FOUR, SIX])).toEqual({ settled: true, changed: true, notes: [] });
    expect(cloudOf.group.find((rule) => rule.name === 'wizmoni-blocked-ipv4')?.properties).toEqual({ description: 'Addresses blocked by wizmoni', direction: 'Inbound', access: 'Deny', priority: 101, protocol: '*', sourceAddressPrefixes: ['203.0.113.9/32'], sourcePortRange: '*', destinationAddressPrefix: '*', destinationPortRange: '*' });
    expect(cloudOf.group.find((rule) => rule.name === 'wizmoni-blocked-ipv6')?.properties).toMatchObject({ priority: 102, sourceAddressPrefixes: ['2001:db8::9/128'] });
    await place.put([FOUR, SIX, OTHER]);
    expect([cloudOf.sources('wizmoni-blocked-ipv4'), cloud.calls.filter((call) => call.method === 'PUT').length]).toEqual([['203.0.113.9/32', '198.51.100.0/28'], 3]);
    expect(await place.put([FOUR, SIX, OTHER])).toMatchObject({ changed: false });
    await place.put([FOUR, OTHER], [SIX]);
    await place.take([FOUR, OTHER]);
    expect(cloudOf.group.map((rule) => rule.name)).toEqual(['inside', 'https', 'out']);
  });

  it('says when no number is free, when a rule is not its own, and which rules come first', async () => {
    const cloudOf = new FakeAzureFirewalls();
    cloudOf.group = [nsgRule('everybody', 100)];
    cloudOf.users = { subnets: [], networkInterfaces: [] };
    use(cloudOf.answer);
    const place = await group();
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.noRoom', params: { name: 'everybody' } });
    cloudOf.group = [nsgRule('wizmoni-blocked-ipv4', 150)];
    expect(await place.problem([FOUR])).toMatchObject({ key: 'security.place.problem.foreignRule' });
    cloudOf.group = [nsgRule('everybody', 100), nsgRule('wizmoni-blocked-ipv4', 150, { access: 'Deny', sourceAddressPrefix: undefined, sourceAddressPrefixes: ['203.0.113.9'] })];
    expect(await place.put([FOUR])).toEqual({ settled: true, changed: false, notes: [{ key: 'security.place.note.unused', params: { name: 'web' } }, { key: 'security.place.note.before', params: { names: 'everybody' } }] });
  });

  it('waits for Azure, comes back later when that takes long, and tells what went wrong', async () => {
    const cloudOf = new FakeAzureFirewalls();
    use(cloudOf.answer);
    const place = await group();
    cloudOf.slow = 3;
    expect(await place.put([FOUR])).toMatchObject({ settled: true });
    azurePauses.mostMs = -1;
    cloudOf.slow = 50;
    expect(await place.put([FOUR, SIX])).toMatchObject({ settled: false, changed: true });
    expect(await place.put([FOUR, SIX])).toMatchObject({ settled: true, changed: false });
    azurePauses.mostMs = 200;
    cloudOf.slow = 1;
    cloudOf.ends = 'Failed';
    expect(await place.problem([FOUR, SIX, OTHER])).toMatchObject({ key: 'security.place.problem.said', params: { said: expect.stringContaining('The gateway could not be updated.') } });
    cloudOf.fails.push({ status: 429, code: 'RetryableError' }, { status: 409, code: 'AnotherOperationInProgress' });
    cloudOf.group = [nsgRule('https', 200)];
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.busy' });
  });

  it('repeats a missing right in the words of Azure', async () => {
    const cloudOf = new FakeAzureFirewalls();
    cloudOf.fails.push({ status: 403, code: 'AuthorizationFailed' });
    use(cloudOf.answer);
    expect(await (await group()).problem([FOUR])).toMatchObject({ key: 'security.place.problem.forbidden', params: { said: expect.stringContaining('AuthorizationFailed') } });
  });
});

describe('a WAF policy of Azure', () => {
  it('sends the whole policy of an Application Gateway back with its own rule in front', async () => {
    const cloudOf = new FakeAzureFirewalls();
    const before = structuredClone(cloudOf.properties(GATEWAY_POLICY));
    const cloud = use(cloudOf.answer);
    const place = await policy();
    const look = await place.look([FOUR]);
    expect([look.where, look.changes.map((change) => change.path), look.notes]).toEqual([['shop · front'], ['front · wizmoniBlockedRemoteAddr1'], [{ key: 'security.place.note.moves', params: { count: 1 } }]]);
    expect(await place.put([FOUR, SIX])).toEqual({ settled: true, changed: true, notes: [] });
    const [sent] = cloud.calls.filter((call) => call.method === 'PUT');
    expect(Object.keys(sent.json).sort()).toEqual(['location', 'properties', 'tags']);
    expect(Object.keys(sent.json.properties as object).sort()).toEqual(['customRules', 'managedRules', 'policySettings']);
    expect(cloudOf.properties(GATEWAY_POLICY)).toMatchObject({ policySettings: before.policySettings, managedRules: before.managedRules });
    expect(cloudOf.rules(GATEWAY_POLICY).map((rule) => [rule.name, rule.priority, rule.action])).toEqual([['office', 2, 'Allow'], ['countries', 20, 'Block'], ['wizmoniBlockedRemoteAddr1', 1, 'Block']]);
    expect(cloudOf.rules(GATEWAY_POLICY)[2]).toMatchObject({ state: 'Enabled', ruleType: 'MatchRule', matchConditions: [{ matchVariables: [{ variableName: 'RemoteAddr' }], operator: 'IPMatch', negationConditon: false, matchValues: ['203.0.113.9/32', '2001:db8::9/128'] }] });
    expect(await place.put([FOUR, SIX])).toMatchObject({ settled: true, changed: false });
    await place.put([SIX], [FOUR]);
    await place.take([SIX]);
    expect(cloudOf.rules(GATEWAY_POLICY).map((rule) => rule.name)).toEqual(['office', 'countries']);
  });

  it('covers both addresses Front Door sees, so that a forged header helps nobody', async () => {
    const cloudOf = new FakeAzureFirewalls();
    use(cloudOf.answer);
    const place = await policy(DOOR_POLICY);
    await place.put([FOUR]);
    expect(cloudOf.rules(DOOR_POLICY)).toEqual(
      ['SocketAddr', 'RemoteAddr'].map((matchVariable, index) => ({ name: `wizmoniBlocked${matchVariable}1`, priority: index + 1, enabledState: 'Enabled', ruleType: 'MatchRule', action: 'Block', matchConditions: [{ matchVariable, operator: 'IPMatch', negateCondition: false, matchValue: ['203.0.113.9/32'] }] })),
    );
    expect(cloudOf.policies[DOOR_POLICY.toLowerCase()]).toMatchObject({ location: 'Global', sku: { name: 'Premium_AzureFrontDoor' } });
    (cloudOf.rules(DOOR_POLICY)[1].matchConditions as { matchValue: string[] }[])[0].matchValue = ['192.0.2.1/32'];
    await place.put([FOUR]);
    expect(cloudOf.rules(DOOR_POLICY).map((rule) => (rule.matchConditions as { matchValue: string[] }[])[0].matchValue)).toEqual(Array(2).fill(['203.0.113.9/32', '192.0.2.1/32']));
  });

  it('starts another rule after 500 addresses and stops where Azure does', async () => {
    const cloudOf = new FakeAzureFirewalls();
    use(cloudOf.answer);
    const place = await policy();
    const many = Array.from({ length: 501 }, (_, index) => `203.0.${100 + Math.floor(index / 250)}.${index % 250}`);
    await place.put(many);
    expect(cloudOf.rules(GATEWAY_POLICY).slice(2).map((rule) => [rule.name, rule.priority, ((rule.matchConditions as { matchValues: string[] }[])[0].matchValues).length])).toEqual([['wizmoniBlockedRemoteAddr1', 1, 500], ['wizmoniBlockedRemoteAddr2', 2, 1]]);
    expect(cloudOf.rules(GATEWAY_POLICY)[0].priority).toBe(3);
    await place.put(many.slice(1), many.slice(0, 1));
    expect(cloudOf.rules(GATEWAY_POLICY).map((rule) => [rule.name, rule.priority])).toEqual([['office', 3], ['countries', 20], ['wizmoniBlockedRemoteAddr1', 1]]);
    cloudOf.properties(GATEWAY_POLICY).customRules = Array.from({ length: 100 }, (_, index) => ({ name: `r${index}`, priority: index + 1, action: 'Block' }));
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.rulesFull', params: { name: 'front', count: 100 } });
  });

  it('does not call anybody blocked by a policy that only watches or is off', async () => {
    const cloudOf = new FakeAzureFirewalls();
    use(cloudOf.answer);
    const place = await policy();
    const settings = cloudOf.properties(GATEWAY_POLICY).policySettings as Record<string, unknown>;
    settings.mode = 'Detection';
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.detection', params: { name: 'front' } });
    Object.assign(settings, { mode: 'Prevention', state: 'Disabled' });
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.disabledPolicy', params: { name: 'front' } });
    settings.state = 'Enabled';
    await place.put([FOUR]);
    cloudOf.rules(GATEWAY_POLICY)[2].state = 'Disabled';
    expect(await place.problem([FOUR])).toEqual({ key: 'security.place.problem.disabledRule', params: { name: 'wizmoniBlockedRemoteAddr1' } });
    expect(await place.put([], [FOUR])).toMatchObject({ settled: true, changed: true });
  });
});

describe('choosing what to block in', () => {
  it('lists the web ACLs of a region and of CloudFront, and the network ACLs with what uses them', async () => {
    const [near, edge] = [new FakeAwsFirewalls(), new FakeAwsFirewalls(EDGE_ACL)];
    use((call) => (call.json.Scope === 'CLOUDFRONT' ? edge : near).answer(call));
    expect(await placeChoices('aws_waf', 'aws', REGION)).toEqual([
      { id: EDGE_ACL, name: 'shop-edge', detail: 'CloudFront', used: null },
      { id: WEB_ACL, name: 'shop-front', detail: REGION, used: null },
    ]);
    edge.fails.ListWebACLs = ['AccessDeniedException'];
    expect((await placeChoices('aws_waf', 'aws', REGION)).map((choice) => choice.name)).toEqual(['shop-front']);
    expect(await placeChoices('aws_acl', 'aws', REGION)).toEqual([{ id: NETWORK, name: 'public', detail: `${NETWORK} · vpc-1`, used: 2 }]);
  });

  it('lists the groups and policies of a subscription, those in use first', async () => {
    use(new FakeAzureFirewalls().answer);
    expect((await placeChoices('azure_nsg', 'azure', AZURE.subscription)).map(({ name, detail, used }) => [name, detail, used])).toEqual([['web', 'shop', 1], ['old', 'shop', 0]]);
    expect((await placeChoices('azure_waf', 'azure', AZURE.subscription)).map(({ name, detail, used }) => [name, detail, used])).toEqual([['edge', 'shop · Front Door', 1], ['front', 'shop · Application Gateway', 1]]);
  });

  it('lists the networks and policies of a Google Cloud project', async () => {
    use((call) => {
      if (call.url.pathname.endsWith('/token')) return { json: { access_token: 'google-token', expires_in: 3600 } };
      if (call.url.pathname.endsWith('/global/networks')) return { json: { items: [{ name: 'default' }, { name: 'back' }] } };
      return call.url.pathname.endsWith('/global/securityPolicies') ? { json: { items: [{ name: 'edge', type: 'CLOUD_ARMOR' }, { name: 'net', type: 'CLOUD_ARMOR_NETWORK' }] } } : undefined;
    });
    expect([(await placeChoices('gcp_firewall', 'google', 'acme-shop')).map((choice) => choice.id), (await placeChoices('cloud_armor', 'google', 'acme-shop')).map((choice) => choice.id)]).toEqual([['back', 'default'], ['edge']]);
  });
});
