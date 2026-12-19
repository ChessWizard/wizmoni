import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { StatusPage } from '@prisma/client';
import { maintenanceSpan, nextMaintenance, readSchedule } from '@/core/incidents/silence';
import type { StatusLayout, StatusTheme } from '@/core/status/design';
import { readAccent, readLayout, readTheme, sameHost } from '@/core/status/design';
import type { AutoIncidents, ComponentState, DayBar, PublicReason, PublicSeverity, SourceRef, StatusComponent, StatusLevel, StatusPageInput, StatusPreviewInput } from '@/core/status/model';
import type { ImpactFinding } from '@/core/status/impact';
import { findingsImpact, followsFindings } from '@/core/status/impact';
import {
  DAY_MS,
  DEFAULT_TARGET,
  autoSeverities,
  bannerReason,
  componentSources,
  componentState,
  dayBars,
  escapeXml,
  impactLevel,
  publicStatusOf,
  readAuto,
  readComponents,
  readImpact,
  shownOnPage,
  slugFrom,
  worstLevel,
} from '@/core/status/model';
import type { Settled } from '@/core/status/signals';
import { unitsUptime } from '@/core/status/signals';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { createTranslator } from '@/shared/i18n/translate';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { forgetStatusDomains } from './domains';
import type { AvailabilityHint, SourceExplain } from './evaluate';
import { evaluateComponents } from './evaluate';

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
  reason: PublicReason | null;
  since: number | null;
  measured: boolean;
  uptime: number | null;
  measuredDays: number;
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

export interface ExplainIncident {
  number: number;
  title: string | null;
  level: StatusLevel;
  startedAt: number;
}

export interface ComponentExplain {
  id: string;
  name: string;
  state: ComponentState;
  settled: Settled;
  automatic: boolean;
  graceMin: number;
  recoveryMin: number;
  incidents: ExplainIncident[];
  maintenance: { name: string; to: number } | null;
  sources: SourceExplain[];
  availability: { hint: AvailabilityHint; source: SourceRef | null; sourceName: string | null; uptime: number | null; measuredDays: number; days: number; hourly: boolean; requests: boolean; target: number };
}

