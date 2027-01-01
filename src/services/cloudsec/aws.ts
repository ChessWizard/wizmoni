import type { Admin, AwsGuardId, EksCluster, GuardDutyFinding, HubFinding, S3Facts, Trail, UserKey } from '@/core/cloudsec/aws';
import { awsGuards, awsScope, credentialIssues, credentialRows, databaseIssues, detectorIssues, eksIssues, groupIssues, guardDutyIssues, hubIssues, instanceIssues, roleIssues, s3Issues, trailIssues, usersToCheck } from '@/core/cloudsec/aws';
import type { CloudGuard, CloudReading } from '@/core/cloudsec/model';
import { bySeverity } from '@/core/cloudsec/model';
import { awsPartition } from '@/core/aws/places';
import type { XmlElement } from '@/core/aws/xml';
import { parseXml, xmlAll, xmlAt, xmlList, xmlText } from '@/core/aws/xml';
import { inPool } from '@/core/async/pool';
import { awsAccess } from '@/services/aws/auth';
import type { AwsPlace } from '@/services/aws/client';
import { awsIdentity, awsJson, awsPages, awsQuery, awsRest } from '@/services/aws/client';
import { ec2Instances } from '@/services/aws/ec2';
import { s3Buckets, s3Send } from '@/services/aws/s3';
import { AwsError, awsSend } from '@/services/aws/send';
import { queryList } from '@/services/cloud/inventory';
import { readPart } from './parts';

const AT_ONCE = 6;
const REPORT_TRIES = 8;
const USERS_MOST = 500;
const BUCKETS_MOST = 500;
const FINDINGS_MOST = 50;
const HUB_MOST = 100;

const iamPages = (place: AwsPlace, action: string, set: string, input: Record<string, string> = {}): Promise<XmlElement[]> =>
  awsPages(
    (Marker) => awsQuery(place, 'iam', action, { ...input, Marker, MaxItems: 200 }),
    (page) => xmlList(page, set),
    (page) => (xmlText(page, 'IsTruncated') === 'true' ? xmlText(page, 'Marker') : null),
  );

/** IAM writes its credential report on request, which takes a few seconds the first time. */
async function credentialReport(place: AwsPlace): Promise<string> {
  for (let turn = 0; ; turn += 1) {
    const state = xmlText(await awsQuery(place, 'iam', 'GenerateCredentialReport'), 'State');
    if (state === 'COMPLETE') return Buffer.from(xmlText(await awsQuery(place, 'iam', 'GetCredentialReport'), 'Content'), 'base64').toString('utf8');
    if (turn >= REPORT_TRIES) throw new Error('AWS is still writing the credential report of this account. Try again in a minute.');
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}

async function administrators(place: AwsPlace): Promise<Admin[]> {
  const policy = `arn:${awsPartition(place.region)}:iam::aws:policy/AdministratorAccess`;
  const found = await awsQuery(place, 'iam', 'ListEntitiesForPolicy', { PolicyArn: policy, MaxItems: 1_000 });
  const direct = xmlList(found, 'PolicyUsers').map((item) => ({ user: xmlText(item, 'UserName'), policy }));
  const groups = xmlList(found, 'PolicyGroups').map((item) => xmlText(item, 'GroupName'));
  const through = await inPool(groups, AT_ONCE, (GroupName) => iamPages(place, 'GetGroup', 'Users', { GroupName }));
  const known = new Set(direct.map((item) => item.user));
  return [...direct, ...through.flat().map((item) => ({ user: xmlText(item, 'UserName'), policy: null })).filter((item) => !known.has(item.user))];
}

async function keysOf(place: AwsPlace, users: readonly string[]): Promise<Map<string, UserKey[]>> {
  const found = await inPool(users.slice(0, USERS_MOST), AT_ONCE, async (UserName) => {
    const keys = xmlList(await awsQuery(place, 'iam', 'ListAccessKeys', { UserName }), 'AccessKeyMetadata');
    return [UserName, keys.map((key) => ({ id: xmlText(key, 'AccessKeyId'), created: xmlText(key, 'CreateDate'), active: xmlText(key, 'Status') === 'Active' }))] as const;
  });
  return new Map(found);
}

const absent = (code: string) => (error: unknown) => {
  if (error instanceof AwsError && error.code === code) return null;
  throw error;
};

const FULL_BLOCK = ['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'] as const;
export type PublicBlock = Record<(typeof FULL_BLOCK)[number], boolean>;

const blockOf = (text: string): PublicBlock => {
  const at = xmlAt(parseXml(text), 'PublicAccessBlockConfiguration');
  return Object.fromEntries(FULL_BLOCK.map((name) => [name, xmlText(at, name) === 'true'])) as PublicBlock;
};
export const blockXml = (block: PublicBlock): string => `<PublicAccessBlockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${FULL_BLOCK.map((name) => `<${name}>${block[name]}</${name}>`).join('')}</PublicAccessBlockConfiguration>`;
export const WHOLE_BLOCK: PublicBlock = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true };
const closes = (block: PublicBlock | null): boolean => Boolean(block?.IgnorePublicAcls && block.RestrictPublicBuckets);

