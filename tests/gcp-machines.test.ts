import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudSqlInstance } from '@/core/gcp/cloud-sql';
import { cloudSqlVersion, tierSize } from '@/core/gcp/cloud-sql';
import type { GceInstance } from '@/core/gcp/compute';
import type { MachineConfig, PostgresConfig } from '@/core/resources/kinds';
import { machineConfigSchema, postgresConfigSchema } from '@/core/resources/kinds';
import { hostPlatform } from '@/services/hosts/platform';
import { readMachine } from '@/services/machines/monitor';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { cloudMonitoring, credentialTable, fakeCloud, googleCredential, isGoogleToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const GIB = 1024 ** 3;
const NOW = Date.parse('2026-12-30T10:00:00Z');
let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, googleCredential('google'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isGoogleToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a machine of Compute Engine', () => {
  const machine: MachineConfig = machineConfigSchema.parse({ host: 'gce', gce: { project: 'acme-shop', zone: 'europe-west3-b', instance: 'db-1' } });
  let instance: GceInstance;
  let agent: boolean;

  beforeEach(() => {
    agent = true;
    instance = {
      id: '4815162342',
      name: 'db-1',
      status: 'RUNNING',
      machineType: 'https://www.googleapis.com/compute/v1/projects/acme-shop/zones/europe-west3-b/machineTypes/c4a-standard-2',
      zone: 'https://www.googleapis.com/compute/v1/projects/acme-shop/zones/europe-west3-b',
      lastStartTimestamp: '2026-12-29T02:00:00.000-08:00',
      networkInterfaces: [{ networkIP: '10.156.0.4', accessConfigs: [{ natIP: '34.89.1.2' }] }],
      disks: [{ boot: true, deviceName: 'db-1', diskSizeGb: '50', licenses: ['https://www.googleapis.com/compute/v1/projects/ubuntu-os-cloud/global/licenses/ubuntu-2604-lts'] }],
    };
    answer = (call) => {
      if (call.url.pathname.endsWith('/instances/db-1')) return { json: instance };
      if (call.url.pathname.endsWith('/machineTypes/c4a-standard-2')) return { json: { guestCpus: 2, memoryMb: 8192, architecture: 'ARM64' } };
      return cloudMonitoring(call, (type) => {
        if (type === 'compute.googleapis.com/instance/cpu/utilization') return 0.3;
        if (type === 'compute.googleapis.com/instance/memory/balloon/ram_used') return 3 * GIB;
        if (!agent) return undefined;
        if (type === 'agent.googleapis.com/memory/percent_used') return 50;
        if (type === 'agent.googleapis.com/disk/percent_used') return [{ labels: { device: '/dev/sda1' }, value: 80 }, { labels: { device: '/dev/loop3' }, value: 100 }];
        return type === 'agent.googleapis.com/disk/bytes_used' ? [{ labels: { device: '/dev/sda1' }, value: 50 * GIB }] : undefined;
      });
    };
  });

  it('is read like the agent on a machine answers', async () => {
    const { reading, cloud: about } = await readMachine(machine, 'google');
    expect(reading).toMatchObject({ name: 'db-1', kernel: 'ubuntu-2604-lts', arch: 'arm64', cores: 2, uptimeSec: 86_400, cpu: { busy: 0.3 }, memory: { total: 8 * GIB, available: 4 * GIB } });
    expect(reading.disks.map((disk) => [disk.name, disk.total, Math.round(disk.free / GIB)])).toEqual([['/dev/sda1', 50 * GIB, 10]]);
    expect(about).toEqual({ host: 'gce', state: 'running', detail: '', size: 'c4a-standard-2', zone: 'europe-west3-b', privateAddress: '10.156.0.4', publicAddress: '34.89.1.2' });
  });

  it('gets its memory from the hypervisor when no agent runs in it, and no disk that nobody measured', async () => {
    agent = false;
    const { reading } = await readMachine(machine, 'google');
    expect(reading).toMatchObject({ memory: { total: 8 * GIB, available: 5 * GIB }, disks: [] });
  });

  it('is not measured while it is off, and tells why it is', async () => {
    instance = { ...instance, status: 'TERMINATED', statusMessage: 'preempted' };
    const { reading, cloud: about } = await readMachine(machine, 'google');
    expect(about).toMatchObject({ state: 'stopped', detail: 'TERMINATED: preempted' });
    expect(reading).toMatchObject({ uptimeSec: null, cpu: { busy: null } });
    expect(cloud.calls.some((call) => call.url.hostname === 'monitoring.googleapis.com')).toBe(false);
  });
});

