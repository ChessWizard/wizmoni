import type { Prisma } from '@prisma/client';
import { addDays, dayKey } from '@/core/costs/query';
import { lastCompleteCostDay } from '@/core/costs/unit';
import type { BilledLine, SavingDetail, SavingItem, SavingKind } from '@/core/costs/savings';
import { idleAddresses, idleDisks, monthlyCost, OVERSIZE_DAYS, oversize, percentile, SCAN_EVERY_MS, stoppedVms } from '@/core/costs/savings';
import { awsIdle, azureIdle } from '@/core/costs/idle-clouds';
import { readCostSettings } from '@/core/costs/settings';
import { describeError } from '@/core/format/errors';
import { azureId } from '@/core/azure/places';
import { inPool } from '@/core/async/pool';
import { hostOf, hostReady } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import type { CloudAccount } from '@/services/cloud/accounts';
import { cloudAccounts } from '@/services/cloud/accounts';
import { awsInventory, azureInventory } from '@/services/cloud/inventory';
import { prisma } from '@/services/db/client';
import { computeInventory } from '@/services/gcp/inventory';
import { readWindow } from '@/services/metrics/store';
import { consoleSettings } from '@/services/settings/settings';
import { costRows } from './read';
import { recordScan } from './settings';

const HOUR = 3_600_000;

export interface ScanTarget {
  account: string;
  credentialId: string | null;
}

export interface SavingRow {
  id: string;
  key: string;
  kind: SavingKind;
  name: string;
  account: string;
  location: string;
  resourceId: string | null;
  resourceName: string | null;
  detail: SavingDetail;
  monthly: number | null;
  currency: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  dismissedAt: number | null;
  dismissedBy: string | null;
  note: string | null;
}

export interface ScanOutcome {
  found: number;
  accounts: string[];
  errors: { account: string; message: string }[];
}

const running = new Set<string>();

/** The Google Cloud projects a project works in. */
export async function scanTargets(projectId: string): Promise<ScanTarget[]> {
  return (await cloudAccounts(projectId)).filter((item) => item.cloud === 'gcp').map((item) => ({ account: item.place, credentialId: item.credentialId }));
}

async function idleIn({ cloud, place, credentialId }: CloudAccount, now: number, idleDays: number): Promise<SavingItem[]> {
  if (cloud === 'aws') return awsIdle(await awsInventory({ credentialId, region: place }), now, idleDays);
  if (cloud === 'azure') return azureIdle(await azureInventory(credentialId, place), now, idleDays);
  const { disks, addresses, instances } = await computeInventory(credentialId, place);
  return [...idleDisks(place, disks, now, idleDays), ...idleAddresses(place, addresses, now, idleDays), ...stoppedVms(place, instances, disks, now, idleDays)];
}

async function machineOwners(projectId: string): Promise<Map<string, string>> {
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, kind: true, config: true } });
  const out = new Map<string, string>();
  for (const resource of resources) {
    const host = hostOf(resource.kind as ResourceKind, resource.config);
    if (host.type === 'aws_ec2') out.set(host.name, resource.id);
    if (host.type === 'azure_vm' && hostReady(host)) out.set(azureId('vm', host).toLowerCase(), resource.id);
    if (host.type !== 'gce') continue;
    out.set(`${host.project}/${host.zone}/instances/${host.instance}`, resource.id);
    for (const disk of host.disks) out.set(`${host.project}/${host.zone}/disks/${disk}`, resource.id);
  }
  return out;
}

function ownerKey(item: SavingItem): string | null {
  if (item.detail.cloud === 'aws') return String(item.detail.id);
  if (item.detail.cloud === 'azure') return item.key;
  if (item.kind === 'stopped-vm') return `${item.account}/${item.location}/instances/${item.name}`;
  if (item.kind === 'idle-disk') return `${item.account}/${item.location}/disks/${item.name}`;
  return null;
}

