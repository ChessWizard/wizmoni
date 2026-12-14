import type { HostTarget } from '@/core/hosts/target';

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

export function owns(host: HostTarget, item: BilledItem): boolean {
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