export interface StatusPreview {
  at: number;
  status: PublicStatus;
  explain: ComponentExplain[];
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
  reason: 'slow' | 'errors' | null;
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
  const refs = components.flatMap((component) => componentSources(component));
  const ids = (type: StatusComponent['source']['type']) => [...new Set(refs.filter((ref) => ref.type === type).map((ref) => ref.id))];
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
  if (input.domain && (await prisma.helpCenter.findFirst({ where: { domain: input.domain }, select: { id: true } }))) throw new StatusError('statusPage.error.domainTaken');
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

interface PageConfig {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  description: string | null;
  noindex: boolean;
  theme: StatusTheme;
  layout: StatusLayout;
  accent: string | null;
  url: string | null;
  components: StatusComponent[];
  uptimeDays: number;
  historyDays: number;
  autoIncidents: AutoIncidents;
}

function configOf(page: StatusPage): PageConfig {
  return {
    id: page.id,
    projectId: page.projectId,
    slug: page.slug,
    title: page.title,
    description: page.description,
    noindex: page.noindex,
    theme: readTheme(page.theme),
    layout: readLayout(page.layout),
    accent: readAccent(page.accent),
    url: pageUrlOf(page),
    components: readComponents(page.components),
    uptimeDays: page.uptimeDays,
    historyDays: page.historyDays,
    autoIncidents: readAuto(page.autoIncidents),
  };
}

async function assemble(page: PageConfig, now: number): Promise<StatusPreview> {
  const projectId = page.projectId;
  const components = page.components;
  const since = new Date(now - Math.max(page.uptimeDays, page.historyDays) * DAY_MS);
  const auto = page.autoIncidents;
  const severities = autoSeverities(auto);

  const [evaluations, resources, candidates, windows] = await Promise.all([
    evaluateComponents(projectId, components, { now, uptimeDays: page.uptimeDays }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, clusterId: true } }),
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
  ]);

  const findingRows = candidates.length
    ? await prisma.finding.findMany({ where: { incidentId: { in: candidates.map((incident) => incident.id) } }, select: { incidentId: true, resourceId: true, severity: true, status: true, ruleKey: true } })
    : [];
  const findingsOf = new Map<string, ImpactFinding[]>();
  for (const row of findingRows) if (row.incidentId) findingsOf.set(row.incidentId, [...(findingsOf.get(row.incidentId) ?? []), row]);
  const byFindings = (incident: { id: string; public: boolean; origin: string; statusImpact: unknown; statusComponents: unknown }) => followsFindings(incident) && (findingsOf.get(incident.id)?.length ?? 0) > 0;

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
  const sets = new Map<string, Set<string>>();
  const setOf = (component: StatusComponent): Set<string> => {
    const cached = sets.get(component.id);
    if (cached) return cached;
    const owners = evaluations.get(component.id)?.owners ?? [];
    const set = new Set(owners.flatMap((owner) => [owner, ...(membersOf.get(owner) ?? [])]));
    sets.set(component.id, set);
    return set;
  };

  type Row = (typeof candidates)[number];
  const incidentIds = (incident: Row) => [...stringIds(incident.resourceIds), ...(incident.rootResourceId ? [incident.rootResourceId] : [])];
  const touchesComponent = (incident: Row, component: StatusComponent) => stringIds(incident.statusComponents).includes(component.id) || touches(setOf(component), incidentIds(incident));
  const levelOf = (incident: Row) => impactLevel(incident.severity as PublicSeverity, readImpact(incident.statusImpact));
  const levelFor = (incident: Row, component: StatusComponent): StatusLevel | null =>
    byFindings(incident) ? findingsImpact(findingsOf.get(incident.id) ?? [], setOf(component), incident.status !== 'RESOLVED') : levelOf(incident);
  const touchesFor = (incident: Row, component: StatusComponent): boolean => (byFindings(incident) ? levelFor(incident, component) !== null : touchesComponent(incident, component));
  const overallOf = (incident: Row): StatusLevel | null => {
    if (!byFindings(incident)) return levelOf(incident);
    const levels = components.map((component) => levelFor(incident, component)).filter((level): level is StatusLevel => level !== null);
    return levels.length ? worstLevel(levels) : null;
  };
  const incidents = candidates.filter((incident) => {
    const shown = shownOnPage(
      {
        public: incident.public,
        hidden: incident.statusHidden,
        origin: incident.origin,
        severity: incident.severity as PublicSeverity,
        touches: components.some((component) => touchesFor(incident, component)),
      },
      auto,
    );
    return shown === 'public' || shown === 'auto';
  });
  const activeWindows = windows
    .map((window) => ({ window, schedule: readSchedule(window.schedule) }))
    .filter((item): item is { window: (typeof windows)[number]; schedule: NonNullable<ReturnType<typeof readSchedule>> } => item.schedule !== null);

  const attached = new Set<string>();
  const explain: ComponentExplain[] = [];
  const built: { group: string; component: PublicComponent }[] = components.map((component) => {
    const set = setOf(component);
    const evaluation = evaluations.get(component.id);
    const touching = incidents.filter((incident) => touchesFor(incident, component));
    for (const incident of touching) attached.add(incident.id);
    const active = touching.filter((incident) => incident.status !== 'RESOLVED');
    const running = activeWindows
      .filter(({ window }) => {
        const covered = stringIds(window.resourceIds);
        return !covered.length || touches(set, covered);
      })
      .map(({ window, schedule }) => ({ window, span: maintenanceSpan(schedule, now) }))
      .find((item) => item.span !== null);
    const declared = active.flatMap((incident) => {
      const level = levelFor(incident, component);
      return level ? [{ level, since: incident.startedAt.getTime(), incident }] : [];
    });
    const settled: Settled = evaluation?.settled ?? { level: 'operational', kind: null, since: null, pending: null, clearing: null };
    const state = componentState({ automatic: component.automatic, declared, maintenance: Boolean(running), signal: settled });
    const availability = evaluation?.availability;
    const measured = Boolean(availability?.source);
    const days: DayBar[] = dayBars({
      days: page.uptimeDays,
      end: now,
      units: measured ? availability?.units : new Map(),
      hourly: availability?.hourly ?? false,
      target: availability?.target,
      assumeUp: false,
      incidents: touching
        .filter((incident) => levelFor(incident, component) !== null)
        .map((incident) => ({ from: incident.startedAt.getTime(), to: incident.resolvedAt?.getTime() ?? null, severity: severityOfLevel(levelFor(incident, component) ?? 'degraded') })),
    });
    const uptime = measured && availability ? unitsUptime(availability.units, days.map((day) => day.day)) : null;
    const measuredDays = days.filter((day) => day.uptime !== null).length;
    explain.push({
      id: component.id,
      name: component.name,
      state,
      settled,
      automatic: component.automatic,
      graceMin: component.signals.graceMin,
      recoveryMin: component.signals.recoveryMin,
      incidents: declared.map(({ level, incident }) => ({ number: incident.number, title: incident.publicTitle?.trim() || incident.title || null, level, startedAt: incident.startedAt.getTime() })),
      maintenance: running?.span ? { name: running.window.name, to: running.span.to } : null,
      sources: evaluation?.sources ?? [],
      availability: {
        hint: availability?.hint ?? 'noSource',
        source: availability?.source ?? null,
        sourceName: availability?.sourceName ?? null,
        uptime,
        measuredDays,
        days: page.uptimeDays,
        hourly: availability?.hourly ?? false,
        requests: availability?.requests ?? false,
        target: availability?.target ?? DEFAULT_TARGET,
      },
    });
    return {
      group: component.group,
      component: { id: component.id, name: component.name, description: component.description, level: state.level, reason: state.reason, since: state.since, measured, uptime, measuredDays, days },
    };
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
    const level = overallOf(incident);
    return {
      id: opaque(page.id, incident.id),
      title: incident.publicTitle?.trim() || null,
      level: level ?? 'operational',
      notice: level === null,
      status: publicStatusOf({ status: incident.status, lastUpdateStatus: updates[0]?.status ?? null }),
      startedAt: incident.startedAt.getTime(),
      resolvedAt: incident.resolvedAt?.getTime() ?? null,
      updatedAt: Math.max(incident.startedAt.getTime(), incident.resolvedAt?.getTime() ?? 0, updates[0]?.at ?? 0),
      components: components.filter((component) => touchesFor(incident, component)).map((component) => component.name),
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
    .map(overallOf)
    .filter((value): value is StatusLevel => value !== null);
  const level = worstLevel([...built.map((item) => item.component.level), ...unattached]);
  const status: PublicStatus = {
    slug: page.slug,
    title: page.title,
    description: page.description,
    noindex: page.noindex,
    theme: page.theme,
    layout: page.layout,
    accent: page.accent,
    url: page.url,
    level,
    reason: bannerReason([...built.map((item) => item.component), ...unattached.map((value) => ({ level: value, reason: 'incident' as const }))], level),
    updatedAt: now,
    uptimeDays: page.uptimeDays,
    historyDays: page.historyDays,
    groups,
    active,
    past,
    maintenance,
  };
  return { at: now, status, explain };
}

export async function publicStatus(slug: string, now = Date.now()): Promise<PublicStatus | null> {
  const hit = cache.get(slug);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const page = await prisma.statusPage.findUnique({ where: { slug } });
  const value = page?.enabled ? (await assemble(configOf(page), now)).status : null;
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

export async function statusPreview(project: { id: string; name: string; slug: string }, input: StatusPreviewInput, now = Date.now()): Promise<StatusPreview> {
  const page = await prisma.statusPage.findUnique({ where: { projectId: project.id } });
  const slug = page?.slug ?? slugFrom(project.slug);
  return assemble(
    {
      id: page?.id ?? `preview:${project.id}`,
      projectId: project.id,
      slug,
      title: input.title || page?.title || project.name,
      description: input.description || null,
      noindex: true,
      theme: input.theme,
      layout: input.layout,
      accent: input.accent,
      url: null,
      components: input.components,
      uptimeDays: input.uptimeDays,
      historyDays: input.historyDays,
      autoIncidents: input.autoIncidents,
    },
    now,
  );
}

function severityOfLevel(level: StatusLevel): PublicSeverity {
  return level === 'major' ? 'CRIT' : level === 'partial' ? 'WARN' : 'INFO';
}
