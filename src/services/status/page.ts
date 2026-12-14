import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { StatusPage } from '@prisma/client';
import { maintenanceSpan, nextMaintenance, readSchedule } from '@/core/incidents/silence';
import { checkSeries } from '@/core/observe/rules';
import type { ResourceKind } from '@/core/resources/kinds';
import type { StatusLayout, StatusTheme } from '@/core/status/design';
import { readAccent, readLayout, readTheme, sameHost } from '@/core/status/design';
import type { AutoIncidents, DayBar, LiveSignal, PublicSeverity, StatusComponent, StatusLevel, StatusPageInput } from '@/core/status/model';
import {
  DAY_MS,
  DEFAULT_TARGET,
  UP_KEYS,
  checkSignal,
  componentLevel,
  dayBars,
  dayKeyOf,
  dayStart,
  autoSeverities,
  escapeXml,
  impactLevel,
  periodUptime,
  publicStatusOf,
  readAuto,
  readComponents,
  readImpact,
  resourceSignal,
  shownOnPage,
  sloSignal,
  slugFrom,
  worstLevel,
} from '@/core/status/model';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { createTranslator } from '@/shared/i18n/translate';
import { prisma } from '@/services/db/client';
import { projectLive } from '@/services/live/views';
import { readWindow } from '@/services/metrics/store';
import { publicUrl } from '@/services/paths';
import { sloRows } from '@/services/slo/manage';
import { forgetStatusDomains } from './domains';

export class StatusError extends Error {}

export interface StatusSettings {
  exists: boolean;
  enabled: boolean;
  slug: string;
  title: string;
  description: string | null;
  components: StatusComponent[];
  uptimeDays: number;
  historyDays: number;
  noindex: boolean;
  domain: string | null;
  theme: StatusTheme;
  layout: StatusLayout;
  accent: string | null;
  autoIncidents: AutoIncidents;
  url: string | null;
  consoleUrl: string | null;
  path: string;
}

export interface StatusSources {
  checks: { id: string; name: string }[];
  slos: { id: string; name: string }[];
  resources: { id: string; name: string; kind: string }[];
}

export interface PublicComponent {
  id: string;
  name: string;
  description: string;
  level: StatusLevel;
  uptime: number | null;
  days: DayBar[];
}

export interface PublicGroup {
  name: string;
  level: StatusLevel;
  components: PublicComponent[];
}

export interface PublicUpdate {
  at: number;
  status: string | null;
  text: string;
}

export interface PublicIncident {
  id: string;
  title: string | null;
  level: StatusLevel;
  status: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  startedAt: number;
  resolvedAt: number | null;
  updatedAt: number;
  components: string[];
  notice: boolean;
  updates: PublicUpdate[];
}

export interface PublicMaintenance {
  id: string;
  name: string;
  description: string | null;
  from: number;
  to: number;
  active: boolean;
  components: string[];
}

export interface PublicStatus {
  slug: string;
  title: string;
  description: string | null;
  noindex: boolean;
  theme: StatusTheme;
  layout: StatusLayout;
  accent: string | null;
  url: string | null;
  level: StatusLevel;
  updatedAt: number;
  uptimeDays: number;
  historyDays: number;
  groups: PublicGroup[];
  active: PublicIncident[];
  past: PublicIncident[];
  maintenance: PublicMaintenance[];
}

const CACHE_MS = 30_000;
const UPDATE_STATUSES = new Set(['investigating', 'identified', 'monitoring', 'resolved']);
const UPCOMING_MS = 14 * DAY_MS;
const cache = new Map<string, { at: number; value: PublicStatus | null }>();

export function forgetStatus(slug?: string): void {
  if (slug) cache.delete(slug);
  else cache.clear();
}

function pathOf(slug: string): string {
  return `/status/${slug}`;
}

export function domainUrl(domain: string): string {
  return `https://${domain}/`;
}

function pageUrlOf(page: { slug: string; domain: string | null }): string | null {
  return page.domain ? domainUrl(page.domain) : (publicUrl(pathOf(page.slug)) ?? null);
}

