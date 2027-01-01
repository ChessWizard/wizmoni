import type { InstanceSize, MachineUsage } from '@/core/aws/ec2';
import { ec2Machine, readInstanceSize } from '@/core/aws/ec2';
import { shareFromPct } from '@/core/aws/ecs';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import type { VirtualMachine } from '@/core/machines/virtual';
import type { AwsTarget } from '@/core/resources/kinds';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsPages, awsQuery, inRegion } from './client';
import { placeOf } from './ecs';
import type { AwsMetric } from './metrics';
import { AWS_METRICS_TTL_MS, awsDimensions, awsLatest } from './metrics';

const GIB = 1024 ** 3;
const DAY_MS = 24 * 60 * 60_000;
const BASIC = { minutes: 16, periodSec: 300 };
const AGENT = 'CWAgent';
const NO_FILES = /^(?:tmpfs|devtmpfs|overlay|squashfs|iso9660|efivarfs|nsfs|autofs)$/;

export async function ec2Instances(place: AwsPlace, input: Parameters<typeof awsQuery>[3] = {}): Promise<XmlElement[]> {
  const pages = await awsPages(
    (NextToken) => awsQuery(place, 'ec2', 'DescribeInstances', { ...input, ...(input && 'InstanceId' in input ? {} : { MaxResults: 1000 }), NextToken }),
    (page) => xmlList(page, 'reservationSet'),
    (page) => xmlText(page, 'nextToken'),
  );
  return pages.flatMap((reservation) => xmlList(reservation, 'instancesSet'));
}

/** An instance by its id, or by its Name tag when just one has it. */
export async function ec2Instance(place: AwsPlace, target: Pick<AwsTarget, 'name'>): Promise<XmlElement> {
  const byId = /^i-[0-9a-f]{8,17}$/.test(target.name);
  const found = await ec2Instances(place, byId ? { InstanceId: [target.name] } : { Filter: [{ Name: 'tag:Name', Value: [target.name] }, { Name: 'instance-state-name', Value: ['pending', 'running', 'stopping', 'stopped'] }] });
  if (!found.length) throw new Error(`There is no EC2 instance ${byId ? 'with the id' : 'named'} "${target.name}"${inRegion(place)}.`);
  const running = found.filter((item) => xmlText(item, 'instanceState', 'name') === 'running');
  const chosen = running.length ? running : found;
  if (chosen.length > 1) throw new Error(`${chosen.length} EC2 instances are named "${target.name}"; enter the id of the one that is meant: ${chosen.slice(0, 5).map((item) => xmlText(item, 'instanceId')).join(', ')}.`);
  return chosen[0];
}

export function instanceSize(place: AwsPlace, type: string): Promise<InstanceSize> {
  return cachedFor(`aws:size:${place.region}:${type}`, DAY_MS, async () => readInstanceSize(xmlList(await awsQuery(place, 'ec2', 'DescribeInstanceTypes', { InstanceType: [type] }), 'instanceTypeSet')[0]));
}

async function rootDisk(place: AwsPlace, instance: XmlElement): Promise<number | null> {
  const root = xmlText(instance, 'rootDeviceName');
  const volume = xmlText(xmlList(instance, 'blockDeviceMapping').find((item) => xmlText(item, 'deviceName') === root), 'ebs', 'volumeId');
  if (!volume) return null;
  const size = xmlNumber(xmlList(await awsQuery(place, 'ec2', 'DescribeVolumes', { VolumeId: [volume] }), 'volumeSet')[0], 'size');
  return size === null ? null : size * GIB;
}

/** CloudWatch counts the processor of every instance; memory and disks are written by its agent, under the dimensions it was set up with. */
async function usageOf(place: AwsPlace, id: string): Promise<MachineUsage> {
  const [cpu, memoryDims, diskDims] = await Promise.all([
    awsLatest(place, { cpu: { namespace: 'AWS/EC2', name: 'CPUUtilization', stat: 'Average', dims: { InstanceId: id } } }, BASIC).then((found) => found.cpu),
    awsDimensions(place, AGENT, 'mem_used_percent', { InstanceId: id }).catch(() => []),
    awsDimensions(place, AGENT, 'disk_used_percent', { InstanceId: id }).catch(() => []),
  ]);
  const disks = diskDims.filter((dims) => dims.path && !NO_FILES.test(dims.fstype ?? '')).slice(0, 10);
  const metrics: Record<string, AwsMetric> = {
    ...(memoryDims[0] ? { memory: { namespace: AGENT, name: 'mem_used_percent', stat: 'Average', dims: memoryDims[0] } } : {}),
    ...Object.fromEntries(disks.flatMap((dims, index) => [[`share${index}`, { namespace: AGENT, name: 'disk_used_percent', stat: 'Average', dims }], [`total${index}`, { namespace: AGENT, name: 'disk_total', stat: 'Average', dims }]])),
  };
  const found = Object.keys(metrics).length ? await awsLatest(place, metrics, BASIC).catch(() => ({}) as Record<string, number | null>) : {};
  return {
    cpu: shareFromPct(cpu),
    memory: shareFromPct(found.memory),
    disks: disks.flatMap((dims, index) => {
      const share = shareFromPct(found[`share${index}`]);
      return share === null ? [] : [{ path: dims.path, share, total: found[`total${index}`] ?? null }];
    }),
  };
}

export async function ec2MachineOf(credentialId: string | null, target: AwsTarget): Promise<VirtualMachine> {
  const place = placeOf(credentialId, target);
  const instance = await ec2Instance(place, target);
  const id = xmlText(instance, 'instanceId');
  const running = xmlText(instance, 'instanceState', 'name') === 'running';
  const [size, status, usage, rootBytes] = await Promise.all([
    instanceSize(place, xmlText(instance, 'instanceType')).catch(() => ({ cores: null, memory: null })),
    awsQuery(place, 'ec2', 'DescribeInstanceStatus', { InstanceId: [id], IncludeAllInstances: true })
      .then((found) => xmlList(found, 'instanceStatusSet')[0])
      .catch(() => undefined),
    running ? cachedFor(`aws:usage:ec2:${credentialId}:${place.region}:${id}`, AWS_METRICS_TTL_MS, () => usageOf(place, id)).catch(() => undefined) : undefined,
    cachedFor(`aws:root:${credentialId}:${place.region}:${id}`, 60 * 60_000, () => rootDisk(place, instance)).catch(() => null),
  ]);
  return ec2Machine({ instance, size, status, usage, rootBytes });
}
