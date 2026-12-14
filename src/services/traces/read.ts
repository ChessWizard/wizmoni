import { Prisma } from '@prisma/client';
import type { TraceSearch } from '@/core/traces/model';
import { parseAttributeFilter } from '@/core/traces/model';
import type { AttrValue, SpanEvent } from '@/core/traces/otlp';
import { traceSeries } from '@/core/observe/rules';
import { prisma } from '@/services/db/client';
import { readWindow } from '@/services/metrics/store';
import { traceSettings } from './settings';
import { spanStore, spansTable } from './store';

const DAY_MS = 86_400_000;

export interface ServiceSummary {
  service: string;
  resourceId: string | null;
  spans: number;
  lastSeenAt: number;
  requestsPerMin: number | null;
  errorShare: number | null;
  p95: number | null;
  series: { at: number; requests: number; errors: number; p95: number | null }[];
}

export async function traceServices(projectId: string, now = Date.now()): Promise<ServiceSummary[]> {
  await spanStore();
  const settings = await traceSettings(projectId);
  const rows = await prisma.$queryRaw<{ service: string; spans: bigint; last: Date }[]>(Prisma.sql`
    SELECT service, count(*) AS spans, max(started_at) AS last FROM ${spansTable}
    WHERE project_id = ${projectId} AND started_at >= ${new Date(now - 7 * DAY_MS)}
    GROUP BY service ORDER BY service
  `);
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true } });
  const byName = new Map(resources.map((resource) => [resource.name, resource.id]));
  return Promise.all(
    rows.map(async (row) => {
      const read = await readWindow(traceSeries(projectId, row.service), ['requests', 'errors', 'p95'], { from: now - 3_600_000, to: now, tier: 'raw', bucketSec: 60 }).catch(() => null);
      const requests = read?.series.requests ?? [];
      const errors = new Map((read?.series.errors ?? []).map((point) => [point.at, point.avg]));
      const p95 = new Map((read?.series.p95 ?? []).map((point) => [point.at, point.avg]));
      const total = requests.reduce((sum, point) => sum + point.avg, 0);
      const failed = requests.reduce((sum, point) => sum + (errors.get(point.at) ?? 0), 0);
      const p95Values = [...p95.values()];
      return {
        service: row.service,
        resourceId: settings.services[row.service] ?? byName.get(row.service) ?? null,
        spans: Number(row.spans),
        lastSeenAt: row.last.getTime(),
        requestsPerMin: requests.length ? total / 60 : null,
        errorShare: total > 0 ? failed / total : null,
        p95: p95Values.length ? Math.max(...p95Values) : null,
        series: requests.map((point) => ({ at: point.at, requests: point.avg, errors: errors.get(point.at) ?? 0, p95: p95.get(point.at) ?? null })),
      };
    }),
  );
}

export interface TraceHit {
  traceId: string;
  rootService: string;
  rootName: string;
  startedAt: number;
  durationMs: number;
  spans: number;
  services: string[];
  error: boolean;
}