export async function statusSettings(project: { id: string; name: string; slug: string }): Promise<StatusSettings> {
  const page = await prisma.statusPage.findUnique({ where: { projectId: project.id } });
  const slug = page?.slug ?? slugFrom(project.slug);
  return {
    exists: Boolean(page),
    enabled: page?.enabled ?? false,
    slug,
    title: page?.title ?? project.name,
    description: page?.description ?? null,
    components: readComponents(page?.components),
    uptimeDays: page?.uptimeDays ?? 90,
    historyDays: page?.historyDays ?? 14,
    noindex: page?.noindex ?? true,
    domain: page?.domain ?? null,
    theme: readTheme(page?.theme),
    layout: readLayout(page?.layout),
    accent: readAccent(page?.accent),
    autoIncidents: readAuto(page?.autoIncidents),
    url: pageUrlOf({ slug, domain: page?.domain ?? null }),
    consoleUrl: publicUrl(pathOf(slug)) ?? null,
    path: pathOf(slug),
  };
}

export async function statusSources(projectId: string): Promise<StatusSources> {
  const [checks, slos, resources] = await Promise.all([
    prisma.syntheticCheck.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
  ]);
  return { checks, slos, resources };
}

async function checkSources(projectId: string, components: StatusComponent[]): Promise<void> {
  const ids = (type: StatusComponent['source']['type']) => [...new Set(components.filter((component) => component.source.type === type).map((component) => component.source.id))];
  const [checks, slos, resources] = [ids('check'), ids('slo'), ids('resource')];
  const [foundChecks, foundSlos, foundResources] = await Promise.all([
    checks.length ? prisma.syntheticCheck.count({ where: { projectId, id: { in: checks } } }) : 0,
    slos.length ? prisma.slo.count({ where: { projectId, id: { in: slos } } }) : 0,
    resources.length ? prisma.resource.count({ where: { projectId, id: { in: resources } } }) : 0,
  ]);
  if (foundChecks !== checks.length || foundSlos !== slos.length || foundResources !== resources.length) throw new StatusError('statusPage.error.source');
}

export async function saveStatusPage(projectId: string, input: StatusPageInput): Promise<StatusPage> {
  await checkSources(projectId, input.components);
  if (input.domain && sameHost(process.env.WIZMONI_URL, input.domain)) throw new StatusError('statusPage.error.domainConsole');
  const previous = await prisma.statusPage.findUnique({ where: { projectId }, select: { slug: true } });
  const data = {
    slug: input.slug,
    enabled: input.enabled,
    title: input.title,
    description: input.description,
    components: input.components as Prisma.InputJsonValue,
    uptimeDays: input.uptimeDays,
    historyDays: input.historyDays,
    noindex: input.noindex,
    domain: input.domain,
    theme: input.theme,
    layout: input.layout,
    accent: input.accent,
    autoIncidents: input.autoIncidents,
  };
  try {
    const saved = await prisma.statusPage.upsert({ where: { projectId }, create: { projectId, ...data }, update: data });
    forgetStatus(saved.slug);
    if (previous) forgetStatus(previous.slug);
    forgetStatusDomains();
    return saved;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = JSON.stringify(error.meta?.target ?? '');
      throw new StatusError(target.includes('domain') ? 'statusPage.error.domainTaken' : 'statusPage.error.slugTaken');
    }
    throw error;
  }
}

function opaque(pageId: string, id: string): string {
  return createHash('sha256').update(`${pageId}:${id}`).digest('hex').slice(0, 12);
}

function touches(set: Set<string>, ids: string[]): boolean {
  return ids.some((id) => set.has(id));
}

function stringIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

async function seriesDays(seriesId: string, key: string, from: number, to: number): Promise<Map<string, number>> {
  const read = await readWindow(seriesId, [key], { from, to, tier: '1h', bucketSec: 86_400 }).catch(() => null);
  const out = new Map<string, number>();
  for (const point of read?.series[key] ?? []) if (Number.isFinite(point.avg)) out.set(dayKeyOf(point.at), point.avg);
  return out;
}

async function sloDays(ids: string[], from: number, to: number): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (!ids.length) return out;
  const rows = await prisma.$queryRaw<{ sloId: string; day: Date; good: number; total: number }[]>(Prisma.sql`
    SELECT "sloId", date_trunc('day', at) AS day, sum(good) AS good, sum(total) AS total
    FROM "SloSample" WHERE "sloId" IN (${Prisma.join(ids)}) AND at >= ${new Date(from)} AND at < ${new Date(to)}
    GROUP BY 1, 2
  `);
  for (const row of rows) {
    const total = Number(row.total);
    if (!(total > 0)) continue;
    const days = out.get(row.sloId) ?? new Map<string, number>();
    days.set(dayKeyOf(row.day.getTime()), Number(row.good) / total);
    out.set(row.sloId, days);
  }
  return out;
}