async function oversizedItems(projectId: string, now: number): Promise<{ items: SavingItem[]; unknown: Set<string> }> {
  const [resources, settings] = await Promise.all([
    prisma.resource.findMany({ where: { projectId, kind: { in: ['api', 'webapp', 'worker'] } }, select: { id: true, name: true, kind: true, state: { select: { derived: true } } } }),
    consoleSettings(),
  ]);
  const out: SavingItem[] = [];
  const unknown = new Set<string>();
  for (const resource of resources) {
    const info = (resource.state?.derived as { platformInfo?: PlatformInfo | null } | null)?.platformInfo;
    if (!info) {
      unknown.add(resource.id);
      continue;
    }
    const window = await readWindow(resource.id, ['platform.cpu', 'platform.memory'], { from: now - OVERSIZE_DAYS * 86_400_000, to: now, tier: '1h', bucketSec: 3600 }).catch(() => null);
    if (!window) {
      unknown.add(resource.id);
      continue;
    }
    const cpu = (window.series['platform.cpu'] ?? []).filter((point) => point.at + HOUR <= now).map((point) => point.max);
    const memory = (window.series['platform.memory'] ?? []).filter((point) => point.at + HOUR <= now).map((point) => point.max);
    const cpuPeak = percentile(cpu, 0.95);
    const memoryPeak = percentile(memory, 0.95);
    const verdict = oversize({
      instances: info.instances,
      minInstances: info.minInstances,
      maxInstances: info.maxInstances,
      manualInstances: info.manualInstances,
      scalingMode: info.scalingMode,
      cpuLimit: info.cpuLimit,
      memoryLimit: info.memoryLimit,
      cpuPeak,
      memoryPeak,
      hours: Math.max(cpu.length, memory.length),
      target: settings.targetUtilization,
    });
    if (!verdict) continue;
    const action = verdict.action;
    const detail: SavingDetail = {
      action: action.type,
      need: Math.round(verdict.need * 1000) / 1000,
      cpuPeak: cpuPeak === null ? null : Math.round(cpuPeak * 10) / 10,
      memoryPeak: memoryPeak === null ? null : Math.round(memoryPeak * 10) / 10,
      target: settings.targetUtilization,
      saveShare: verdict.saveShare === null ? null : Math.round(verdict.saveShare * 1000) / 1000,
      from: action.type === 'size' ? null : action.from,
      to: action.type === 'size' ? null : action.to,
      cpuFrom: action.type === 'size' && action.cpu ? action.cpu.from : null,
      cpuTo: action.type === 'size' && action.cpu ? action.cpu.to : null,
      memoryFrom: action.type === 'size' && action.memory ? action.memory.from : null,
      memoryTo: action.type === 'size' && action.memory ? action.memory.to : null,
      resourceMonthly: null,
    };
    out.push({ key: `oversized:${resource.id}`, kind: 'oversized', name: resource.name, account: '', location: resource.kind, resourceId: resource.id, idleSince: null, detail });
  }
  return { items: out, unknown };
}

