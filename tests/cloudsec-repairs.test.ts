import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudScope } from '@/core/cloudsec/model';
import type { RepairId } from '@/core/cloudsec/repairs';
import { isRepairId, repairFacts, REPAIRS } from '@/core/cloudsec/repairs';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { AWS_MENDERS } from '@/services/cloudsec/repairs/aws';
import { AZURE_MENDERS } from '@/services/cloudsec/repairs/azure';
import { GCP_MENDERS } from '@/services/cloudsec/repairs/gcp';
import type { Kept, Mender, RepairContext } from '@/services/cloudsec/repairs/model';
import { RepairRefusal } from '@/services/cloudsec/repairs/model';
import type { Answers } from './helpers/cloud-accounts';
import { AWS_ACCOUNT_ID, AWS_REGION, awsAccount, AZURE_ASSIGNMENT, AZURE_DATABASE, AZURE_ROOT, AZURE_RULE, AZURE_SITE, AZURE_STORAGE, azureAccount, GOOGLE_PROJECT, googleAccount, nsgRule, roleAssignment } from './helpers/cloud-accounts';
import type { CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AWS_KEYS, AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const google: FakeCredential = { id: 'google', projectId: 'p1', name: 'Shop on Google', kind: 'gcp-metadata', secret: null, meta: { project: GOOGLE_PROJECT }, createdAt: new Date(0) };
const OWN = { client_email: 'wizmoni@acme-shop.iam.gserviceaccount.com', private_key_id: 'ownkeyownkey' };
vi.mock('@/services/db/client', () => ({
  prisma: {
    get credential() {
      return { ...credentialTable([google, awsCredential('aws'), azureCredential('azure')]).credential, findMany: async () => [{ secret: JSON.stringify(OWN) }] };
    },
  },
}));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value, decryptJson: (value: string | null) => (value ? (JSON.parse(value) as unknown) : null) }));

const MENDERS: Record<RepairId, Mender> = { ...GCP_MENDERS, ...AWS_MENDERS, ...AZURE_MENDERS };
const scopes: Record<string, { credentialId: string; scope: CloudScope }> = {
  gcp: { credentialId: 'google', scope: { cloud: 'gcp', account: GOOGLE_PROJECT, region: '' } },
  aws: { credentialId: 'aws', scope: { cloud: 'aws', account: AWS_ACCOUNT_ID, region: AWS_REGION } },
  azure: { credentialId: 'azure', scope: { cloud: 'azure', account: AZURE.subscription, region: '' } },
};
const contextOf = (id: RepairId): RepairContext => ({ projectId: 'p1', ...scopes[id.split('.')[0]] });

const isRead = (call: CloudCall): boolean => call.method === 'GET' || call.method === 'HEAD' || call.url.pathname.endsWith('/token') || call.url.pathname.endsWith(':getIamPolicy') || /^(?:Describe|Get|List)/.test(call.action);

/** Runs a repair and, when it can be undone, the way back; the answers are what changed the account in both directions. */
async function mend(id: RepairId, args: Record<string, string>, answer: Answers, sources: string[] = []) {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  const kept = JSON.parse(JSON.stringify(await MENDERS[id].apply(contextOf(id), args, sources))) as Kept;
  const done = cloud.calls.filter((call) => !isRead(call));
  const from = cloud.calls.length;
  await MENDERS[id].undo?.(contextOf(id), args, kept);
  return { kept, done, undone: cloud.calls.slice(from).filter((call) => !isRead(call)), calls: cloud.calls };
}

const without = (values: object, ...names: string[]): object => Object.fromEntries(Object.entries(values).filter(([name]) => !names.includes(name)));
const said = (call: CloudCall): string => `${call.method} ${decodeURIComponent(call.url.pathname)}`;
const fields = (call: CloudCall): Record<string, string> => Object.fromEntries([...call.form].filter(([name]) => name !== 'Version'));
const refusal = async (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: unknown) => (error instanceof RepairRefusal ? error.key : String(error)));

beforeEach(() => {
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});
afterEach(() => vi.unstubAllGlobals());

it('promises an undo exactly where one exists', () => {
  expect(Object.keys(MENDERS).sort()).toEqual(Object.keys(REPAIRS).sort());
  for (const id of Object.keys(MENDERS)) if (isRepairId(id)) expect(Boolean(MENDERS[id].undo), id).toBe(repairFacts(id).undo);
});

