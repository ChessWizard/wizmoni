import type { VirtualMachine } from '../machines/virtual';
import type { InstanceState } from '../workers/instances';

interface Status {
  code?: string;
  displayStatus?: string;
  message?: string;
  time?: string;
}

export interface AzureVm {
  id?: string;
  name?: string;
  location?: string;
  zones?: string[];
  properties?: {
    vmId?: string;
    provisioningState?: string;
    hardwareProfile?: { vmSize?: string };
    storageProfile?: {
      imageReference?: { offer?: string; sku?: string; publisher?: string; id?: string };
      osDisk?: { name?: string; osType?: string; diskSizeGB?: number; managedDisk?: { id?: string } };
      dataDisks?: { lun?: number; name?: string; diskSizeGB?: number; managedDisk?: { id?: string } }[];
    };
    osProfile?: { linuxConfiguration?: { disablePasswordAuthentication?: boolean } };
    securityProfile?: { uefiSettings?: { secureBootEnabled?: boolean } };
    networkProfile?: { networkInterfaces?: { id?: string; properties?: { primary?: boolean } }[] };
    instanceView?: { osName?: string; osVersion?: string; statuses?: Status[]; vmHealth?: { status?: Status }; vmAgent?: { statuses?: Status[] } };
  };
}

export interface VmSize {
  name?: string;
  numberOfCores?: number;
  memoryInMB?: number;
}

const POWER: Record<string, InstanceState> = { running: 'running', starting: 'starting', creating: 'starting', stopping: 'stopping', deallocating: 'stopping', stopped: 'stopped', deallocated: 'stopped' };

/** ARM sizes carry a `p` in their features: `Standard_D2pds_v5`. */
export function vmArch(size: string): string {
  return /^Standard_[A-Z]+\d+(?:-\d+)?[a-oq-z]*p[a-z]*(?:_|$)/.test(size) ? 'arm64' : 'x86_64';
}

export function azureMachine(input: { vm: AzureVm; size: VmSize | null; addresses: { inside: string; outside: string }; usage: { cpu: number | null; available: number | null } | null }): VirtualMachine {
  const { vm, size, usage } = input;
  const properties = vm.properties ?? {};
  const view = properties.instanceView ?? {};
  const power = (view.statuses ?? []).find((status) => status.code?.startsWith('PowerState/'));
  const state = POWER[power?.code?.split('/')[1] ?? ''] ?? 'unknown';
  const health = view.vmHealth?.status;
  const sick = state === 'running' && health?.code === 'HealthState/unhealthy';
  const failed = (view.statuses ?? []).find((status) => status.code?.startsWith('ProvisioningState/failed'));
  const image = properties.storageProfile?.imageReference;
  const memory = size?.memoryInMB ? size.memoryInMB * 1024 ** 2 : null;
  return {
    id: properties.vmId ?? vm.id ?? '',
    name: vm.name ?? '',
    state: sick ? 'unhealthy' : state,
    detail: [sick ? health?.message || 'the health extension reports it unhealthy' : '', failed ? failed.message || failed.displayStatus : '', state === 'stopped' ? power?.displayStatus : ''].filter(Boolean).join(' · '),
    size: properties.hardwareProfile?.vmSize ?? '',
    image: [view.osName, view.osVersion].filter(Boolean).join(' ') || [image?.offer, image?.sku].filter(Boolean).join(' ') || (properties.storageProfile?.osDisk?.osType ?? ''),
    arch: vmArch(properties.hardwareProfile?.vmSize ?? ''),
    cores: size?.numberOfCores ?? null,
    memory,
    startedAt: null,
    privateAddress: input.addresses.inside,
    publicAddress: input.addresses.outside,
    zone: [vm.location, vm.zones?.[0]].filter(Boolean).join('-'),
    cpu: usage?.cpu ?? null,
    memoryUsed: memory === null || usage?.available === null || usage?.available === undefined ? null : Math.max(0, memory - usage.available),
    disks: [],
  };
}
