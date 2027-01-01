import type { CostSourceKind } from '@/core/costs/clouds';
import { dayKey, parseCostQuery } from '@/core/costs/query';
import type { ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import type { CostsInitial } from './components/costs-screen';
import type { CostsManage } from './components/cost-sources';

export function costsInitial(search: Record<string, string | string[] | undefined>, defaults: { group?: string } = {}): CostsInitial {
  const flat = Object.fromEntries(Object.entries(search).map(([key, value]) => [key, typeof value === 'string' ? value : undefined]));
  const query = parseCostQuery({ group: defaults.group, ...flat }, dayKey(Date.now()));
  return {
    range: query.range,
    from: query.from,
    to: query.to,
    granularity: typeof flat.granularity === 'string' ? query.granularity : null,
    group: query.groupBy,
    metric: query.metric,
    resources: query.resources,
    service: query.service,
  };
}

export async function costResources(projectId: string): Promise<{ id: string; name: string; kind: ResourceKind; clusterId: string | null }[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, clusterId: true }, orderBy: { name: 'asc' } });
  return rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind as ResourceKind, clusterId: row.clusterId }));
}

export async function costsManage(projectId: string): Promise<CostsManage> {
  const [sources, rates, assignments, credentials, line] = await Promise.all([
    prisma.costSource.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    prisma.costRate.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    prisma.costAssignment.findMany({ where: { projectId }, include: { resource: { select: { name: true } } }, distinct: ['key'] }),
    prisma.credential.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.costLine.findFirst({ where: { projectId }, select: { currency: true }, orderBy: { day: 'desc' } }),
  ]);
  return {
    sources: sources.map((source) => ({ id: source.id, name: source.name, kind: source.kind as CostSourceKind, credentialId: source.credentialId, enabled: source.enabled, config: source.config as Record<string, unknown> })),
    rates: rates.map((rate) => ({
      id: rate.id,
      name: rate.name,
      resourceId: rate.resourceId,
      credentialId: rate.credentialId,
      monthly: rate.monthly,
      currency: rate.currency,
      split: rate.split,
      startsOn: rate.startsOn ? dayKey(rate.startsOn.getTime()) : null,
      endsOn: rate.endsOn ? dayKey(rate.endsOn.getTime()) : null,
      note: rate.note,
    })),
    assignments: assignments.map((item) => ({ key: item.key, resourceId: item.resourceId, resourceName: item.resource.name })),
    credentials,
    currency: line?.currency ?? rates[0]?.currency ?? 'USD',
  };
}