describe('a database of Cloud SQL', () => {
  const database: PostgresConfig = postgresConfigSchema.parse({ address: '10.20.0.3', host: 'cloud_sql', cloudSql: { project: 'acme-shop', instance: 'orders' } });
  let instance: CloudSqlInstance;

  beforeEach(() => {
    instance = {
      name: 'orders',
      state: 'RUNNABLE',
      databaseVersion: 'POSTGRES_18',
      databaseInstalledVersion: 'POSTGRES_18_1',
      region: 'europe-west3',
      gceZone: 'europe-west3-a',
      secondaryGceZone: 'europe-west3-b',
      connectionName: 'acme-shop:europe-west3:orders',
      replicaNames: ['orders-read'],
      maintenanceVersion: 'POSTGRES_18_1.R20261101.00_00',
      availableMaintenanceVersions: ['POSTGRES_18_1.R20261201.00_00'],
      scheduledMaintenance: { startTime: '2027-01-04T02:00:00Z' },
      ipAddresses: [{ type: 'PRIMARY', ipAddress: '34.1.2.3' }, { type: 'PRIVATE', ipAddress: '10.20.0.3' }],
      settings: {
        tier: 'db-custom-2-7680',
        availabilityType: 'REGIONAL',
        activationPolicy: 'ALWAYS',
        dataDiskSizeGb: '100',
        dataDiskType: 'PD_SSD',
        storageAutoResize: true,
        storageAutoResizeLimit: '500',
        deletionProtectionEnabled: true,
        maintenanceWindow: { day: 7, hour: 3 },
        ipConfiguration: { ipv4Enabled: true, sslMode: 'ENCRYPTED_ONLY', authorizedNetworks: [{ value: '203.0.113.0/24' }] },
        backupConfiguration: { enabled: true, pointInTimeRecoveryEnabled: true, transactionLogRetentionDays: 7 },
      },
    };
    answer = (call) => {
      if (call.url.pathname === '/v1/projects/acme-shop/instances/orders') return { json: instance };
      return cloudMonitoring(call, (type, filter) => {
        if (!filter.includes('database_id="acme-shop:orders"')) return undefined;
        const name = type.replace('cloudsql.googleapis.com/database/', '');
        return ({ 'cpu/utilization': 0.4, 'cpu/reserved_cores': 2, 'memory/usage': 3 * GIB, 'memory/quota': 7.5 * GIB, 'disk/bytes_used': 60 * GIB, 'disk/quota': 120 * GIB } as Record<string, number>)[name];
      });
    };
  });

  it('is shown with its instance, its storage and what Google takes care of', async () => {
    const info = (await hostPlatform('postgres', database, 'google', {}))!;
    expect(info).toMatchObject({ reachable: true, instances: 1, ready: true, revision: '18', image: 'postgres 18', cpuLimit: '2', memoryLimit: '7680Mi', cpuUtilization: 0.4, memoryUtilization: 0.4, disk: { used: 60 * GIB, size: 120 * GIB }, note: null });
    expect(info.managed).toMatchObject({
      provider: 'cloud_sql',
      endpoint: '10.20.0.3',
      highAvailability: true,
      replicas: 1,
      publicAccess: true,
      openToAll: false,
      requiresTls: true,
      deletionProtection: true,
      storage: { size: 120 * GIB, used: 60 * GIB, most: 500 * GIB, grows: true },
      backups: { enabled: true, keptDays: 7 },
      maintenance: { window: 'Sun 03:00 UTC', pending: ['POSTGRES_18_1.R20261201.00_00'], start: Date.parse('2027-01-04T02:00:00Z') },
    });
    expect(info.instanceList![0]).toMatchObject({ image: 'postgres 18.1', cores: 0.8, memoryLimit: 7.5 * GIB, node: 'db-custom-2-7680 · europe-west3-a · europe-west3-b' });
  });

  it('tells a database that was switched off, one whose disk is full and one that is open to everybody', async () => {
    instance.settings!.activationPolicy = 'NEVER';
    expect(await hostPlatform('postgres', database, 'google', {})).toMatchObject({ ready: false, note: { code: 'stopped', detail: 'STOPPED' } });
    forgetReads();
    instance.settings!.activationPolicy = 'ALWAYS';
    instance.outOfDiskReport = { sqlOutOfDiskState: 'SOFT_SHUTDOWN' };
    expect(await hostPlatform('postgres', database, 'google', {})).toMatchObject({ ready: false, note: { code: 'stopped', detail: expect.stringContaining('its disk is full') } });
    forgetReads();
    instance.settings!.ipConfiguration = { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0' }] };
    expect((await hostPlatform('postgres', database, 'google', {}))!.managed).toMatchObject({ openToAll: true, requiresTls: false });
  });

  it('is shown by what its tier says when nothing may be measured', async () => {
    const before = answer;
    answer = (call) => (call.url.hostname === 'monitoring.googleapis.com' ? { status: 403, json: { error: { code: 403, message: 'Permission monitoring.timeSeries.list denied', status: 'PERMISSION_DENIED' } } } : before(call));
    const info = (await hostPlatform('postgres', database, 'google', {}))!;
    expect(info).toMatchObject({ reachable: true, ready: true, cpuLimit: '2', memoryLimit: '7680Mi', cpuUtilization: null });
    expect(info.disk).toBeUndefined();
    expect(info.managed!.storage).toMatchObject({ size: 100 * GIB, used: null });
  });

  it('reads versions and tiers by their names', () => {
    expect(['POSTGRES_18', 'POSTGRES_9_6', undefined].map(cloudSqlVersion)).toEqual(['18', '9.6', null]);
    expect(['db-custom-4-15360', 'db-perf-optimized-N-8', 'db-f1-micro'].map(tierSize)).toEqual([{ cores: 4, memory: 15 * GIB }, { cores: 8, memory: null }, { cores: null, memory: null }]);
  });
});