async function build(page: StatusPage, now: number): Promise<PublicStatus> {
  const projectId = page.projectId;
  const components = readComponents(page.components);
  const sourceIds = (type: StatusComponent['source']['type']) => [...new Set(components.filter((component) => component.source.type === type).map((component) => component.source.id))];
  const checkIds = sourceIds('check');
  const sloIds = sourceIds('slo');
  const resourceIds = sourceIds('resource');
  const barsFrom = dayStart(now) - (page.uptimeDays - 1) * DAY_MS;
  const since = new Date(now - Math.max(page.uptimeDays, page.historyDays) * DAY_MS);
  const auto = readAuto(page.autoIncidents);
  const severities = autoSeverities(auto);

  const [checks, slos, live, resources, candidates, windows, sloHistory] = await Promise.all([
    checkIds.length ? prisma.syntheticCheck.findMany({ where: { projectId, id: { in: checkIds } } }) : Promise.resolve([]),
    sloIds.length ? sloRows(projectId, now) : Promise.resolve([]),
    resourceIds.length ? projectLive(projectId) : Promise.resolve(null),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, kind: true, clusterId: true } }),
    prisma.incident.findMany({
      where: {
        projectId,
        OR: [{ public: true }, ...(severities.length ? [{ origin: 'auto', statusHidden: false, severity: { in: severities } }] : [])],
        AND: [{ OR: [{ status: { not: 'RESOLVED' } }, { resolvedAt: { gte: since } }] }],
      },
      orderBy: { startedAt: 'desc' },
      take: 500,
    }),
    prisma.maintenanceWindow.findMany({ where: { projectId, public: true, enabled: true } }),
    sloDays(sloIds, barsFrom, now),
  ]);

  const events = candidates.length
    ? await prisma.incidentEvent.findMany({ where: { incidentId: { in: candidates.map((incident) => incident.id) }, public: true, kind: 'update' }, orderBy: { at: 'desc' }, take: 2000 })
    : [];
  const updatesOf = new Map<string, PublicUpdate[]>();
  for (const event of events) {
    const detail = (event.detail ?? {}) as { text?: unknown; status?: unknown };
    const text = typeof detail.text === 'string' ? detail.text : '';
    if (!text) continue;
    const list = updatesOf.get(event.incidentId) ?? [];
    list.push({ at: event.at.getTime(), status: typeof detail.status === 'string' && UPDATE_STATUSES.has(detail.status) ? detail.status : null, text });
    updatesOf.set(event.incidentId, list);
  }

  const membersOf = new Map<string, string[]>();
  for (const resource of resources) if (resource.clusterId) membersOf.set(resource.clusterId, [...(membersOf.get(resource.clusterId) ?? []), resource.id]);
  const kindOf = new Map(resources.map((resource) => [resource.id, resource.kind as ResourceKind]));
  const checkOf = new Map(checks.map((check) => [check.id, check]));
  const sloOf = new Map(slos.map((slo) => [slo.id, slo]));
  const liveOf = new Map((live?.resources ?? []).map((resource) => [resource.id, resource]));

  const setOf = (component: StatusComponent): Set<string> => {
    if (component.source.type === 'resource') return new Set([component.source.id, ...(membersOf.get(component.source.id) ?? [])]);
    const owner = component.source.type === 'check' ? checkOf.get(component.source.id)?.resourceId : sloOf.get(component.source.id)?.resourceId;
    return new Set(owner ? [owner, ...(membersOf.get(owner) ?? [])] : []);
  };

  type Row = (typeof candidates)[number];
  const incidentIds = (incident: Row) => [...stringIds(incident.resourceIds), ...(incident.rootResourceId ? [incident.rootResourceId] : [])];
  const touchesComponent = (incident: Row, component: StatusComponent) => stringIds(incident.statusComponents).includes(component.id) || touches(setOf(component), incidentIds(incident));
  const incidents = candidates.filter((incident) => {
    const shown = shownOnPage(
      {
        public: incident.public,
        hidden: incident.statusHidden,
        origin: incident.origin,
        severity: incident.severity as PublicSeverity,
        touches: components.some((component) => touchesComponent(incident, component)),
      },
      auto,
    );
    return shown === 'public' || shown === 'auto';
  });
  const levelOf = (incident: Row) => impactLevel(incident.severity as PublicSeverity, readImpact(incident.statusImpact));
  const activeWindows = windows
    .map((window) => ({ window, schedule: readSchedule(window.schedule) }))
    .filter((item): item is { window: (typeof windows)[number]; schedule: NonNullable<ReturnType<typeof readSchedule>> } => item.schedule !== null);

  const uptimeSources = await Promise.all(
    components.map(async (component): Promise<{ uptime: Map<string, number>; target: number; assumeUp: boolean }> => {
      if (component.source.type === 'check') return { uptime: await seriesDays(checkSeries(component.source.id), 'up', barsFrom, now), target: DEFAULT_TARGET, assumeUp: false };
      if (component.source.type === 'slo') {
        const objective = sloOf.get(component.source.id)?.objective;
        return { uptime: sloHistory.get(component.source.id) ?? new Map(), target: objective ? objective / 100 : DEFAULT_TARGET, assumeUp: false };
      }
      const key = UP_KEYS[kindOf.get(component.source.id) ?? 'cluster'];
      if (!key) return { uptime: new Map(), target: DEFAULT_TARGET, assumeUp: true };
      return { uptime: await seriesDays(component.source.id, key, barsFrom, now), target: DEFAULT_TARGET, assumeUp: false };
    }),
  );

  const attached = new Set<string>();
  const built: { group: string; component: PublicComponent }[] = components.map((component, index) => {
    const set = setOf(component);
    const touching = incidents.filter((incident) => touchesComponent(incident, component));
    for (const incident of touching) attached.add(incident.id);
    const active = touching.filter((incident) => incident.status !== 'RESOLVED');
    const maintenance = activeWindows.some(({ window, schedule }) => {
      const covered = stringIds(window.resourceIds);
      return (!covered.length || touches(set, covered)) && maintenanceSpan(schedule, now) !== null;
    });
    let live: LiveSignal = 'unknown';
    if (component.source.type === 'check') {
      const check = checkOf.get(component.source.id);
      if (check) live = checkSignal(check);
    } else if (component.source.type === 'slo') {
      const slo = sloOf.get(component.source.id);
      if (slo) live = sloSignal(slo);
    } else {
      const resource = liveOf.get(component.source.id);
      if (resource) live = resourceSignal(resource);
    }
    const level = componentLevel({ live, automatic: component.automatic, incidents: [], declared: active.map(levelOf).filter((value): value is StatusLevel => value !== null), maintenance });
    const source = uptimeSources[index];
    const days = dayBars({
      days: page.uptimeDays,
      end: now,
      uptime: source.uptime,
      target: source.target,
      assumeUp: source.assumeUp,
      incidents: touching
        .filter((incident) => levelOf(incident) !== null)
        .map((incident) => ({ from: incident.startedAt.getTime(), to: incident.resolvedAt?.getTime() ?? null, severity: severityOfLevel(levelOf(incident) ?? 'degraded') })),
    });
    return { group: component.group, component: { id: component.id, name: component.name, description: component.description, level, uptime: periodUptime(days), days } };
  });

  const groups: PublicGroup[] = [];
  for (const item of built) {
    let group = groups.find((entry) => entry.name === item.group);
    if (!group) {
      group = { name: item.group, level: 'operational', components: [] };
      groups.push(group);
    }
    group.components.push(item.component);
  }
  for (const group of groups) group.level = worstLevel(group.components.map((component) => component.level));

  const namesFor = (incidentResourceIds: string[]) => components.filter((component) => touches(setOf(component), incidentResourceIds)).map((component) => component.name);
  const publicIncident = (incident: Row): PublicIncident => {
    const updates = updatesOf.get(incident.id) ?? [];
    const level = levelOf(incident);
    return {
      id: opaque(page.id, incident.id),
      title: incident.publicTitle?.trim() || null,
      level: level ?? 'operational',
      notice: level === null,
      status: publicStatusOf({ status: incident.status, lastUpdateStatus: updates[0]?.status ?? null }),
      startedAt: incident.startedAt.getTime(),
      resolvedAt: incident.resolvedAt?.getTime() ?? null,
      updatedAt: Math.max(incident.startedAt.getTime(), incident.resolvedAt?.getTime() ?? 0, updates[0]?.at ?? 0),
      components: components.filter((component) => touchesComponent(incident, component)).map((component) => component.name),
      updates,
    };
  };
  const historyFrom = now - page.historyDays * DAY_MS;
  const active = incidents.filter((incident) => incident.status !== 'RESOLVED').map(publicIncident);
  const past = incidents
    .filter((incident) => incident.status === 'RESOLVED' && (incident.resolvedAt?.getTime() ?? 0) >= historyFrom)
    .slice(0, 50)
    .map(publicIncident);

  const maintenance: PublicMaintenance[] = [];
  for (const { window, schedule } of activeWindows) {
    const span = nextMaintenance(schedule, now);
    if (!span || span.from > now + UPCOMING_MS) continue;
    const covered = stringIds(window.resourceIds);
    maintenance.push({
      id: opaque(page.id, window.id),
      name: window.name,
      description: window.description,
      from: span.from,
      to: span.to,
      active: span.from <= now && now < span.to,
      components: covered.length ? namesFor(covered) : components.map((component) => component.name),
    });
  }
  maintenance.sort((a, b) => a.from - b.from);

  const unattached = incidents
    .filter((incident) => incident.status !== 'RESOLVED' && !attached.has(incident.id))
    .map(levelOf)
    .filter((value): value is StatusLevel => value !== null);
  return {
    slug: page.slug,
    title: page.title,
    description: page.description,
    noindex: page.noindex,
    theme: readTheme(page.theme),
    layout: readLayout(page.layout),
    accent: readAccent(page.accent),
    url: pageUrlOf(page),
    level: worstLevel([...built.map((item) => item.component.level), ...unattached]),
    updatedAt: now,
    uptimeDays: page.uptimeDays,
    historyDays: page.historyDays,
    groups,
    active,
    past,
    maintenance,
  };
}

