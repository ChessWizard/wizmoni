import { inPool } from '@/core/async/pool';
import type { EcsService } from '@/core/aws/ecs';
import { mainContainer } from '@/core/aws/ecs';
import { speaksRedis } from '@/core/aws/elasticache';
import type { LambdaConfiguration } from '@/core/aws/lambda';
import { arnName } from '@/core/aws/places';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlText } from '@/core/aws/xml';
import type { FoundThing } from '@/core/discovery/model';
import { serverAddress, thingOf } from '@/core/discovery/model';
import { taskFamily } from '@/core/executions/clouds';
import type { AwsPlace } from '@/services/aws/client';
import { awsJson, awsPages, awsQuery, awsRest } from '@/services/aws/client';
import { ec2Instances } from '@/services/aws/ec2';
import { taskDefinition } from '@/services/aws/ecs';
import { clusterSchedules } from '@/services/aws/ecs-tasks';
import { cachedFor } from '@/services/platforms/cached';
import type { Look } from './look';
import { lookAt } from './look';

const AT_ONCE = 5;
const CLUSTERS = 50;
const DEFINITIONS = 150;
const DESCRIBED = 10;
const STACKED = ['aws:autoscaling:groupName', 'eks:cluster-name', 'aws:eks:cluster-name', 'aws:ecs:clusterName'];

const clusters = (place: AwsPlace): Promise<string[]> =>
  cachedFor(`discovery:clusters:${place.credentialId}:${place.region}`, 60_000, () =>
    awsPages((nextToken) => awsJson<{ clusterArns?: string[]; nextToken?: string }>(place, 'ecs', 'ListClusters', { nextToken, maxResults: 100 }), (page) => page.clusterArns, (page) => page.nextToken, CLUSTERS),
  );

async function servicesIn(place: AwsPlace, cluster: string): Promise<EcsService[]> {
  const arns = await awsPages((nextToken) => awsJson<{ serviceArns?: string[]; nextToken?: string }>(place, 'ecs', 'ListServices', { cluster, nextToken, maxResults: 100 }), (page) => page.serviceArns, (page) => page.nextToken);
  const parts = Array.from({ length: Math.ceil(arns.length / DESCRIBED) }, (_, index) => arns.slice(index * DESCRIBED, (index + 1) * DESCRIBED));
  const found = await inPool(parts, AT_ONCE, (services) => awsJson<{ services?: EcsService[] }>(place, 'ecs', 'DescribeServices', { cluster, services }));
  return found.flatMap((item) => item.services ?? []).filter((service) => service.serviceName && service.status !== 'INACTIVE');
}

async function containersOf(place: AwsPlace, definition: string | undefined) {
  const read = definition ? await taskDefinition(place, definition).catch(() => null) : null;
  const containers = read?.definition.containerDefinitions ?? [];
  return { image: mainContainer(read?.definition ?? null)?.image, env: containers.flatMap((container) => container.environment?.flatMap((entry) => entry.name ?? []) ?? []) };
}

async function ecsThings(place: AwsPlace): Promise<FoundThing[]> {
  const services = (await inPool(await clusters(place), AT_ONCE, async (cluster) => (await servicesIn(place, cluster)).map((service) => ({ cluster, service })))).flat();
  return inPool(services, AT_ONCE, async ({ cluster, service }, index) => {
    const own = index < DEFINITIONS ? await containersOf(place, service.taskDefinition) : {};
    const balancers = service.loadBalancers ?? [];
    return thingOf({ type: 'aws_ecs', region: place.region, cluster: arnName(cluster), name: service.serviceName ?? '' }, { ...own, place: arnName(cluster), ports: balancers.flatMap((item) => item.containerPort ?? []), served: balancers.length > 0, up: (service.runningCount ?? 0) > 0 });
  });
}

async function taskThings(place: AwsPlace): Promise<FoundThing[]> {
  const schedules = (await inPool(await clusters(place), 2, async (cluster) => (await clusterSchedules(place, cluster)).map((schedule) => ({ cluster, schedule })))).flat();
  return schedules.flatMap(({ cluster, schedule }) => {
    const name = taskFamily(schedule.target.taskDefinition);
    return name ? [thingOf({ type: 'aws_ecs_task', region: place.region, cluster: arnName(cluster), name }, { place: arnName(cluster), detail: schedule.schedule, up: !schedule.paused })] : [];
  });
}

async function lambdaThings(place: AwsPlace): Promise<FoundThing[]> {
  const functions = await awsPages(
    (Marker) => awsRest<{ Functions?: LambdaConfiguration[]; NextMarker?: string }>(place, { host: 'lambda', path: '/2015-03-31/functions', query: { Marker, MaxItems: '50' } }),
    (page) => page.Functions,
    (page) => page.NextMarker,
  );
  return functions.flatMap((item) => (item.FunctionName ? [thingOf({ type: 'aws_lambda', region: place.region, cluster: '', name: item.FunctionName }, { place: place.region, env: Object.keys(item.Environment?.Variables ?? {}), detail: [item.Runtime ?? item.PackageType, item.MemorySize ? `${item.MemorySize} MB` : null].filter(Boolean).join(' · ') })] : []));
}

