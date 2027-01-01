import { cpuCores, memoryBytes } from '@/core/workers/quantity';
import { DAYS_PER_MONTH } from './rates';

export const SAVING_KINDS = ['idle-disk', 'idle-address', 'stopped-vm', 'oversized'] as const;
export type SavingKind = (typeof SAVING_KINDS)[number];

export const SCAN_EVERY_MS = 24 * 3_600_000;
export const OVERSIZE_DAYS = 14;
export const OVERSIZE_MIN_HOURS = 7 * 24;
export const OVERSIZE_NEED = 0.5;

const DAY = 86_400_000;

export interface GceDisk {
  name: string;
  zone?: string;
  region?: string;
  sizeGb?: string;
  type?: string;
  users?: string[];
  creationTimestamp?: string;
  lastAttachTimestamp?: string;
  lastDetachTimestamp?: string;
  selfLink?: string;
}

export interface GceAddress {
  name: string;
  address?: string;
  status?: string;
  addressType?: string;
  region?: string;
  creationTimestamp?: string;
  selfLink?: string;
  networkTier?: string;
}

export interface GceInstance {
  name: string;
  zone?: string;
  status?: string;
  machineType?: string;
  creationTimestamp?: string;
  lastStopTimestamp?: string;
  lastSuspendedTimestamp?: string;
  disks?: { source?: string; boot?: boolean }[];
  selfLink?: string;
}

export type SavingDetail = Record<string, string | number | boolean | null | string[]>;

export interface SavingItem {
  key: string;
  kind: SavingKind;
  name: string;
  account: string;
  location: string;
  resourceId: string | null;
  idleSince: number | null;
  detail: SavingDetail;
}

export function lastSegment(url: string | undefined): string {
  if (!url) return '';
  const parts = url.split('/');
  return parts[parts.length - 1] ?? '';
}

function stamp(value: string | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

function itemKey(kind: SavingKind, account: string, location: string, name: string, selfLink: string | undefined): string {
  return selfLink || `${kind}:${account}/${location}/${name}`;
}

export function idleDisks(account: string, disks: GceDisk[], now: number, idleDays: number): SavingItem[] {
  const out: SavingItem[] = [];
  for (const disk of disks) {
    if (disk.users?.length) continue;
    const since = stamp(disk.lastDetachTimestamp) ?? stamp(disk.creationTimestamp);
    if (since === null || now - since < idleDays * DAY) continue;
    const location = lastSegment(disk.zone) || lastSegment(disk.region) || 'global';
    const size = Number(disk.sizeGb);
    out.push({
      key: itemKey('idle-disk', account, location, disk.name, disk.selfLink),
      kind: 'idle-disk',
      name: disk.name,
      account,
      location,
      resourceId: null,
      idleSince: since,
      detail: { sizeGb: Number.isFinite(size) && size > 0 ? size : null, type: lastSegment(disk.type) || null, createdAt: stamp(disk.creationTimestamp), lastAttachedAt: stamp(disk.lastAttachTimestamp), neverAttached: !disk.lastAttachTimestamp },
    });
  }
  return out;
}

export function idleAddresses(account: string, addresses: GceAddress[], now: number, idleDays: number): SavingItem[] {
  const out: SavingItem[] = [];
  for (const address of addresses) {
    if (address.status !== 'RESERVED') continue;
    if ((address.addressType ?? 'EXTERNAL') !== 'EXTERNAL') continue;
    const since = stamp(address.creationTimestamp);
    if (since === null || now - since < idleDays * DAY) continue;
    const location = lastSegment(address.region) || 'global';
    out.push({
      key: itemKey('idle-address', account, location, address.name, address.selfLink),
      kind: 'idle-address',
      name: address.name,
      account,
      location,
      resourceId: null,
      idleSince: since,
      detail: { address: address.address ?? null, tier: address.networkTier ?? null },
    });
  }
  return out;
}

const STOPPED = new Set(['TERMINATED', 'STOPPED', 'SUSPENDED']);

export function stoppedVms(account: string, instances: GceInstance[], disks: GceDisk[], now: number, idleDays: number): SavingItem[] {
  const bySelf = new Map(disks.filter((disk) => disk.selfLink).map((disk) => [disk.selfLink as string, disk]));
  const out: SavingItem[] = [];
  for (const instance of instances) {
    if (!STOPPED.has(instance.status ?? '')) continue;
    const since = stamp(instance.status === 'SUSPENDED' ? instance.lastSuspendedTimestamp : instance.lastStopTimestamp);
    if (since === null || now - since < idleDays * DAY) continue;
    const attached = (instance.disks ?? []).map((item) => (item.source ? bySelf.get(item.source) : undefined));
    const names = (instance.disks ?? []).map((item, index) => attached[index]?.name ?? lastSegment(item.source)).filter(Boolean);
    const diskGb = attached.reduce((sum, disk) => sum + (Number(disk?.sizeGb) || 0), 0);
    const location = lastSegment(instance.zone) || 'global';
    out.push({
      key: itemKey('stopped-vm', account, location, instance.name, instance.selfLink),
      kind: 'stopped-vm',
      name: instance.name,
      account,
      location,
      resourceId: null,
      idleSince: since,
      detail: { status: instance.status ?? null, machineType: lastSegment(instance.machineType) || null, disks: names, diskGb: diskGb || null },
    });
  }
  return out;
}

export function percentile(values: number[], share: number): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
  return sorted[index];
}