export async function scanSavings(projectId: string, now = Date.now()): Promise<ScanOutcome | null> {
  if (running.has(projectId)) return null;
  running.add(projectId);
  try {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { costSettings: true } });
    if (!project) return null;
    const settings = readCostSettings(project.costSettings);
    const targets = await cloudAccounts(projectId);
    const read = await inPool(targets, 4, async (target) => {
      try {
        return { target, items: await idleIn(target, now, settings.idleDays), message: null };
      } catch (error) {
        return { target, items: [], message: describeError(error).slice(0, 500) };
      }
    });
    const items = read.flatMap((item) => item.items);
    const scanned = read.flatMap((item) => (item.message === null ? [item.target.label] : []));
    const errors = read.flatMap((item) => (item.message === null ? [] : [{ account: item.target.label, message: item.message }]));
    const unread = new Set(read.flatMap((item) => (item.message === null ? [] : [item.target.place])));
    const owners = await machineOwners(projectId);
    for (const item of items) {
      const key = ownerKey(item);
      const owner = key ? owners.get(key) : undefined;
      if (owner) item.resourceId = owner;
    }
    const sized = await oversizedItems(projectId, now);
    items.push(...sized.items);
    const today = dayKey(now);
    const { rows } = await costRows(projectId, addDays(today, -32), today, today);
    const lastBilling = rows.reduce<string | null>((last, row) => (row.origin === 'billing' && (!last || row.day > last) ? row.day : last), null);
    const complete = lastCompleteCostDay(lastBilling, today);
    const from = addDays(complete, -29);
    const lines: BilledLine[] = rows.filter((row) => row.day >= from && row.day <= complete && (row.origin === 'billing' || row.kind !== null)).map((row) => ({ day: row.day, account: row.account, service: row.service, resourceName: row.origin === 'billing' ? (row.itemKey?.split('/').pop() ?? row.resourceName) : row.resourceName, globalName: row.itemKey ?? '', cost: row.cost, credits: row.credits, currency: row.currency, resourceId: row.resourceId }));
    const existing = await prisma.costSaving.findMany({ where: { projectId }, select: { id: true, key: true, kind: true, account: true, resourceId: true } });
    const byKey = new Map(existing.map((row) => [row.key, row]));
    const seen = new Set<string>();
    for (const item of items) {
      seen.add(item.key);
      const cost = monthlyCost(item, lines);
      let monthly = cost?.monthly ?? null;
      if (item.kind === 'oversized') {
        item.detail.resourceMonthly = cost?.monthly ?? null;
        const share = typeof item.detail.saveShare === 'number' ? item.detail.saveShare : null;
        monthly = cost && share !== null ? Math.round(cost.monthly * share * 100) / 100 : null;
      }
      const data = {
        kind: item.kind,
        name: item.name,
        account: item.account,
        location: item.location,
        resourceId: item.resourceId,
        detail: { ...item.detail, idleSince: item.idleSince } as Prisma.InputJsonValue,
        monthly,
        currency: cost?.currency ?? null,
        lastSeenAt: new Date(now),
      };
      const current = byKey.get(item.key);
      if (current) await prisma.costSaving.update({ where: { id: current.id }, data });
      else await prisma.costSaving.create({ data: { ...data, projectId, key: item.key, firstSeenAt: new Date(now) } });
    }
    const kept = (row: { key: string; kind: string; account: string; resourceId: string | null }) => (row.kind === 'oversized' ? row.resourceId !== null && sized.unknown.has(row.resourceId) : unread.has(row.account) || [...unread].some((place) => row.key.startsWith(`aws:${place}:`)));
    const gone = existing.filter((row) => !seen.has(row.key) && !kept(row));
    if (gone.length) await prisma.costSaving.deleteMany({ where: { id: { in: gone.map((row) => row.id) } } });
    const outcome = { found: items.length, accounts: scanned, errors };
    await recordScan(projectId, { at: now, ...outcome });
    return outcome;
  } finally {
    running.delete(projectId);
  }
}

export async function savingsTick(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, costSettings: true } });
  for (const project of projects) {
    const last = readCostSettings(project.costSettings).lastScan;
    if (last && now - last.at < SCAN_EVERY_MS) continue;
    await scanSavings(project.id, now).catch(() => null);
  }
}

export async function savingRows(projectId: string): Promise<SavingRow[]> {
  const rows = await prisma.costSaving.findMany({ where: { projectId }, include: { resource: { select: { name: true } } }, orderBy: [{ monthly: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }] });
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    kind: row.kind as SavingKind,
    name: row.name,
    account: row.account,
    location: row.location,
    resourceId: row.resourceId,
    resourceName: row.resource?.name ?? null,
    detail: row.detail as SavingDetail,
    monthly: row.monthly,
    currency: row.currency,
    firstSeenAt: row.firstSeenAt.getTime(),
    lastSeenAt: row.lastSeenAt.getTime(),
    dismissedAt: row.dismissedAt?.getTime() ?? null,
    dismissedBy: row.dismissedBy,
    note: row.note,
  }));
}

export async function dismissSaving(projectId: string, id: string, by: string, note: string | null): Promise<{ name: string } | null> {
  const row = await prisma.costSaving.findFirst({ where: { id, projectId }, select: { id: true, name: true } });
  if (!row) return null;
  await prisma.costSaving.update({ where: { id }, data: { dismissedAt: new Date(), dismissedBy: by, note } });
  return { name: row.name };
}

export async function restoreSaving(projectId: string, id: string): Promise<{ name: string } | null> {
  const row = await prisma.costSaving.findFirst({ where: { id, projectId }, select: { id: true, name: true } });
  if (!row) return null;
  await prisma.costSaving.update({ where: { id }, data: { dismissedAt: null, dismissedBy: null, note: null } });
  return { name: row.name };
}
