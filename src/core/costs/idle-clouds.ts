import { awsConsole } from '@/core/aws/places';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import type { AzureCloud } from '@/core/azure/places';
import { azurePortal, readAzureId } from '@/core/azure/places';
import type { SavingItem } from './savings';

const DAY = 86_400_000;

export interface AwsIdleInput {
  account: string;
  region: string;
  volumes: XmlElement[];
  addresses: XmlElement[];
  instances: XmlElement[];
}

const at = (value: string | undefined): number | null => {
  const stamp = Date.parse(value ?? '');
  return Number.isFinite(stamp) ? stamp : null;
};

const tagName = (item: XmlElement): string => xmlText(xmlList(item, 'tagSet').find((tag) => xmlText(tag, 'key') === 'Name'), 'value');

/** `User initiated (2026-01-05 10:00:00 GMT)`: the only place where EC2 says when an instance was stopped. */
export function stoppedSince(reason: string): number | null {
  return at(/\((\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} GMT)\)/.exec(reason)?.[1]);
}

export function awsIdle(input: AwsIdleInput, now: number, idleDays: number): SavingItem[] {
  const { account, region } = input;
  const before = now - idleDays * DAY;
  const link = (hash: string) => awsConsole(region, `ec2/home?region=${region}#${hash}`);
  const sizes = new Map(input.volumes.map((volume) => [xmlText(volume, 'volumeId'), xmlNumber(volume, 'size')]));
  const disks = input.volumes.flatMap((volume): SavingItem[] => {
    const id = xmlText(volume, 'volumeId');
    const createdAt = at(xmlText(volume, 'createTime'));
    if (xmlText(volume, 'status') !== 'available' || (createdAt !== null && createdAt > before)) return [];
    return [{ key: `aws:${region}:${id}`, kind: 'idle-disk', name: tagName(volume) || id, account, location: xmlText(volume, 'availabilityZone') || region, resourceId: null, idleSince: null, detail: { cloud: 'aws', id, url: link(`VolumeDetails:volumeId=${id}`), sizeGb: xmlNumber(volume, 'size'), type: xmlText(volume, 'volumeType') || null, createdAt } }];
  });
  const addresses = input.addresses.flatMap((address): SavingItem[] => {
    const id = xmlText(address, 'allocationId');
    if (!id || xmlText(address, 'associationId') || xmlText(address, 'instanceId') || xmlText(address, 'networkInterfaceId')) return [];
    return [{ key: `aws:${region}:${id}`, kind: 'idle-address', name: tagName(address) || id, account, location: region, resourceId: null, idleSince: null, detail: { cloud: 'aws', id, url: link(`ElasticIpDetails:AllocationId=${id}`), address: xmlText(address, 'publicIp') || null, tier: null } }];
  });
  const stopped = input.instances.flatMap((instance): SavingItem[] => {
    const id = xmlText(instance, 'instanceId');
    const idleSince = stoppedSince(xmlText(instance, 'reason'));
    if (xmlText(instance, 'instanceState', 'name') !== 'stopped' || (idleSince !== null && idleSince > before)) return [];
    const held = xmlList(instance, 'blockDeviceMapping').map((item) => xmlText(item, 'ebs', 'volumeId')).filter(Boolean);
    const diskGb = held.reduce((sum, disk) => sum + (sizes.get(disk) ?? 0), 0);
    return [{ key: `aws:${region}:${id}`, kind: 'stopped-vm', name: tagName(instance) || id, account, location: xmlText(instance, 'placement', 'availabilityZone') || region, resourceId: null, idleSince, detail: { cloud: 'aws', id, url: link(`InstanceDetails:instanceId=${id}`), status: 'stopped', machineType: xmlText(instance, 'instanceType') || null, disks: held, diskGb: diskGb || null } }];
  });
  return [...disks, ...addresses, ...stopped];
}

export interface AzureDisk {
  id?: string;
  name?: string;
  location?: string;
  managedBy?: string;
  sku?: { name?: string };
  properties?: { diskState?: string; diskSizeGB?: number; timeCreated?: string; LastOwnershipUpdateTime?: string };
}

