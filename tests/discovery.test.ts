import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundTarget, FoundThing } from '@/core/discovery/model';
import { askedFor, draftOfThing, KINDS_ON, targetKey, thingOf } from '@/core/discovery/model';
import type { EngineContainer } from '@/core/docker/containers';
import { hostOf } from '@/core/hosts/target';
import { configSchemaFor } from '@/core/resources/kinds';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { lookInAws } from '@/services/discovery/aws';
import { lookInAzure } from '@/services/discovery/azure';
import { thingsIn } from '@/services/discovery/docker';
import { lookInGoogle } from '@/services/discovery/gcp';
import type { ClusterListing } from '@/services/discovery/kubernetes';
import { workloadThings } from '@/services/discovery/kubernetes';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({
  decryptSecret: (value: string | null) => value,
  encryptSecret: (value: string) => value,
  decryptJson: (value: string | null) => (value ? (JSON.parse(value) as unknown) : null),
}));

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  const google: FakeCredential = { id: 'google', projectId: 'p1', name: 'Shop on Google', kind: 'gcp-metadata', secret: null, meta: { project: 'shop-prod' }, createdAt: new Date(0) };
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'), google);
  answer = () => undefined;
  cloud = fakeCloud((call) => (/\/token$/.test(call.url.pathname) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
  forgetReads();
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

const byName = (things: FoundThing[]) => Object.fromEntries(things.map((thing) => [thing.name, thing]));

const TARGETS: FoundTarget[] = [
  { type: 'docker', container: 'cache', composeProject: '', composeService: '' },
  { type: 'kubernetes', namespace: 'shop', workload: 'deployment', name: 'api', container: '' },
  { type: 'cloud_run_service', project: 'shop-prod', region: 'europe-west1', name: 'api' },
  { type: 'cloud_run_worker_pool', project: 'shop-prod', region: 'europe-west1', name: 'mailer' },
  { type: 'cloud_run_job', project: 'shop-prod', region: 'europe-west1', name: 'nightly' },
  { type: 'gce', project: 'shop-prod', zone: 'europe-west1-b', instance: 'vm-1', disks: ['vm-1'] },
  { type: 'cloud_sql', project: 'shop-prod', instance: 'orders' },
  { type: 'memorystore', project: 'shop-prod', region: 'europe-west1', instance: 'sessions' },
  { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' },
  { type: 'aws_ecs_task', region: 'eu-central-1', cluster: 'shop', name: 'nightly' },
  { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'resize' },
  { type: 'aws_ec2', region: 'eu-central-1', cluster: '', name: 'i-0123456789abcdef0' },
  { type: 'aws_rds', region: 'eu-central-1', cluster: '', name: 'orders' },
  { type: 'aws_elasticache', region: 'eu-central-1', cluster: '', name: 'sessions' },
  { type: 'azure_container_app', subscription: AZURE.subscription, group: 'shop', name: 'api' },
  { type: 'azure_container_job', subscription: AZURE.subscription, group: 'shop', name: 'nightly' },
  { type: 'azure_app_service', subscription: AZURE.subscription, group: 'shop', name: 'storefront' },
  { type: 'azure_vm', subscription: AZURE.subscription, group: 'shop', name: 'vm-1' },
  { type: 'azure_postgres', subscription: AZURE.subscription, group: 'shop', name: 'orders' },
  { type: 'azure_redis', subscription: AZURE.subscription, group: 'shop', name: 'sessions' },
];

describe('what a found thing becomes', () => {
  it('makes a valid resource of every place and every kind that place can hold, and finds it again there', () => {
    expect(new Set(TARGETS.map((target) => target.type))).toEqual(new Set(Object.keys(KINDS_ON)));
    for (const target of TARGETS) {
      const thing = thingOf(target, { place: 'here' });
      for (const kind of KINDS_ON[target.type]) {
        const needed = askedFor(kind, target.type).filter((field) => field.required).map((field) => field.name);
        const entered = { address: 'db.internal', url: 'https://login.example.com', database: 'shop', username: 'reader' };
        const draft = draftOfThing(thing, kind, Object.fromEntries(needed.map((name) => [name, entered[name as keyof typeof entered] ?? ''])));
        const parsed = configSchemaFor(kind).safeParse(draft.config);
        expect(parsed.error?.issues ?? [], `${kind} on ${target.type}`).toEqual([]);
        expect(targetKey(hostOf(kind, parsed.data)), `${kind} on ${target.type}`).toBe(thing.key);
      }
    }
  });

  it('knows the same place whatever way it is written', () => {
    expect(targetKey({ type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'resize:live' })).toBe('aws_lambda/eu-central-1/resize');
    expect(targetKey({ type: 'aws_ecs', region: 'eu-central-1', cluster: '', name: 'api' })).toBe(targetKey({ type: 'aws_ecs', region: 'eu-central-1', cluster: 'arn:aws:ecs:eu-central-1:123456789012:cluster/default', name: 'api' }));
    expect(targetKey({ type: 'azure_vm', subscription: AZURE.subscription, group: 'SHOP', name: 'VM-1' })).toBe(targetKey({ type: 'azure_vm', subscription: AZURE.subscription, group: 'shop', name: 'vm-1' }));
    expect(targetKey({ type: 'none' })).toBeNull();
  });

  it('takes an entered address apart and keeps passwords out of the configuration', () => {
    const rds = thingOf({ type: 'aws_rds', region: 'eu-central-1', cluster: '', name: 'orders' }, { place: '', type: 'postgres', address: 'orders.abc.eu-central-1.rds.amazonaws.com:5433', database: 'shop', username: 'owner' });
    const draft = draftOfThing(rds, 'postgres', { username: 'reader', password: 'hunter2' });
    expect(draft).toMatchObject({ kind: 'postgres', secret: { password: 'hunter2' }, intervalSec: 120, config: { host: 'aws_rds', address: 'orders.abc.eu-central-1.rds.amazonaws.com', port: 5433, database: 'shop', username: 'reader', sslMode: 'require' } });
    expect(JSON.stringify(draft.config)).not.toContain('hunter2');
    const redis = thingOf({ type: 'docker', container: 'cache', composeProject: '', composeService: '' }, { place: '', type: 'redis' });
    expect(draftOfThing(redis, 'redis', { address: '10.0.0.5:6380' }).config).toMatchObject({ host: 'docker', address: 'redis://10.0.0.5:6380' });
  });
});

const container = (over: Partial<EngineContainer> & { name: string; project?: string; service?: string }): EngineContainer =>
  ({ Id: over.name, Names: [`/${over.name}`], Image: 'busybox', State: 'running', Status: 'Up 2 hours', Labels: { ...(over.project ? { 'com.docker.compose.project': over.project, 'com.docker.compose.service': over.service ?? '' } : {}), ...over.Labels }, ...over }) as EngineContainer;

describe('a Docker engine', () => {
  const list = [
    container({ name: 'shop-api-1', project: 'shop', service: 'api', Image: 'registry.example.com/shop/api:4', Ports: [{ PrivatePort: 8080, PublicPort: 80, Type: 'tcp' }] }),
    container({ name: 'shop-api-2', project: 'shop', service: 'api', Image: 'registry.example.com/shop/api:4', State: 'exited' }),
    container({ name: 'shop-db-1', project: 'shop', service: 'db', Image: 'postgres:17', Ports: [{ PrivatePort: 5432, PublicPort: 15432, Type: 'tcp' }] }),
    container({ name: 'cache', Image: 'valkey/valkey:8' }),
    container({ name: 'shop-api-run-1', project: 'shop', service: 'api', Labels: { 'com.docker.compose.oneoff': 'True' } }),
  ];

  it('groups the containers of a service and offers a published port as the address', () => {
    const things = byName(thingsIn(list, '10.0.0.5'));
    expect(Object.keys(things)).toEqual(['api', 'db', 'cache']);
    expect(things.api).toMatchObject({ kind: 'api', key: 'docker/shop/api', place: 'shop', up: true, url: 'http://10.0.0.5/', also: ['docker//shop-api-1', 'docker//shop-api-2'] });
    expect(things.db).toMatchObject({ kind: 'postgres', address: '10.0.0.5:15432' });
    expect(things.cache).toMatchObject({ kind: 'redis', key: 'docker//cache', address: 'redis://cache:6379' });
  });

  it('uses the names on the network when no port is published', () => {
    expect(byName(thingsIn(list, null)).db.address).toBe('db:5432');
  });
});

describe('a Kubernetes cluster', () => {
  it('recognizes workloads and finds the address their service and ingress give them', () => {
    const workload = (name: string, namespace: string, image: string, port: number, labels: Record<string, string>) => ({ metadata: { name, namespace }, spec: { replicas: 1, template: { metadata: { labels }, spec: { containers: [{ image, ports: [{ containerPort: port }] }] } } }, status: { readyReplicas: 1 } });
    const listing: ClusterListing = {
      workloads: {
        deployment: [workload('web', 'shop', 'nginx:1.29', 80, { app: 'web' }), { ...workload('api', 'shop', 'shop/api:1', 8080, { app: 'api', tier: 'back' }), status: {} }, workload('coredns', 'kube-system', 'coredns:1.12', 53, {})],
        statefulset: [workload('db', 'data', 'postgres:17', 5432, { app: 'db' })],
        cronjob: [{ metadata: { name: 'nightly', namespace: 'shop' }, spec: { suspend: true, jobTemplate: { spec: { template: { spec: { containers: [{ image: 'shop/jobs:1' }] } } } } } }],
      },
      services: [
        { metadata: { name: 'api', namespace: 'shop' }, spec: { selector: { app: 'api' }, ports: [{ port: 80, targetPort: 8080 }] } },
        { metadata: { name: 'db', namespace: 'data' }, spec: { selector: { app: 'db' } } },
        { metadata: { name: 'db', namespace: 'other' }, spec: { type: 'LoadBalancer', selector: { app: 'db' } }, status: { loadBalancer: { ingress: [{ ip: '203.0.113.9' }] } } },
      ],
      ingresses: [{ metadata: { name: 'shop', namespace: 'shop' }, spec: { tls: [{ hosts: ['api.example.com'] }], rules: [{ host: 'api.example.com', http: { paths: [{ path: '/v1(/|$)(.*)', backend: { service: { name: 'api' } } }] } }] } }],
    };
    const things = byName(workloadThings(listing));
    expect(things.api).toMatchObject({ kind: 'api', key: 'kubernetes/shop/deployment/api', url: 'https://api.example.com/v1', up: false });
    expect(things.db).toMatchObject({ kind: 'postgres', address: 'db.data.svc:5432', up: true });
    expect(things.coredns.found.helper).toBe(true);
    expect(things.web.found.helper).toBe(false);
    expect(things.nightly).toMatchObject({ kind: 'worker', target: { workload: 'cronjob' }, up: false });
  });
});

describe('Google Cloud', () => {
  it('reads every region at once and says what it may not read', async () => {
    answer = ({ url }) => {
      if (url.pathname.endsWith('/services')) return { json: { items: [{ metadata: { name: 'api', labels: { 'cloud.googleapis.com/location': 'europe-west1' } }, spec: { template: { spec: { containers: [{ image: 'europe-docker.pkg.dev/shop/api:3', ports: [{ containerPort: 8080 }] }] } } }, status: { url: 'https://api-abc-ew.a.run.app', conditions: [{ type: 'Ready', status: 'True' }] } }] } };
      if (url.pathname.endsWith('/workerpools')) return { json: {} };
      if (url.pathname.endsWith('/jobs')) return { json: { items: [{ metadata: { name: 'nightly', labels: { 'cloud.googleapis.com/location': 'us-central1' } }, spec: { template: { spec: { template: { spec: { containers: [{ image: 'jobs:1' }] } } } } } }] } };
      if (url.pathname.endsWith('/aggregated/instances')) return { json: { items: { 'zones/europe-west1-b': { instances: [{ name: 'vm-1', zone: 'https://x/zones/europe-west1-b', status: 'RUNNING', machineType: 'https://x/e2-small', disks: [{ source: 'https://x/disks/vm-1' }] }, { name: 'gke-shop-pool-1', zone: 'https://x/zones/europe-west1-b', status: 'RUNNING' }] } } } };
      if (url.hostname === 'sqladmin.googleapis.com') return { status: 403, json: { error: { message: 'Cloud SQL Admin API has not been used in project shop-prod before or it is disabled.' } } };
      if (url.hostname === 'redis.googleapis.com') return { json: { instances: [{ name: 'projects/shop-prod/locations/europe-west1/instances/sessions', redisVersion: 'REDIS_7_2', memorySizeGb: 1, state: 'READY' }] } };
      return undefined;
    };
    const look = await lookInGoogle('google', 'shop-prod');
    const things = byName(look.things);
    expect(things.api).toMatchObject({ kind: 'api', key: 'cloud_run_service/shop-prod/europe-west1/api', url: 'https://api-abc-ew.a.run.app' });
    expect(things.nightly).toMatchObject({ kind: 'worker', key: 'cloud_run_job/shop-prod/us-central1/nightly' });
    expect(things['vm-1']).toMatchObject({ kind: 'machine', detail: 'e2-small', target: { disks: ['vm-1'] } });
    expect(things['gke-shop-pool-1'].found.helper).toBe(true);
    expect(things.sessions).toMatchObject({ kind: 'redis', detail: 'Redis 7.2 · 1 GB' });
    expect(look.problems).toEqual([{ part: 'Cloud SQL', message: expect.stringContaining('has not been used') }]);
  });
});

const member = (body: string) => `<member>${body}</member>`;

describe('AWS', () => {
  it('lists services, functions, machines, databases and caches of a region', async () => {
    const service = (name: string, over: Record<string, unknown> = {}) => ({ serviceName: name, status: 'ACTIVE', runningCount: 1, taskDefinition: `arn:aws:ecs:eu-central-1:123456789012:task-definition/${name}:7`, ...over });
    answer = ({ action, url, json }) => {
      switch (action) {
        case 'ListClusters':
          return { json: { clusterArns: ['arn:aws:ecs:eu-central-1:123456789012:cluster/shop'] } };
        case 'ListServices':
          return { json: { serviceArns: ['arn:api', 'arn:cache'] } };
        case 'DescribeServices':
          return { json: { services: [service('api', { loadBalancers: [{ containerPort: 8080 }] }), service('cache')] } };
        case 'DescribeTaskDefinition':
          return { json: { taskDefinition: { containerDefinitions: [{ name: 'app', essential: true, image: String(json.taskDefinition).includes('/cache:') ? 'redis:8' : 'shop/api:7' }] } } };
        case 'ListRuleNamesByTarget':
          return { json: { RuleNames: ['nightly'] } };
        case 'DescribeRule':
          return { json: { State: 'ENABLED', ScheduleExpression: 'rate(1 day)' } };
        case 'ListTargetsByRule':
          return { json: { Targets: [{ Arn: 'arn:aws:ecs:eu-central-1:123456789012:cluster/shop', EcsParameters: { TaskDefinitionArn: 'arn:aws:ecs:eu-central-1:123456789012:task-definition/report:3' } }] } };
        case 'DescribeInstances':
          return { xml: `<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><instanceType>t4g.small</instanceType><instanceState><name>running</name></instanceState><placement><availabilityZone>eu-central-1a</availabilityZone></placement><tagSet><item><key>Name</key><value>bastion</value></item></tagSet></item><item><instanceId>i-2</instanceId><instanceState><name>running</name></instanceState><tagSet><item><key>aws:autoscaling:groupName</key><value>nodes</value></item></tagSet></item><item><instanceId>i-3</instanceId><instanceState><name>terminated</name></instanceState></item></instancesSet></item></reservationSet></DescribeInstancesResponse>` };
        case 'DescribeDBClusters':
          return { xml: `<DescribeDBClustersResponse><DescribeDBClustersResult><DBClusters><DBCluster><DBClusterIdentifier>orders</DBClusterIdentifier><Engine>aurora-postgresql</Engine><EngineVersion>17.4</EngineVersion><Status>available</Status><Endpoint>orders.cluster-x.rds.amazonaws.com</Endpoint><Port>5432</Port><DatabaseName>shop</DatabaseName><MasterUsername>owner</MasterUsername></DBCluster></DBClusters></DescribeDBClustersResult></DescribeDBClustersResponse>` };
        case 'DescribeDBInstances':
          return { xml: `<DescribeDBInstancesResponse><DescribeDBInstancesResult><DBInstances><DBInstance><DBInstanceIdentifier>orders-1</DBInstanceIdentifier><DBClusterIdentifier>orders</DBClusterIdentifier><Engine>aurora-postgresql</Engine></DBInstance><DBInstance><DBInstanceIdentifier>legacy</DBInstanceIdentifier><Engine>mysql</Engine></DBInstance></DBInstances></DescribeDBInstancesResult></DescribeDBInstancesResponse>` };
        case 'DescribeReplicationGroups':
          return { status: 403, xml: '<ErrorResponse><Error><Type>Sender</Type><Code>AccessDenied</Code><Message>User is not authorized to perform elasticache:DescribeReplicationGroups</Message></Error></ErrorResponse>' };
        case 'DescribeCacheClusters':
          return { xml: `<DescribeCacheClustersResponse><DescribeCacheClustersResult><CacheClusters>${member('')}</CacheClusters></DescribeCacheClustersResult></DescribeCacheClustersResponse>` };
        default:
          if (url.pathname === '/schedules') return { json: { Schedules: [] } };
          return url.pathname === '/2015-03-31/functions' ? { json: { Functions: [{ FunctionName: 'resize', Runtime: 'nodejs24.x', MemorySize: 512 }] } } : undefined;
      }
    };
    const look = await lookInAws('aws', 'eu-central-1');
    const things = byName(look.things);
    expect(things.api).toMatchObject({ kind: 'api', key: 'aws_ecs/eu-central-1/shop/api', place: 'shop', detail: 'shop/api:7', up: true });
    expect(things.cache).toMatchObject({ kind: 'redis', target: { type: 'aws_ecs' } });
    expect(things.report).toMatchObject({ kind: 'worker', key: 'aws_ecs_task/eu-central-1/shop/report', detail: 'rate(1 day)' });
    expect(things.resize).toMatchObject({ key: 'aws_lambda/eu-central-1/resize', detail: 'nodejs24.x · 512 MB' });
    expect(things['bastion (i-1)']).toMatchObject({ kind: 'machine', also: ['aws_ec2/eu-central-1/bastion'], found: { helper: false } });
    expect(things['i-2'].found.helper).toBe(true);
    expect(things['i-3']).toBeUndefined();
    expect(things.orders).toMatchObject({ kind: 'postgres', address: 'orders.cluster-x.rds.amazonaws.com:5432', database: 'shop', username: 'owner', detail: 'Aurora PostgreSQL 17.4' });
    expect(things['orders-1']).toBeUndefined();
    expect(things.legacy).toBeUndefined();
    expect(look.problems).toEqual([{ part: 'ElastiCache', message: expect.stringContaining('elasticache:DescribeReplicationGroups') }]);
  });
});

describe('Azure', () => {
  it('lists the apps, machines, databases and caches of a subscription', async () => {
    const id = (type: string, name: string) => `/subscriptions/${AZURE.subscription}/resourceGroups/Shop/providers/${type}/${name}`;
    answer = ({ url }) => {
      const type = url.pathname.split('/providers/')[1];
      const list = (items: unknown[]) => ({ json: { value: items } });
      switch (type?.toLowerCase()) {
        case 'microsoft.app/containerapps':
          return list([{ id: id('Microsoft.App/containerApps', 'api'), location: 'West Europe', properties: { runningStatus: 'Running', configuration: { ingress: { external: true, fqdn: 'api.westeurope.azurecontainerapps.io', targetPort: 8080 } }, template: { containers: [{ image: 'shop.azurecr.io/api:2' }] } } }]);
        case 'microsoft.app/jobs':
          return list([{ id: id('Microsoft.App/jobs', 'nightly'), properties: { template: { containers: [{ image: 'shop.azurecr.io/jobs:2' }] } } }]);
        case 'microsoft.web/sites':
          return list([{ id: id('Microsoft.Web/sites', 'storefront'), kind: 'app,linux', properties: { state: 'Running', defaultHostName: 'storefront.azurewebsites.net', httpsOnly: true } }]);
        case 'microsoft.compute/virtualmachines':
          return list([{ id: id('Microsoft.Compute/virtualMachines', 'vm-1'), properties: { hardwareProfile: { vmSize: 'Standard_B2s' } } }]);
        case 'microsoft.dbforpostgresql/flexibleservers':
          return list([{ id: id('Microsoft.DBforPostgreSQL/flexibleServers', 'orders'), sku: { name: 'Standard_B1ms' }, properties: { version: '17', state: 'Ready', fullyQualifiedDomainName: 'orders.postgres.database.azure.com' } }]);
        case 'microsoft.cache/redis':
          return list([{ id: id('Microsoft.Cache/Redis', 'sessions'), properties: { redisVersion: '6.0', provisioningState: 'Succeeded', sku: { name: 'Standard', family: 'C', capacity: 1 } } }]);
        default:
          return { status: 403, json: { error: { code: 'AuthorizationFailed', message: 'The client does not have authorization to perform action.' } } };
      }
    };
    const look = await lookInAzure('azure', AZURE.subscription);
    const things = byName(look.things);
    expect(things.api).toMatchObject({ kind: 'api', target: { type: 'azure_container_app', group: 'Shop' }, url: 'https://api.westeurope.azurecontainerapps.io/', up: true });
    expect(things.nightly).toMatchObject({ kind: 'worker', target: { type: 'azure_container_job' } });
    expect(things.storefront).toMatchObject({ target: { type: 'azure_app_service' }, url: expect.stringContaining('storefront.azurewebsites.net') });
    expect(things['vm-1']).toMatchObject({ kind: 'machine', detail: 'Standard_B2s' });
    expect(things.orders).toMatchObject({ kind: 'postgres', address: 'orders.postgres.database.azure.com:5432' });
    expect(things.sessions).toMatchObject({ kind: 'redis', detail: 'Redis 6.0 · Standard C1' });
    expect(look.problems).toEqual([{ part: 'Azure Managed Redis', message: expect.stringContaining('authorization') }]);
  });
});
