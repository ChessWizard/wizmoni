import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAwsKeys } from '@/services/aws/auth';
import type * as Cloudsec from '@/services/cloudsec';
import type { prisma as Client } from '@/services/db/client';
import { forgetReads } from '@/services/platforms/cached';
import type { Answers } from './helpers/cloud-accounts';
import { AWS_ACCOUNT_ID, AWS_REGION, awsAccount, GOOGLE_PROJECT, googleAccount } from './helpers/cloud-accounts';
import { AWS_KEYS, fakeCloud } from './helpers/fake-cloud';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('the security of the project’s cloud accounts', () => {
  let prisma: typeof Client;
  let cloudsec: typeof Cloudsec;
  let projectId = '';
  let google = '';
  let aws = '';

  const use = (answer: Answers) => {
    const cloud = fakeCloud(answer);
    vi.stubGlobal('fetch', cloud.fetch);
    return cloud;
  };
  const both: Answers = (call) => (call.url.hostname.endsWith('amazonaws.com') ? awsAccount(call) : googleAccount(call));
  const refusal = async (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: unknown) => (error as { key?: string }).key ?? String(error));

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET ??= 'test-secret-test-secret-test-secret';
    ({ prisma } = await import('@/services/db/client'));
    cloudsec = await import('@/services/cloudsec');
    const { encryptSecret } = await import('@/services/auth/crypto');
    projectId = (await prisma.project.create({ data: { slug: `cloudsec-${Date.now()}`, name: 'cloudsec' } })).id;
    google = (await prisma.credential.create({ data: { projectId, kind: 'gcp-metadata', name: 'google', meta: { project: GOOGLE_PROJECT } } })).id;
    aws = (await prisma.credential.create({ data: { projectId, kind: 'aws-access-key', name: 'Shop on AWS', secret: encryptSecret(AWS_KEYS.secretAccessKey), meta: { aws: { source: 'key', accessKeyId: AWS_KEYS.accessKeyId, region: AWS_REGION } } } })).id;
  });
  beforeEach(() => {
    forgetReads('cloudsec');
    forgetAwsKeys(aws);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.delete({ where: { id: projectId } });
    await prisma.$disconnect();
  });

  it('lists the accounts, reads one once in ten minutes and hands over no inner details', async () => {
    const cloud = use(both);
    const accounts = await cloudsec.securityAccounts(projectId);
    expect(accounts).toEqual([
      { key: `aws:${aws}:${AWS_REGION}`, cloud: 'aws', place: AWS_REGION, label: `Shop on AWS · ${AWS_REGION}` },
      { key: `gcp:${google}:${GOOGLE_PROJECT}`, cloud: 'gcp', place: GOOGLE_PROJECT, label: GOOGLE_PROJECT },
    ]);
    const view = await cloudsec.accountView(projectId, accounts[1].key);
    expect(view.account).toMatchObject({ cloud: 'gcp', label: GOOGLE_PROJECT });
    expect(view.issues.find((issue) => issue.rule === 'network.admin_open')?.repairs.map((repair) => [repair.id, repair.command])).toEqual([
      ['gcp.firewall.narrow', 'gcloud compute firewall-rules update allow-db --project=acme-shop --source-ranges=YOUR_ADDRESS/32'],
      ['gcp.firewall.disable', 'gcloud compute firewall-rules update allow-db --project=acme-shop --disabled'],
    ]);
    expect(JSON.stringify(view)).not.toContain('"args"');
    const asked = cloud.calls.length;
    await cloudsec.accountView(projectId, accounts[1].key);
    expect(cloud.calls.length).toBe(asked);
    await cloudsec.accountView(projectId, accounts[1].key, true);
    expect(cloud.calls.length).toBeGreaterThan(asked);
    expect(await refusal(cloudsec.accountView(projectId, `gcp:${google}:another-project`))).toBe('cloudsec.error.account');
  });

  it('repairs what it read itself, keeps a record and undoes it', async () => {
    const rule = { sourceRanges: ['0.0.0.0/0'], disabled: false };
    const cloud = use((call) => {
      if (!call.url.pathname.endsWith('/global/firewalls/allow-db')) return both(call);
      if (call.method === 'PATCH') Object.assign(rule, call.json);
      return { json: call.method === 'PATCH' ? { name: 'op', status: 'DONE' } : { name: 'allow-db', ...rule } };
    });
    const account = `gcp:${google}:${GOOGLE_PROJECT}`;
    const issue = (await cloudsec.accountView(projectId, account)).issues.find((item) => item.rule === 'network.admin_open')?.key ?? '';
    const order = { account, issue, repair: 'gcp.firewall.narrow', sources: [' 198.51.100.7 ', '2001:db8::/48'], by: 'Wizard' };
    expect(await refusal(cloudsec.repairIssue(projectId, { ...order, sources: [] }))).toBe('cloudsec.error.sources.none');
    expect(await refusal(cloudsec.repairIssue(projectId, { ...order, sources: ['0.0.0.0/1'] }))).toBe('cloudsec.error.sources.wide');
    expect(await refusal(cloudsec.repairIssue(projectId, { ...order, sources: ['office'] }))).toBe('cloudsec.error.sources.invalid');
    expect(await refusal(cloudsec.repairIssue(projectId, { ...order, repair: 'gcp.bucket.prevent' }))).toBe('cloudsec.error.settled');
    expect(await refusal(cloudsec.repairIssue(projectId, { ...order, repair: 'toString' }))).toBe('cloudsec.error.settled');
    expect(await prisma.cloudRepair.count({ where: { projectId } })).toBe(0);
    expect(cloud.calls.some((call) => call.method === 'PATCH')).toBe(false);

    const row = await cloudsec.repairIssue(projectId, order);
    expect(rule.sourceRanges).toEqual(['198.51.100.7/32', '2001:db8::/48']);
    expect(row).toMatchObject({ cloud: 'gcp', account: GOOGLE_PROJECT, repair: 'gcp.firewall.narrow', name: 'allow-db', by: 'Wizard', undoable: true, undoneAt: null });
    expect((await cloudsec.accountView(projectId, account)).issues.find((item) => item.key === issue)?.repairedAt).toBeTypeOf('number');
    expect(await cloudsec.repairLog(projectId)).toHaveLength(1);

    const undone = await cloudsec.undoRepair(projectId, row.id, 'Grace');
    expect(rule.sourceRanges).toEqual(['0.0.0.0/0']);
    expect(undone).toMatchObject({ undoable: false, undoneBy: 'Grace' });
    expect(await refusal(cloudsec.undoRepair(projectId, row.id, 'Grace'))).toBe('cloudsec.error.undo');
    expect(await refusal(cloudsec.undoRepair('another-project', row.id, 'Grace'))).toBe('cloudsec.error.undo');
  });

  it('keeps no record of what the cloud refused, and tells which right is missing', async () => {
    use((call) => (call.url.pathname.endsWith('/buckets/acme-files') || (call.method === 'PATCH' && call.url.pathname.endsWith('/b/acme-files')) ? { status: 403, json: { error: { message: 'wizmoni does not have storage.buckets.update access' } } } : call.url.pathname.endsWith('/b/acme-files') ? { json: {} } : both(call)));
    const account = `gcp:${google}:${GOOGLE_PROJECT}`;
    const issue = (await cloudsec.accountView(projectId, account)).issues.find((item) => item.rule === 'data.bucket_public')?.key ?? '';
    const before = await prisma.cloudRepair.count({ where: { projectId } });
    const { cloudFailure } = await import('@/features/security/cloud-failure');
    const failure = await cloudsec.repairIssue(projectId, { account, issue, repair: 'gcp.bucket.prevent', sources: [], by: 'Wizard' }).then(() => null, (error: unknown) => cloudFailure(error, 'gcp.bucket.prevent'));
    expect(failure).toEqual({ error: 'cloudsec.error.denied', params: { needs: 'storage.buckets.update', message: 'wizmoni does not have storage.buckets.update access' } });
    expect(await prisma.cloudRepair.count({ where: { projectId } })).toBe(before);
  });

  it('switches a guardrail on under its own key', async () => {
    const cloud = use((call) => (call.method === 'POST' && call.action === 'EnableEbsEncryptionByDefault' ? { xml: '<EnableEbsEncryptionByDefaultResponse></EnableEbsEncryptionByDefaultResponse>' } : both(call)));
    const row = await cloudsec.repairIssue(projectId, { account: `aws:${aws}:${AWS_REGION}`, issue: 'guard|ebs.encryption', repair: 'aws.guard.on', sources: [], by: 'Wizard' });
    expect(row).toMatchObject({ account: AWS_ACCOUNT_ID, region: AWS_REGION, repair: 'aws.guard.on', name: 'ebs.encryption' });
    expect(cloud.of('EnableEbsEncryptionByDefault')).toHaveLength(1);
    expect(await refusal(cloudsec.repairIssue(projectId, { account: `aws:${aws}:${AWS_REGION}`, issue: 'guard|ebs.snapshots', repair: 'aws.guard.on', sources: [], by: 'Wizard' }))).toBe('cloudsec.error.settled');
  });

  it('sets an accepted risk aside until its day, also for the scans', async () => {
    use(both);
    const account = `gcp:${google}:${GOOGLE_PROJECT}`;
    const issue = (await cloudsec.accountView(projectId, account)).issues.find((item) => item.rule === 'identity.public')?.key ?? '';
    expect(await cloudsec.acceptIssue(projectId, { account, issue, note: 'A public page', days: 30, by: 'Wizard' })).toEqual({ name: 'allUsers' });
    const view = await cloudsec.accountView(projectId, account);
    expect(view.issues.some((item) => item.key === issue)).toBe(false);
    expect(view.accepted).toMatchObject([{ key: issue, accepted: { note: 'A public page', by: 'Wizard' } }]);
    expect(await cloudsec.acceptedIssues(projectId)).toEqual(new Set([issue]));
    expect(await cloudsec.acceptedIssues(projectId, Date.now() + 31 * 86_400_000)).toEqual(new Set());
    expect((await cloudsec.repairLog(projectId)).some((row) => row.name === 'allUsers')).toBe(false);
    await cloudsec.reopenIssue(projectId, view.accepted[0].accepted.id, 'Wizard');
    expect(await cloudsec.acceptedIssues(projectId)).toEqual(new Set());
    expect(await refusal(cloudsec.reopenIssue(projectId, view.accepted[0].accepted.id, 'Wizard'))).toBe('cloudsec.error.settled');
  });

  it('reads every account for a scan and names the one it cannot reach', async () => {
    use((call) => (call.url.hostname.endsWith('amazonaws.com') ? { status: 403, xml: '<ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>The security token included in the request is invalid.</Message></Error></ErrorResponse>' } : googleAccount(call)));
    const reads = await cloudsec.readAccounts(projectId);
    expect(reads.map((read) => [read.label, Boolean(read.reading), read.denied])).toEqual([[`Shop on AWS · ${AWS_REGION}`, false, true], [GOOGLE_PROJECT, true, false]]);
    expect(reads[0].error).toContain('security token');
  });

  it('shows the changes that moved a border, from the trail of either cloud', async () => {
    const cloud = use((call) => {
      if (call.url.pathname === '/v2/entries:list') return { json: { entries: [{ insertId: '1', timestamp: '2026-12-29T10:00:00Z', protoPayload: { methodName: 'SetIamPolicy', resourceName: 'projects/acme-shop', authenticationInfo: { principalEmail: 'wizard@acme.example' } } }] } };
      if (call.action !== 'LookupEvents') return both(call);
      const [{ AttributeValue: source }] = call.json.LookupAttributes as { AttributeValue: string }[];
      const event = (name: string, at: number) => ({ EventId: `${source}-${name}`, EventName: name, EventSource: source, EventTime: at, Username: 'wizard' });
      return { json: { Events: source === 'iam.amazonaws.com' ? [event('CreateAccessKey', 1_798_538_400)] : source === 'ec2.amazonaws.com' ? [event('AuthorizeSecurityGroupIngress', 1_798_542_000), event('RunInstances', 1_798_542_100)] : [] } };
    });
    const google7 = await cloudsec.accountEvents(projectId, `gcp:${google}:${GOOGLE_PROJECT}`, 7);
    expect(google7).toMatchObject([{ kind: 'access', who: 'wizard@acme.example' }]);
    expect(String(cloud.calls.find((call) => call.url.pathname === '/v2/entries:list')?.json.filter)).toContain('protoPayload.methodName=~"');
    const inAws = await cloudsec.accountEvents(projectId, `aws:${aws}:${AWS_REGION}`, 7);
    expect(inAws.map((event) => event.kind)).toEqual(['network', 'keys']);
    const places = cloud.of('LookupEvents').map((call) => `${(call.json.LookupAttributes as { AttributeValue: string }[])[0].AttributeValue.split('.')[0]}@${call.url.hostname.split('.')[1]}`);
    expect(places).toEqual(['iam@us-east-1', 'signin@us-east-1', `ec2@${AWS_REGION}`, `s3@${AWS_REGION}`, `rds@${AWS_REGION}`, `cloudtrail@${AWS_REGION}`]);
  });
});
