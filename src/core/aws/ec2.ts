import type { VirtualMachine } from '../machines/virtual';
import type { InstanceState } from '../workers/instances';
import type { XmlElement } from './xml';
import { xmlList, xmlNumber, xmlText } from './xml';

export interface InstanceSize {
  cores: number | null;
  memory: number | null;
}

export interface MachineUsage {
  cpu: number | null;
  /** Between 0 and 1. */
  memory: number | null;
  disks: { path: string; share: number; total: number | null }[];
}

export const NO_USAGE: MachineUsage = { cpu: null, memory: null, disks: [] };

const MIB = 1024 ** 2;
const STATES: Record<string, InstanceState> = { pending: 'starting', running: 'running', 'shutting-down': 'stopping', stopping: 'stopping', stopped: 'stopped', terminated: 'stopped' };
const CHECKS = [
  ['systemStatus', 'system status check'],
  ['instanceStatus', 'instance status check'],
  ['attachedEbsStatus', 'attached disk check'],
] as const;

export function ec2Name(instance: XmlElement): string {
  return xmlText(xmlList(instance, 'tagSet').find((tag) => xmlText(tag, 'key') === 'Name'), 'value');
}

export function readInstanceSize(type: XmlElement | undefined): InstanceSize {
  const mib = xmlNumber(type, 'memoryInfo', 'sizeInMiB');
  return { cores: xmlNumber(type, 'vCpuInfo', 'defaultVCpus'), memory: mib === null ? null : mib * MIB };
}

function failedChecks(status: XmlElement | undefined): string[] {
  return CHECKS.filter(([field]) => xmlText(status, field, 'status') === 'impaired').map(([, words]) => `${words} failed`);
}

function plannedEvents(status: XmlElement | undefined): string[] {
  return xmlList(status, 'eventsSet')
    .filter((event) => !/^\[Completed\]/i.test(xmlText(event, 'description')))
    .map((event) => [xmlText(event, 'code'), xmlText(event, 'notBefore').slice(0, 16).replace('T', ' ')].filter(Boolean).join(' '));
}

/** An EC2 instance: what it is, whether its checks pass, and its usage. Memory and disks are only known where the CloudWatch agent runs in it. */
export function ec2Machine(input: { instance: XmlElement; size: InstanceSize; status?: XmlElement; usage?: MachineUsage; rootBytes?: number | null }): VirtualMachine {
  const { instance, size, status, usage = NO_USAGE, rootBytes = null } = input;
  const known = STATES[xmlText(instance, 'instanceState', 'name')] ?? 'unknown';
  const failed = known === 'running' ? failedChecks(status) : [];
  const reason = known === 'stopped' || known === 'stopping' ? xmlText(instance, 'stateReason', 'message') || xmlText(instance, 'reason') : '';
  const launched = Date.parse(xmlText(instance, 'launchTime'));
  return {
    id: xmlText(instance, 'instanceId'),
    name: ec2Name(instance) || xmlText(instance, 'instanceId'),
    state: failed.length ? 'unhealthy' : known,
    detail: [...failed, ...plannedEvents(status), reason].filter(Boolean).join(' · '),
    size: xmlText(instance, 'instanceType'),
    image: xmlText(instance, 'platformDetails') || xmlText(instance, 'imageId'),
    arch: xmlText(instance, 'architecture'),
    cores: size.cores,
    memory: size.memory,
    startedAt: known === 'running' && Number.isFinite(launched) ? launched : null,
    privateAddress: xmlText(instance, 'privateIpAddress'),
    publicAddress: xmlText(instance, 'ipAddress'),
    zone: xmlText(instance, 'placement', 'availabilityZone'),
    cpu: usage.cpu,
    memoryUsed: usage.memory === null || size.memory === null ? null : usage.memory * size.memory,
    disks: usage.disks.flatMap((disk) => {
      const total = disk.total ?? (disk.path === '/' ? rootBytes : null);
      return total ? [{ name: disk.path, total, free: Math.max(0, total * (1 - disk.share)) }] : [];
    }),
  };
}
