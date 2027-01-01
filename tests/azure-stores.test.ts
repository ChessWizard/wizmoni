import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlexibleServer } from '@/core/azure/postgres';
import { coversEverything } from '@/core/azure/postgres';
import type { AzureVm } from '@/core/azure/vm';
import { vmArch } from '@/core/azure/vm';
import type { MachineConfig, PostgresConfig, RedisConfig } from '@/core/resources/kinds';
import { machineConfigSchema, postgresConfigSchema, redisConfigSchema } from '@/core/resources/kinds';
import { forgetAzureTokens } from '@/services/azure/auth';
import { hostPlatform } from '@/services/hosts/platform';
import { readMachine } from '@/services/machines/monitor';
import { forgetReads } from '@/services/platforms/cached';
import { managedRedisInstance, managedRedisMetrics } from '@/services/redis/managed';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, azureCredential, azureMonitor, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const GIB = 1024 ** 3;
const NOW = Date.parse('2026-12-30T10:00:00Z');
const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop`;
const SIZES = `/subscriptions/${AZURE.subscription}/providers/Microsoft.Compute/locations/westeurope/vmSizes`;
const sizes = { json: { value: [{ name: 'Standard_D2pds_v5', numberOfCores: 2, memoryInMB: 8192 }, { name: 'Standard_D4ds_v5', numberOfCores: 4, memoryInMB: 16_384 }] } };
const place = (name: string) => ({ subscription: AZURE.subscription, group: 'shop', name });

let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isAzureToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call, decodeURIComponent(call.url.pathname))));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAzureTokens('azure');
});

describe('a virtual machine of Azure', () => {
  const ID = `${GROUP}/providers/Microsoft.Compute/virtualMachines/db-1`;
  const NIC = `${GROUP}/providers/Microsoft.Network/networkInterfaces/db-1`;
  const machine: MachineConfig = machineConfigSchema.parse({ host: 'azure_vm', azure: place('db-1') });
  let vm: AzureVm;

  beforeEach(() => {
    vm = {
      name: 'db-1',
      location: 'westeurope',
      zones: ['2'],
      properties: {
        vmId: '7a1e…',
        hardwareProfile: { vmSize: 'Standard_D2pds_v5' },
        storageProfile: { imageReference: { offer: 'ubuntu-26_04-lts', sku: 'server' } },
        networkProfile: { networkInterfaces: [{ id: `${NIC}-old` }, { id: NIC, properties: { primary: true } }] },
        instanceView: { statuses: [{ code: 'ProvisioningState/succeeded' }, { code: 'PowerState/running', displayStatus: 'VM running' }] },
      },
    };
    answer = (call, path) => {
      if (path === ID) return { json: vm };
      if (path === NIC) return { json: { properties: { ipConfigurations: [{ properties: { privateIPAddress: '10.0.0.9' } }, { properties: { primary: true, privateIPAddress: '10.0.0.4', publicIPAddress: { properties: { ipAddress: '20.71.1.2' } } } }] } } };
      if (path === SIZES) return sizes;
      return azureMonitor(call, (name) => ({ 'Percentage CPU': [80, 40], 'Available Memory Bytes': 2 * GIB })[name]);
    };
  });

  it('is read like the agent on a machine answers', async () => {
    const { reading, cloud: about } = await readMachine(machine, 'azure');
    expect(reading).toMatchObject({ name: 'db-1', arch: 'arm64', cores: 2, cpu: { busy: 0.4 }, memory: { total: 8 * GIB, available: 2 * GIB }, disks: [] });
    expect(about).toEqual({ host: 'azure_vm', state: 'running', detail: '', size: 'Standard_D2pds_v5', zone: 'westeurope-2', privateAddress: '10.0.0.4', publicAddress: '20.71.1.2' });
    expect(cloud.calls.find((call) => call.url.pathname === ID)!.url.searchParams.get('$expand')).toBe('instanceView');
  });

  it('is shown when it is switched off, or its health extension says it is ill', async () => {
    vm.properties!.instanceView!.statuses![1] = { code: 'PowerState/deallocated', displayStatus: 'VM deallocated' };
    expect((await readMachine(machine, 'azure')).cloud).toMatchObject({ state: 'stopped', detail: 'VM deallocated' });
    vm.properties!.instanceView!.statuses![1] = { code: 'PowerState/running' };
    vm.properties!.instanceView!.vmHealth = { status: { code: 'HealthState/unhealthy' } };
    const config = redisConfigSchema.parse({ address: 'redis://10.0.0.4:6379', host: 'azure_vm', azure: place('db-1') });
    expect(await hostPlatform('redis', config, 'azure', {})).toMatchObject({ reachable: true, instances: 1, ready: false, note: { code: 'unhealthy' } });
  });

  it('is still shown when only the machine itself may be read', async () => {
    const before = answer;
    answer = (call, path) => (path === ID ? before(call, path) : { status: 403, json: { error: { code: 'AuthorizationFailed', message: 'no' } } });
    const { reading, cloud: about } = await readMachine(machine, 'azure');
    expect(about).toMatchObject({ state: 'running', privateAddress: '', publicAddress: '' });
    expect(reading).toMatchObject({ cores: 0, cpu: { busy: null }, memory: { total: null, available: null } });
  });

  it('knows the sizes with an ARM processor by their name', () => {
    expect(['Standard_D2pds_v5', 'Standard_B2pts_v2', 'Standard_E4ps_v6'].map(vmArch)).toEqual(['arm64', 'arm64', 'arm64']);
    expect(['Standard_D2ds_v5', 'Standard_B2s', 'Standard_NP10s', 'Standard_E8-4ds_v5'].map(vmArch)).toEqual(['x86_64', 'x86_64', 'x86_64', 'x86_64']);
  });
});

describe('a flexible server of Azure Database for PostgreSQL', () => {
  const ID = `${GROUP}/providers/Microsoft.DBforPostgreSQL/flexibleServers/orders`;
  const database: PostgresConfig = postgresConfigSchema.parse({ address: 'orders.postgres.database.azure.com', host: 'azure_postgres', azure: place('orders') });
  const rule = (name: string, startIpAddress: string, endIpAddress = startIpAddress) => ({ name, properties: { startIpAddress, endIpAddress } });
  let server: FlexibleServer;
  let rules: ReturnType<typeof rule>[];

  beforeEach(() => {
    rules = [rule('office', '203.0.113.7')];
    server = {
      name: 'orders',
      location: 'West Europe',
      sku: { name: 'Standard_D4ds_v5', tier: 'GeneralPurpose' },
      properties: {
        version: '18',
        minorVersion: '1',
        state: 'Ready',
        fullyQualifiedDomainName: 'orders.postgres.database.azure.com',
        storage: { storageSizeGB: 128, autoGrow: 'Enabled', type: 'PremiumV2_LRS' },
        backup: { backupRetentionDays: 7, earliestRestoreDate: '2026-12-23T10:00:00+00:00' },
        network: { publicNetworkAccess: 'Enabled' },
        highAvailability: { mode: 'ZoneRedundant', state: 'Healthy' },
        maintenanceWindow: { customWindow: 'Enabled', dayOfWeek: 0, startHour: 3, startMinute: 30 },
        replicationRole: 'Primary',
        availabilityZone: '1',
      },
    };
    answer = (call, path) => {
      if (path === ID) return { json: server };
      if (path === SIZES) return sizes;
      if (path === `${ID}/firewallRules`) return { json: { value: rules } };
      if (path === `${ID}/configurations/require_secure_transport`) return { json: { properties: { value: 'on' } } };
      return azureMonitor(call, (name) => ({ cpu_percent: 25, memory_percent: 50, storage_used: 96 * GIB })[name]);
    };
  });

  it('is shown with its machine, its storage and what Azure takes care of', async () => {
    const info = (await hostPlatform('postgres', database, 'azure', {}))!;
    expect(info).toMatchObject({ reachable: true, instances: 1, ready: true, revision: '18.1', image: 'postgres 18.1', cpuLimit: '4', memoryLimit: '16Gi', cpuUtilization: 0.25, memoryUtilization: 0.5, disk: { used: 96 * GIB, size: 128 * GIB }, note: null });
    expect(info.managed).toMatchObject({
      provider: 'azure_postgres',
      state: 'running',
      tier: 'Standard_D4ds_v5 · GeneralPurpose',
      endpoint: 'orders.postgres.database.azure.com:5432',
      highAvailability: true,
      publicAccess: true,
      openToAll: false,
      requiresTls: true,
      storage: { size: 128 * GIB, used: 96 * GIB, grows: true },
      backups: { enabled: true, keptDays: 7, restorableFrom: Date.parse('2026-12-23T10:00:00Z') },
      maintenance: { window: 'Sun 03:30 UTC' },
    });
    expect(info.instanceList![0]).toMatchObject({ cores: 1, memory: 8 * GIB, node: 'Standard_D4ds_v5 · West Europe-1' });
  });

  it('tells a server that is open to everybody, one that stopped and one that lives in a network of its own', async () => {
    rules = [rule('everybody', '0.0.0.0', '255.255.255.255')];
    expect((await hostPlatform('postgres', database, 'azure', {}))!.managed).toMatchObject({ publicAccess: true, openToAll: true });
    forgetReads();
    server.properties!.state = 'Stopped';
    expect(await hostPlatform('postgres', database, 'azure', {})).toMatchObject({ ready: false, note: { code: 'stopped', detail: 'Stopped' } });
    forgetReads();
    const asked = cloud.calls.length;
    server.properties!.network = { publicNetworkAccess: 'Disabled' };
    expect((await hostPlatform('postgres', database, 'azure', {}))!.managed).toMatchObject({ publicAccess: false, openToAll: false });
    expect(cloud.calls.slice(asked).some((call) => call.url.pathname.endsWith('/firewallRules'))).toBe(false);
  });

  it('counts two halves as everybody, and Azure’s own services as nobody else', () => {
    expect(coversEverything([rule('a', '0.0.0.0', '127.255.255.255'), rule('b', '128.0.0.0', '255.255.255.255')])).toBe(true);
    expect(coversEverything([rule('AllowAllAzureServices', '0.0.0.0')])).toBe(false);
    expect(coversEverything([rule('a', '10.0.0.0', '10.255.255.255'), rule('b', '203.0.113.0', '203.0.113.255')])).toBe(false);
    expect(coversEverything([])).toBe(false);
  });
});

describe('a cache of Azure', () => {
  const classic = `${GROUP}/providers/Microsoft.Cache/redis/shop`;
  const managed = `${GROUP}/providers/Microsoft.Cache/redisEnterprise/shop`;
  const cache: RedisConfig = redisConfigSchema.parse({ platform: 'azure_redis', azure: place('shop') });

  it('is found as an Azure Cache for Redis', async () => {
    answer = (call, path) => {
      if (path === classic) return { json: { name: 'shop', properties: { provisioningState: 'Succeeded', redisVersion: '6.0', hostName: 'shop.redis.cache.windows.net', port: 6379, sslPort: 6380, enableNonSslPort: false, sku: { name: 'Premium', family: 'P', capacity: 1 }, shardCount: 2, redisConfiguration: { 'maxmemory-policy': 'allkeys-lru', 'rdb-backup-enabled': 'true' } } } };
      return azureMonitor(call, (name) => ({ usedmemory: 3 * GIB, usedmemorypercentage: 25, connectedclients: 42, cachehits: 600, cachemisses: 60, totalcommandsprocessed: 6_000, serverLoad: 12, totalkeys: 9_000 })[name]);
    };
    expect((await managedRedisInstance(cache, 'azure', 'r1')).managed).toMatchObject({ provider: 'azure_redis', state: 'READY', tier: 'Premium P1', memorySizeGb: 12, version: '6.0', host: 'shop.redis.cache.windows.net', port: 6380, replicaCount: 1, transitEncryption: true, persistenceMode: 'RDB', policy: 'allkeys-lru', failover: true });
    expect(await managedRedisMetrics(cache, 'azure', 'r1', true)).toMatchObject({ memoryUsed: 3 * GIB, maxmemory: 12 * GIB, clients: 42, opsRate: 100, hitsRate: 10, missesRate: 1, cpuPct: 12, keys: 9_000, evictedRate: null });
  });

  it('is found as an Azure Managed Redis when there is no classic one of that name', async () => {
    answer = (call, path) => {
      if (path === managed) return { json: { name: 'shop', sku: { name: 'Balanced_B10' }, properties: { hostName: 'shop.westeurope.redis.azure.net', resourceState: 'Running', highAvailability: 'Enabled' } } };
      if (path === `${managed}/databases`) return { json: { value: [{ name: 'default', properties: { port: 10_000, clientProtocol: 'Encrypted', evictionPolicy: 'VolatileLRU', redisVersion: '7.4', persistence: { aofEnabled: true } } }] } };
      return azureMonitor(call, (name) => (name === 'usedmemory' ? GIB : undefined));
    };
    expect((await managedRedisInstance(cache, 'azure', 'r1')).managed).toMatchObject({ provider: 'azure_redis', state: 'READY', tier: 'Balanced_B10', version: '7.4', port: 10_000, transitEncryption: true, persistenceMode: 'AOF', policy: 'volatile-lru', replicaCount: 1 });
    expect(await managedRedisMetrics(cache, 'azure', 'r1', true)).toMatchObject({ memoryUsed: GIB, maxmemory: null, clients: null });
    expect(cloud.calls.filter((call) => call.url.pathname.includes('/redisEnterprise/shop/providers/Microsoft.Insights')).length).toBeGreaterThan(0);
  });

  it('says so when neither has the name', async () => {
    await expect(managedRedisInstance(cache, 'azure', 'r1')).rejects.toThrow('NotFound');
  });
});