export async function bucketBlock(credentialId: string | null, bucket: string): Promise<PublicBlock | null> {
  const answer = await s3Send(credentialId, { bucket, query: { publicAccessBlock: '' } }).catch(absent('NoSuchPublicAccessBlockConfiguration'));
  return answer ? blockOf(await answer.text()) : null;
}

const ACCOUNT_BLOCK = '/v20180820/configuration/publicAccessBlock';

/** The switch of the whole account lives in another part of S3, under an address that carries the number of the account. */
export async function accountBlock(place: AwsPlace, account: string, set?: PublicBlock | null): Promise<PublicBlock | null> {
  const { keys } = await awsAccess(place.credentialId);
  const method = set === undefined ? 'GET' : set === null ? 'DELETE' : 'PUT';
  const answer = await awsSend(keys, { host: `${account}.s3-control`, service: 's3', region: place.region, method, path: ACCOUNT_BLOCK, headers: { 'x-amz-account-id': account }, body: set ? blockXml(set) : undefined }).catch(absent('NoSuchPublicAccessBlockConfiguration'));
  return method === 'GET' && answer ? blockOf(new TextDecoder().decode(answer.bytes)) : (set ?? null);
}

const EVERYONE = /\/groups\/(?:global\/AllUsers|global\/AuthenticatedUsers)$/;

async function bucketFacts(credentialId: string | null, name: string, region: string): Promise<S3Facts> {
  const block = await bucketBlock(credentialId, name);
  if (closes(block)) return { name, region, blocked: true, policy: false, acl: null };
  const [status, access] = await Promise.all([s3Send(credentialId, { bucket: name, query: { policyStatus: '' } }).catch(absent('NoSuchBucketPolicy')), s3Send(credentialId, { bucket: name, query: { acl: '' } })]);
  const policy = status ? /<IsPublic>\s*true\s*<\/IsPublic>/i.test(await status.text()) : false;
  const grants = xmlAll(parseXml(await access.text()), 'AccessControlPolicy', 'AccessControlList', 'Grant').filter((grant) => EVERYONE.test(xmlText(grant, 'Grantee', 'URI'))).map((grant) => xmlText(grant, 'Permission'));
  const open = !block?.IgnorePublicAcls && grants.length > 0;
  return { name, region, blocked: false, policy: policy && !block?.RestrictPublicBuckets, acl: open ? (grants.some((right) => right === 'WRITE' || right === 'FULL_CONTROL') ? 'write' : 'read') : null };
}

const marked = (place: AwsPlace, action: string, set: string): Promise<XmlElement[]> => awsPages((Marker) => awsQuery(place, 'rds', action, { MaxRecords: 100, Marker }), (page) => xmlList(page, set), (page) => xmlText(page, 'Marker'));

