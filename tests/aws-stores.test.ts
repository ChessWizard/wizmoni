import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineConfig, PostgresConfig, RedisConfig } from '@/core/resources/kinds';
import { machineConfigSchema, postgresConfigSchema, redisConfigSchema } from '@/core/resources/kinds';
import { forgetAwsKeys } from '@/services/aws/auth';
import { hostPlatform } from '@/services/hosts/platform';
import { readMachine } from '@/services/machines/monitor';
import { forgetReads } from '@/services/platforms/cached';
import { managedRedisInstance, managedRedisMetrics } from '@/services/redis/managed';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { awsCredential, awsXml, awsXmlError, cloudWatch, credentialTable, ec2Xml, fakeCloud } from './helpers/fake-cloud';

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
  rows.splice(0, rows.length, awsCredential('aws'));
  answer = () => undefined;
  cloud = fakeCloud((call) => answer(call));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
});

const size = (cores: number, mib: number) => `<instanceTypeSet><item><vCpuInfo><defaultVCpus>${cores}</defaultVCpus></vCpuInfo><memoryInfo><sizeInMiB>${mib}</sizeInMiB></memoryInfo></item></instanceTypeSet>`;

describe('a machine of EC2', () => {
  const machine = (name: string): MachineConfig => machineConfigSchema.parse({ host: 'aws_ec2', aws: { region: 'eu-central-1', name } });
  const instance = (id: string, state = 'running', over = '') => `<item><instanceId>${id}</instanceId><instanceState><name>${state}</name></instanceState><instanceType>m7g.large</instanceType><launchTime>2026-12-29T10:00:00.000Z</launchTime><placement><availabilityZone>eu-central-1b</availabilityZone></placement><privateIpAddress>10.0.2.9</privateIpAddress><ipAddress>3.120.1.2</ipAddress><architecture>arm64</architecture><rootDeviceName>/dev/xvda</rootDeviceName><blockDeviceMapping><item><deviceName>/dev/xvda</deviceName><ebs><volumeId>vol-1</volumeId></ebs></item></blockDeviceMapping><tagSet><item><key>Name</key><value>db-1</value></item></tagSet><platformDetails>Linux/UNIX</platformDetails>${over}</item>`;
  let instances: string[];
  let status: string;
  let agent: boolean;

  beforeEach(() => {
    instances = [instance('i-0a1b2c3d4e5f60718')];
    status = '';
    agent = true;
    answer = (call) => {
      const { action, json } = call;
      if (action === 'DescribeInstances') return ec2Xml(action, `<reservationSet>${instances.map((item) => `<item><instancesSet>${item}</instancesSet></item>`).join('')}</reservationSet>`);
      if (action === 'DescribeInstanceTypes') return ec2Xml(action, size(2, 8192));
      if (action === 'DescribeInstanceStatus') return ec2Xml(action, `<instanceStatusSet><item>${status}</item></instanceStatusSet>`);
      if (action === 'DescribeVolumes') return ec2Xml(action, '<volumeSet><item><size>40</size></item></volumeSet>');
      if (action === 'ListMetrics') {
        const id = { Name: 'InstanceId', Value: 'i-0a1b2c3d4e5f60718' };
        const disk = (path: string, fstype: string) => ({ Dimensions: [id, { Name: 'path', Value: path }, { Name: 'fstype', Value: fstype }] });
        return { json: { Metrics: !agent ? [] : json.MetricName === 'mem_used_percent' ? [{ Dimensions: [id] }] : [disk('/', 'xfs'), disk('/run', 'tmpfs'), disk('/data', 'ext4')] } };
      }
      return cloudWatch(call, (name, dims) => ({ CPUUtilization: 25, mem_used_percent: 50, disk_used_percent: dims.path === '/data' ? 90 : 20, disk_total: dims.path === '/data' ? 100 * GIB : undefined })[name]);
    };
  });

  it('is read like the agent on a machine answers', async () => {
    const { reading, cloud: about } = await readMachine(machine('db-1'), 'aws');
    expect(reading).toMatchObject({ name: 'db-1', kernel: 'Linux/UNIX', arch: 'arm64', cores: 2, uptimeSec: 86_400, cpu: { busy: 0.25 }, memory: { total: 8 * GIB, available: 4 * GIB } });
    expect(reading.disks).toEqual([{ name: '/', total: 40 * GIB, free: 32 * GIB, inodes: null, inodesFree: null }, { name: '/data', total: 100 * GIB, free: 10 * GIB, inodes: null, inodesFree: null }].map((disk) => ({ ...disk, free: expect.closeTo(disk.free, -3) })));
    expect(about).toEqual({ host: 'aws_ec2', state: 'running', detail: '', size: 'm7g.large', zone: 'eu-central-1b', privateAddress: '10.0.2.9', publicAddress: '3.120.1.2' });
    expect(cloud.of('DescribeInstances')[0].form.get('Filter.1.Name')).toBe('tag:Name');
  });

  it('works without the CloudWatch agent and tells failed checks', async () => {
    agent = false;
    status = '<systemStatus><status>ok</status></systemStatus><instanceStatus><status>impaired</status></instanceStatus><eventsSet><item><code>system-reboot</code><notBefore>2027-01-04T02:00:00.000Z</notBefore></item><item><code>system-reboot</code><description>[Completed] done</description></item></eventsSet>';
    const { reading, cloud: about } = await readMachine(machine('i-0a1b2c3d4e5f60718'), 'aws');
    expect(cloud.of('DescribeInstances')[0].form.get('InstanceId.1')).toBe('i-0a1b2c3d4e5f60718');
    expect([reading.memory.available, reading.disks, reading.cpu.busy]).toEqual([null, [], 0.25]);
    expect(about).toMatchObject({ state: 'unhealthy', detail: 'instance status check failed · system-reboot 2027-01-04 02:00' });
  });

  it('asks for an id where a name is not enough, and prefers the one that runs', async () => {
    instances = [instance('i-0a1b2c3d4e5f60718'), instance('i-1a1b2c3d4e5f60718')];
    await expect(readMachine(machine('db-1'), 'aws')).rejects.toThrow('2 EC2 instances are named "db-1"; enter the id of the one that is meant: i-0a1b2c3d4e5f60718, i-1a1b2c3d4e5f60718.');
    instances = [instance('i-0a1b2c3d4e5f60718'), instance('i-1a1b2c3d4e5f60718', 'stopped')];
    expect((await readMachine(machine('db-1'), 'aws')).reading.name).toBe('db-1');
    instances = [];
    await expect(readMachine(machine('db-9'), 'aws')).rejects.toThrow('There is no EC2 instance named "db-9" in eu-central-1.');
  });

  it('is also what a server that lives on it is shown with', async () => {
    const config = redisConfigSchema.parse({ address: 'redis://10.0.2.9:6379', host: 'aws_ec2', aws: { region: 'eu-central-1', name: 'db-1' } });
    expect(await hostPlatform('redis', config, 'aws', {})).toMatchObject({ reachable: true, instances: 1, cpuUtilization: 0.25, memoryUtilization: 0.5, cpuLimit: '2', disk: { size: 100 * GIB } });
  });
});