describe('Google Cloud', () => {
  const change: Answers = (call) => {
    const path = decodeURIComponent(call.url.pathname);
    if (path.endsWith('/global/firewalls/allow-db')) return { json: call.method === 'GET' ? { name: 'allow-db', sourceRanges: ['0.0.0.0/0', '10.0.0.0/8'] } : { name: 'op', status: 'DONE' } };
    if (path.endsWith('/instances/shop')) return { json: call.method === 'GET' ? { settings: { settingsVersion: '7', ipConfiguration: { sslMode: 'ALLOW_UNENCRYPTED_AND_ENCRYPTED', authorizedNetworks: [{ value: '0.0.0.0/0' }, { value: '198.51.100.0/24', name: 'office' }] } } } : {} };
    if (path.endsWith('/policies/sql.restrictPublicIp') && call.method === 'GET') return { status: 404, json: { error: { message: 'none' } } };
    if (path.endsWith('/policies/compute.requireOsLogin') && call.method === 'GET') return { json: { name: 'projects/1/policies/compute.requireOsLogin', spec: { etag: 'e9', rules: [{ enforce: false }] } } };
    if (path.endsWith('/keys/aaaabbbbcccc') && call.method === 'GET') return { json: { disabled: true } };
    return googleAccount(call) ?? { json: {} };
  };

  it('narrows a firewall rule and puts every old address back', async () => {
    const { done, undone, kept } = await mend('gcp.firewall.narrow', { rule: 'allow-db' }, change, ['198.51.100.7/32']);
    expect(done.map((call) => [said(call), call.json])).toEqual([['PATCH /compute/v1/projects/acme-shop/global/firewalls/allow-db', { sourceRanges: ['10.0.0.0/8', '198.51.100.7/32'] }]]);
    expect(kept).toEqual({ sourceRanges: ['0.0.0.0/0', '10.0.0.0/8'] });
    expect(undone[0].json).toEqual({ sourceRanges: ['0.0.0.0/0', '10.0.0.0/8'] });
    const switched = await mend('gcp.firewall.disable', { rule: 'allow-db' }, change);
    expect([switched.done[0].json, switched.undone[0].json]).toEqual([{ disabled: true }, { disabled: false }]);
    vi.stubGlobal('fetch', fakeCloud(googleAccount).fetch);
    expect(await refusal(MENDERS['gcp.firewall.disable'].apply(contextOf('gcp.firewall.disable'), { rule: 'gone' }, []))).toBe('cloudsec.error.gone');
  });

  const EDITOR = { role: 'roles/editor', member: 'serviceAccount:ci@acme-shop.iam.gserviceaccount.com', condition: '' };

  it('takes one role away with the etag Google gave, and gives it back', async () => {
    const { done, undone } = await mend('gcp.iam.remove', EDITOR, change);
    expect(said(done[0])).toBe('POST /v1/projects/acme-shop:setIamPolicy');
    expect(done[0].json).toEqual({ policy: { etag: 'e1', version: 3, bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] }, updateMask: 'bindings,etag,version' });
    expect((undone[0].json.policy as { bindings: object[] }).bindings).toContainEqual({ role: 'roles/editor', members: ['serviceAccount:ci@acme-shop.iam.gserviceaccount.com'] });
  });

  it('replaces a role by smaller ones, tells the recommender, and takes them back again', async () => {
    let bindings = [{ role: 'roles/editor', members: [EDITOR.member] }, { role: 'roles/viewer', members: [EDITOR.member, 'user:wizard@acme.example'] }];
    const live: Answers = (call) => {
      if (call.url.pathname.endsWith(':getIamPolicy')) return { json: { etag: 'e1', bindings } };
      if (call.url.pathname.endsWith(':setIamPolicy')) bindings = (call.json.policy as { bindings: typeof bindings }).bindings;
      return change(call);
    };
    const { done, kept } = await mend('gcp.iam.replace', { ...EDITOR, instead: 'roles/viewer,roles/run.admin', advice: 'projects/1/x/recommendations/r1', etag: 'e5' }, live);
    expect((done[0].json.policy as { bindings: object[] }).bindings).toEqual([{ role: 'roles/viewer', members: [EDITOR.member, 'user:wizard@acme.example'] }, { role: 'roles/run.admin', members: [EDITOR.member] }]);
    expect([said(done[1]), done[1].json]).toEqual(['POST /v1/projects/1/x/recommendations/r1:markSucceeded', { etag: 'e5', stateMetadata: {} }]);
    expect(kept).toEqual({ condition: null, added: ['roles/run.admin'] });
    expect(bindings).toEqual([{ role: 'roles/viewer', members: [EDITOR.member, 'user:wizard@acme.example'] }, { role: 'roles/editor', members: [EDITOR.member] }]);
  });

  it('never locks the panel itself out', async () => {
    const { fetch, calls } = fakeCloud(change);
    vi.stubGlobal('fetch', fetch);
    const context = contextOf('gcp.iam.remove');
    expect(await refusal(GCP_MENDERS['gcp.iam.remove'].apply(context, { ...EDITOR, member: `serviceAccount:${OWN.client_email}` }))).toBe('cloudsec.error.own');
    expect(await refusal(GCP_MENDERS['gcp.account.disable'].apply(context, { account: OWN.client_email }))).toBe('cloudsec.error.own');
    expect(await refusal(GCP_MENDERS['gcp.key.disable'].apply(context, { account: OWN.client_email, key: OWN.private_key_id }))).toBe('cloudsec.error.own');
    expect(await refusal(GCP_MENDERS['gcp.iam.remove'].apply(context, { ...EDITOR, role: 'roles/owner' }))).toBe('cloudsec.error.gone');
    expect(calls.filter((call) => !isRead(call))).toEqual([]);
  });

  it('disables keys and accounts, and deletes only a key that is already disabled', async () => {
    const account = 'ci@acme-shop.iam.gserviceaccount.com';
    const key = await mend('gcp.key.disable', { account, key: 'aaaabbbbcccc' }, change);
    expect([said(key.done[0]), said(key.undone[0])]).toEqual([`POST /v1/projects/acme-shop/serviceAccounts/${account}/keys/aaaabbbbcccc:disable`, `POST /v1/projects/acme-shop/serviceAccounts/${account}/keys/aaaabbbbcccc:enable`]);
    const whole = await mend('gcp.account.disable', { account }, change);
    expect([said(whole.done[0]), said(whole.undone[0])]).toEqual([`POST /v1/projects/acme-shop/serviceAccounts/${account}:disable`, `POST /v1/projects/acme-shop/serviceAccounts/${account}:enable`]);
    expect((await mend('gcp.key.delete', { account, key: 'aaaabbbbcccc' }, change)).done.map(said)).toEqual([`DELETE /v1/projects/acme-shop/serviceAccounts/${account}/keys/aaaabbbbcccc`]);
    vi.stubGlobal('fetch', fakeCloud((call) => (call.url.pathname.endsWith('/token') ? googleAccount(call) : { json: { disabled: false } })).fetch);
    expect(await refusal(GCP_MENDERS['gcp.key.delete'].apply(contextOf('gcp.key.delete'), { account, key: 'aaaabbbbcccc' }))).toBe('cloudsec.error.gone');
    const api = await mend('gcp.apikey.delete', { key: 'k1' }, change);
    expect([said(api.done[0]), said(api.undone[0])]).toEqual(['DELETE /v2/projects/acme-shop/locations/global/keys/k1', 'POST /v2/projects/acme-shop/locations/global/keys/k1:undelete']);
  });

  it('closes buckets, databases and clusters and remembers how they were', async () => {
    const bucket = await mend('gcp.bucket.prevent', { bucket: 'acme-files' }, change);
    expect([bucket.done[0].json, bucket.undone[0].json]).toEqual([{ iamConfiguration: { publicAccessPrevention: 'enforced' } }, { iamConfiguration: { publicAccessPrevention: 'inherited' } }]);
    const open = await mend('gcp.sql.close', { instance: 'shop' }, change);
    expect(open.done[0].json).toEqual({ settings: { settingsVersion: '7', ipConfiguration: { authorizedNetworks: [{ value: '198.51.100.0/24', name: 'office' }] } } });
    expect(open.undone[0].json).toEqual({ settings: { ipConfiguration: { authorizedNetworks: [{ value: '0.0.0.0/0' }, { value: '198.51.100.0/24', name: 'office' }] } } });
    const tls = await mend('gcp.sql.tls', { instance: 'shop' }, change);
    expect(tls.done[0].json).toMatchObject({ settings: { ipConfiguration: { sslMode: 'ENCRYPTED_ONLY' } } });
    expect(tls.undone[0].json).toEqual({ settings: { ipConfiguration: { sslMode: 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' } } });
    expect((await mend('gcp.sql.backups', { instance: 'shop' }, change)).done[0].json).toMatchObject({ settings: { backupConfiguration: { enabled: true, startTime: '03:00' } } });
    expect((await mend('gcp.sql.protect', { instance: 'shop' }, change)).undone[0].json).toEqual({ settings: { deletionProtectionEnabled: false } });
    const cluster = await mend('gcp.cluster.abac_off', { location: 'europe-west1', cluster: 'shop' }, change);
    expect([said(cluster.done[0]), cluster.done[0].json, cluster.undone[0].json]).toEqual(['POST /v1/projects/acme-shop/locations/europe-west1/clusters/shop:setLegacyAbac', { enabled: false }, { enabled: true }]);
  });

  it('closes and mutes findings and switches a guardrail on without touching what was there', async () => {
    const finding = 'projects/1/sources/2/locations/global/findings/f1';
    const closed = await mend('gcp.finding.close', { finding }, change);
    expect([said(closed.done[0]), closed.done[0].json, closed.undone[0].json]).toEqual([`POST /v2/${finding}:setState`, { state: 'INACTIVE' }, { state: 'ACTIVE' }]);
    expect((await mend('gcp.finding.mute', { finding }, change)).done[0].json).toEqual({ mute: 'MUTED' });
    const fresh = await mend('gcp.guard.on', { guard: 'sql.restrictPublicIp' }, change);
    expect([said(fresh.done[0]), fresh.done[0].json, said(fresh.undone[0])]).toEqual(['POST /v2/projects/acme-shop/policies', { name: 'projects/acme-shop/policies/sql.restrictPublicIp', spec: { rules: [{ enforce: true }] } }, 'DELETE /v2/projects/acme-shop/policies/sql.restrictPublicIp']);
    const known = await mend('gcp.guard.on', { guard: 'compute.requireOsLogin' }, change);
    expect([known.done[0].method, known.done[0].json]).toEqual(['PATCH', { name: 'projects/1/policies/compute.requireOsLogin', spec: { rules: [{ enforce: true }], etag: 'e9' } }]);
    expect([known.undone[0].method, known.undone[0].json]).toEqual(['PATCH', { name: 'projects/acme-shop/policies/compute.requireOsLogin', spec: { rules: [{ enforce: false }] } }]);
  });
});

describe('AWS', () => {
  const ok = (action: string, body = ''): { xml: string } => ({ xml: `<${action}Response>${body}</${action}Response>` });
  let added = 0;
  const change: Answers = (call) => {
    if (call.action === 'AuthorizeSecurityGroupIngress') return ok(call.action, `<securityGroupRuleSet><item><securityGroupRuleId>sgr-new-${(added += 1)}</securityGroupRuleId></item></securityGroupRuleSet>`);
    if (call.action === 'ListAccessKeys') return ok(call.action, '<ListAccessKeysResult><AccessKeyMetadata><member><AccessKeyId>AKIAEXAMPLE0001</AccessKeyId><Status>Inactive</Status></member></AccessKeyMetadata></ListAccessKeysResult>');
    if (call.action === 'StartLogging' || call.method === 'PATCH' || call.method === 'PUT' || call.method === 'DELETE') return { json: {} };
    return awsAccount(call) ?? (call.action ? ok(call.action) : { json: {} });
  };
  const group = { group: 'sg-1', rules: 'sgr-1' };

  it('adds the narrow rules before it takes the open one away, and turns back in the same order', async () => {
    added = 0;
    const { done, undone, kept } = await mend('aws.group.narrow', group, change, ['198.51.100.7/32', '2001:db8::/48']);
    expect(done.map((call) => call.action)).toEqual(['AuthorizeSecurityGroupIngress', 'RevokeSecurityGroupIngress']);
    expect(fields(done[0])).toEqual({
      Action: 'AuthorizeSecurityGroupIngress',
      GroupId: 'sg-1',
      'IpPermissions.1.IpProtocol': 'tcp',
      'IpPermissions.1.FromPort': '5432',
      'IpPermissions.1.ToPort': '5432',
      'IpPermissions.1.IpRanges.1.CidrIp': '198.51.100.7/32',
      'IpPermissions.1.IpRanges.1.Description': 'the shop',
      'IpPermissions.2.IpProtocol': 'tcp',
      'IpPermissions.2.FromPort': '5432',
      'IpPermissions.2.ToPort': '5432',
      'IpPermissions.2.Ipv6Ranges.1.CidrIpv6': '2001:db8::/48',
      'IpPermissions.2.Ipv6Ranges.1.Description': 'the shop',
    });
    expect(fields(done[1])).toEqual({ Action: 'RevokeSecurityGroupIngress', GroupId: 'sg-1', 'SecurityGroupRuleId.1': 'sgr-1' });
    expect(kept.added).toEqual(['sgr-new-1']);
    expect(undone.map((call) => call.action)).toEqual(['AuthorizeSecurityGroupIngress', 'RevokeSecurityGroupIngress']);
    expect(fields(undone[0])).toMatchObject({ 'IpPermissions.1.IpRanges.1.CidrIp': '0.0.0.0/0' });
    expect(fields(undone[1])).toMatchObject({ 'SecurityGroupRuleId.1': 'sgr-new-1' });
  });

  it('leaves the group as it was when AWS refuses the second half', async () => {
    const cloud = fakeCloud((call) => (call.action === 'RevokeSecurityGroupIngress' && call.form.get('SecurityGroupRuleId.1') === 'sgr-1' ? { status: 403, xml: '<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>no</Message></Error></Errors></Response>' } : change(call)));
    vi.stubGlobal('fetch', cloud.fetch);
    added = 0;
    await expect(AWS_MENDERS['aws.group.narrow'].apply(contextOf('aws.group.narrow'), group, ['198.51.100.7/32'])).rejects.toThrow();
    expect(cloud.of('RevokeSecurityGroupIngress').map((call) => call.form.get('SecurityGroupRuleId.1'))).toEqual(['sgr-1', 'sgr-new-1']);
  });

  it('closes a group, and says so when its rule is gone', async () => {
    const { done, undone } = await mend('aws.group.close', group, change);
    expect([done[0].action, undone[0].action]).toEqual(['RevokeSecurityGroupIngress', 'AuthorizeSecurityGroupIngress']);
    expect(await refusal(AWS_MENDERS['aws.group.close'].apply(contextOf('aws.group.close'), { ...group, rules: 'sgr-77' }))).toBe('cloudsec.error.gone');
  });

  it('handles users and keys, but never its own', async () => {
    const admin = 'arn:aws:iam::aws:policy/AdministratorAccess';
    const policy = await mend('aws.policy.detach', { user: 'deploy', policy: admin }, change);
    expect([policy.done[0].action, policy.undone[0].action]).toEqual(['DetachUserPolicy', 'AttachUserPolicy']);
    const key = await mend('aws.key.disable', { user: 'deploy', key: 'AKIAEXAMPLE0001' }, change);
    expect([key.done[0].form.get('Status'), key.undone[0].form.get('Status')]).toEqual(['Inactive', 'Active']);
    expect((await mend('aws.key.delete', { user: 'deploy', key: 'AKIAEXAMPLE0001' }, change)).done.map((call) => call.action)).toEqual(['DeleteAccessKey']);
    const { fetch, calls } = fakeCloud(change);
    vi.stubGlobal('fetch', fetch);
    const context = contextOf('aws.key.disable');
    expect(await refusal(AWS_MENDERS['aws.policy.detach'].apply(context, { user: 'wizmoni', policy: admin }))).toBe('cloudsec.error.own');
    expect(await refusal(AWS_MENDERS['aws.key.disable'].apply(context, { user: 'wizmoni', key: AWS_KEYS.accessKeyId }))).toBe('cloudsec.error.own');
    expect(await refusal(AWS_MENDERS['aws.key.delete'].apply(context, { user: 'wizmoni', key: AWS_KEYS.accessKeyId }))).toBe('cloudsec.error.own');
    expect(calls.filter((call) => !isRead(call))).toEqual([]);
  });

  it('closes a bucket with the checksum S3 asks for, and removes the block again when there was none', async () => {
    const { done, undone, kept } = await mend('aws.bucket.prevent', { bucket: 'acme-files' }, change);
    expect(done[0].method).toBe('PUT');
    expect(done[0].body).toContain('<RestrictPublicBuckets>true</RestrictPublicBuckets>');
    expect(done[0].headers.get('content-md5')).toMatch(/^[\w+/]{22}==$/);
    expect(kept).toEqual({ block: null });
    expect(undone[0].method).toBe('DELETE');
  });

  it('changes one setting of a database and remembers the old one', async () => {
    const own = await mend('aws.db.private', { instance: 'shop' }, change);
    expect(fields(own.done[0])).toEqual({ Action: 'ModifyDBInstance', DBInstanceIdentifier: 'shop', PubliclyAccessible: 'false', ApplyImmediately: 'true' });
    expect(fields(own.undone[0])).toMatchObject({ PubliclyAccessible: 'true' });
    const backups = await mend('aws.db.backups', { instance: 'shop' }, change);
    expect(fields(backups.done[0])).toMatchObject({ BackupRetentionPeriod: '7', ApplyImmediately: 'false' });
    const cluster = await mend('aws.db.protect', { cluster: 'orders' }, (call) => (call.action === 'DescribeDBClusters' ? ok(call.action, '<DescribeDBClustersResult><DBClusters><DBCluster><DBClusterIdentifier>orders</DBClusterIdentifier><DeletionProtection>false</DeletionProtection></DBCluster></DBClusters></DescribeDBClustersResult>') : change(call)));
    expect([fields(cluster.done[0]), fields(cluster.undone[0]).DeletionProtection]).toEqual([{ Action: 'ModifyDBCluster', DBClusterIdentifier: 'orders', DeletionProtection: 'true', ApplyImmediately: 'true' }, 'false']);
  });

  it('switches the rest: metadata, trail, findings and guardrails', async () => {
    const machine = await mend('aws.instance.metadata_v2', { instance: 'i-1' }, change);
    expect([machine.done[0].form.get('HttpTokens'), machine.undone[0].form.get('HttpTokens')]).toEqual(['required', 'optional']);
    expect((await mend('aws.trail.start', { trail: 'all' }, change)).done.map((call) => [call.action, call.json])).toEqual([['StartLogging', { Name: 'all' }]]);
    const found = await mend('aws.finding.archive', { detector: 'd1', finding: 'g1' }, change);
    expect([said(found.done[0]), said(found.undone[0])]).toEqual(['POST /detector/d1/findings/archive', 'POST /detector/d1/findings/unarchive']);
    const hub = await mend('aws.finding.suppress', { finding: 'arn:f1', product: 'arn:p1' }, change);
    expect([hub.done[0].json.Workflow, hub.undone[0].json.Workflow]).toEqual([{ Status: 'SUPPRESSED' }, { Status: 'NEW' }]);
    const whole = await mend('aws.guard.on', { guard: 's3.publicAccess' }, change);
    expect([whole.done[0].url.hostname, whole.done[0].method, whole.undone[0].method]).toEqual([`${AWS_ACCOUNT_ID}.s3-control.${AWS_REGION}.amazonaws.com`, 'PUT', 'DELETE']);
    const disks = await mend('aws.guard.on', { guard: 'ebs.encryption' }, change);
    expect([disks.done[0].action, disks.undone[0].action]).toEqual(['EnableEbsEncryptionByDefault', 'DisableEbsEncryptionByDefault']);
    expect(await refusal((async () => AWS_MENDERS['aws.guard.on'].apply(contextOf('aws.guard.on'), { guard: 'toString' }))())).toBe('cloudsec.error.gone');
    await expect(mend('aws.finding.suppress', { finding: 'arn:f1', product: 'arn:p1' }, (call) => (call.method === 'PATCH' ? { json: { UnprocessedFindings: [{ ErrorMessage: 'Finding not found' }] } } : change(call)))).rejects.toThrow('Finding not found');
  });
});

describe('Azure', () => {
  const change: Answers = (call) => {
    const path = decodeURIComponent(call.url.pathname);
    if (path.endsWith('/token')) return azureAccount(call);
    if (call.method !== 'GET') return { json: {} };
    if (path === AZURE_RULE) return { json: nsgRule };
    if (path === AZURE_ASSIGNMENT) return { json: roleAssignment };
    if (path === AZURE_STORAGE) return { json: { properties: { allowBlobPublicAccess: true, supportsHttpsTrafficOnly: false, minimumTlsVersion: 'TLS1_0' } } };
    if (path === `${AZURE_DATABASE}/firewallRules/all`) return { json: { properties: { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' } } };
    return undefined;
  };
  const asWas = without(nsgRule.properties, 'provisioningState');

  it('writes a rule back as a whole, narrowed or denied, and as it was', async () => {
    const narrow = await mend('azure.nsg.narrow', { rule: AZURE_RULE }, change, ['198.51.100.7/32']);
    expect([said(narrow.done[0]), narrow.done[0].json]).toEqual([`PUT ${AZURE_RULE}`, { properties: { ...without(asWas, 'sourceAddressPrefix'), sourceAddressPrefixes: ['198.51.100.7/32'] } }]);
    expect(narrow.undone[0].json).toEqual({ properties: asWas });
    expect((await mend('azure.nsg.deny', { rule: AZURE_RULE }, change)).done[0].json).toEqual({ properties: { ...asWas, access: 'Deny' } });
    vi.stubGlobal('fetch', fakeCloud(azureAccount).fetch);
    expect(await refusal(AZURE_MENDERS['azure.nsg.deny'].apply(contextOf('azure.nsg.deny'), { rule: `${AZURE_RULE}-gone` }, []))).toBe('cloudsec.error.gone');
  });

  it('removes a role and gives it back under a new name, but never its own', async () => {
    const { done, undone } = await mend('azure.role.remove', { assignment: AZURE_ASSIGNMENT }, change);
    expect(said(done[0])).toBe(`DELETE ${AZURE_ASSIGNMENT}`);
    expect(said(undone[0])).toMatch(new RegExp(`^PUT ${AZURE_ROOT}/providers/Microsoft\\.Authorization/roleAssignments/[0-9a-f-]{36}$`));
    expect(undone[0].json).toEqual({ properties: without(roleAssignment.properties, 'scope') });
    const own = fakeCloud((call) => (decodeURIComponent(call.url.pathname) === AZURE_ASSIGNMENT ? { json: { ...roleAssignment, properties: { ...roleAssignment.properties, principalId: 'own-principal' } } } : change(call)));
    vi.stubGlobal('fetch', own.fetch);
    expect(await refusal(AZURE_MENDERS['azure.role.remove'].apply(contextOf('azure.role.remove'), { assignment: AZURE_ASSIGNMENT }))).toBe('cloudsec.error.own');
    expect(own.calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('closes storage, databases, sites and alerts', async () => {
    const storage = await mend('azure.storage.private', { account: AZURE_STORAGE }, change);
    expect([storage.done[0].json, storage.undone[0].json]).toEqual([{ properties: { allowBlobPublicAccess: false } }, { properties: { allowBlobPublicAccess: true } }]);
    const tls = await mend('azure.storage.tls', { account: AZURE_STORAGE }, change);
    expect([tls.done[0].json, tls.undone[0].json]).toEqual([{ properties: { supportsHttpsTrafficOnly: true, minimumTlsVersion: 'TLS1_2' } }, { properties: { supportsHttpsTrafficOnly: false, minimumTlsVersion: 'TLS1_0' } }]);
    const rule = `${AZURE_DATABASE}/firewallRules/all`;
    const database = await mend('azure.db.close', { rule }, change);
    expect([said(database.done[0]), said(database.undone[0]), database.undone[0].json]).toEqual([`DELETE ${rule}`, `PUT ${rule}`, { properties: { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' } }]);
    const site = await mend('azure.app.https', { app: AZURE_SITE }, change);
    expect([site.done[0].json, site.undone[0].json]).toEqual([{ properties: { httpsOnly: true } }, { properties: { httpsOnly: false } }]);
    const alert = `${AZURE_ROOT}/providers/Microsoft.Security/locations/westeurope/alerts/x`;
    const seen = await mend('azure.alert.dismiss', { alert }, change);
    expect([said(seen.done[0]), said(seen.undone[0])]).toEqual([`POST ${alert}/dismiss`, `POST ${alert}/activate`]);
  });
});
