import type { VirtualMachine } from '../machines/virtual';
import type { InstanceState } from '../workers/instances';

export interface GceInstance {
  id?: string;
  name?: string;
  status?: string;
  statusMessage?: string;
  machineType?: string;
  zone?: string;
  lastStartTimestamp?: string;
  networkInterfaces?: { networkIP?: string; accessConfigs?: { natIP?: string }[] }[];
  disks?: { boot?: boolean; deviceName?: string; source?: string; diskSizeGb?: string; licenses?: string[]; architecture?: string }[];
}

export interface GceMachineType {
  guestCpus?: number;
  memoryMb?: number;
  architecture?: string;
}

/** Shares are between 0 and 1. */
export interface GceUsage {
  cpu: number | null;
  memory: number | null;
  memoryBytes: number | null;
  disks: { device: string; share: number; total: number | null }[];
}

const STATES: Record<string, InstanceState> = {
  RUNNING: 'running',
  PROVISIONING: 'starting',
  STAGING: 'starting',
  PENDING: 'starting',
  PENDING_STOP: 'stopping',
  STOPPING: 'stopping',
  SUSPENDING: 'stopping',
  DEPROVISIONING: 'stopping',
  STOPPED: 'stopped',
  SUSPENDED: 'stopped',
  TERMINATED: 'stopped',
  REPAIRING: 'failed',
};

const GIB = 1024 ** 3;
const tail = (path: string | undefined): string => (path ?? '').split('/').pop() ?? '';

/** The licence of the boot disk names the system it was made from: `…/ubuntu-2404-lts` */
function systemOf(instance: GceInstance): string {
  const boot = instance.disks?.find((disk) => disk.boot) ?? instance.disks?.[0];
  return tail(boot?.licenses?.find((licence) => !/\/(?:nested|enable|google-cloud)/i.test(licence)));
}

export function gceMachine(input: { instance: GceInstance; type: GceMachineType | null; usage: GceUsage | null }): VirtualMachine {
  const { instance, type, usage } = input;
  const state = STATES[instance.status ?? ''] ?? 'unknown';
  const memory = type?.memoryMb ? type.memoryMb * 1024 ** 2 : null;
  const boot = instance.disks?.find((disk) => disk.boot);
  const bootBytes = Number(boot?.diskSizeGb) > 0 ? Number(boot?.diskSizeGb) * GIB : null;
  const started = Date.parse(instance.lastStartTimestamp ?? '');
  const disks = (usage?.disks ?? []).flatMap((disk) => {
    const total = disk.total ?? (usage?.disks.length === 1 ? bootBytes : null);
    return total === null ? [] : [{ name: disk.device, total, free: total * (1 - Math.min(1, disk.share)) }];
  });
  return {
    id: String(instance.id ?? instance.name ?? ''),
    name: instance.name ?? '',
    state,
    detail: state === 'running' ? '' : [instance.status, instance.statusMessage].filter(Boolean).join(': '),
    size: tail(instance.machineType),
    image: systemOf(instance),
    arch: (type?.architecture ?? boot?.architecture) === 'ARM64' ? 'arm64' : 'x86_64',
    cores: type?.guestCpus ?? null,
    memory,
    startedAt: state === 'running' && Number.isFinite(started) ? started : null,
    privateAddress: instance.networkInterfaces?.[0]?.networkIP ?? '',
    publicAddress: instance.networkInterfaces?.flatMap((face) => face.accessConfigs ?? []).find((access) => access.natIP)?.natIP ?? '',
    zone: tail(instance.zone),
    cpu: usage?.cpu ?? null,
    memoryUsed: usage?.memoryBytes ?? (memory === null || usage?.memory === null || usage?.memory === undefined ? null : usage.memory * memory),
    disks,
  };
}