describe('a database of RDS', () => {
  const database = (name: string): PostgresConfig => postgresConfigSchema.parse({ address: 'orders.example.com', host: 'aws_rds', aws: { region: 'eu-central-1', name } });
  const member = (name: string, over = '') => `<DBInstance><DBInstanceIdentifier>${name}</DBInstanceIdentifier><DBInstanceClass>db.m6g.large</DBInstanceClass><Engine>postgres</Engine><EngineVersion>17.4</EngineVersion><DBInstanceStatus>available</DBInstanceStatus><Endpoint><Address>${name}.abc.eu-central-1.rds.amazonaws.com</Address><Port>5432</Port></Endpoint><AllocatedStorage>100</AllocatedStorage><MaxAllocatedStorage>500</MaxAllocatedStorage><StorageType>gp3</StorageType><StorageEncrypted>true</StorageEncrypted><MultiAZ>true</MultiAZ><PubliclyAccessible>false</PubliclyAccessible><BackupRetentionPeriod>7</BackupRetentionPeriod><LatestRestorableTime>2026-12-30T09:55:00Z</LatestRestorableTime><PreferredMaintenanceWindow>sun:03:00-sun:04:00</PreferredMaintenanceWindow><DeletionProtection>false</DeletionProtection><PendingModifiedValues><EngineVersion>17.6</EngineVersion></PendingModifiedValues>${over}</DBInstance>`;
  const free: Record<string, number> = { CPUUtilization: 40, FreeableMemory: 2 * GIB, FreeStorageSpace: 25 * GIB, VolumeBytesUsed: 80 * GIB, ServerlessDatabaseCapacity: 4 };

  it('is shown with its instance, its storage and what AWS takes care of', async () => {
    answer = (call) => {
      const { action, form } = call;
      if (action === 'DescribeDBClusters') return awsXmlError('DBClusterNotFoundFault', 'DBCluster orders not found.');
      if (action === 'DescribeDBInstances') return form.get('DBInstanceIdentifier') === 'orders' ? awsXml(action, `<DBInstances>${member('orders')}</DBInstances>`) : awsXmlError('DBInstanceNotFound', 'DBInstance not found.');
      if (action === 'DescribeInstanceTypes') return ec2Xml(action, size(2, 8192));
      return cloudWatch(call, (name) => free[name]);
    };
    const info = await hostPlatform('postgres', database('orders'), 'aws', {});
    expect(info!.error ?? null).toBeNull();
    expect(info).toMatchObject({ reachable: true, instances: 1, cpuUtilization: 0.4, memoryUtilization: 0.75, disk: { used: 75 * GIB, size: 100 * GIB } });
    expect(info!.managed).toMatchObject({ provider: 'aws_rds', name: 'orders', state: 'running', version: '17.4', tier: 'db.m6g.large', endpoint: 'orders.abc.eu-central-1.rds.amazonaws.com:5432', highAvailability: true, publicAccess: false, encrypted: true, deletionProtection: false, backups: { enabled: true, keptDays: 7, restorableUntil: Date.parse('2026-12-30T09:55:00Z') }, maintenance: { window: 'sun:03:00-sun:04:00', pending: ['EngineVersion'] } });
    expect((await hostPlatform('postgres', database('gone'), 'aws', {}))!.error).toContain('There is no RDS database instance or cluster "gone" in eu-central-1.');
  });

  it('shows the writer of an Aurora cluster first, with serverless capacity as memory', async () => {
    const aurora = (name: string) => member(name).replace('<Engine>postgres<', '<Engine>aurora-postgresql<').replace('db.m6g.large', 'db.serverless');
    const members = [['orders-1', false], ['orders-2', true]].map(([name, leads]) => `<DBClusterMember><DBInstanceIdentifier>${name}</DBInstanceIdentifier><IsClusterWriter>${leads}</IsClusterWriter></DBClusterMember>`).join('');
    answer = (call) => {
      const { action } = call;
      if (action === 'DescribeDBClusters') return awsXml(action, `<DBClusters><DBCluster><DBClusterIdentifier>orders</DBClusterIdentifier><Status>available</Status><Engine>aurora-postgresql</Engine><EngineVersion>17.4</EngineVersion><Endpoint>orders.cluster-abc.eu-central-1.rds.amazonaws.com</Endpoint><ReaderEndpoint>orders.cluster-ro-abc.eu-central-1.rds.amazonaws.com</ReaderEndpoint><Port>5432</Port><AllocatedStorage>1</AllocatedStorage><BackupRetentionPeriod>1</BackupRetentionPeriod><StorageEncrypted>true</StorageEncrypted><DeletionProtection>true</DeletionProtection><DBClusterMembers>${members}</DBClusterMembers></DBCluster></DBClusters>`);
      if (action === 'DescribeDBInstances') return awsXml(action, `<DBInstances>${aurora('orders-1')}${aurora('orders-2')}</DBInstances>`);
      return cloudWatch(call, (name) => free[name]);
    };
    const info = await hostPlatform('postgres', database('orders'), 'aws', {});
    expect(cloud.of('DescribeDBInstances')[0].form.get('Filters.Filter.1.Values.Value.1')).toBe('orders');
    expect(info!.instanceList!.map((item) => [item.name, item.detail, item.memoryLimit, item.memoryShare])).toEqual([['orders-1', 'reader', 8 * GIB, 0.75], ['orders-2', 'writer', 8 * GIB, 0.75]]);
    expect(info!.managed).toMatchObject({ endpoint: 'orders.cluster-abc.eu-central-1.rds.amazonaws.com:5432', readEndpoint: 'orders.cluster-ro-abc.eu-central-1.rds.amazonaws.com:5432', replicas: 1, highAvailability: true, storage: { size: null, used: 80 * GIB } });
  });
});