async function machineThings(place: AwsPlace): Promise<FoundThing[]> {
  const found = (await ec2Instances(place)).map((instance) => ({ instance, id: xmlText(instance, 'instanceId'), state: xmlText(instance, 'instanceState', 'name'), tags: new Map(xmlList(instance, 'tagSet').map((tag) => [xmlText(tag, 'key'), xmlText(tag, 'value')])) }));
  const alive = found.filter(({ id, state }) => id && state !== 'terminated' && state !== 'shutting-down');
  const named = (name: string) => alive.filter((item) => item.tags.get('Name') === name).length;
  return alive.map(({ instance, id, state, tags }) => {
    const name = tags.get('Name') ?? '';
    return thingOf({ type: 'aws_ec2', region: place.region, cluster: '', name: id }, {
      name: name ? `${name} (${id})` : id,
      place: xmlText(instance, 'placement', 'availabilityZone') || place.region,
      detail: xmlText(instance, 'instanceType'),
      up: state === 'running',
      also: name && named(name) === 1 ? [`aws_ec2/${place.region}/${name}`] : [],
      helper: STACKED.some((tag) => tags.has(tag)),
    });
  });
}

const marked = (place: AwsPlace, service: 'rds' | 'elasticache', action: string, set: string): Promise<XmlElement[]> => awsPages((Marker) => awsQuery(place, service, action, { MaxRecords: 100, Marker }), (page) => xmlList(page, set), (page) => xmlText(page, 'Marker'));

async function databaseThings(place: AwsPlace): Promise<FoundThing[]> {
  const [groups, instances] = await Promise.all([marked(place, 'rds', 'DescribeDBClusters', 'DBClusters'), marked(place, 'rds', 'DescribeDBInstances', 'DBInstances')]);
  const postgres = (item: XmlElement) => /postgres/.test(xmlText(item, 'Engine'));
  const thing = (item: XmlElement, name: string, host: string, port: string, status: string, size: string) =>
    thingOf({ type: 'aws_rds', region: place.region, cluster: '', name }, {
      type: 'postgres',
      place: place.region,
      detail: [`${xmlText(item, 'Engine').startsWith('aurora') ? 'Aurora ' : ''}PostgreSQL ${xmlText(item, 'EngineVersion')}`, size].filter(Boolean).join(' · '),
      up: !/^(?:stopped|stopping|failed)/.test(status),
      address: host ? serverAddress('postgres', host, Number(port) || 5432) : null,
      database: xmlText(item, 'DBName') || xmlText(item, 'DatabaseName') || 'postgres',
      username: xmlText(item, 'MasterUsername'),
    });
  return [
    ...groups.filter(postgres).map((item) => thing(item, xmlText(item, 'DBClusterIdentifier'), xmlText(item, 'Endpoint'), xmlText(item, 'Port'), xmlText(item, 'Status'), xmlText(item, 'DBClusterInstanceClass'))),
    ...instances.filter((item) => postgres(item) && !xmlText(item, 'DBClusterIdentifier')).map((item) => thing(item, xmlText(item, 'DBInstanceIdentifier'), xmlText(item, 'Endpoint', 'Address'), xmlText(item, 'Endpoint', 'Port'), xmlText(item, 'DBInstanceStatus'), xmlText(item, 'DBInstanceClass'))),
  ];
}

async function cacheThings(place: AwsPlace): Promise<FoundThing[]> {
  const [groups, single, serverless] = await Promise.all([
    marked(place, 'elasticache', 'DescribeReplicationGroups', 'ReplicationGroups'),
    marked(place, 'elasticache', 'DescribeCacheClusters', 'CacheClusters'),
    awsPages((NextToken) => awsQuery(place, 'elasticache', 'DescribeServerlessCaches', { NextToken }), (page) => xmlList(page, 'ServerlessCaches'), (page) => xmlText(page, 'NextToken')).catch(() => []),
  ]);
  const thing = (item: XmlElement, name: string, size: string, status: string) => thingOf({ type: 'aws_elasticache', region: place.region, cluster: '', name }, { type: 'redis', place: place.region, detail: [xmlText(item, 'Engine'), xmlText(item, 'EngineVersion') || xmlText(item, 'FullEngineVersion'), size].filter(Boolean).join(' · '), up: status === 'available' });
  return [
    ...groups.map((item) => thing(item, xmlText(item, 'ReplicationGroupId'), xmlText(item, 'CacheNodeType'), xmlText(item, 'Status'))),
    ...single.filter((item) => speaksRedis(xmlText(item, 'Engine')) && !xmlText(item, 'ReplicationGroupId')).map((item) => thing(item, xmlText(item, 'CacheClusterId'), xmlText(item, 'CacheNodeType'), xmlText(item, 'CacheClusterStatus'))),
    ...serverless.filter((item) => speaksRedis(xmlText(item, 'Engine'))).map((item) => thing(item, xmlText(item, 'ServerlessCacheName'), 'serverless', xmlText(item, 'Status'))),
  ];
}

export function lookInAws(credentialId: string, region: string): Promise<Look> {
  const place = { credentialId, region };
  return lookAt([
    { part: 'ECS services', read: () => ecsThings(place) },
    { part: 'ECS scheduled tasks', read: () => taskThings(place) },
    { part: 'Lambda', read: () => lambdaThings(place) },
    { part: 'EC2', read: () => machineThings(place) },
    { part: 'RDS', read: () => databaseThings(place) },
    { part: 'ElastiCache', read: () => cacheThings(place) },
  ]);
}
