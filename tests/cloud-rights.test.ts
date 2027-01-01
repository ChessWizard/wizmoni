import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRST_AREAS, RIGHT_AREAS, awsActions, awsPolicy, azureRole, googleRoles, organizationRoles, rightsFiles } from '@/core/cloud/rights';
import { REPAIRS } from '@/core/cloudsec/repairs';

const SOURCES = join(process.cwd(), 'src/services');
const filesIn = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? filesIn(join(folder, name)) : name.endsWith('.ts') ? [join(folder, name)] : []));
const given = new Set(awsPolicy(RIGHT_AREAS).Statement.flatMap((item) => item.Action));
const givenNames = new Set([...given].map((action) => action.split(':')[1]));
const OPERATION = /['`]((?:Get|List|Describe|Create|Delete|Update|Put|Modify|Enable|Disable|Attach|Detach|Authorize|Revoke|Register|Run|Stop|Start|Lookup|Filter|Download|Generate|Restore|Batch|Publish)[A-Z][A-Za-z]+)['`]/g;
const needsOf = (cloud: string) => Object.entries(REPAIRS).flatMap(([id, facts]) => (id.startsWith(`${cloud}.`) ? facts.needs.split(', ') : []));

describe('rights of a connection to AWS', () => {
  it('name every operation the code asks AWS for', () => {
    const free = new Set(['GetCallerIdentity', 'RunInstances', 'CreateDate']);
    const missing = filesIn(SOURCES).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      if (!/aws(Json|Query)|queryList/.test(text)) return [];
      return [...text.matchAll(OPERATION)].map((match) => match[1]).filter((name) => !free.has(name) && !givenNames.has(name)).map((name) => `${file.slice(SOURCES.length + 1)}: ${name}`);
    });
    expect([...new Set(missing)]).toEqual([]);
  });

  it('name what the services that go by path need, and every fix of the security page', () => {
    const paths = ['lambda:ListFunctions', 'lambda:GetFunction', 'lambda:UpdateAlias', 'eks:DescribeCluster', 'scheduler:UpdateSchedule', 'guardduty:GetFindings', 'guardduty:UnarchiveFindings', 'securityhub:BatchUpdateFindings', 's3:GetBucketAcl', 's3:GetAccountPublicAccessBlock'];
    expect(paths.filter((action) => !given.has(action))).toEqual([]);
    const repairs = new Set(awsActions('repairs'));
    expect(needsOf('aws').filter((action) => !repairs.has(action))).toEqual([]);
  });

  it('fit in one policy, name nothing twice and change nothing when only looking', () => {
    const policy = awsPolicy(RIGHT_AREAS, { region: 'eu-central-1', bucket: 'acme-backups' });
    expect(JSON.stringify(policy).length).toBeLessThan(6144);
    const all = policy.Statement.flatMap((item) => item.Action);
    expect(all.filter((action, index) => all.indexOf(action) !== index)).toEqual([]);
    expect(new Set(policy.Statement.map((item) => item.Sid)).size).toBe(policy.Statement.length);
    for (const area of ['read', 'logs', 'costs', 'security'] as const) expect(awsActions(area).filter((action) => !/:(Get|List|Describe|Filter|Lookup|Download|GenerateCredentialReport)/.test(action))).toEqual([]);
    expect(policy.Statement.find((item) => item.Sid === 'ChangeRoles')).toMatchObject({ Action: 'iam:PassRole', Condition: { StringEquals: { 'iam:PassedToService': ['ecs-tasks.amazonaws.com', 'scheduler.amazonaws.com'] } } });
    expect(policy.Statement.find((item) => item.Sid === 'BackupsBucket')!.Resource).toEqual(['arn:aws:s3:::acme-backups', 'arn:aws:s3:::acme-backups/*']);
    expect(awsPolicy(['backups'], { region: 'cn-north-1' }).Statement[1].Resource).toEqual(['arn:aws-cn:s3:::YOUR_BUCKET', 'arn:aws-cn:s3:::YOUR_BUCKET/*']);
  });
});

describe('rights of a connection to Azure and Google Cloud', () => {
  it('make one role that reads everything and changes only what was chosen', () => {
    const look = azureRole(['read'], 'sub');
    expect(look).toMatchObject({ Name: 'wizmoni', IsCustom: true, AssignableScopes: ['/subscriptions/sub'], DataActions: [] });
    expect(look.Actions).toContain('*/read');
    expect(look.Actions.some((action) => /write|delete/.test(action))).toBe(false);
    expect(azureRole(['secrets'], 'sub').Actions).toEqual(['Microsoft.KeyVault/vaults/read']);
    const whole = azureRole(RIGHT_AREAS, 'sub');
    expect(new Set(whole.Actions).size).toBe(whole.Actions.length);
    expect(whole.DataActions).toContain('Microsoft.KeyVault/vaults/secrets/getSecret/action');
    const repairs = azureRole(['repairs'], 'sub').Actions;
    expect(needsOf('azure').filter((action) => !repairs.includes(action))).toEqual([]);
  });

  it('ask only for roles that exist, and keep the one of the organization apart', () => {
    expect(googleRoles(FIRST_AREAS)).toContain('roles/run.viewer');
    expect(googleRoles(RIGHT_AREAS).every((role) => /^roles\/[a-z]+\.[A-Za-z]+$/.test(role))).toBe(true);
    expect(googleRoles(['repairs'])).not.toContain('roles/orgpolicy.policyAdmin');
    expect([organizationRoles(['repairs']), organizationRoles(['read'])]).toEqual([['roles/orgpolicy.policyAdmin'], []]);
  });
});

describe('what to run', () => {
  it('fills in what is known and marks the rest', () => {
    const [policy, aws] = rightsFiles('aws', ['read'], { who: 'wizmoni', region: 'eu-central-1' });
    expect(JSON.parse(policy.code)).toEqual(awsPolicy(['read']));
    expect(aws.code).toContain('--user-name wizmoni --policy-arn arn:aws:iam::YOUR_ACCOUNT:policy/wizmoni');
    const [role, azure] = rightsFiles('azure', ['read'], { subscription: '11111111-2222-4333-8444-555555555555' });
    expect(JSON.parse(role.code)).toMatchObject({ AssignableScopes: ['/subscriptions/11111111-2222-4333-8444-555555555555'] });
    expect(azure.code).toContain('--assignee YOUR_APPLICATION --role wizmoni');
    const [google] = rightsFiles('gcp', ['repairs'], { project: 'acme-shop', who: 'wizmoni@acme-shop.iam.gserviceaccount.com' });
    expect(google.code.split('\n')[0]).toBe('gcloud projects add-iam-policy-binding acme-shop --member=serviceAccount:wizmoni@acme-shop.iam.gserviceaccount.com --role=roles/compute.securityAdmin --condition=None');
    expect(google.code).toContain('gcloud organizations add-iam-policy-binding YOUR_ORGANIZATION');
    expect(rightsFiles('gcp', [])).toEqual([]);
  });

  it('never lets an entered name become a command', () => {
    const codes = (['gcp', 'aws', 'azure'] as const).flatMap((cloud) => rightsFiles(cloud, RIGHT_AREAS, { who: '$(marker)', project: '`marker`', subscription: "a'; marker", region: 'eu-central-1' }));
    for (const { lang, code } of codes) if (lang === 'bash') expect(code.replace(/'(?:[^']|'\\'')*'/g, "''")).not.toMatch(/marker/);
  });
});