export async function searchTraces(projectId: string, search: TraceSearch, now = Date.now()): Promise<TraceHit[]> {
  await spanStore();
  const from = new Date(now - search.windowMin * 60_000);
  const filters: Prisma.Sql[] = [Prisma.sql`project_id = ${projectId}`, Prisma.sql`started_at >= ${from}`];
  if (search.traceId) filters.push(Prisma.sql`trace_id = ${search.traceId.toLowerCase()}`);
  if (search.service) filters.push(Prisma.sql`service = ${search.service}`);
  if (search.operation) filters.push(Prisma.sql`name ILIKE ${`%${search.operation.replace(/[\\%_]/g, (char) => `\\${char}`)}%`}`);
  if (search.minMs !== null) filters.push(Prisma.sql`duration_us >= ${Math.round(search.minMs * 1000)}`);
  if (search.errorsOnly) filters.push(Prisma.sql`status = 2`);
  const attribute = parseAttributeFilter(search.attribute);
  if (attribute) {
    const numeric = Number(attribute.value);
    const options = [Prisma.sql`attributes @> ${JSON.stringify({ [attribute.key]: attribute.value })}::jsonb`, Prisma.sql`resource @> ${JSON.stringify({ [attribute.key]: attribute.value })}::jsonb`];
    if (attribute.value !== '' && Number.isFinite(numeric)) options.push(Prisma.sql`attributes @> ${JSON.stringify({ [attribute.key]: numeric })}::jsonb`);
    if (attribute.value === 'true' || attribute.value === 'false') options.push(Prisma.sql`attributes @> ${JSON.stringify({ [attribute.key]: attribute.value === 'true' })}::jsonb`);
    filters.push(Prisma.sql`(${Prisma.join(options, ' OR ')})`);
  }
  const matches = await prisma.$queryRaw<{ trace_id: string; last: Date }[]>(Prisma.sql`
    SELECT trace_id, max(started_at) AS last FROM ${spansTable}
    WHERE ${Prisma.join(filters, ' AND ')}
    GROUP BY trace_id ORDER BY last DESC LIMIT 50
  `);
  if (!matches.length) return [];
  const ids = matches.map((row) => row.trace_id);
  const summaries = await prisma.$queryRaw<{ trace_id: string; start_us: bigint; end_us: bigint; spans: bigint; services: string[]; errors: bigint; root_service: string | null; root_name: string | null }[]>(Prisma.sql`
    SELECT trace_id,
           min(start_us) AS start_us,
           max(start_us + duration_us) AS end_us,
           count(*) AS spans,
           array_agg(DISTINCT service) AS services,
           count(*) FILTER (WHERE status = 2) AS errors,
           (array_agg(service ORDER BY (parent_id IS NULL) DESC, start_us ASC))[1] AS root_service,
           (array_agg(name ORDER BY (parent_id IS NULL) DESC, start_us ASC))[1] AS root_name
    FROM ${spansTable}
    WHERE project_id = ${projectId} AND trace_id IN (${Prisma.join(ids)}) AND started_at >= ${new Date(from.getTime() - DAY_MS)}
    GROUP BY trace_id
  `);
  const byId = new Map(summaries.map((row) => [row.trace_id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        traceId: id,
        rootService: row.root_service ?? '',
        rootName: row.root_name ?? '',
        startedAt: Number(row.start_us) / 1000,
        durationMs: (Number(row.end_us) - Number(row.start_us)) / 1000,
        spans: Number(row.spans),
        services: row.services,
        error: Number(row.errors) > 0,
      },
    ];
  });
}

export interface SpanView {
  spanId: string;
  parentId: string | null;
  service: string;
  name: string;
  kind: number;
  startUs: number;
  durationUs: number;
  status: number;
  statusMessage: string;
  attributes: Record<string, AttrValue>;
  resource: Record<string, AttrValue>;
  events: SpanEvent[];
  scope: string;
}

export interface TraceDetail {
  traceId: string;
  spans: SpanView[];
  truncated: boolean;
  resources: Record<string, string>;
}

export async function traceDetail(projectId: string, traceId: string): Promise<TraceDetail | null> {
  if (!/^[0-9a-f]{32}$/.test(traceId)) return null;
  await spanStore();
  const rows = await prisma.$queryRaw<
    { span_id: string; parent_id: string | null; service: string; name: string; kind: number; start_us: bigint; duration_us: bigint; status: number; status_message: string; attributes: Record<string, AttrValue>; resource: Record<string, AttrValue>; events: SpanEvent[]; scope: string }[]
  >(Prisma.sql`
    SELECT span_id, parent_id, service, name, kind, start_us, duration_us, status, status_message, attributes, resource, events, scope
    FROM ${spansTable} WHERE project_id = ${projectId} AND trace_id = ${traceId}
    ORDER BY start_us ASC LIMIT 2001
  `);
  if (!rows.length) return null;
  const settings = await traceSettings(projectId);
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true } });
  const byName = new Map(resources.map((resource) => [resource.name, resource.id]));
  const services = [...new Set(rows.map((row) => row.service))];
  return {
    traceId,
    truncated: rows.length > 2000,
    spans: rows.slice(0, 2000).map((row) => ({
      spanId: row.span_id,
      parentId: row.parent_id,
      service: row.service,
      name: row.name,
      kind: Number(row.kind),
      startUs: Number(row.start_us),
      durationUs: Number(row.duration_us),
      status: Number(row.status),
      statusMessage: row.status_message,
      attributes: row.attributes,
      resource: row.resource,
      events: row.events,
      scope: row.scope,
    })),
    resources: Object.fromEntries(services.flatMap((service) => {
      const id = settings.services[service] ?? byName.get(service);
      return id ? [[service, id]] : [];
    })),
  };
}

export async function traceRetentionTargets(): Promise<Map<string, number>> {
  const projects = await prisma.project.findMany({ select: { id: true, traceSettings: true } });
  const out = new Map<string, number>();
  for (const project of projects) {
    const days = (project.traceSettings as { retentionDays?: unknown } | null)?.retentionDays;
    out.set(project.id, typeof days === 'number' && days >= 1 ? days : 7);
  }
  return out;
}
