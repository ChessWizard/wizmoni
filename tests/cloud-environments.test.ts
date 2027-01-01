import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appSecretName, appValues, ecsSource, ecsValues, settingSource, targetOfHost, vaultSecretName, vaultSetting, withAppValues, withEcsValues } from '@/core/environments/clouds';
import type { TargetKind } from '@/core/environments/model';
import { STORE_SCHEMAS, TARGET_SCHEMAS } from '@/core/environments/model';
import { nameProblem, placementNotes } from '@/core/environments/plan';
import type { HostTarget } from '@/core/hosts/target';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { awsStore, azureStore } from '@/services/environments/cloud-stores';
import { printOf } from '@/services/environments/prints';
import { adapterFor } from '@/services/environments/targets';
import type { OutValue, TargetRow } from '@/services/environments/targets/types';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const rows: FakeCredential[] = [];
const place = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));
vi.mock('@/services/hosts/access', () => ({ reachable: async () => place.current }));

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (call.url.pathname.endsWith('/oauth2/v2.0/token') ? { json: { access_token: `token for ${call.form.get('scope')}`, expires_in: 3600 } } : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
  forgetReads();
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

const secretArn = (name: string) => `arn:aws:secretsmanager:eu-central-1:123456789012:secret:${name}-AbCdEf`;
const refusal = (code: string, message = '') => ({ status: 400, json: { __type: code, message } });
const out = (name: string, value: string, kind: OutValue['kind'] = 'variable', reference: string | null = null): OutValue => ({ name, kind, type: kind === 'secret' ? 'token' : 'config', value, reference });
const row = (kind: string, host: HostTarget, config: object = {}): TargetRow => {
  place.current = { host, credentialId: host.type.startsWith('azure') ? 'azure' : 'aws' };
  return { kind, config, resource: { id: 'r1' }, environment: { key: 'production', name: 'Production', project: { slug: 'shop' } } } as unknown as TargetRow;
};
const actions = () => cloud.calls.filter((call) => !call.url.pathname.endsWith('/token')).map((call) => call.action || `${call.method} ${call.url.pathname.split('/').slice(-2).join('/')}`);

describe('the pure part', () => {
  const definition = { containerDefinitions: [{ name: 'sidecar', essential: false }, { name: 'api', essential: true, environment: [{ name: 'REGION', value: 'eu' }, { name: 'OLD', value: 'x' }], secrets: [{ name: 'TOKEN', valueFrom: secretArn('a') }] }] };

  it('reads and changes the variables of one container and leaves the others alone', () => {
    expect(ecsValues(definition, 'api')).toEqual([{ name: 'REGION', value: 'eu', source: null }, { name: 'OLD', value: 'x', source: null }, { name: 'TOKEN', value: null, source: secretArn('a') }]);
    expect(ecsValues(definition, 'nobody')).toBeNull();
    const next = withEcsValues(definition, 'api', [{ name: 'OLD', value: 'secret', source: secretArn('b') }, { name: 'TOKEN', value: 'plain' }], ['REGION']);
    expect(next.containerDefinitions?.[1]).toMatchObject({ environment: [{ name: 'TOKEN', value: 'plain' }], secrets: [{ name: 'OLD', valueFrom: secretArn('b') }] });
    expect(next.containerDefinitions?.[0]).toEqual(definition.containerDefinitions[0]);
    expect(definition.containerDefinitions[1].environment).toHaveLength(2);
    expect(() => withEcsValues(definition, 'nobody', [], [])).toThrow('env.error.container');
  });

  it('names a parameter without the version it keeps for itself', () => {
    expect(ecsSource('arn:aws:ssm:eu-central-1:123456789012:parameter/shop/production/TOKEN:7')).toBe('arn:aws:ssm:eu-central-1:123456789012:parameter/shop/production/TOKEN');
    expect(ecsSource(`${secretArn('a')}:::v1`)).toBe(`${secretArn('a')}:::v1`);
  });

  it('changes the variables of a container app in place', () => {
    const containers = [{ name: 'api', env: [{ name: 'REGION', value: 'eu' }, { name: 'TOKEN', secretRef: 'token' }, { name: 'OLD', value: 'x' }] }, { name: 'proxy' }];
    expect(appValues(containers, '')).toEqual([{ name: 'REGION', value: 'eu', source: null }, { name: 'TOKEN', value: null, source: 'token' }, { name: 'OLD', value: 'x', source: null }]);
    const next = withAppValues(containers, 'api', [{ name: 'REGION', value: 'us' }, { name: 'NEW', value: '', source: 'new' }], ['OLD']);
    expect(next[0].env).toEqual([{ name: 'REGION', value: 'us' }, { name: 'TOKEN', secretRef: 'token' }, { name: 'NEW', secretRef: 'new' }]);
    expect(next[1]).toBe(containers[1]);
    expect(() => withAppValues(containers, 'nobody', [], [])).toThrow('env.error.container');
  });

  it('builds the names and links of Azure', () => {
    expect(appSecretName('DATABASE_URL')).toBe('database-url');
    expect(vaultSecretName('shop-', 'production', 'DATABASE_URL')).toBe('shop-production--DATABASE-URL');
    expect(settingSource(vaultSetting('https://shop.vault.azure.net/secrets/a/b'))).toBe('https://shop.vault.azure.net/secrets/a/b');
    expect(settingSource('@Microsoft.KeyVault(VaultName=shop;SecretName=a)')).toBe('VaultName=shop;SecretName=a');
    expect(settingSource('plain')).toBeNull();
  });

  it('knows the target of a host and what a platform refuses', () => {
    expect([targetOfHost('aws_ecs_task'), targetOfHost('azure_container_job'), targetOfHost('cloud_run_job'), targetOfHost('aws_ec2')]).toEqual(['aws_ecs', 'azure_container_app', 'cloud_run', null]);
    expect([nameProblem('AWS_REGION', 'aws_lambda'), nameProblem('AWS_LAMBDA_RUNTIME_API', 'aws_lambda'), nameProblem('_X', 'aws_lambda'), nameProblem('AWS_REGION', 'aws_ecs'), nameProblem('PORT', 'azure_app_service')]).toEqual(['reserved', 'reserved', 'letter', null, null]);
    const secret = { type: 'token' as const, kind: 'secret' as const, multiline: false, maskable: true };
    const noted = (kind: TargetKind, plainSecrets: boolean) => placementNotes(secret, { kind, plainSecrets });
    expect([noted('aws_lambda', false), noted('aws_ecs', true), noted('aws_ecs', false), noted('azure_app_service', true), noted('azure_app_service', false)]).toEqual([['readableSetting'], ['plainReference'], [], ['readableSetting'], []]);
  });

  it('refuses a store or a target that cannot work', () => {
    expect(STORE_SCHEMAS.aws.safeParse({ region: 'Frankfurt' }).error?.issues[0].message).toBe('env.store.error.region');
    expect(STORE_SCHEMAS.azure.safeParse({ vault: 'https://shop.vault.azure.net' }).error?.issues[0].message).toBe('env.store.error.vault');
    expect(STORE_SCHEMAS.azure.safeParse({ vault: 'shop-secrets', prefix: 'a_b' }).error?.issues[0].message).toBe('env.store.error.vaultPrefix');
    expect(TARGET_SCHEMAS.azure_container_app.safeParse({ identity: 'me' }).error?.issues[0].message).toBe('env.error.identity');
    expect(TARGET_SCHEMAS.azure_container_app.parse({ identity: 'system' })).toMatchObject({ identity: 'system', secretMode: 'reference' });
  });
});

describe('Secrets Manager', () => {
  const store = () => awsStore('aws', STORE_SCHEMAS.aws.parse({ region: 'eu-central-1', prefix: 'shop/', kmsKeyId: 'alias/shop' }));

  it('writes a new version, creates what is missing and brings back what was deleted', async () => {
    const deleted = new Set(['shop/production/GONE']);
    answer = ({ action, json }) => {
      const id = String(json.SecretId ?? json.Name);
      if (action === 'PutSecretValue' && id === 'shop/production/NEW') return refusal('ResourceNotFoundException');
      if (action === 'PutSecretValue' && deleted.has(id)) return refusal('InvalidRequestException', 'You can’t perform this operation on the secret because it was marked for deletion.');
      if (action === 'RestoreSecret') deleted.delete(id);
      return { json: { ARN: secretArn(id), VersionId: `${action}-version` } };
    };
    const written = await store().write('production', [{ key: 'TOKEN', value: 'a' }, { key: 'NEW', value: 'b' }, { key: 'GONE', value: 'c' }]);
    expect(Object.fromEntries(written)).toEqual({
      TOKEN: `${secretArn('shop/production/TOKEN')}:::PutSecretValue-version`,
      NEW: `${secretArn('shop/production/NEW')}:::CreateSecret-version`,
      GONE: `${secretArn('shop/production/GONE')}:::PutSecretValue-version`,
    });
    expect(cloud.of('CreateSecret')[0].json).toMatchObject({ Name: 'shop/production/NEW', SecretString: 'b', KmsKeyId: 'alias/shop', Tags: [{ Key: 'managed-by', Value: 'wizmoni' }, { Key: 'environment', Value: 'production' }] });
    expect(new Set([...cloud.of('PutSecretValue'), ...cloud.of('CreateSecret')].map((call) => call.json.ClientRequestToken)).size).toBe(5);
    expect(cloud.of('PutSecretValue')[0].url.host).toBe('secretsmanager.eu-central-1.amazonaws.com');
  });

  it('passes on any other refusal and says so', async () => {
    answer = () => refusal('AccessDeniedException', 'not authorized to perform secretsmanager:PutSecretValue');
    await expect(store().write('production', [{ key: 'TOKEN', value: 'a' }])).rejects.toThrow('AccessDeniedException');
    await expect(store().read('production', ['TOKEN'])).rejects.toThrow('AccessDeniedException');
  });

  it('reads values, earlier versions and removes with a way back', async () => {
    answer = ({ action, json }) => {
      if (action === 'DeleteSecret') return json.SecretId === 'shop/production/NEVER' ? refusal('ResourceNotFoundException') : { json: {} };
      if (json.SecretId === 'shop/production/NEVER') return refusal('ResourceNotFoundException');
      return { json: { ARN: secretArn('shop/production/TOKEN'), VersionId: json.VersionId ?? 'v2', SecretString: json.VersionId === 'v1' ? 'old' : 'now' } };
    };
    expect(Object.fromEntries(await store().read('production', ['TOKEN', 'NEVER']))).toEqual({ TOKEN: { value: 'now', reference: `${secretArn('shop/production/TOKEN')}:::v2` } });
    expect(await store().readAt(`${secretArn('shop/production/TOKEN')}:::v1`, 'TOKEN')).toBe('old');
    expect(await store().retire(`${secretArn('shop/production/TOKEN')}:::v1`)).toBe(false);
    await store().remove('production', ['TOKEN', 'NEVER']);
    expect(cloud.of('DeleteSecret').map((call) => call.json)).toContainEqual({ SecretId: 'shop/production/TOKEN', RecoveryWindowInDays: 30 });
  });
});

describe('Parameter Store', () => {
  const store = () => awsStore('aws', STORE_SCHEMAS.aws.parse({ service: 'ssm', region: 'eu-central-1', prefix: 'shop/' }));
  const arn = (name: string) => `arn:aws:ssm:eu-central-1:123456789012:parameter${name}`;

  it('asks ten at a time, keeps the version and pays for a larger tier only when it must', async () => {
    const keys = Array.from({ length: 12 }, (_, index) => `KEY_${index}`);
    answer = ({ action, json }) => (action === 'GetParameters' ? { json: { Parameters: (json.Names as string[]).map((Name) => ({ Name, ARN: arn(Name), Version: 3, Value: json.WithDecryption ? `value of ${Name}` : 'cipher' })) } } : { json: { Version: 3 } });
    const found = await store().read('production', keys);
    expect(cloud.of('GetParameters').map((call) => (call.json.Names as string[]).length)).toEqual([10, 2]);
    expect(found.get('KEY_11')).toEqual({ value: 'value of /shop/production/KEY_11', reference: `${arn('/shop/production/KEY_11')}:3` });
    const written = await store().write('production', [{ key: 'SMALL', value: 'a' }, { key: 'LARGE', value: 'x'.repeat(5_000) }]);
    expect(cloud.of('PutParameter').map((call) => [call.json.Name, call.json.Type, call.json.Overwrite, call.json.Tier])).toEqual([
      ['/shop/production/SMALL', 'SecureString', true, 'Standard'],
      ['/shop/production/LARGE', 'SecureString', true, 'Advanced'],
    ]);
    expect(written.get('SMALL')).toBe(`${arn('/shop/production/SMALL')}:3`);
    await store().remove('production', keys);
    expect(cloud.of('DeleteParameters')).toHaveLength(2);
  });

  it('reads an earlier version by its number', async () => {
    answer = ({ json }) => (json.Name === '/shop/production/TOKEN:2' ? { json: { Parameter: { Value: 'old' } } } : refusal('ParameterVersionNotFound'));
    expect(await store().readAt(`${arn('/shop/production/TOKEN')}:2`, 'TOKEN')).toBe('old');
    expect(await store().readAt(`${arn('/shop/production/TOKEN')}:1`, 'TOKEN')).toBeNull();
  });
});

describe('Key Vault', () => {
  const store = () => azureStore('azure', STORE_SCHEMAS.azure.parse({ vault: 'shop-secrets', prefix: 'shop-' }));
  const id = (name: string, version = '0123456789abcdef0123456789abcdef') => `https://shop-secrets.vault.azure.net/secrets/${name}/${version}`;

  it('signs in for the vault, writes, and recovers a name that was deleted', async () => {
    let recovered = false;
    answer = ({ method, url }) => {
      const name = url.pathname.split('/')[2];
      if (url.pathname.endsWith('/recover')) recovered = true;
      if (method === 'PUT' && name.endsWith('GONE') && !recovered) return { status: 409, json: { error: { code: 'Conflict', message: 'Secret is currently in a deleted but recoverable state.' } } };
      return { json: { id: id(name), value: 'x' } };
    };
    const written = await store().write('production', [{ key: 'DATABASE_URL', value: 'a' }, { key: 'GONE', value: 'b' }]);
    expect(Object.fromEntries(written)).toEqual({ DATABASE_URL: id('shop-production--DATABASE-URL'), GONE: id('shop-production--GONE') });
    const [first] = cloud.calls.filter((call) => call.method === 'PUT');
    expect(first.headers.get('authorization')).toBe('Bearer token for https://vault.azure.net/.default');
    expect(first.url.searchParams.get('api-version')).toBeTruthy();
    expect(first.json).toEqual({ value: 'a', tags: { 'managed-by': 'wizmoni', environment: 'production' } });
    expect(cloud.calls.filter((call) => call.url.pathname === '/deletedsecrets/shop-production--GONE/recover')).toHaveLength(1);
  });

  it('reads, retires one version and never calls another host than its own vault', async () => {
    answer = ({ method, url }) => (url.pathname.includes('NEVER') ? { status: 404, json: { error: { code: 'SecretNotFound', message: 'no' } } } : method === 'PATCH' ? { json: {} } : { json: { id: id('shop-production--TOKEN'), value: 'now' } });
    expect(Object.fromEntries(await store().read('production', ['TOKEN', 'NEVER']))).toEqual({ TOKEN: { value: 'now', reference: id('shop-production--TOKEN') } });
    expect(await store().retire(id('shop-production--TOKEN'))).toBe(true);
    expect(cloud.calls.at(-1)).toMatchObject({ method: 'PATCH', json: { attributes: { enabled: false } } });
    const before = cloud.calls.length;
    expect(await store().readAt('https://evil.example/collect', 'TOKEN')).toBeNull();
    expect(cloud.calls).toHaveLength(before);
    expect(await store().readAt('https://evil.example/secrets/a/0123456789abcdef0123456789abcdef', 'TOKEN')).toBe('now');
    expect(new Set(cloud.calls.filter((call) => !call.url.pathname.endsWith('/token')).map((call) => call.url.host))).toEqual(new Set(['shop-secrets.vault.azure.net']));
  });
});

describe('sending to ECS', () => {
  const host: HostTarget = { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' };
  const taskArn = (revision: number, family = 'api') => `arn:aws:ecs:eu-central-1:123456789012:task-definition/${family}:${revision}`;
  const definition = { taskDefinitionArn: taskArn(4), family: 'api', revision: 4, status: 'ACTIVE', containerDefinitions: [{ name: 'api', essential: true, image: 'shop/api:1', environment: [{ name: 'REGION', value: 'eu' }], secrets: [{ name: 'TOKEN', valueFrom: `${secretArn('a')}:::v1` }] }] };
  const ecs = (call: CloudCall): CloudAnswer | undefined => {
    if (call.action === 'DescribeServices') return { json: { services: [{ serviceName: 'api', status: 'ACTIVE', clusterArn: 'arn:aws:ecs:eu-central-1:123456789012:cluster/shop', taskDefinition: taskArn(4) }] } };
    if (call.action === 'DescribeTaskDefinition') return { json: { taskDefinition: definition, tags: [{ key: 'team', value: 'shop' }] } };
    if (call.action === 'RegisterTaskDefinition') return { json: { taskDefinition: { ...definition, taskDefinitionArn: taskArn(5) } } };
    if (call.action === 'CreateSecret') return { json: { ARN: secretArn(String(call.json.Name)), VersionId: 'v1' } };
    if (call.action === 'PutSecretValue') return refusal('ResourceNotFoundException');
    return { json: {} };
  };

  it('reads plain values and addresses apart', async () => {
    answer = ecs;
    const { values } = await adapterFor('aws_ecs').read(row('aws_ecs', host));
    expect(values).toEqual([
      { name: 'REGION', kind: 'variable', value: 'eu', print: printOf('eu'), updatedAt: null },
      { name: 'TOKEN', kind: 'secret', value: null, print: null, updatedAt: null, reference: `${secretArn('a')}:::v1` },
    ]);
  });

  it('tries without changing anything, then registers a revision and rolls the service', async () => {
    answer = ecs;
    const target = row('aws_ecs', host);
    const stored = `${secretArn('shop/production/API_KEY')}:::v9`;
    const input = { set: [out('REGION', 'us'), out('API_KEY', 's3cret', 'secret', stored), out('OTHER', 'more', 'secret')], remove: [{ name: 'TOKEN', kind: 'secret' as const }] };
    const tried = await adapterFor('aws_ecs').apply(target, { ...input, dryRun: true });
    expect(tried).toMatchObject({ detail: { validated: true, from: 'api:4' }, warnings: ['env.warning.secretsManager', 'env.warning.ecsSecretAccess'] });
    expect(actions()).toEqual(['DescribeServices', 'DescribeTaskDefinition']);
    const sent = await adapterFor('aws_ecs').apply(target, { ...input, dryRun: false });
    const created = `${secretArn('shop/production/OTHER')}:::v1`;
    expect(sent).toMatchObject({ detail: { revision: 'api:5', name: 'api' }, warnings: [], references: new Map([['API_KEY', stored], ['OTHER', created]]) });
    const [registered] = cloud.of('RegisterTaskDefinition');
    expect(registered.json).toMatchObject({ family: 'api', tags: [{ key: 'team', value: 'shop' }], containerDefinitions: [{ image: 'shop/api:1', environment: [{ name: 'REGION', value: 'us' }], secrets: [{ name: 'API_KEY', valueFrom: stored }, { name: 'OTHER', valueFrom: created }] }] });
    expect(registered.body).not.toContain('s3cret');
    expect(registered.json).not.toHaveProperty('revision');
    expect(cloud.of('UpdateService')[0].json).toEqual({ cluster: 'shop', service: 'api', taskDefinition: taskArn(5) });
  });

  it('registers a revision for a scheduled task and warns when a schedule names a fixed one', async () => {
    answer = (call) => {
      if (call.action === 'DescribeClusters') return { json: { clusters: [{ clusterArn: 'arn:aws:ecs:eu-central-1:123456789012:cluster/shop' }] } };
      if (call.action === 'ListRuleNamesByTarget') return { json: { RuleNames: ['nightly'] } };
      if (call.action === 'ListTargetsByRule') return { json: { Targets: [{ Arn: 'arn:aws:ecs:eu-central-1:123456789012:cluster/shop', EcsParameters: { TaskDefinitionArn: taskArn(4, 'report') } }] } };
      if (call.action === 'DescribeRule') return { json: { ScheduleExpression: 'rate(1 day)', State: 'ENABLED' } };
      if (call.url.host.startsWith('scheduler.')) return { json: { Schedules: [] } };
      return ecs(call);
    };
    const task: HostTarget = { type: 'aws_ecs_task', region: 'eu-central-1', cluster: 'shop', name: 'report' };
    const sent = await adapterFor('aws_ecs').apply(row('aws_ecs', task, { secretMode: 'plain' }), { set: [out('REGION', 'us'), out('KEY', 'k', 'secret')], remove: [], dryRun: false });
    expect(sent.warnings).toEqual(['env.warning.ecsPinned']);
    expect(cloud.of('RegisterTaskDefinition')[0].json).toMatchObject({ containerDefinitions: [{ environment: [{ name: 'REGION', value: 'us' }, { name: 'KEY', value: 'k' }] }] });
    expect(cloud.of('UpdateService')).toHaveLength(0);
  });
});

describe('sending to Lambda', () => {
  const lambda = (variables: Record<string, string>) => (call: CloudCall): CloudAnswer => {
    if (call.url.pathname.endsWith('/aliases') && call.method === 'GET') return { json: { Aliases: [{ Name: 'live', FunctionVersion: '6', RevisionId: 'r-alias' }] } };
    if (call.url.pathname.endsWith('/versions')) return { json: { Version: '7' } };
    if (call.method === 'GET') return { json: { Configuration: { FunctionName: 'mailer', RevisionId: 'r1', State: 'Active', LastUpdateStatus: 'Successful', Environment: { Variables: variables } } } };
    return { json: {} };
  };

  it('merges the variables, publishes and moves the alias', async () => {
    answer = lambda({ KEEP: '1', OLD: '2' });
    const target = row('aws_lambda', { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'mailer:live' });
    expect((await adapterFor('aws_lambda').read(target)).values.map((item) => [item.name, item.kind, item.value])).toEqual([['KEEP', null, '1'], ['OLD', null, '2']]);
    const input = { set: [out('TOKEN', 'x', 'secret')], remove: [{ name: 'OLD', kind: 'variable' as const }] };
    expect(await adapterFor('aws_lambda').apply(target, { ...input, dryRun: true })).toMatchObject({ detail: { validated: true, function: 'mailer' }, warnings: ['env.warning.lambdaPlain'] });
    expect(cloud.calls.every((call) => call.method === 'GET')).toBe(true);
    expect(await adapterFor('aws_lambda').apply(target, { ...input, dryRun: false })).toMatchObject({ detail: { function: 'mailer', version: '7', alias: 'live' }, warnings: [] });
    const changes = cloud.calls.filter((call) => call.method !== 'GET');
    expect(changes[0].json).toEqual({ Environment: { Variables: { KEEP: '1', TOKEN: 'x' } }, RevisionId: 'r1' });
    expect(changes.map((call) => `${call.method} ${call.url.pathname.split('/functions/')[1]}`)).toEqual(['PUT mailer/configuration', 'POST mailer/versions', 'PUT mailer/aliases/live']);
  });

  it('refuses more than Lambda holds, and says when a version will not see the change', async () => {
    answer = lambda({ KEEP: 'x'.repeat(4_000) });
    const target = row('aws_lambda', { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'mailer:6' });
    await expect(adapterFor('aws_lambda').apply(target, { set: [out('MORE', 'y'.repeat(200))], remove: [], dryRun: true })).rejects.toMatchObject({ key: 'env.error.lambdaSize' });
    answer = lambda({});
    expect((await adapterFor('aws_lambda').apply(target, { set: [out('MORE', 'y')], remove: [], dryRun: false })).warnings).toEqual(['env.warning.lambdaVersion']);
  });
});

describe('sending to Azure', () => {
  const at = { subscription: AZURE.subscription, group: 'shop-rg', name: 'api' };
  const uri = 'https://shop-secrets.vault.azure.net/secrets/shop-production--TOKEN/0123456789abcdef0123456789abcdef';
  const app = {
    properties: {
      configuration: { activeRevisionsMode: 'Single', secrets: [{ name: 'registry' }, { name: 'old-key' }], registries: [{ server: 'shop.azurecr.io', passwordSecretRef: 'registry' }] },
      template: { revisionSuffix: 'first', containers: [{ name: 'api', image: 'shop/api:1', env: [{ name: 'REGION', value: 'eu' }, { name: 'OLD_KEY', secretRef: 'old-key' }] }], scale: { minReplicas: 1 } },
    },
  };
  const held = [{ name: 'registry', value: 'pull' }, { name: 'old-key', value: 'was' }];
  const answers = (call: CloudCall): CloudAnswer => (call.url.pathname.endsWith('/listSecrets') ? { json: { value: held } } : call.method === 'PATCH' ? { status: 202, json: {} } : { json: app });

  it('reads the secrets of a container app as values it can compare', async () => {
    answer = answers;
    const { values } = await adapterFor('azure_container_app').read(row('azure_container_app', { type: 'azure_container_app', ...at }));
    expect(values).toMatchObject([{ name: 'REGION', kind: 'variable', value: 'eu' }, { name: 'OLD_KEY', kind: 'secret', value: 'was', print: printOf('was') }]);
  });

  it('keeps the secrets it does not own, drops the ones nobody names, and always makes a new revision', async () => {
    answer = answers;
    const target = row('azure_container_app', { type: 'azure_container_app', ...at }, { identity: 'system' });
    const input = { set: [out('TOKEN', 'x', 'secret', uri), out('API_KEY', 'y', 'secret')], remove: [{ name: 'OLD_KEY', kind: 'secret' as const }] };
    expect(await adapterFor('azure_container_app').apply(target, { ...input, dryRun: true })).toMatchObject({ detail: { validated: true }, warnings: ['env.warning.vaultAccess'] });
    expect(cloud.calls.some((call) => call.method === 'PATCH')).toBe(false);
    const sent = await adapterFor('azure_container_app').apply(target, { ...input, dryRun: false });
    expect(sent.references).toEqual(new Map([['TOKEN', uri]]));
    const { properties } = cloud.calls.find((call) => call.method === 'PATCH')!.json as { properties: { template: { revisionSuffix: string; containers: unknown[]; scale: unknown }; configuration: unknown } };
    expect(properties.configuration).toEqual({ secrets: [{ name: 'registry', value: 'pull' }, { name: 'token', keyVaultUrl: uri, identity: 'system' }, { name: 'api-key', value: 'y' }] });
    expect(properties.template).toMatchObject({ scale: { minReplicas: 1 }, containers: [{ image: 'shop/api:1', env: [{ name: 'REGION', value: 'eu' }, { name: 'TOKEN', secretRef: 'token' }, { name: 'API_KEY', secretRef: 'api-key' }] }] });
    expect(properties.template.revisionSuffix).toMatch(/^env-[a-z0-9]+$/);
  });

  it('sends a job its whole configuration, because Azure asks for it', async () => {
    const job = { properties: { configuration: { triggerType: 'Schedule', replicaTimeout: 600, scheduleTriggerConfig: { cronExpression: '0 2 * * *' }, secrets: [] }, template: { containers: [{ name: 'main' }] } } };
    answer = (call) => (call.method === 'GET' ? { json: job } : call.url.pathname.endsWith('/listSecrets') ? { json: { value: [] } } : { json: {} });
    await adapterFor('azure_container_app').apply(row('azure_container_app', { type: 'azure_container_job', ...at }), { set: [out('KEY', 'k', 'secret')], remove: [], dryRun: false });
    const change = cloud.calls.find((call) => call.method === 'PATCH')!;
    expect(change.url.pathname).toContain('/providers/Microsoft.App/jobs/api');
    expect(change.json).toEqual({ properties: { configuration: { triggerType: 'Schedule', replicaTimeout: 600, scheduleTriggerConfig: { cronExpression: '0 2 * * *' }, secrets: [{ name: 'key', value: 'k' }] }, template: { containers: [{ name: 'main', env: [{ name: 'KEY', secretRef: 'key' }] }] } } });
  });

  it('refuses two keys that would share one name', async () => {
    answer = answers;
    const target = row('azure_container_app', { type: 'azure_container_app', ...at });
    await expect(adapterFor('azure_container_app').apply(target, { set: [out('API_KEY', 'a', 'secret'), out('api_key', 'b', 'secret')], remove: [], dryRun: true })).rejects.toMatchObject({ key: 'env.error.secretNames' });
  });

  it('writes the whole map of settings of an app service, with links to Key Vault when asked', async () => {
    const settings = { WEBSITES_PORT: '8080', OLD: 'x', LINKED: vaultSetting(uri) };
    answer = (call) => ({ json: call.url.pathname.endsWith('/list') ? { properties: settings } : {} });
    const slot = row('azure_app_service', { type: 'azure_app_service', ...at, name: 'api', slot: 'staging' } as HostTarget, { secretMode: 'reference' });
    expect((await adapterFor('azure_app_service').read(slot)).values).toMatchObject([{ name: 'WEBSITES_PORT', kind: 'variable', value: '8080' }, { name: 'OLD' }, { name: 'LINKED', kind: 'secret', value: null, reference: uri }]);
    const sent = await adapterFor('azure_app_service').apply(slot, { set: [out('TOKEN', 'x', 'secret', uri), out('REGION', 'eu')], remove: [{ name: 'OLD', kind: 'variable' }], dryRun: false });
    expect(sent.references).toEqual(new Map([['TOKEN', uri]]));
    const change = cloud.calls.find((call) => call.method === 'PUT')!;
    expect(change.json).toEqual({ properties: { WEBSITES_PORT: '8080', LINKED: vaultSetting(uri), TOKEN: vaultSetting(uri), REGION: 'eu' } });
    await expect(adapterFor('azure_app_service').apply(slot, { set: [out('TOKEN', 'x', 'secret')], remove: [], dryRun: true })).rejects.toMatchObject({ key: 'env.error.keyVault' });
    const plain = row('azure_app_service', { type: 'azure_app_service', ...at } as HostTarget);
    expect((await adapterFor('azure_app_service').read(plain)).values[0]).toMatchObject({ kind: null });
  });
});