export async function publicStatus(slug: string, now = Date.now()): Promise<PublicStatus | null> {
  const hit = cache.get(slug);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const page = await prisma.statusPage.findUnique({ where: { slug } });
  const value = page?.enabled ? await build(page, now) : null;
  cache.set(slug, { at: now, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return value;
}

export function statusFeed(status: PublicStatus, locale: Locale, pageUrl: string): string {
  const t = createTranslator(locale);
  const entries = [...status.active, ...status.past].sort((a, b) => b.updatedAt - a.updatedAt);
  const updated = new Date(entries[0]?.updatedAt ?? status.updatedAt).toISOString();
  const body = entries
    .map((incident) => {
      const title = incident.title ?? t('statusPage.incidentUntitled');
      const lines = incident.updates.map((update) => `${new Date(update.at).toISOString()} ${update.status ? `${t(`incident.updateStatus.${update.status}` as MessageKey)}: ` : ''}${update.text}`);
      const summary = [`${t(`statusPage.incident.${incident.status}` as MessageKey)}${incident.components.length ? ` · ${incident.components.join(', ')}` : ''}`, ...lines].join('\n');
      return [
        '  <entry>',
        `    <id>urn:wizmoni:status:${escapeXml(status.slug)}:${incident.id}</id>`,
        `    <title>${escapeXml(title)}</title>`,
        `    <updated>${new Date(incident.updatedAt).toISOString()}</updated>`,
        `    <published>${new Date(incident.startedAt).toISOString()}</published>`,
        `    <link href="${escapeXml(`${pageUrl}#incident-${incident.id}`)}"/>`,
        `    <content type="text">${escapeXml(summary)}</content>`,
        '  </entry>',
      ].join('\n');
    })
    .join('\n');
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>urn:wizmoni:status:${escapeXml(status.slug)}</id>`,
    `  <title>${escapeXml(status.title)}</title>`,
    `  <updated>${updated}</updated>`,
    `  <link rel="alternate" href="${escapeXml(pageUrl)}"/>`,
    body,
    '</feed>',
  ]
    .filter(Boolean)
    .join('\n')
    .concat('\n');
}

export function statusPageUrl(slug: string): string | null {
  return publicUrl(pathOf(slug)) ?? null;
}

function severityOfLevel(level: StatusLevel): PublicSeverity {
  return level === 'major' ? 'CRIT' : level === 'partial' ? 'WARN' : 'INFO';
}