export interface OversizeInput {
  instances: number | null;
  minInstances: number | null;
  maxInstances: number | null;
  manualInstances: number | null;
  scalingMode: string | null;
  cpuLimit: string | null;
  memoryLimit: string | null;
  cpuPeak: number | null;
  memoryPeak: number | null;
  hours: number;
  target: number;
}

export type OversizeAction =
  | { type: 'instances'; from: number; to: number }
  | { type: 'minInstances'; from: number; to: number }
  | { type: 'size'; cpu: { from: number; to: number } | null; memory: { from: number; to: number } | null };

export interface OversizeVerdict {
  need: number;
  action: OversizeAction;
  saveShare: number | null;
}

function fixedCount(input: OversizeInput): number | null {
  if (input.manualInstances !== null && input.manualInstances > 0) return input.manualInstances;
  if (input.scalingMode === 'MANUAL' && input.instances !== null && input.instances > 0) return input.instances;
  if (input.minInstances !== null && input.minInstances > 0 && input.minInstances === input.maxInstances) return input.minInstances;
  return null;
}

export function oversize(input: OversizeInput): OversizeVerdict | null {
  if (input.hours < OVERSIZE_MIN_HOURS) return null;
  const target = Math.min(Math.max(input.target, 0.1), 1) * 100;
  const cpuNeed = input.cpuPeak === null ? null : input.cpuPeak / target;
  const memoryNeed = input.memoryPeak === null ? null : input.memoryPeak / target;
  const needs = [cpuNeed, memoryNeed].filter((value): value is number => value !== null);
  if (!needs.length) return null;
  const need = Math.max(...needs);
  if (need > OVERSIZE_NEED) return null;
  const fixed = fixedCount(input);
  if (fixed !== null && fixed > 1) {
    const to = Math.max(Math.min(2, fixed), Math.ceil(fixed * need));
    if (to < fixed) return { need, action: { type: 'instances', from: fixed, to }, saveShare: 1 - to / fixed };
  }
  const minimum = input.minInstances ?? 0;
  if (fixed === null && minimum > 1) {
    const to = Math.max(1, Math.ceil(minimum * need));
    if (to < minimum) return { need, action: { type: 'minInstances', from: minimum, to }, saveShare: null };
  }
  const cores = cpuCores(input.cpuLimit);
  const bytes = memoryBytes(input.memoryLimit);
  const cpu = cpuNeed !== null && cpuNeed <= OVERSIZE_NEED && cores !== null && cores > 0.25 ? { from: cores, to: cores / 2 } : null;
  const memory = memoryNeed !== null && memoryNeed <= OVERSIZE_NEED && bytes !== null && bytes > 256 * 1024 ** 2 ? { from: bytes, to: bytes / 2 } : null;
  if (!cpu && !memory) return null;
  return { need, action: { type: 'size', cpu, memory }, saveShare: null };
}

export interface BilledLine {
  day: string;
  account: string;
  service: string;
  resourceName: string;
  globalName: string;
  cost: number;
  credits: number;
  currency: string;
  resourceId?: string | null;
}

const COLLECTION: Record<Exclude<SavingKind, 'oversized'>, string> = { 'idle-disk': 'disks', 'idle-address': 'addresses', 'stopped-vm': 'instances' };

export function billedFor(item: Pick<SavingItem, 'kind' | 'name' | 'account' | 'resourceId' | 'detail'>, line: BilledLine): boolean {
  if (item.kind === 'oversized') return Boolean(item.resourceId) && line.resourceId === item.resourceId;
  if (typeof item.detail.cloud === 'string') {
    const held = item.kind === 'stopped-vm' && Array.isArray(item.detail.disks) ? item.detail.disks : [];
    const billed = line.globalName.toLowerCase();
    return [item.detail.id, ...held].some((id) => typeof id === 'string' && id !== '' && (billed === id.toLowerCase() || billed.endsWith(`/${id.toLowerCase()}`)));
  }
  if (line.account && item.account && line.account !== item.account) return false;
  if (!/compute engine|networking/i.test(line.service)) return false;
  const names = new Set([item.name]);
  if (item.kind === 'stopped-vm' && Array.isArray(item.detail.disks)) for (const disk of item.detail.disks) names.add(disk);
  if (names.has(line.resourceName)) return true;
  const collections = item.kind === 'stopped-vm' ? ['instances', 'disks'] : [COLLECTION[item.kind]];
  return collections.some((collection) => [...names].some((name) => line.globalName.endsWith(`/${collection}/${name}`)));
}

export function monthlyCost(item: Pick<SavingItem, 'kind' | 'name' | 'account' | 'resourceId' | 'detail'>, lines: BilledLine[]): { monthly: number; currency: string } | null {
  const days = new Set<string>();
  const byCurrency = new Map<string, number>();
  for (const line of lines) {
    if (!billedFor(item, line)) continue;
    days.add(line.day);
    byCurrency.set(line.currency, (byCurrency.get(line.currency) ?? 0) + line.cost + line.credits);
  }
  if (!days.size) return null;
  const [currency, total] = [...byCurrency.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
  if (!(total > 0)) return null;
  return { monthly: Math.round(((total / days.size) * DAYS_PER_MONTH) * 100) / 100, currency };
}
