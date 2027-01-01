import { readArn } from '@/core/aws/places';
import { azureId, azureSiteId } from '@/core/azure/places';
import type { AwsHost, AzureHost, HostTarget } from '@/core/hosts/target';
import { hostReady, isAwsHost, isAzureHost } from '@/core/hosts/target';

export interface BilledItem {
  account: string;
  service: string;
  resourceName: string;
  globalName: string;
  region: string;
}

export interface CostOwner {
  resourceId: string;
  host: HostTarget;
}

export function itemKey(item: Pick<BilledItem, 'globalName' | 'resourceName' | 'account'>): string {
  return item.globalName || (item.resourceName ? `${item.account}/${item.resourceName}` : '');
}

function tail(globalName: string, collection: string): string | null {
  const match = new RegExp(`/${collection}/([^/]+)$`).exec(globalName);
  return match ? match[1] : null;
}

function regionOk(item: BilledItem, region: string): boolean {
  return !item.region || !region || item.region === region || item.region.startsWith(`${region}-`) || region.startsWith(`${item.region}-`);
}

function accountOk(item: BilledItem, project: string): boolean {
  return !item.account || !project || item.account === project;
}

const nodeOf = (name: string): RegExp => new RegExp(`^${name.replace(/[^A-Za-z0-9]/g, '\\$&')}(?:-\\d{3,4}){0,2}$`);

/** Cost Explorer names a resource by its id or its ARN, or by the value of the tag its costs are split by. */
function ownsAws(host: AwsHost, item: BilledItem): boolean {
  if (item.globalName.startsWith('tag/')) return item.resourceName === host.name;
  const arn = readArn(item.globalName);
  if (!arn) return host.type === 'aws_ec2' && item.globalName === host.name;
  if (arn.region && arn.region !== host.region) return false;
  const [type, ...rest] = arn.resource.split(/[:/]/);
  switch (host.type) {
    case 'aws_ec2':
      return arn.service === 'ec2' && type === 'instance' && rest[0] === host.name;
    case 'aws_lambda':
      return arn.service === 'lambda' && type === 'function' && rest[0] === host.name.split(':')[0];
    case 'aws_ecs':
      return arn.service === 'ecs' && type === 'service' && rest.at(-1) === host.name && (rest.length < 2 || rest[0] === (host.cluster || 'default'));
    case 'aws_rds':
      return arn.service === 'rds' && (type === 'db' || type === 'cluster') && rest[0] === host.name;
    case 'aws_elasticache':
      return arn.service === 'elasticache' && nodeOf(host.name).test(rest[0] ?? '');
    default:
      return false;
  }
}

const AZURE_IDS: Record<AzureHost['type'], (host: AzureHost) => string> = {
  azure_container_app: (host) => azureId('containerApp', host),
  azure_container_job: (host) => azureId('containerJob', host),
  azure_app_service: (host) => azureSiteId(host),
  azure_vm: (host) => azureId('vm', host),
  azure_postgres: (host) => azureId('postgres', host),
  azure_redis: (host) => azureId('redis', host),
};

/** Azure bills every resource under its full id; the two services of Redis differ only in the type. */
function ownsAzure(host: AzureHost, item: BilledItem): boolean {
  if (!item.globalName.startsWith('/')) return false;
  const billed = item.globalName.toLowerCase();
  const own = AZURE_IDS[host.type](host).toLowerCase();
  return billed === own || (host.type === 'azure_redis' && billed === azureId('managedRedis', host).toLowerCase());
}

export function owns(host: HostTarget, item: BilledItem): boolean {
  if (isAwsHost(host)) return hostReady(host) && ownsAws(host, item);
  if (isAzureHost(host)) return hostReady(host) && ownsAzure(host, item);
  switch (host.type) {
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job': {
      if (!/cloud run/i.test(item.service) || !accountOk(item, host.project) || !regionOk(item, host.region)) return false;
      const fromGlobal = tail(item.globalName, 'services') ?? tail(item.globalName, 'workerPools') ?? tail(item.globalName, 'workerpools') ?? tail(item.globalName, 'jobs');
      return item.resourceName === host.name || fromGlobal === host.name;
    }
    case 'memorystore': {
      if (!/memorystore/i.test(item.service) || !accountOk(item, host.project)) return false;
      return item.resourceName === host.instance || tail(item.globalName, 'instances') === host.instance;
    }
    case 'cloud_sql':
      return /cloud sql/i.test(item.service) && accountOk(item, host.project) && (item.resourceName === host.instance || tail(item.globalName, 'instances') === host.instance);
    case 'gce': {
      if (!/compute engine/i.test(item.service) || !accountOk(item, host.project)) return false;
      const names = new Set([host.instance, ...host.disks]);
      return names.has(item.resourceName) || tail(item.globalName, 'instances') === host.instance || host.disks.includes(tail(item.globalName, 'disks') ?? '');
    }
    default:
      return false;
  }
}

export function ownerOf(item: BilledItem, owners: CostOwner[], assigned: Map<string, string>): string | null {
  const key = itemKey(item);
  const manual = key ? assigned.get(key) : undefined;
  if (manual) return manual;
  return owners.find((owner) => owns(owner.host, item))?.resourceId ?? null;
}
