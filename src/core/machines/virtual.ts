import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { coresText, EMPTY_INSTANCE, memoryText, shareOf, summarizeInstances } from '../workers/instances';
import type { VmHost } from '../resources/kinds';
import type { MachineCloud, MachineReading } from './derive';

/** A virtual machine as its cloud describes it: Compute Engine, EC2 and Azure all fill in the same record. */
export interface VirtualMachine {
  id: string;
  name: string;
  state: InstanceState;
  detail: string;
  size: string;
  image: string;
  arch: string;
  cores: number | null;
  memory: number | null;
  startedAt: number | null;
  privateAddress: string;
  publicAddress: string;
  zone: string;
  /** Between 0 and 1. */
  cpu: number | null;
  memoryUsed: number | null;
  disks: { name: string; total: number; free: number }[];
}

export function vmInstance(vm: VirtualMachine): PlatformInstance {
  return {
    ...EMPTY_INSTANCE,
    id: vm.id,
    name: vm.name || vm.id,
    state: vm.state,
    detail: vm.detail,
    startedAt: vm.startedAt,
    cores: vm.cpu === null || vm.cores === null ? null : vm.cpu * vm.cores,
    cpuLimit: vm.cores,
    cpuShare: vm.cpu,
    memory: vm.memoryUsed,
    memoryLimit: vm.memory,
    memoryShare: shareOf(vm.memoryUsed, vm.memory),
    image: vm.image,
    address: [vm.privateAddress, vm.publicAddress].filter(Boolean).join(' · '),
    node: [vm.size, vm.zone].filter(Boolean).join(' · '),
  };
}

function fullest(vm: VirtualMachine): PlatformInfo['disk'] {
  const [worst] = [...vm.disks].sort((a, b) => a.free / a.total - b.free / b.total);
  return worst ? { used: worst.total - worst.free, size: worst.total } : undefined;
}

export function vmPlatform(vm: VirtualMachine): PlatformInfo {
  return { ...EMPTY_PLATFORM, ...summarizeInstances([vmInstance(vm)]), reachable: true, image: vm.image || null, cpuLimit: coresText(vm.cores), memoryLimit: memoryText(vm.memory), disk: fullest(vm) };
}

export function vmCloud(vm: VirtualMachine, host: VmHost): MachineCloud {
  return { host, state: vm.state, detail: vm.detail, size: vm.size, zone: vm.zone, privateAddress: vm.privateAddress, publicAddress: vm.publicAddress };
}

/** A machine read through its cloud, in the shape the agent on a machine answers in. Zero cores means the cloud did not tell. */
export function vmReading(vm: VirtualMachine, at: number): MachineReading {
  return {
    at,
    name: vm.name || vm.id,
    kernel: vm.image,
    arch: vm.arch,
    cores: vm.cores ?? 0,
    uptimeSec: vm.startedAt === null ? null : Math.max(0, Math.round((at - vm.startedAt) / 1000)),
    load: null,
    cpu: { busy: vm.cpu, steal: null },
    memory: { total: vm.memory, available: vm.memory === null || vm.memoryUsed === null ? null : Math.max(0, vm.memory - vm.memoryUsed), swapTotal: null, swapFree: null },
    disks: vm.disks.map((disk) => ({ ...disk, inodes: null, inodesFree: null })),
    containers: [],
  };
}
