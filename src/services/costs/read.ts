import type { CostSource } from '@prisma/client';
import type { CostOwner } from '@/core/costs/match';
import { itemKey, ownerOf } from '@/core/costs/match';
import type { CostQuery, CostReport, CostRow } from '@/core/costs/query';
import { buildReport, dayAt, dayKey, fetchWindow } from '@/core/costs/query';
import type { CostSplit, RateInput } from '@/core/costs/rates';
import { rateRows } from '@/core/costs/rates';
import { hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import { cpuCores, memoryBytes } from '@/core/workers/quantity';
import { prisma } from '@/services/db/client';

export interface CostResource {
  id: string;
  name: string;
  kind: ResourceKind;
  clusterId: string | null;
  credentialId: string | null;
}

export interface CostSourceStatus {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  lastBytes: number | null;
}

export interface CostPayload {
  report: CostReport;
  resources: CostResource[];
  sources: CostSourceStatus[];
  rates: number;
  unassignedItems: { key: string; label: string; service: string; account: string; total: number }[];
  today: string;
}

function limits(derived: unknown): { cpu: number | null; memory: number | null } {
  const info = (derived as { platformInfo?: { cpuLimit?: string | null; memoryLimit?: string | null; instances?: number | null } } | null)?.platformInfo;
  if (!info) return { cpu: null, memory: null };
  const instances = info.instances && info.instances > 0 ? info.instances : 1;
  const cpu = cpuCores(info.cpuLimit ?? null);
  const memory = memoryBytes(info.memoryLimit ?? null);
  return { cpu: cpu === null ? null : cpu * instances, memory: memory === null ? null : memory * instances };
}

function statusOf(source: CostSource): CostSourceStatus {
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    enabled: source.enabled,
    lastSyncAt: source.lastSyncAt?.getTime() ?? null,
    lastError: source.lastError,
    lastBytes: source.lastBytes === null ? null : Number(source.lastBytes),
  };
}

export async function sourceStatuses(projectId: string): Promise<CostSourceStatus[]> {
  const sources = await prisma.costSource.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  return sources.map(statusOf);
}

export function membersOf(resources: CostResource[], ids: string[]): Set<string> | null {
  if (!ids.length) return null;
  const out = new Set<string>(ids);
  for (const resource of resources) if (resource.clusterId && out.has(resource.clusterId)) out.add(resource.id);
  return out;
}

export async function costRows(projectId: string, from: string, to: string, today: string): Promise<{ rows: CostRow[]; resources: CostResource[]; rates: number }> {
  const [resourceRows, sources, lines, rates, assignments, credentials] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true, clusterId: true, credentialId: true, state: { select: { derived: true } } } }),
    prisma.costSource.findMany({ where: { projectId }, select: { id: true, name: true } }),
    prisma.costLine.findMany({ where: { projectId, day: { gte: new Date(dayAt(from)), lte: new Date(dayAt(to)) } } }),
    prisma.costRate.findMany({ where: { projectId } }),
    prisma.costAssignment.findMany({ where: { projectId } }),
    prisma.credential.findMany({ where: { projectId }, select: { id: true, name: true } }),
  ]);
  const resources: CostResource[] = resourceRows.map((row) => ({ id: row.id, name: row.name, kind: row.kind as ResourceKind, clusterId: row.clusterId, credentialId: row.credentialId }));
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const owners: CostOwner[] = resourceRows.map((row) => ({ resourceId: row.id, host: hostOf(row.kind as ResourceKind, row.config) })).filter((owner) => owner.host.type !== 'none');
  const sourceName = new Map(sources.map((source) => [source.id, source.name]));
  const assigned = new Map<string, Map<string, string>>();
  for (const item of assignments) {
    const map = assigned.get(item.sourceId) ?? new Map<string, string>();
    map.set(item.key, item.resourceId);
    assigned.set(item.sourceId, map);
  }
  const ownerCache = new Map<string, string | null>();
  const rows: CostRow[] = lines.map((line) => {
    const cacheKey = `${line.sourceId}|${line.account}|${line.service}|${line.resourceName}|${line.globalName}|${line.region}`;
    let owner = ownerCache.get(cacheKey);
    if (owner === undefined) {
      owner = ownerOf(line, owners, assigned.get(line.sourceId) ?? new Map());
      ownerCache.set(cacheKey, owner);
    }
    const resource = owner ? byId.get(owner) : undefined;
    return {
      day: dayKey(line.day.getTime()),
      cost: line.cost,
      credits: line.credits,
      currency: line.currency,
      resourceId: resource?.id ?? null,
      resourceName: resource?.name ?? (line.resourceName || line.globalName.split('/').pop() || ''),
      kind: resource?.kind ?? null,
      service: line.service,
      sku: line.sku,
      region: line.region,
      account: line.account,
      source: sourceName.get(line.sourceId) ?? '',
      origin: 'billing',
      usage: line.usage,
      unit: line.unit,
      itemKey: itemKey(line),
    };
  });
  const credentialName = new Map(credentials.map((credential) => [credential.id, credential.name]));
  const derivedOf = new Map(resourceRows.map((row) => [row.id, row.state?.derived ?? null]));
  for (const rate of rates) {
    const targets = rate.resourceId
      ? resources.filter((resource) => resource.id === rate.resourceId)
      : rate.credentialId
        ? resources.filter((resource) => resource.credentialId === rate.credentialId && resource.kind !== 'cluster')
        : [];
    const input: RateInput = {
      id: rate.id,
      name: rate.name,
      monthly: rate.monthly,
      currency: rate.currency,
      split: rate.split as CostSplit,
      startsOn: rate.startsOn ? dayKey(rate.startsOn.getTime()) : null,
      endsOn: rate.endsOn ? dayKey(rate.endsOn.getTime()) : null,
      account: rate.credentialId ? (credentialName.get(rate.credentialId) ?? '') : '',
      targets: targets.map((resource) => {
        const limit = limits(derivedOf.get(resource.id));
        return { resourceId: resource.id, name: resource.name, kind: resource.kind, weight: rate.split === 'cpu' ? limit.cpu : rate.split === 'memory' ? limit.memory : 1 };
      }),
    };
    rows.push(...rateRows(input, from, to, today));
  }
  return { rows, resources, rates: rates.length };
}

export async function costReport(projectId: string, query: CostQuery, now = Date.now()): Promise<CostPayload> {
  const today = dayKey(now);
  const window = fetchWindow(query, today);
  const [{ rows, resources, rates }, sources] = await Promise.all([costRows(projectId, window.from, window.to, today), prisma.costSource.findMany({ where: { projectId }, orderBy: { name: 'asc' } })]);
  const members = membersOf(resources, query.resources);
  const report = buildReport(rows, query, today, members);
  const unassigned = new Map<string, { key: string; label: string; service: string; account: string; total: number }>();
  if (!members) {
    for (const row of rows) {
      if (row.resourceId || row.origin !== 'billing' || row.day < query.from || row.day > query.to || row.currency !== report.currency) continue;
      const key = row.itemKey ?? '';
      if (!key) continue;
      const item = unassigned.get(key) ?? { key, label: row.resourceName, service: row.service, account: row.account, total: 0 };
      item.total += query.metric === 'gross' ? row.cost : row.cost + row.credits;
      unassigned.set(key, item);
    }
  }
  return {
    report,
    resources,
    sources: sources.map(statusOf),
    rates,
    unassignedItems: [...unassigned.values()].sort((a, b) => b.total - a.total).slice(0, 30),
    today,
  };
}