export async function awsGuardStates(place: AwsPlace, account: string): Promise<Record<AwsGuardId, boolean | null>> {
  const [block, encryption, snapshots, metadata, images] = await Promise.all([
    accountBlock(place, account).then((found) => Boolean(found && FULL_BLOCK.every((name) => found[name]))).catch(() => null),
    awsQuery(place, 'ec2', 'GetEbsEncryptionByDefault').then((found) => xmlText(found, 'ebsEncryptionByDefault') === 'true').catch(() => null),
    awsQuery(place, 'ec2', 'GetSnapshotBlockPublicAccessState').then((found) => xmlText(found, 'state').startsWith('block-')).catch(() => null),
    awsQuery(place, 'ec2', 'GetInstanceMetadataDefaults').then((found) => xmlText(found, 'accountLevel', 'httpTokens') === 'required').catch(() => null),
    awsQuery(place, 'ec2', 'GetImageBlockPublicAccessState').then((found) => xmlText(found, 'imageBlockPublicAccessState') === 'block-new-sharing').catch(() => null),
  ]);
  return { 's3.publicAccess': block, 'ebs.encryption': encryption, 'ebs.snapshots': snapshots, 'ec2.metadata': metadata, 'ec2.images': images };
}

const detectorsOf = async (place: AwsPlace): Promise<string[]> => (await awsRest<{ detectorIds?: string[] }>(place, { host: 'guardduty', path: '/detector' })).detectorIds ?? [];

async function guardDutyFindings(place: AwsPlace, detector: string): Promise<GuardDutyFinding[]> {
  const path = `/detector/${encodeURIComponent(detector)}/findings`;
  const findingCriteria = { criterion: { 'service.archived': { eq: ['false'] }, severity: { gte: 4 } } };
  const { findingIds = [] } = await awsRest<{ findingIds?: string[] }>(place, { host: 'guardduty', method: 'POST', path, body: { findingCriteria, sortCriteria: { attributeName: 'severity', orderBy: 'DESC' }, maxResults: FINDINGS_MOST } });
  return findingIds.length ? ((await awsRest<{ findings?: GuardDutyFinding[] }>(place, { host: 'guardduty', method: 'POST', path: `${path}/get`, body: { findingIds } })).findings ?? []) : [];
}

const equals = (...values: string[]) => values.map((Value) => ({ Value, Comparison: 'EQUALS' }));

async function hubFindings(place: AwsPlace): Promise<HubFinding[]> {
  const Filters = { RecordState: equals('ACTIVE'), WorkflowStatus: equals('NEW', 'NOTIFIED'), SeverityLabel: equals('CRITICAL', 'HIGH') };
  const { Findings = [] } = await awsRest<{ Findings?: HubFinding[] }>(place, { host: 'securityhub', method: 'POST', path: '/findings', body: { Filters, SortCriteria: [{ Field: 'SeverityNormalized', SortOrder: 'desc' }], MaxResults: HUB_MOST } });
  return Findings;
}

