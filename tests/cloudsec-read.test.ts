import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudReading } from '@/core/cloudsec/model';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { readAws } from '@/services/cloudsec/aws';
import { readAzure } from '@/services/cloudsec/azure';
import { accountExposures } from '@/services/cloudsec/exposure';
import { readGoogle } from '@/services/cloudsec/gcp';
import { failureState } from '@/services/cloudsec/parts';
import { AwsError } from '@/services/aws/send';
import type { Answers } from './helpers/cloud-accounts';
import { AWS_ACCOUNT_ID, AWS_REGION, awsAccount, azureAccount, GOOGLE_PROJECT, googleAccount } from './helpers/cloud-accounts';
import type { FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const google: FakeCredential = { id: 'google', projectId: 'p1', name: 'Shop on Google', kind: 'gcp-metadata', secret: null, meta: { project: GOOGLE_PROJECT }, createdAt: new Date(0) };
vi.mock('@/services/db/client', () => ({ prisma: { get credential() { return credentialTable([google, awsCredential('aws'), azureCredential('azure')]).credential; } } }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const use = (answer: Answers) => {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  return cloud;
};
const found = (reading: CloudReading): string[] => reading.issues.map((issue) => `${issue.rule} ${issue.name}`).sort();
const states = (reading: CloudReading) => Object.fromEntries(reading.parts.map((part) => [part.source ? `${part.part}/${part.source}` : part.part, part.state]));
const plain = { aws: { credentialId: 'aws', region: AWS_REGION }, now: Date.now() };

beforeEach(() => {
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});
afterEach(() => vi.unstubAllGlobals());

describe('reading an account', () => {
  it('goes through every part of a Google Cloud project', async () => {
    const cloud = use(googleAccount);
    const reading = await readGoogle('google', GOOGLE_PROJECT, 90, plain.now);
    expect(new Set(Object.values(states(reading)))).toEqual(new Set(['read']));
    expect(found(reading)).toEqual(
      ['identity.public allUsers', 'identity.wide ci@acme-shop.iam.gserviceaccount.com', 'keys.old aaaabbbb…', 'keys.idle_account old@acme-shop.iam.gserviceaccount.com', 'keys.api_open Maps', 'network.admin_open allow-db', 'data.bucket_public acme-files', 'data.database_open shop', 'compute.cluster_open shop', 'logging.data_off acme-shop', 'provider.finding allow-all'].sort(),
    );
    expect(reading.issues[0].severity).toBe('CRIT');
    expect(reading.guards.filter((guard) => guard.on).map((guard) => guard.id)).toEqual(['compute.requireShieldedVm']);
    expect(cloud.calls.every((call) => call.method === 'GET' || call.url.pathname.endsWith(':getIamPolicy') || call.url.pathname.endsWith('/token'))).toBe(true);
  });

  it('goes through every part of an AWS account', async () => {
    use(awsAccount);
    const reading = await readAws(plain.aws, 90, plain.now);
    expect(reading.account).toBe(AWS_ACCOUNT_ID);
    expect(states(reading)).toMatchObject({ 'provider/GuardDuty': 'read', 'provider/Security Hub': 'off', identity: 'read', storage: 'read', guards: 'read' });
    expect(found(reading)).toEqual(
      ['identity.root_mfa root', 'identity.no_mfa wizard', 'identity.wide deploy', `keys.old …${reading.issues.find((issue) => issue.rule === 'keys.old')?.name.slice(1)}`, 'network.admin_open db (sg-1)', 'data.bucket_public acme-files', 'data.database_open shop', 'data.database_protection shop', 'compute.metadata_v1 db-1 (i-1)', 'compute.cluster_open shop', 'logging.off CloudTrail', 'provider.finding i-1'].sort(),
    );
    expect(reading.issues.find((issue) => issue.rule === 'identity.no_mfa')?.severity).toBe('CRIT');
    expect(Object.fromEntries(reading.guards.map((guard) => [guard.id, guard.on]))).toEqual({ 's3.publicAccess': false, 'ebs.encryption': false, 'ebs.snapshots': true, 'ec2.metadata': false, 'ec2.images': false });
  });

  it('goes through every part of an Azure subscription', async () => {
    const cloud = use(azureAccount);
    const reading = await readAzure('azure', AZURE.subscription, plain.now);
    expect(reading.title).toBe('Acme production');
    expect(new Set(Object.values(states(reading)))).toEqual(new Set(['read']));
    expect(found(reading)).toEqual(
      ['identity.wide p-1', 'network.admin_open web/ssh', 'data.bucket_public acmefiles', 'data.storage_plain acmefiles', 'data.vault_unprotected keys', 'data.database_open shop', 'data.database_plain shop', 'compute.cluster_open shop', 'compute.app_plain shop', 'logging.off Activity log', 'logging.detector_off Defender for Cloud', 'provider.finding web-1', 'provider.finding one'].sort(),
    );
    expect(reading.issues.find((issue) => issue.rule === 'data.bucket_public')?.facts.find((fact) => fact.label === 'resource')?.value).toBe('images');
    expect(cloud.calls.filter((call) => call.method !== 'GET' && !call.url.pathname.endsWith('/token'))).toEqual([]);
  });

  it('names the parts it may not read and still tells the others', async () => {
    use((call) => (call.url.hostname === 'securitycenter.googleapis.com' ? { status: 403, json: { error: { message: 'Security Command Center API has not been used in project 1 before or it is disabled.' } } } : call.url.pathname.endsWith('/global/firewalls') ? { status: 403, json: { error: { message: "Required 'compute.firewalls.list' permission" } } } : call.url.pathname.endsWith('/locations/-/clusters') ? { status: 500, json: { error: { message: 'Something went wrong' } } } : googleAccount(call)));
    const reading = await readGoogle('google', GOOGLE_PROJECT, 90, plain.now);
    expect(states(reading)).toMatchObject({ 'provider/Security Command Center': 'off', network: 'denied', clusters: 'failed', storage: 'read' });
    expect(reading.parts.find((part) => part.part === 'network')).toMatchObject({ needs: 'compute.firewalls.list, compute.instances.list', count: null, message: "Required 'compute.firewalls.list' permission" });
    expect(found(reading)).toContain('data.bucket_public acme-files');
  });

  it('tells a missing right from a service that is not in use', () => {
    expect(failureState(new AwsError(403, 'AccessDenied', 'no'))).toBe('denied');
    expect(failureState(new AwsError(400, 'UnauthorizedOperation', 'UnauthorizedOperation: You are not authorized'))).toBe('denied');
    expect(failureState(new Error('The subscription is not registered to use namespace Microsoft.Security'))).toBe('off');
    expect(failureState(new Error('fetch failed'))).toBe('failed');
  });
});

describe('the ports the internet reaches', () => {
  const declared = new Map([['aws/eu-central-1/i-1', [{ port: 5432, resourceId: 'r1', resourceName: 'Shop DB', risk: 'high' as const }]]]);

  it('lists the machines of all three clouds with a way to the console', async () => {
    use(googleAccount);
    const inGoogle = await accountExposures({ cloud: 'gcp', credentialId: 'google', place: GOOGLE_PROJECT, label: GOOGLE_PROJECT }, new Map());
    expect(inGoogle).toMatchObject([{ cloud: 'gcp', instance: 'db-1', rule: 'allow-db', externalIps: ['198.51.100.7'], links: { rule: 'https://console.cloud.google.com/networking/firewalls/details/allow-db?project=acme-shop', machine: 'https://console.cloud.google.com/compute/instancesDetail/zones/europe-west1-b/instances/db-1?project=acme-shop' } }]);
    use(awsAccount);
    const inAws = await accountExposures({ cloud: 'aws', credentialId: 'aws', place: AWS_REGION, label: 'x' }, declared);
    expect(inAws).toMatchObject([{ cloud: 'aws', project: '123456789012 · eu-central-1', instance: 'db-1 (i-1)', resourceIds: ['r1'], links: { machine: expect.stringContaining('instanceId=i-1') } }]);
    use(azureAccount);
    const inAzure = await accountExposures({ cloud: 'azure', credentialId: 'azure', place: AZURE.subscription, label: 'x' }, new Map());
    expect(inAzure).toMatchObject([{ cloud: 'azure', instance: 'web-1', externalIps: ['198.51.100.20'], rule: 'web/ssh', links: { rule: expect.stringContaining('/networkSecurityGroups/web/overview') } }]);
  });
});
