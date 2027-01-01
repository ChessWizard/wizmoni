import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type { CloudAnswer, CloudCall } from './helpers/fake-cloud';
import { AZURE, awsCredential, awsXml, azureCredential, ec2Xml, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const NOW = Date.parse('2026-12-30T10:00:00Z');
const ACCOUNT = '123456789012';
const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers`;
const VM = `${GROUP}/Microsoft.Compute/virtualMachines/batch-1`;

describe.skipIf(!url)('data of AWS and Azure on PostgreSQL', () => {
  process.env.DATABASE_URL = url;
  process.env.AUTH_SECRET ??= 'test-secret-test-secret';
  let prisma: typeof Client;
  let projectId: string;
  let aws: string;
  let azure: string;
  let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
  let cloud: ReturnType<typeof fakeCloud>;

  beforeAll(async () => {
    ({ prisma } = await import('@/services/db/client'));
  });
  beforeEach(async () => {
    const { encryptSecret } = await import('@/services/auth/crypto');
    const { forgetReads } = await import('@/services/platforms/cached');
    forgetReads();
    projectId = (await prisma.project.create({ data: { slug: `cloud-data-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: 'cloud data' } })).id;
    const connect = async ({ kind, name, meta }: ReturnType<typeof awsCredential>) => (await prisma.credential.create({ data: { projectId, kind, name, meta: meta as object, secret: encryptSecret('secret-for-tests') } })).id;
    aws = await connect(awsCredential('x'));
    azure = await connect(azureCredential('x'));
    answer = () => undefined;
    cloud = fakeCloud((call) => {
      if (isAzureToken(call)) return { json: { access_token: 'token', expires_in: 3600 } };
      if (call.action === 'GetCallerIdentity') return awsXml(call.action, `<Arn>arn:aws:iam::${ACCOUNT}:user/reader</Arn><UserId>U</UserId><Account>${ACCOUNT}</Account>`);
      return answer(call, decodeURIComponent(call.url.pathname));
    });
    vi.stubGlobal('fetch', cloud.fetch);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await prisma.project.delete({ where: { id: projectId } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const resource = (kind: string, name: string, credentialId: string | null, config: object) => prisma.resource.create({ data: { projectId, kind, name, credentialId, config } });
  const ec2 = () => resource('machine', 'db-1', aws, { host: 'aws_ec2', aws: { region: 'eu-central-1', name: 'i-0aa11bb22cc33dd44' } });

  it('knows the accounts a project works in, resources first', async () => {
    const { cloudAccounts } = await import('@/services/cloud/accounts');
    await resource('api', 'api', aws, { platform: 'aws_ecs', aws: { region: 'us-east-1', cluster: 'shop', name: 'api' } });
    const found = await cloudAccounts(projectId);
    expect(found.map((item) => [item.cloud, item.place, item.credentialId])).toEqual([['aws', 'us-east-1', aws], ['aws', 'eu-central-1', aws], ['azure', AZURE.subscription, azure]]);
    expect(found[0].label).toBe('Shop on AWS · us-east-1');
  });

  it('keeps the bills of AWS and Azure and gives each line to its resource', async () => {
    const { syncCostSource } = await import('@/services/costs/sync');
    const { costRows } = await import('@/services/costs/read');
    const { COST_SOURCE_SCHEMAS } = await import('@/core/costs/clouds');
    const machine = await ec2();
    const app = await resource('api', 'web', azure, { platform: 'azure_container_app', azure: { subscription: AZURE.subscription, group: 'shop', name: 'web' } });
    const metrics = (cost: string) => ({ UnblendedCost: { Amount: cost, Unit: 'USD' }, UsageQuantity: { Amount: '24', Unit: 'Hrs' } });
    answer = ({ action, json, url: { hostname } }) => {
      const byResource = JSON.stringify(json).includes('RESOURCE_ID');
      if (action.startsWith('GetCostAndUsage')) return { json: { ResultsByTime: [{ TimePeriod: { Start: '2026-12-28', End: '2026-12-29' }, Groups: JSON.stringify(json).includes('"Credit"') && !JSON.stringify(json).includes('"Not"') ? [] : [{ Keys: ['Amazon Elastic Compute Cloud - Compute', byResource ? 'i-0aa11bb22cc33dd44' : 'EUC1-BoxUsage:t3.micro'], Metrics: metrics('2.5') }] }] } };
      if (hostname !== 'management.azure.com') return undefined;
      return { json: { properties: { columns: ['Cost', 'UsageDate', 'ResourceId', 'ServiceName', 'Meter', 'ResourceLocation', 'Currency'].map((name) => ({ name })), rows: [[4, 20261228, `${GROUP}/Microsoft.App/containerApps/web`.toLowerCase(), 'Azure Container Apps', 'vCPU', 'westeurope', 'EUR']] } } };
    };
    const source = async (kind: 'aws-cost-explorer' | 'azure-cost-management', credentialId: string, over: object) => {
      const { name, credentialId: own, enabled, ...config } = COST_SOURCE_SCHEMAS[kind].parse({ name: kind, credentialId, backfillDays: 7, ...over });
      return (await prisma.costSource.create({ data: { projectId, kind, name, credentialId: own, enabled, config } })).id;
    };
    const explorer = await source('aws-cost-explorer', aws, { detail: 'resource' });
    const management = await source('azure-cost-management', azure, {});
    expect(await syncCostSource(explorer, 'auto', NOW)).toMatchObject({ error: null, from: '2026-12-23', to: '2026-12-30' });
    expect(await syncCostSource(management, 'auto', NOW)).toMatchObject({ error: null, lines: 1 });
    const { rows } = await costRows(projectId, '2026-12-20', '2026-12-30', '2026-12-30');
    expect(rows.map((row) => [row.resourceId, row.cost, row.currency, row.region])).toEqual(expect.arrayContaining([[machine.id, 2.5, 'USD', expect.any(String)], [app.id, 4, 'EUR', 'westeurope']]));
    expect(rows.reduce((sum, row) => sum + row.cost, 0)).toBe(6.5);

    answer = () => ({ status: 400, json: { __type: 'AccessDeniedException', message: 'not authorized to perform: ce:GetCostAndUsage' } });
    expect(await syncCostSource(explorer, 'full', NOW + 1)).toMatchObject({ lines: 0, error: expect.stringContaining('ce:GetCostAndUsage') });
    expect(await prisma.costLine.count({ where: { sourceId: explorer } })).toBeGreaterThan(0);
  });

  it('finds what bills without being used in every account, and keeps it while an account cannot be read', async () => {
    const { savingRows, scanSavings } = await import('@/services/costs/savings');
    const machine = await ec2();
    let refused = false;
    answer = ({ action, url: { searchParams } }, path) => {
      if (action === 'DescribeVolumes') return refused ? { status: 403, xml: '<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>no ec2:DescribeVolumes</Message></Error></Errors></Response>' } : ec2Xml(action, '<volumeSet><item><volumeId>vol-1</volumeId><size>80</size><status>available</status><createTime>2026-10-01T10:00:00.000Z</createTime><availabilityZone>eu-central-1a</availabilityZone><volumeType>gp3</volumeType></item></volumeSet>');
      if (action === 'DescribeAddresses') return ec2Xml(action, '<addressesSet/>');
      if (action === 'DescribeInstances') return ec2Xml(action, '<reservationSet><item><instancesSet><item><instanceId>i-0aa11bb22cc33dd44</instanceId><instanceState><name>stopped</name></instanceState><reason>User initiated (2026-11-01 10:00:00 GMT)</reason><instanceType>t3.micro</instanceType></item></instancesSet></item></reservationSet>');
      if (path.endsWith('/Microsoft.Compute/virtualMachines')) return { json: { value: [searchParams.has('statusOnly') ? { id: VM, properties: { instanceView: { statuses: [{ code: 'PowerState/stopped', time: '2026-11-01T10:00:00Z' }] } } } : { id: VM, name: 'batch-1', location: 'westeurope', properties: { hardwareProfile: { vmSize: 'Standard_B2s' } } }] } };
      return path.startsWith('/subscriptions/') ? { json: { value: [] } } : undefined;
    };
    expect(await scanSavings(projectId, NOW)).toMatchObject({ found: 3, errors: [] });
    const found = await savingRows(projectId);
    expect(found.map((row) => [row.kind, row.name, row.resourceId]).sort()).toEqual([['idle-disk', 'vol-1', null], ['stopped-vm', 'batch-1', null], ['stopped-vm', 'i-0aa11bb22cc33dd44', machine.id]]);
    refused = true;
    expect(await scanSavings(projectId, NOW + 1)).toMatchObject({ found: 1, errors: [{ account: 'Shop on AWS · eu-central-1', message: expect.stringContaining('DescribeVolumes') }] });
    expect(await savingRows(projectId)).toHaveLength(3);
  });

  it('counts the age of the keys it signs in with', async () => {
    const { localInventory } = await import('@/services/security/inventory');
    const items = await localInventory(projectId);
    expect(items.filter((item) => item.kind === 'secret-age').map((item) => [item.name, item.credentialId, item.account])).toEqual([['Shop on AWS', aws, expect.stringMatching(/^AKIA/)], ['Shop on Azure', azure, AZURE.client]]);
    expect(JSON.stringify(items)).not.toContain('secret-for-tests');
  });

  it('keeps an environment in a store of each cloud and sends it to what runs there', async () => {
    const { createEnvironment, environmentOf, saveStore, saveTarget } = await import('@/services/environments/manage');
    const { loadEnvironments } = await import('@/services/environments/view');
    const { accessFor } = await import('@/services/auth/claims');
    const { environmentInputSchema, storeInputSchema, targetInputSchema } = await import('@/core/environments/model');
    answer = ({ action, url: { hostname } }) => (['ListSecrets', 'DescribeParameters'].includes(action) || hostname === 'shop-secrets.vault.azure.net' ? { json: { value: [] } } : undefined);
    const store = (over: object) => storeInputSchema.parse(over);
    const secrets = await saveStore(projectId, null, store({ kind: 'aws', name: 'AWS', credentialId: aws, config: { region: 'eu-central-1', prefix: 'shop/' } }));
    const vault = await saveStore(projectId, null, store({ kind: 'azure', name: 'Key Vault', credentialId: azure, config: { vault: 'shop-secrets' } }));
    await expect(saveStore(projectId, null, store({ kind: 'aws', name: 'Wrong', credentialId: azure, config: { region: 'eu-central-1' } }))).rejects.toThrow('env.store.error.credential.aws');
    const app = await resource('api', 'web', azure, { platform: 'azure_app_service', azure: { subscription: AZURE.subscription, group: 'shop', name: 'web' } });
    const task = await resource('worker', 'nightly', aws, { platform: 'aws_ecs_task', aws: { region: 'eu-central-1', cluster: 'shop', name: 'nightly' } });
    const made = await createEnvironment(projectId, environmentInputSchema.parse({ name: 'Production', stage: 'production', storeId: secrets.id }));
    const environment = await environmentOf(projectId, made.id);
    await saveTarget(environment, null, targetInputSchema.parse({ kind: 'azure_app_service', name: 'Web', resourceId: app.id, config: {} }));
    await saveTarget(environment, null, targetInputSchema.parse({ kind: 'aws_ecs', name: 'Nightly', resourceId: task.id, config: {} }));
    await expect(saveTarget(environment, null, targetInputSchema.parse({ kind: 'aws_lambda', name: 'Wrong', resourceId: task.id, config: {} }))).rejects.toThrow('env.error.resource');
    const owner = { id: 'u1', role: 'OWNER', access: await accessFor({ role: 'OWNER' }, 'OWNER') };
    const data = await loadEnvironments({ id: projectId, slug: 'shop', name: 'Shop' }, owner, NOW);
    expect(data.stores.map((item) => [item.kind, item.name, item.place]).sort()).toEqual([['aws', 'AWS', 'eu-central-1 · shop/*'], ['azure', 'Key Vault', 'shop-secrets']]);
    expect(data.environments[0].targets.map((item) => [item.kind, item.place, item.runtime]).sort()).toEqual([['aws_ecs', 'nightly', true], ['azure_app_service', 'web', true]]);
    expect(data.choices.resources.map((item) => [item.name, item.kind]).sort()).toEqual([['nightly', 'aws_ecs'], ['web', 'azure_app_service']]);
    expect(vault.checkedAt).toBeInstanceOf(Date);
  });
});