export async function readAws(place: AwsPlace, limitDays: number, now: number): Promise<CloudReading> {
  const { account } = await awsIdentity(place);
  const scope = awsScope(account, place.region);
  const rules = queryList(place, 'ec2', 'DescribeSecurityGroupRules', 'securityGroupRuleSet', { MaxResults: 1_000 });
  const detectors = detectorsOf(place);
  rules.catch(() => undefined);
  detectors.catch(() => undefined);
  let guards: CloudGuard[] = [];

  const read = await Promise.all([
    readPart('provider', 'guardduty:ListFindings, guardduty:GetFindings', async () => {
      const found = await Promise.all((await detectors).map(async (detector) => ({ detector, findings: await guardDutyFindings(place, detector) })));
      return { issues: found.flatMap((item) => guardDutyIssues(scope, item.detector, item.findings)), count: found.reduce((total, item) => total + item.findings.length, 0), more: found.some((item) => item.findings.length >= FINDINGS_MOST) };
    }, 'GuardDuty'),
    readPart('provider', 'securityhub:GetFindings', async () => {
      const findings = await hubFindings(place);
      return { issues: hubIssues(scope, findings), count: findings.length, more: findings.length >= HUB_MOST };
    }, 'Security Hub'),
    readPart('identity', 'iam:GenerateCredentialReport, iam:GetCredentialReport, iam:ListEntitiesForPolicy, iam:GetGroup, iam:ListRoles', async () => {
      const [report, admins, roles] = await Promise.all([credentialReport(place), administrators(place), iamPages(place, 'ListRoles', 'Roles')]);
      const rows = credentialRows(report);
      const keys = await keysOf(place, usersToCheck(rows, limitDays, now)).catch(() => new Map<string, UserKey[]>());
      return { issues: [...credentialIssues(scope, rows, keys, admins, limitDays, now), ...roleIssues(scope, roles)], count: rows.length + roles.length };
    }),
    readPart('network', 'ec2:DescribeSecurityGroups, ec2:DescribeSecurityGroupRules, ec2:DescribeNetworkInterfaces', async () => {
      const [groups, entries, faces] = await Promise.all([
        queryList(place, 'ec2', 'DescribeSecurityGroups', 'securityGroupInfo', { MaxResults: 1_000 }),
        rules,
        queryList(place, 'ec2', 'DescribeNetworkInterfaces', 'networkInterfaceSet', { MaxResults: 1_000 }).catch(() => null),
      ]);
      return { issues: groupIssues(scope, groups, entries, faces), count: groups.length };
    }),
    readPart('storage', 's3:ListAllMyBuckets, s3:GetBucketPublicAccessBlock, s3:GetBucketPolicyStatus, s3:GetBucketAcl', async () => {
      const [buckets, whole] = await Promise.all([s3Buckets(place.credentialId), accountBlock(place, account).catch(() => null)]);
      const facts = closes(whole) ? [] : await inPool(buckets.slice(0, BUCKETS_MOST), AT_ONCE, ({ name, region }) => bucketFacts(place.credentialId, name, region));
      return { issues: s3Issues(scope, facts), count: closes(whole) ? buckets.length : facts.length, more: facts.length === BUCKETS_MOST && buckets.length > BUCKETS_MOST };
    }),
    readPart('databases', 'rds:DescribeDBInstances, rds:DescribeDBClusters', async () => {
      const [instances, clusters, entries] = await Promise.all([marked(place, 'DescribeDBInstances', 'DBInstances'), marked(place, 'DescribeDBClusters', 'DBClusters'), rules.catch(() => null)]);
      return { issues: databaseIssues(scope, instances, clusters, entries), count: instances.length + clusters.length };
    }),
    readPart('machines', 'ec2:DescribeInstances', async () => {
      const instances = await ec2Instances(place);
      return { issues: instanceIssues(scope, instances), count: instances.length };
    }),
    readPart('clusters', 'eks:ListClusters, eks:DescribeCluster', async () => {
      const names = await awsPages((nextToken) => awsRest<{ clusters?: string[]; nextToken?: string }>(place, { host: 'eks', path: '/clusters', query: { nextToken } }), (page) => page.clusters, (page) => page.nextToken);
      const clusters = await inPool(names, AT_ONCE, async (name) => (await awsRest<{ cluster?: EksCluster }>(place, { host: 'eks', path: `/clusters/${encodeURIComponent(name)}` })).cluster ?? { name });
      return { issues: eksIssues(scope, clusters), count: clusters.length };
    }),
    readPart('logging', 'cloudtrail:DescribeTrails, cloudtrail:GetTrailStatus, guardduty:ListDetectors', async () => {
      const { trailList = [] } = await awsJson<{ trailList?: Trail[] }>(place, 'trail', 'DescribeTrails', {});
      const trails = await inPool(trailList, 2, async (trail) => ({ trail, logging: await awsJson<{ IsLogging?: boolean }>(place, 'trail', 'GetTrailStatus', { Name: trail.TrailARN }).then((found) => found.IsLogging === true, () => true) }));
      const watching = await detectors.catch(() => null);
      return { issues: [...trailIssues(scope, trails), ...(watching ? detectorIssues(scope, watching) : [])], count: trails.length };
    }),
    readPart('guards', 's3:GetAccountPublicAccessBlock, ec2:GetEbsEncryptionByDefault, ec2:GetSnapshotBlockPublicAccessState, ec2:GetImageBlockPublicAccessState, ec2:GetInstanceMetadataDefaults', async () => {
      const states = await awsGuardStates(place, account);
      guards = awsGuards(states);
      if (guards.every((guard) => guard.on === null)) throw new AwsError(403, 'AccessDenied', 'None of the account settings could be read.');
      return { issues: [], count: guards.length };
    }),
  ]);
  return { ...scope, title: account, at: now, issues: bySeverity(read.flatMap((item) => item.issues)), parts: read.map((item) => item.reading), guards };
}