export interface AzureAddress {
  id?: string;
  name?: string;
  location?: string;
  sku?: { name?: string };
  properties?: { ipAddress?: string; ipConfiguration?: { id?: string }; natGateway?: { id?: string } };
}

export interface AzureMachineEntry {
  id?: string;
  name?: string;
  location?: string;
  properties?: {
    hardwareProfile?: { vmSize?: string };
    storageProfile?: { osDisk?: { name?: string; managedDisk?: { id?: string } }; dataDisks?: { name?: string; managedDisk?: { id?: string } }[] };
    instanceView?: { statuses?: { code?: string; time?: string }[] };
  };
}

export interface AzureIdleInput {
  cloud: AzureCloud;
  account: string;
  disks: AzureDisk[];
  addresses: AzureAddress[];
  machines: AzureMachineEntry[];
  /** The same machines, read once more for their state alone. */
  states: AzureMachineEntry[];
}

export function azureIdle(input: AzureIdleInput, now: number, idleDays: number): SavingItem[] {
  const { account, cloud } = input;
  const before = now - idleDays * DAY;
  const base = (id: string, name: string | undefined, location: string | undefined) => ({ key: id.toLowerCase(), name: name || (readAzureId(id)?.name ?? id), account, location: location ?? '', resourceId: null, url: azurePortal(cloud, id) });
  const sizes = new Map(input.disks.map((disk) => [(disk.id ?? '').toLowerCase(), disk.properties?.diskSizeGB ?? 0]));
  const disks = input.disks.flatMap((disk): SavingItem[] => {
    const { diskState, diskSizeGB, timeCreated, LastOwnershipUpdateTime } = disk.properties ?? {};
    const createdAt = at(timeCreated);
    const idleSince = at(LastOwnershipUpdateTime) ?? createdAt;
    if (!disk.id || disk.managedBy || diskState !== 'Unattached' || (idleSince !== null && idleSince > before)) return [];
    const { url, ...item } = base(disk.id, disk.name, disk.location);
    return [{ ...item, kind: 'idle-disk', idleSince, detail: { cloud: 'azure', id: disk.id, url, sizeGb: diskSizeGB ?? null, type: disk.sku?.name ?? null, createdAt } }];
  });
  const addresses = input.addresses.flatMap((address): SavingItem[] => {
    if (!address.id || address.properties?.ipConfiguration || address.properties?.natGateway) return [];
    const { url, ...item } = base(address.id, address.name, address.location);
    return [{ ...item, kind: 'idle-address', idleSince: null, detail: { cloud: 'azure', id: address.id, url, address: address.properties?.ipAddress ?? null, tier: address.sku?.name ?? null } }];
  });
  const power = new Map(input.states.map((item) => [(item.id ?? '').toLowerCase(), item.properties?.instanceView?.statuses?.find((status) => status.code?.startsWith('PowerState/'))]));
  const stopped = input.machines.flatMap((vm): SavingItem[] => {
    const state = power.get((vm.id ?? '').toLowerCase());
    const status = state?.code?.split('/')[1] ?? '';
    const idleSince = at(state?.time);
    if (!vm.id || (status !== 'stopped' && status !== 'deallocated') || (idleSince !== null && idleSince > before)) return [];
    const { url, ...item } = base(vm.id, vm.name, vm.location);
    const { osDisk, dataDisks = [] } = vm.properties?.storageProfile ?? {};
    const held = [osDisk, ...dataDisks].flatMap((disk) => (disk?.managedDisk?.id ? [disk.managedDisk.id] : []));
    const diskGb = held.reduce((sum, id) => sum + (sizes.get(id.toLowerCase()) ?? 0), 0);
    return [{ ...item, kind: 'stopped-vm', idleSince, detail: { cloud: 'azure', id: vm.id, url, status, machineType: vm.properties?.hardwareProfile?.vmSize ?? null, disks: held.map((id) => readAzureId(id)?.name ?? id), diskGb: diskGb || null } }];
  });
  return [...disks, ...addresses, ...stopped];
}