describe('a cache of ElastiCache', () => {
  const cache = (name: string): RedisConfig => redisConfigSchema.parse({ platform: 'aws_elasticache', aws: { region: 'eu-central-1', name } });
  const none = (kind: string) => awsXmlError(`${kind}NotFoundFault`, 'not found');
  const values: Record<string, number> = { BytesUsedForCache: GIB, DatabaseMemoryUsagePercentage: 25, CurrConnections: 12, CacheHits: 600, CacheMisses: 60, Evictions: 0, EngineCPUUtilization: 15, CurrItems: 1_000, GetTypeCmds: 1_200, SetTypeCmds: 300, ReplicationLag: 0.4 };

  it('reads a group with its replica, its policy and its measurements', async () => {
    answer = (call) => {
      const { action, form } = call;
      const nodes = [['shop-001', 'primary'], ['shop-002', 'replica']].map(([id, role]) => `<NodeGroupMember><CacheClusterId>${id}</CacheClusterId><CurrentRole>${role}</CurrentRole></NodeGroupMember>`).join('');
      if (action === 'DescribeReplicationGroups') return awsXml(action, `<ReplicationGroups><ReplicationGroup><ReplicationGroupId>shop</ReplicationGroupId><Status>available</Status><CacheNodeType>cache.m7g.large</CacheNodeType><MemberClusters><ClusterId>shop-001</ClusterId><ClusterId>shop-002</ClusterId></MemberClusters><NodeGroups><NodeGroup><PrimaryEndpoint><Address>master.shop.abc.euc1.cache.amazonaws.com</Address><Port>6379</Port></PrimaryEndpoint><ReaderEndpoint><Address>replica.shop.abc.euc1.cache.amazonaws.com</Address></ReaderEndpoint><NodeGroupMembers>${nodes}</NodeGroupMembers></NodeGroup></NodeGroups><AutomaticFailover>enabled</AutomaticFailover><TransitEncryptionEnabled>true</TransitEncryptionEnabled><AuthTokenEnabled>false</AuthTokenEnabled><SnapshotRetentionLimit>3</SnapshotRetentionLimit></ReplicationGroup></ReplicationGroups>`);
      if (action === 'DescribeCacheClusters') return awsXml(action, '<CacheClusters><CacheCluster><CacheClusterId>shop-001</CacheClusterId><EngineVersion>8.1.0</EngineVersion><CacheParameterGroup><CacheParameterGroupName>default.valkey8</CacheParameterGroupName></CacheParameterGroup><PreferredMaintenanceWindow>sun:04:00-sun:05:00</PreferredMaintenanceWindow></CacheCluster></CacheClusters>');
      if (action === 'DescribeCacheParameters') return form.get('Marker') ? awsXml(action, '<Parameters><Parameter><ParameterName>maxmemory-policy</ParameterName><ParameterValue>volatile-lru</ParameterValue></Parameter></Parameters>') : awsXml(action, '<Parameters><Parameter><ParameterName>timeout</ParameterName></Parameter></Parameters><Marker>more</Marker>');
      return cloudWatch(call, (name, dims) => (dims.CacheClusterId === 'shop-001' || name === 'ReplicationLag' ? values[name] : undefined));
    };
    const { managed } = await managedRedisInstance(cache('shop'), 'aws', 'k');
    expect(managed).toMatchObject({ provider: 'aws_elasticache', name: 'shop', state: 'READY', tier: 'cache.m7g.large', version: '8.1.0', host: 'master.shop.abc.euc1.cache.amazonaws.com', port: 6379, replicaCount: 1, readReplicas: true, authEnabled: false, transitEncryption: true, persistenceMode: 'SNAPSHOTS (3)', policy: 'volatile-lru', window: 'sun:04:00-sun:05:00', failover: true });
    const metrics = await managedRedisMetrics(cache('shop'), 'aws', 'k', true);
    expect(metrics).toMatchObject({ memoryUsed: GIB, maxmemory: 4 * GIB, clients: 12, opsRate: 25, hitsRate: 10, missesRate: 1, evictedRate: 0, cpuPct: 15, keys: 1_000, replicaLagSec: 0.4, commands: [{ name: 'read', rate: 20 }, { name: 'write', rate: 5 }] });
  });

  it('reads a cache of one node and a serverless one, and says what is no Redis', async () => {
    let engine = 'redis';
    answer = (call) => {
      const { action, form } = call;
      if (action === 'DescribeReplicationGroups') return none('ReplicationGroup');
      if (action === 'DescribeCacheClusters') return form.get('CacheClusterId') === 'one' ? awsXml(action, `<CacheClusters><CacheCluster><CacheClusterId>one</CacheClusterId><CacheClusterStatus>modifying</CacheClusterStatus><Engine>${engine}</Engine><EngineVersion>7.1</EngineVersion><CacheNodes><CacheNode><Endpoint><Address>one.abc.euc1.cache.amazonaws.com</Address><Port>6379</Port></Endpoint></CacheNode></CacheNodes></CacheCluster></CacheClusters>`) : none('CacheCluster');
      if (action === 'DescribeServerlessCaches') return form.get('ServerlessCacheName') === 'flex' ? awsXml(action, '<ServerlessCaches><member><ServerlessCacheName>flex</ServerlessCacheName><Status>available</Status><MajorEngineVersion>8</MajorEngineVersion><Endpoint><Address>flex.serverless.euc1.cache.amazonaws.com</Address><Port>6379</Port></Endpoint><CacheUsageLimits><DataStorage><Maximum>5</Maximum><Unit>GB</Unit></DataStorage></CacheUsageLimits></member></ServerlessCaches>') : none('ServerlessCache');
      return cloudWatch(call, (name, dims) => (dims.clusterId === 'flex' && name === 'TotalCmdsCount' ? 6_000 : dims.clusterId === 'flex' && name === 'ThrottledCmds' ? 60 : undefined));
    };
    expect((await managedRedisInstance(cache('one'), 'aws', 'k')).managed).toMatchObject({ state: 'UPDATING', version: '7.1', host: 'one.abc.euc1.cache.amazonaws.com', persistenceMode: 'DISABLED', failover: false });
    expect((await managedRedisInstance(cache('flex'), 'aws', 'k')).managed).toMatchObject({ state: 'READY', tier: 'SERVERLESS', memorySizeGb: 5, version: '8', transitEncryption: true });
    expect(await managedRedisMetrics(cache('flex'), 'aws', 'k', true)).toMatchObject({ opsRate: 100, rejectedRate: 1, memoryUsed: null });
    await expect(managedRedisInstance(cache('none'), 'aws', 'k')).rejects.toThrow('There is no ElastiCache cache "none" in eu-central-1.');
    engine = 'memcached';
    forgetReads();
    await expect(managedRedisInstance(cache('one'), 'aws', 'k')).rejects.toThrow('runs memcached, not Redis or Valkey');
  });
});
