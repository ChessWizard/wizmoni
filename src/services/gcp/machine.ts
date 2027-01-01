import type { GceInstance, GceMachineType, GceUsage } from '@/core/gcp/compute';
import { gceMachine } from '@/core/gcp/compute';
import type { VirtualMachine } from '@/core/machines/virtual';
import type { MonitoringSeriesList } from '@/core/metrics/monitoring-series';
import { maxNewest, newestByLabel, sumNewest } from '@/core/metrics/monitoring-series';
import type { GceTarget } from '@/core/resources/kinds';
import { cachedFor } from '@/services/platforms/cached';
import { gcpFetch } from './auth';
import { query } from './monitoring';

const BASE = 'https://compute.googleapis.com/compute/v1';
const DAY_MS = 24 * 60 * 60_000;
export const GCP_METRICS_TTL_MS = 55_000;

type Place = Pick<GceTarget, 'project' | 'zone' | 'instance'>;

const segment = encodeURIComponent;

export function gceInstance(credentialId: string | null, target: Place): Promise<GceInstance> {
  return gcpFetch<GceInstance>(credentialId, `${BASE}/projects/${segment(target.project)}/zones/${segment(target.zone)}/instances/${segment(target.instance)}`, { quotaProject: target.project });
}

function machineType(credentialId: string | null, target: Place, type: string): Promise<GceMachineType> {
  const path = /projects\/[^/]+\/zones\/[^/]+\/machineTypes\/[^/]+$/.exec(type)?.[0] ?? `projects/${segment(target.project)}/zones/${segment(target.zone)}/machineTypes/${segment(type)}`;
  return cachedFor(`gcp:type:${credentialId}:${path}`, DAY_MS, () => gcpFetch<GceMachineType>(credentialId, `${BASE}/${path}`, { quotaProject: target.project }));
}

const NONE: MonitoringSeriesList = {};

/** Compute Engine measures the processor from outside; memory and disks come from the Ops Agent in the machine, or for the e2 family from the hypervisor. */
async function usageOf(credentialId: string | null, target: Place, id: string): Promise<GceUsage> {
  const read = (type: string, labels = '', reducer?: string, groupBy: string[] = []) => query<MonitoringSeriesList>(credentialId, target.project, `metric.type="${type}" AND resource.type="gce_instance" AND resource.labels.instance_id="${id}"${labels}`, 'ALIGN_MEAN', reducer, groupBy);
  const [cpu, memory, balloon, disks, sizes] = await Promise.all([
    read('compute.googleapis.com/instance/cpu/utilization'),
    read('agent.googleapis.com/memory/percent_used', ' AND metric.labels.state="used"').catch(() => NONE),
    read('compute.googleapis.com/instance/memory/balloon/ram_used').catch(() => NONE),
    read('agent.googleapis.com/disk/percent_used', ' AND metric.labels.state="used"').catch(() => NONE),
    read('agent.googleapis.com/disk/bytes_used', '', 'REDUCE_SUM', ['metric.labels.device']).catch(() => NONE),
  ]);
  const share = maxNewest(memory);
  const totals = newestByLabel(sizes, 'device');
  return {
    cpu: maxNewest(cpu),
    memory: share === null ? null : share / 100,
    memoryBytes: share === null ? sumNewest(balloon) : null,
    disks: Object.entries(newestByLabel(disks, 'device'))
      .filter(([device]) => !/^\/?(?:dev\/)?(?:loop|ram|zram)\d/.test(device))
      .slice(0, 10)
      .map(([device, percent]) => ({ device, share: percent / 100, total: totals[device] ?? null })),
  };
}

export async function gceMachineOf(credentialId: string | null, target: Place): Promise<VirtualMachine> {
  const instance = await gceInstance(credentialId, target);
  const id = String(instance.id ?? '');
  const [type, usage] = await Promise.all([
    instance.machineType ? machineType(credentialId, target, instance.machineType).catch(() => null) : null,
    id && instance.status === 'RUNNING' ? cachedFor(`gcp:usage:gce:${credentialId}:${target.project}:${id}`, GCP_METRICS_TTL_MS, () => usageOf(credentialId, target, id)).catch(() => null) : null,
  ]);
  return gceMachine({ instance, type, usage });
}
