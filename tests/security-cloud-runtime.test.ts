import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EcsTaskDefinition } from '@/core/aws/ecs';
import type { HostTarget } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import type { CheckOutcome } from '@/core/security/checks';
import { checksForKind } from '@/core/security/checks';
import { runtimeOutcomes } from '@/core/security/runtime';
import { appFacts, appOpenToAll, azureIdentities, ecsFacts, lambdaFacts, machineOutcome, roleOutcome, siteFacts, siteOpenToAll, strongPolicies, vmFacts } from '@/core/security/runtime-clouds';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import type { Reachable } from '@/services/hosts/access';
import { gatherersFor } from '@/services/security/gather';
import { runtimeRead } from '@/services/security/runtime-reads';
import type { CloudAnswer, CloudCall } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

vi.mock('@/services/db/client', () => ({ prisma: { get credential() { return credentialTable([awsCredential('aws'), azureCredential('azure')]).credential; } } }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const REGION = 'eu-central-1';
const OWNER = '8e3af657-a8ff-443c-a75c-2fe8c4bcb635';
const READER = 'acdd72a7-3385-48ef-bd42-f606fba81ae7';
const IMAGE = '111122223333.dkr.ecr.eu-central-1.amazonaws.com/orders';

const find = (list: readonly CheckOutcome[], key: string) => list.find((item) => item.key === key)!;
const states = (list: readonly CheckOutcome[]) => Object.fromEntries(list.map((item) => [item.key.replace('security.', ''), item.state]));
const reason = (outcome: CheckOutcome) => (outcome.state === 'skip' ? outcome.reason : null);

function cloudWith(answer: (call: CloudCall) => CloudAnswer | undefined) {
  const cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
  return cloud;
}

const target = (host: HostTarget, kind: ResourceKind = 'worker'): Reachable =>
  ({ id: 'r1', name: 'Orders', kind, config: {}, secret: {}, credentialId: host.type.startsWith('aws') ? 'aws' : 'azure', host, docker: null, kube: null, platformSecret: {}, product: null, resource: {} }) as unknown as Reachable;

async function read(host: HostTarget, kind?: ResourceKind) {
  const found = await runtimeRead(target(host, kind));
  if (!found || found === 'managed') throw new Error(`nothing read: ${found}`);
  return found;
}

const definition = (over: EcsTaskDefinition = {}): EcsTaskDefinition => ({ family: 'orders', networkMode: 'awsvpc', compatibilities: ['EC2', 'FARGATE'], requiresCompatibilities: ['FARGATE'], memory: '1024', containerDefinitions: [{ name: 'api', image: `${IMAGE}:latest`, environment: [{ name: 'DATABASE_PASSWORD', value: 'plain' }, { name: 'LOG_LEVEL', value: 'info' }], secrets: [{ name: 'STRIPE_KEY', valueFrom: 'arn:aws:secretsmanager:eu-central-1:111122223333:secret:orders' }] }], ...over });

beforeEach(() => {
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});
afterEach(() => vi.unstubAllGlobals());

describe('containers of the clouds', () => {
  it('judges a task on Fargate only by what its owner can change', () => {
    const [facts] = ecsFacts(definition());
    expect(facts).toMatchObject({ platform: 'aws_ecs', name: 'api', user: null, privileged: false, memoryLimit: true, published: [], gainsRights: null, plainSecrets: ['DATABASE_PASSWORD'], writableRoot: true });
    const found = runtimeOutcomes('worker', [facts]);
    expect(states(found)).toMatchObject({ 'container.privileged': 'pass', 'container.env': 'fail', 'container.image': 'fail', 'container.writable': 'fail', 'container.privilege_gain': 'skip', 'container.ports': 'pass', 'container.limits': 'pass' });
    expect(reason(find(found, 'security.container.privilege_gain'))).toBe('platform');
  });

  it('sees host networks, host folders, extra rights and fixed ports of a task on own machines', () => {
    const [facts, second] = ecsFacts(
      definition({
        networkMode: 'host',
        pidMode: 'host',
        ipcMode: 'host',
        requiresCompatibilities: ['EC2'],
        memory: undefined,
        volumes: [{ name: 'docker', host: { sourcePath: '/var/run/docker.sock' } }, { name: 'scratch' }],
        containerDefinitions: [
          { name: 'agent', image: 'acme/agent@sha256:abc', user: 'root', privileged: true, memory: 256, mountPoints: [{ sourceVolume: 'docker' }, { sourceVolume: 'scratch' }], linuxParameters: { capabilities: { add: ['SYS_ADMIN'] } }, dockerSecurityOptions: ['no-new-privileges'], readonlyRootFilesystem: true },
          { name: 'side', image: 'acme/side:1.4', dockerSecurityOptions: ['apparmor:unconfined'] },
        ],
      } as EcsTaskDefinition),
    );
    expect(facts).toMatchObject({ user: 'root', privileged: true, hostNetwork: true, hostPid: true, hostPaths: ['/var/run/docker.sock'], capabilities: ['SYS_ADMIN'], memoryLimit: true, gainsRights: false, writableRoot: false, shares: ['host network', 'host IPC'] });
    expect(second).toMatchObject({ memoryLimit: false, gainsRights: true, unconfined: true });
    const found = runtimeOutcomes('worker', [facts, second]);
    expect(find(found, 'security.container.privileged').severity).toBe('CRIT');
    expect(states(found)).toMatchObject({ 'container.namespaces': 'fail', 'container.limits': 'fail', 'container.privilege_gain': 'fail', 'container.image': 'pass' });
    const [bridge] = ecsFacts(definition({ networkMode: 'bridge', requiresCompatibilities: ['EC2'], containerDefinitions: [{ name: 'db', image: 'postgres:18.1', portMappings: [{ containerPort: 5432, hostPort: 5432 }, { containerPort: 9187, hostPort: 0 }] }] }));
    expect(bridge.published).toEqual([{ port: 5432, inside: 5432, address: '0.0.0.0' }]);
  });

  it('takes the digest AWS keeps for a function, and has no image for one without a container', () => {
    const [packed] = lambdaFacts({ Configuration: { FunctionName: 'orders', Environment: { Variables: { API_KEY: 'plain', REGION: 'eu' } } }, Code: { ImageUri: `${IMAGE}:latest`, ResolvedImageUri: `${IMAGE}@sha256:abc` } });
    expect(packed).toMatchObject({ image: `${IMAGE}@sha256:abc`, plainSecrets: ['API_KEY'] });
    expect(states(runtimeOutcomes('worker', [packed]))).toMatchObject({ 'container.image': 'pass', 'container.env': 'fail', 'container.privileged': 'skip' });
    const [zip] = lambdaFacts({ Configuration: { FunctionName: 'orders', Runtime: 'nodejs22.x' } });
    expect(reason(find(runtimeOutcomes('worker', [zip]), 'security.container.image'))).toBe('notApplicable');
  });

  it('leaves references to a store out of the settings written as plain values', () => {
    const facts = appFacts({ initContainers: [{ name: 'migrate', image: 'acme/orders:1.2' }], containers: [{ name: 'api', image: 'acme/orders', env: [{ name: 'DATABASE_PASSWORD', secretRef: 'database-password' }, { name: 'API_TOKEN', value: 'plain' }] }] });
    expect(facts.map((item) => [item.name, item.plainSecrets])).toEqual([['migrate', []], ['api', ['API_TOKEN']]]);
    expect(find(runtimeOutcomes('worker', facts), 'security.container.image').evidence).toEqual({ images: ['acme/orders'] });
    const [site] = siteFacts({ name: 'orders' }, { linuxFxVersion: 'NODE|22-lts' }, { DATABASE_PASSWORD: '@Microsoft.KeyVault(VaultName=shop;SecretName=database)', STRIPE_SECRET: 'plain', WEBSITE_TIME_ZONE: 'UTC' });
    expect(site).toMatchObject({ image: '', plainSecrets: ['STRIPE_SECRET'] });
    expect(siteFacts({ name: 'orders' }, { linuxFxVersion: 'DOCKER|acme.azurecr.io/orders:latest' }, {})[0].image).toBe('acme.azurecr.io/orders:latest');
  });
});

describe('identities, doors and machines of the clouds', () => {
  it('knows the policies that open a whole account', () => {
    expect(strongPolicies(['arn:aws:iam::aws:policy/AdministratorAccess', 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess', 'arn:aws:iam::111122223333:policy/AdministratorAccess', 'arn:aws-cn:iam::aws:policy/IAMFullAccess'])).toEqual(['AdministratorAccess', 'IAMFullAccess']);
    expect(roleOutcome('orders', ['AdministratorAccess'])).toMatchObject({ state: 'fail', severity: 'WARN', params: { account: 'orders (AdministratorAccess)' }, evidence: { account: 'orders', roles: ['AdministratorAccess'] } });
    expect([roleOutcome('orders', []).state, roleOutcome('', []).state, reason(roleOutcome('orders', null))]).toEqual(['pass', 'pass', 'privilege']);
  });

  it('finds every identity of an Azure resource', () => {
    expect(azureIdentities({ name: 'orders', identity: { principalId: 'own', userAssignedIdentities: { '/subscriptions/s/resourceGroups/shop/providers/Microsoft.ManagedIdentity/userAssignedIdentities/shared': { principalId: 'other' } } } })).toEqual([{ id: 'own', name: 'orders' }, { id: 'other', name: 'shared' }]);
    expect(azureIdentities({ name: 'orders' })).toEqual([]);
  });

  it('calls a door open only when nothing stands in front of it', () => {
    const app = (ingress: object | undefined) => appOpenToAll({ properties: { configuration: { ingress } } } as never);
    expect([app({ external: true }), app({ external: true, ipSecurityRestrictions: [{ action: 'Allow', ipAddressRange: '203.0.113.0/24' }] }), app({ external: true, ipSecurityRestrictions: [{ action: 'Deny', ipAddressRange: '203.0.113.9/32' }] }), app({ external: false }), app(undefined)]).toEqual([true, false, true, false, false]);
    const allowed = { action: 'Allow', ipAddress: '203.0.113.0/24' };
    expect([siteOpenToAll({}), siteOpenToAll({ ipSecurityRestrictions: [{ action: 'Allow', ipAddress: 'Any' }] } as never), siteOpenToAll({ ipSecurityRestrictions: [allowed] } as never), siteOpenToAll({ publicNetworkAccess: 'Disabled' } as never), siteOpenToAll({ ipSecurityRestrictionsDefaultAction: 'Deny' } as never)]).toEqual([true, true, false, false, false]);
  });

  it('grades an Azure machine by how one gets in', () => {
    const vm = (password: boolean, secure?: boolean) => ({ id: '/vm', name: 'shop-db-1', properties: { osProfile: { linuxConfiguration: { disablePasswordAuthentication: !password } }, securityProfile: { uefiSettings: { secureBootEnabled: secure } } } }) as never;
    expect(machineOutcome('postgres', vmFacts(vm(true, false), '203.0.113.9'))).toMatchObject({ state: 'fail', severity: 'WARN', params: { name: 'shop-db-1', items: 'disablePasswordAuthentication=false, secureBootEnabled=false, public IP 203.0.113.9' }, evidence: { cloud: 'azure', passwords: true, secureBoot: false, outside: ['203.0.113.9'] } });
    expect(machineOutcome('api', vmFacts(vm(true), ''))).toMatchObject({ state: 'fail', severity: 'INFO' });
    expect(machineOutcome('api', vmFacts(vm(false), '203.0.113.9')).state).toBe('pass');
  });
});

describe('reading how AWS runs a resource', () => {
  const xml = (name: string, inner: string) => `<${name}Response><${name}Result>${inner}</${name}Result></${name}Response>`;
  const attached = (...names: string[]) => xml('ListAttachedRolePolicies', `<AttachedPolicies>${names.map((name) => `<member><PolicyArn>arn:aws:iam::aws:policy/${name}</PolicyArn><PolicyName>${name}</PolicyName></member>`).join('')}</AttachedPolicies>`);

  it('reads the task definition of a service and the rights of its role', async () => {
    const cloud = cloudWith((call) => {
      if (call.action === 'DescribeServices') return { json: { services: [{ serviceName: 'orders', status: 'ACTIVE', launchType: 'FARGATE', taskDefinition: `arn:aws:ecs:${REGION}:111122223333:task-definition/orders:7` }] } };
      if (call.action === 'DescribeTaskDefinition') return { json: { taskDefinition: definition({ taskRoleArn: 'arn:aws:iam::111122223333:role/service/orders-task' }) } };
      if (call.action === 'ListAttachedRolePolicies') return { xml: attached('AdministratorAccess') };
      return undefined;
    });
    const { facts, extra } = await read({ type: 'aws_ecs', region: REGION, cluster: 'shop', name: 'orders' });
    expect(facts.map((item) => item.name)).toEqual(['api']);
    expect(find(extra, 'security.run.identity')).toMatchObject({ state: 'fail', params: { account: 'orders-task (AdministratorAccess)' } });
    expect(reason(find(extra, 'security.kubernetes.network'))).toBe('platform');
    expect(cloud.of('ListAttachedRolePolicies')[0].form.get('RoleName')).toBe('orders-task');
  });

  it('says that it may not look when the rights of a role are out of reach', async () => {
    cloudWith((call) => (call.action === 'DescribeTaskDefinition' ? { json: { taskDefinition: definition({ taskRoleArn: 'arn:aws:iam::111122223333:role/nightly' }) } } : { status: 403, xml: '<ErrorResponse><Error><Code>AccessDenied</Code><Message>no</Message></Error></ErrorResponse>' }));
    const { extra } = await read({ type: 'aws_ecs_task', region: REGION, cluster: 'shop', name: 'nightly' });
    expect(reason(find(extra, 'security.run.identity'))).toBe('privilege');
  });

  it('notices a function anyone can call through its address', async () => {
    const answers = (AuthType: string) => cloudWith((call) => {
      if (call.url.pathname.endsWith('/urls')) return { json: { FunctionUrlConfigs: [{ FunctionUrl: 'https://abc.lambda-url.eu-central-1.on.aws/', AuthType }] } };
      if (call.url.pathname.includes('/functions/orders')) return { json: { Configuration: { FunctionName: 'orders', Role: 'arn:aws:iam::111122223333:role/orders' }, Code: {} } };
      return call.action === 'ListAttachedRolePolicies' ? { xml: attached('AmazonS3ReadOnlyAccess') } : undefined;
    });
    const host = { type: 'aws_lambda', region: REGION, cluster: '', name: 'orders' } as const;
    answers('NONE');
    const open = await read(host);
    expect(states(open.extra)).toEqual({ 'run.identity': 'pass', 'kubernetes.network': 'skip', 'run.public': 'fail' });
    answers('AWS_IAM');
    expect(find((await read(host)).extra, 'security.run.public').state).toBe('pass');
    expect((await read(host, 'api')).extra.map((item) => item.key)).not.toContain('security.run.public');
  });

  it('reads the metadata service, the address and the role of a machine', async () => {
    cloudWith((call) => {
      if (call.action === 'DescribeInstances') return { xml: `<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-0123456789abcdef0</instanceId><instanceState><name>running</name></instanceState><ipAddress>203.0.113.9</ipAddress><iamInstanceProfile><arn>arn:aws:iam::111122223333:instance-profile/shop-db</arn></iamInstanceProfile><metadataOptions><httpTokens>optional</httpTokens><httpEndpoint>enabled</httpEndpoint></metadataOptions><tagSet><item><key>Name</key><value>shop-db-1</value></item></tagSet></item></instancesSet></item></reservationSet></DescribeInstancesResponse>` };
      if (call.action === 'GetInstanceProfile') return { xml: xml('GetInstanceProfile', '<InstanceProfile><Roles><member><RoleName>shop-db-role</RoleName></member></Roles></InstanceProfile>') };
      return call.action === 'ListAttachedRolePolicies' ? { xml: attached('PowerUserAccess') } : undefined;
    });
    const { facts, extra } = await read({ type: 'aws_ec2', region: REGION, cluster: '', name: 'i-0123456789abcdef0' }, 'postgres');
    expect(facts).toEqual([]);
    expect(find(extra, 'security.instance.settings')).toMatchObject({ state: 'fail', severity: 'WARN', params: { name: 'shop-db-1', items: 'IMDSv1 (HttpTokens=optional), public IP 203.0.113.9' }, evidence: { cloud: 'aws', id: 'i-0123456789abcdef0', oldMetadata: true } });
    expect(find(extra, 'security.run.identity').params.account).toBe('shop-db-role (PowerUserAccess)');
  });

  it('checks a machine of its own only where a cloud runs it', async () => {
    cloudWith((call) => (call.action === 'DescribeInstances' ? { xml: '<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-0123456789abcdef0</instanceId><ipAddress>203.0.113.9</ipAddress><metadataOptions><httpTokens>required</httpTokens><httpEndpoint>enabled</httpEndpoint></metadataOptions></item></instancesSet></item></reservationSet></DescribeInstancesResponse>' } : undefined));
    const chosen = new Set(checksForKind('machine').map((check) => check.key));
    expect([...chosen]).toEqual(['security.run.identity', 'security.instance.settings']);
    const scan = async (host: HostTarget) => {
      const { run } = gatherersFor('machine').find((gatherer) => gatherer.keys.includes('security.instance.settings'))!;
      return (await run({ target: target(host, 'machine'), now: 0, depth: 'standard', marker: 'test', chosen })).filter((outcome) => chosen.has(outcome.key));
    };
    expect(states(await scan({ type: 'aws_ec2', region: REGION, cluster: '', name: 'i-0123456789abcdef0' }))).toEqual({ 'instance.settings': 'pass', 'run.identity': 'pass' });
    expect((await scan({ type: 'none' })).map(reason)).toEqual(['notApplicable', 'notApplicable']);
  });

  it('leaves alone what the cloud keeps out of reach', async () => {
    cloudWith(() => undefined);
    expect(await runtimeRead(target({ type: 'aws_rds', region: REGION, cluster: '', name: 'shop' }, 'postgres'))).toBe('managed');
    expect(await runtimeRead(target({ type: 'azure_redis', subscription: AZURE.subscription, group: 'shop', name: 'cache' }, 'redis'))).toBe('managed');
    expect(await runtimeRead(target({ type: 'none' }))).toBeNull();
  });
});

describe('reading how Azure runs a resource', () => {
  const place = { subscription: AZURE.subscription, group: 'shop', name: 'orders' };
  const roles = (id: string, role: string) => ({ json: { value: [{ id: `/assignments/${id}`, properties: { scope: `/subscriptions/${AZURE.subscription}`, roleDefinitionId: `/providers/Microsoft.Authorization/roleDefinitions/${role}`, principalId: id } }] } });
  const azure = (answer: (path: string, call: CloudCall) => CloudAnswer | undefined) => cloudWith((call) => (call.url.pathname.endsWith('/oauth2/v2.0/token') ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call.url.pathname, call)));

  it('asks whether an app lets people in without a sign-in', async () => {
    const app = { id: `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/Microsoft.App/containerApps/orders`, name: 'orders', identity: { principalId: 'principal' }, properties: { configuration: { ingress: { external: true } }, template: { containers: [{ name: 'api', image: 'acme/orders:1.2' }] } } };
    const answers = (signIn: CloudAnswer) => azure((path) => {
      if (path.endsWith('/authConfigs/current')) return signIn;
      if (path.endsWith('/roleAssignments')) return roles('principal', OWNER);
      return path.endsWith('/containerApps/orders') ? { json: app } : undefined;
    });
    const host = { type: 'azure_container_app', ...place } as const;
    const cloud = answers({ status: 404, json: { error: { code: 'NotFound', message: 'none' } } });
    const open = await read(host);
    expect(states(open.extra)).toEqual({ 'run.identity': 'fail', 'kubernetes.network': 'skip', 'run.public': 'fail' });
    expect(find(open.extra, 'security.run.identity').evidence).toEqual({ account: 'orders', roles: ['Owner'], principal: 'principal' });
    expect(cloud.calls.find((call) => call.url.pathname.endsWith('/roleAssignments'))!.url.searchParams.get('$filter')).toBe("principalId eq 'principal'");
    answers({ json: { properties: { platform: { enabled: true }, globalValidation: { unauthenticatedClientAction: 'RedirectToLoginPage' } } } });
    expect(find((await read(host)).extra, 'security.run.public').state).toBe('pass');
    answers({ json: { properties: { platform: { enabled: true }, globalValidation: { unauthenticatedClientAction: 'AllowAnonymous' } } } });
    expect(find((await read(host)).extra, 'security.run.public').state).toBe('fail');
    answers({ status: 403, json: { error: { code: 'AuthorizationFailed', message: 'no' } } });
    expect(find((await read(host)).extra, 'security.run.public').state).toBe('skip');
  });

  it('reads an app of App Service, and says so when its settings are out of reach', async () => {
    const answers = (settings: CloudAnswer) => azure((path) => {
      if (path.endsWith('/config/appsettings/list')) return settings;
      if (path.endsWith('/config/authsettingsV2')) return { json: { properties: { platform: { enabled: false } } } };
      if (path.endsWith('/config/web')) return { json: { properties: { linuxFxVersion: 'NODE|22-lts' } } };
      if (path.endsWith('/roleAssignments')) return roles('principal', READER);
      return path.endsWith('/sites/orders') ? { json: { name: 'orders', kind: 'app,linux', identity: { principalId: 'principal' } } } : undefined;
    });
    const host = { type: 'azure_app_service', ...place } as const;
    answers({ json: { properties: { STRIPE_SECRET: 'plain' } } });
    const found = await read(host);
    expect(found.facts[0].plainSecrets).toEqual(['STRIPE_SECRET']);
    expect(states(found.extra)).toEqual({ 'run.identity': 'pass', 'kubernetes.network': 'skip', 'run.public': 'fail' });
    answers({ status: 403, json: { error: { code: 'AuthorizationFailed', message: 'no' } } });
    expect(reason(find((await read(host)).extra, 'security.container.env'))).toBe('privilege');
  });

  it('reads how one signs in to a machine, and its address', async () => {
    const card = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/Microsoft.Network/networkInterfaces/orders`;
    azure((path) => {
      if (path === card) return { json: { properties: { ipConfigurations: [{ properties: { primary: true, privateIPAddress: '10.0.0.4', publicIPAddress: { properties: { ipAddress: '203.0.113.9' } } } }] } } };
      return path.endsWith('/virtualMachines/orders') ? { json: { id: '/vm', name: 'orders', properties: { osProfile: { linuxConfiguration: { disablePasswordAuthentication: false } }, networkProfile: { networkInterfaces: [{ id: card }] } } } } : undefined;
    });
    const { extra } = await read({ type: 'azure_vm', ...place }, 'redis');
    expect(find(extra, 'security.instance.settings')).toMatchObject({ state: 'fail', severity: 'WARN', params: { items: 'disablePasswordAuthentication=false, public IP 203.0.113.9' } });
    expect(find(extra, 'security.run.identity')).toMatchObject({ state: 'pass', evidence: { account: '' } });
  });

  it('reads a job without looking for a door', async () => {
    azure((path) => (path.endsWith('/jobs/orders') ? { json: { name: 'orders', properties: { template: { containers: [{ name: 'job', image: 'acme/job' }] } } } } : undefined));
    const { facts, extra } = await read({ type: 'azure_container_job', ...place });
    expect(facts.map((item) => item.image)).toEqual(['acme/job']);
    expect(states(extra)).toEqual({ 'run.identity': 'pass', 'kubernetes.network': 'skip' });
  });
});
