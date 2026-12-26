import type { SecurityAttack } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { describeError } from '@/core/format/errors';
import type { AddressRange } from '@/core/net/cidr';
import { readRanges } from '@/core/net/cidr';
import type { RedisConfig, ZitadelConfig } from '@/core/resources/kinds';
import { effectiveKind, isGroup } from '@/core/resources/kinds';
import type { Severity } from '@/core/rules/types';
import { severityRank } from '@/core/rules/types';
import type { AttackLimits, AttackReading, AttackRoute, AttackSource, AttackStage, AttackType, LoginEvent, Suspects } from '@/core/security/attacks';
import { ATTACK_STAGES, BURST_MS, detectAttacks, detectDatabaseLogins, detectIdentity, limitsWithin, loginEvents, suspectsOf } from '@/core/security/attacks';
import type { AttackStatus, Campaign, CampaignValues } from '@/core/security/campaigns';
import { CAMPAIGN_QUIET_MS, campaignHits, continueCampaign, isOver, startCampaign } from '@/core/security/campaigns';
import type { WatchSettings } from '@/core/security/settings';
import { readSecuritySettings } from '@/core/security/settings';
import { prisma } from '@/services/db/client';
import { reconcileScope } from '@/services/insights/findings';
import { hasLogs, readLogs } from '@/services/logs/read';
import { RespError, redisCommands } from '@/services/redis/client';
import { inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources, rawSecretOf } from '@/services/resources/repo';
import { inBatches } from '@/services/webapps/read';
import { LINES_MAX, readWebLog, webLogReadable } from '@/services/weblogs/read';
import { searchEventPages } from '@/services/zitadel/directory';
import { patchSecuritySettings } from './scan';

const RESOURCES_AT_ONCE = 3;
const RESOURCE_MS = 90_000;
const FIRST_LOOK_MS = 15 * 60_000;
const LONGEST_GAP_MS = 60 * 60_000;
const EVENTS_MAX = 3_000;

const SITES = new Set(['webapp', 'proxy', 'api', 'zitadel']);
const LOGINS = new Set(['postgres', 'clickhouse', 'nats']);

export interface WatchState {
  at: number;
  from: number;
  to: number;
  lines: number;
  partial: boolean;
  error: string | null;
}

export interface AttackChange {
  projectId: string;
  attack: SecurityAttack;
  resourceName: string;
  change: 'started' | 'escalated';
}

export interface AttackSpread {
  projectId: string;
  attack: SecurityAttack;
  resourceName: string;
  addresses: string[];
}

type AttackListener = (change: AttackChange) => Promise<void>;
type SpreadListener = (spread: AttackSpread) => Promise<void>;

interface Held {
  states: Map<string, WatchState>;
  busy: Set<string>;
  due: Map<string, number>;
  listeners: Map<string | symbol, AttackListener>;
  spreads: Map<string | symbol, SpreadListener>;
}

const memory = globalThis as typeof globalThis & { __wizmoniWatch?: Held };
const held: Held = memory.__wizmoniWatch ?? { states: new Map(), busy: new Set(), due: new Map(), listeners: new Map(), spreads: new Map() };
memory.__wizmoniWatch = held;

export function onAttack(listener: AttackListener, name: string | symbol = Symbol('attack')): () => void {
  held.listeners.set(name, listener);
  return () => held.listeners.delete(name);
}

export function onSpread(listener: SpreadListener, name: string | symbol = Symbol('spread')): () => void {
  held.spreads.set(name, listener);
  return () => held.spreads.delete(name);
}

export function watchStateOf(resourceId: string): WatchState | null {
  return held.states.get(resourceId) ?? null;
}

export function watchable(resource: Pick<ResourceRecord, 'kind' | 'config'>): boolean {
  if (isGroup(resource.kind)) return false;
  const kind = effectiveKind(resource.kind, (resource.config as { memberKind?: string }).memberKind);
  return SITES.has(kind) || LOGINS.has(kind) || kind === 'redis';
}

export function campaignOf(row: SecurityAttack): Campaign {
  return {
    id: row.id,
    type: row.type as AttackType,
    severity: row.severity as Severity,
    stage: row.stage as AttackStage,
    status: row.status as AttackStatus,
    startedAt: row.startedAt.getTime(),
    lastSeenAt: row.lastSeenAt.getTime(),
    requests: row.requests,
    peakPerMinute: row.peakPerMinute,
    addresses: row.addresses,
    sources: row.sources as unknown as AttackSource[],
    routes: row.routes as unknown as AttackRoute[],
    answers: row.answers as unknown as Campaign['answers'],
    detail: row.detail as Campaign['detail'],
    partial: row.partial,
    readUntil: row.readUntil.getTime(),
  };
}

function rowOf(values: CampaignValues) {
  return {
    type: values.type,
    severity: values.severity,
    stage: values.stage,
    startedAt: new Date(values.startedAt),
    lastSeenAt: new Date(values.lastSeenAt),
    requests: values.requests,
    peakPerMinute: values.peakPerMinute,
    addresses: values.addresses,
    sources: values.sources as unknown as Prisma.InputJsonValue,
    routes: values.routes as unknown as Prisma.InputJsonValue,
    answers: values.answers as unknown as Prisma.InputJsonValue,
    detail: values.detail as Prisma.InputJsonValue,
    partial: values.partial,
    readUntil: new Date(values.readUntil),
  };
}

export interface ResourceReading {
  readings: AttackReading[];
  lines: number;
  partial: boolean;
  error: string | null;
}

interface ReadInput {
  suspects?: Suspects;
  limits: AttackLimits;
  allow: readonly AddressRange[];
  markers: readonly string[];
  off: readonly AttackType[];
  from: number;
  to: number;
}

function redisLogins(reply: unknown, input: ReadInput, now: number): LoginEvent[] {
  if (!Array.isArray(reply)) return [];
  return reply.flatMap((entry): LoginEvent[] => {
    if (!Array.isArray(entry)) return [];
    const fields: Record<string, string> = {};
    for (let index = 0; index + 1 < entry.length; index += 2) fields[String(entry[index])] = String(entry[index + 1]);
    if (fields.reason !== 'auth') return [];
    const at = now - Number(fields['age-seconds'] ?? 0) * 1_000;
    if (at < input.from || at > input.to) return [];
    const address = /\baddr=(\[[^\]]+\]|[^:\s]+):\d+/.exec(fields['client-info'] ?? '')?.[1]?.replace(/^\[|\]$/g, '') ?? null;
    return Array.from({ length: Math.min(1_000, Number(fields.count) || 1) }, () => ({ at, user: fields.username ?? '', address, ok: false }));
  });
}

export async function readAttacks(resource: ResourceRecord, input: ReadInput): Promise<ResourceReading> {
  const kind = effectiveKind(resource.kind, (resource.config as { memberKind?: string }).memberKind);
  const readings: AttackReading[] = [];
  const errors: string[] = [];
  let lines = 0;
  let partial = false;
  let read = false;

  if (SITES.has(kind) && webLogReadable(resource)) {
    const log = await readWebLog(resource, { from: input.from, to: input.to });
    if (log.error) errors.push(log.error);
    else {
      read = true;
      lines += log.lines;
      partial = log.truncated;
      readings.push(...detectAttacks({ hits: log.hits, limits: input.limits, allow: input.allow, markers: input.markers, programs: kind === 'api' || kind === 'zitadel', suspects: input.suspects }));
    }
  }
  if (kind === 'zitadel') {
    const secret = await rawSecretOf(resource.id);
    if (secret.token) {
      try {
        const page = await searchEventPages(resource.config as ZitadelConfig, secret, { since: input.from, until: input.to }, EVENTS_MAX);
        read = true;
        lines += page.events.length;
        partial = partial || page.truncated;
        readings.push(...detectIdentity(page.events, input.limits, input.allow, input.suspects));
      } catch (error) {
        errors.push(describeError(error));
      }
    }
  }
  if (LOGINS.has(kind) && (await hasLogs(resource))) {
    try {
      const page = await readLogs(resource, { from: input.from, to: input.to, level: 'all', text: '', source: '', limit: LINES_MAX });
      if (!page.entries.length && page.notes.length) errors.push(page.notes[0].error);
      else {
        read = true;
        lines += page.entries.length;
        partial = partial || page.truncated;
        const found = detectDatabaseLogins(loginEvents(kind, page.entries), input.limits, input.allow, input.suspects);
        if (found) readings.push(found);
      }
    } catch (error) {
      errors.push(describeError(error));
    }
  }
  if (kind === 'redis' && (resource.config as RedisConfig).address) {
    try {
      const { replies } = await redisCommands(resource.config as RedisConfig, await rawSecretOf(resource.id), [['ACL', 'LOG', '128']]);
      if (replies[0] instanceof RespError) errors.push('security.watch.note.noAclLog');
      else {
        read = true;
        const events = redisLogins(replies[0], input, Date.now());
        lines += events.length;
        const found = detectDatabaseLogins(events, input.limits, input.allow);
        if (found) readings.push(found);
      }
    } catch (error) {
      errors.push(describeError(error));
    }
  }
  return { readings: readings.filter((reading) => !input.off.includes(reading.type)), lines, partial, error: read ? null : (errors[0] ?? 'security.watch.note.noLogs') };
}

function escalated(before: Campaign, after: CampaignValues): boolean {
  return severityRank(after.severity) > severityRank(before.severity) || ATTACK_STAGES.indexOf(after.stage) > ATTACK_STAGES.indexOf(before.stage);
}

export async function recordReadings(resource: Pick<ResourceRecord, 'id' | 'name' | 'projectId'>, readings: readonly AttackReading[], input: { to: number; partial: boolean; lookback?: boolean; now: number }): Promise<Campaign[]> {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: resource.projectId }, select: { slug: true } });
  const rows = await prisma.securityAttack.findMany({ where: { resourceId: resource.id, OR: [{ status: 'ACTIVE' }, { status: 'DISMISSED', lastSeenAt: { gte: new Date(input.now - 2 * CAMPAIGN_QUIET_MS) } }, ...(input.lookback ? [{ lastSeenAt: { gte: new Date(input.now - 7 * 86_400_000) } }] : [])] }, orderBy: { lastSeenAt: 'desc' } });
  const changes: AttackChange[] = [];
  const spreads: AttackSpread[] = [];
  for (const reading of readings) {
    const own = rows.filter((row) => row.type === reading.type);
    if (input.lookback && own.some((row) => row.lastSeenAt.getTime() >= reading.firstAt)) continue;
    let active = own.find((row) => row.status === 'ACTIVE');
    if (active && reading.firstAt - active.lastSeenAt.getTime() > CAMPAIGN_QUIET_MS) {
      await prisma.securityAttack.updateMany({ where: { id: active.id, status: 'ACTIVE' }, data: { status: 'ENDED', endedAt: active.lastSeenAt } });
      active = undefined;
    }
    if (active) {
      const before = campaignOf(active);
      const values = continueCampaign(before, reading, input.to, input.partial);
      const updated = await prisma.securityAttack.update({ where: { id: active.id }, data: rowOf(values) });
      const known = new Set(before.sources.map((source) => source.address));
      const joined = values.sources.filter((source) => !known.has(source.address)).map((source) => source.address);
      if (escalated(before, values)) changes.push({ projectId: resource.projectId, attack: updated, resourceName: resource.name, change: 'escalated' });
      else if (joined.length) spreads.push({ projectId: resource.projectId, attack: updated, resourceName: resource.name, addresses: joined });
      continue;
    }
    const dismissed = own.find((row) => row.status === 'DISMISSED' && reading.firstAt - row.lastSeenAt.getTime() < CAMPAIGN_QUIET_MS);
    if (dismissed && !(reading.stage === 'breach' && dismissed.stage !== 'breach')) {
      await prisma.securityAttack.update({ where: { id: dismissed.id }, data: rowOf(continueCampaign(campaignOf(dismissed), reading, input.to, input.partial)) });
      continue;
    }
    const values = startCampaign(reading, input.to, input.partial);
    const over = isOver({ lastSeenAt: values.lastSeenAt, status: 'ACTIVE' }, input.now);
    const created = await prisma.securityAttack.create({ data: { ...rowOf(values), projectId: resource.projectId, resourceId: resource.id, status: over ? 'ENDED' : 'ACTIVE', endedAt: over ? new Date(values.lastSeenAt) : null } });
    if (!over) changes.push({ projectId: resource.projectId, attack: created, resourceName: resource.name, change: 'started' });
  }
  const live = await prisma.securityAttack.findMany({ where: { resourceId: resource.id, status: 'ACTIVE' } });
  const campaigns: Campaign[] = [];
  for (const row of live) {
    const campaign = campaignOf(row);
    if (isOver(campaign, input.now)) await prisma.securityAttack.updateMany({ where: { id: row.id, status: 'ACTIVE' }, data: { status: 'ENDED', endedAt: row.lastSeenAt } });
    else campaigns.push(campaign);
  }
  await reconcileScope({
    projectId: resource.projectId,
    projectSlug: project.slug,
    source: 'security',
    scopeKey: `attack:${resource.id}`,
    resourceId: resource.id,
    resourceName: resource.name,
    hits: campaignHits(campaigns.filter((campaign) => campaign.severity !== 'INFO')),
    settled: true,
  });
  for (const change of changes) {
    if (change.attack.severity === 'INFO') continue;
    for (const listener of held.listeners.values()) await listener(change).catch(() => undefined);
  }
  for (const spread of spreads) {
    if (spread.attack.severity === 'INFO') continue;
    for (const listener of held.spreads.values()) await listener(spread).catch(() => undefined);
  }
  return campaigns;
}

export async function recentMarkers(projectId: string, from: number): Promise<string[]> {
  const runs = await prisma.securityScanRun.findMany({ where: { projectId, startedAt: { gte: new Date(from - 6 * 3_600_000) } }, select: { marker: true } });
  return runs.map((run) => run.marker);
}

function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_resolve, reject) => (timer = setTimeout(() => reject(new Error('security.watch.note.slow')), ms)))]).finally(() => clearTimeout(timer));
}

const GUESSING: readonly AttackType[] = ['bruteforce', 'database', 'identity'];

async function suspectsFor(resourceId: string, settings: WatchSettings, since: number): Promise<Suspects> {
  const rows = await prisma.securityAttack.findMany({ where: { resourceId, status: 'ACTIVE', type: { in: [...GUESSING] } } });
  return suspectsOf(rows.map(campaignOf), settings.limits, since);
}

export async function watchResource(resource: ResourceRecord, settings: WatchSettings, window: { from: number; to: number; lookback?: boolean }, now: number): Promise<ResourceReading> {
  const input: ReadInput = {
    limits: window.lookback ? settings.limits : limitsWithin(settings.limits, window.to - window.from),
    suspects: window.lookback ? undefined : await suspectsFor(resource.id, settings, window.from - BURST_MS),
    allow: readRanges(settings.allow),
    markers: await recentMarkers(resource.projectId, window.from),
    off: settings.off,
    from: window.from,
    to: window.to,
  };
  const reading = await withinTime(readAttacks(resource, input), RESOURCE_MS).catch((error): ResourceReading => ({ readings: [], lines: 0, partial: false, error: describeError(error) }));
  if (!window.lookback) held.states.set(resource.id, { at: now, from: window.from, to: window.to, lines: reading.lines, partial: reading.partial, error: reading.error });
  if (!reading.error || reading.readings.length) await recordReadings(resource, reading.readings, { to: window.to, partial: reading.partial, lookback: window.lookback, now });
  return reading;
}

export async function watchedResources(projectId: string, settings: WatchSettings): Promise<ResourceRecord[]> {
  const resources = await listResources(projectId);
  return resources.filter((resource) => resource.enabled && watchable(resource) && !settings.leftOut.includes(resource.id));
}

export async function watchProject(projectId: string, now = Date.now()): Promise<boolean> {
  if (held.busy.has(projectId)) return false;
  held.busy.add(projectId);
  try {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { securitySettings: true } });
    if (!project) return false;
    const { watch, watchedAt } = readSecuritySettings(project.securitySettings);
    if (!watch.enabled) return false;
    const from = watchedAt !== null && watchedAt < now ? Math.max(watchedAt, now - LONGEST_GAP_MS) : now - FIRST_LOOK_MS;
    const resources = await watchedResources(projectId, watch);
    await inProject(projectId, () => inBatches(resources, RESOURCES_AT_ONCE, (resource) => watchResource(resource, watch, { from, to: now }, now).catch(() => undefined)));
    await closeQuiet(projectId, now);
    await patchSecuritySettings(projectId, { watchedAt: now });
    return true;
  } finally {
    held.busy.delete(projectId);
  }
}

async function closeQuiet(projectId: string, now: number): Promise<void> {
  const rows = await prisma.securityAttack.findMany({ where: { projectId, status: 'ACTIVE' }, include: { resource: { select: { id: true, name: true, projectId: true } } } });
  const quiet = new Map(rows.filter((row) => isOver(campaignOf(row), now)).map((row) => [row.resourceId, row.resource]));
  for (const resource of quiet.values()) await recordReadings(resource, [], { to: now, partial: false, now });
}

export async function watchTick(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, securitySettings: true } });
  for (const project of projects) {
    const { watch, watchedAt } = readSecuritySettings(project.securitySettings);
    if (!watch.enabled) continue;
    const last = Math.max(watchedAt ?? 0, held.due.get(project.id) ?? 0);
    if (now - last < watch.everyMin * 60_000 - 5_000) continue;
    held.due.set(project.id, now);
    await watchProject(project.id, now).catch(() => undefined);
  }
}

export async function closeAttack(projectId: string, attackId: string, by: string, note: string, now = Date.now()): Promise<SecurityAttack | null> {
  const row = await prisma.securityAttack.findFirst({ where: { id: attackId, projectId }, include: { resource: { select: { id: true, name: true, projectId: true } } } });
  if (!row) return null;
  const updated = await prisma.securityAttack.update({ where: { id: row.id }, data: { status: 'DISMISSED', closedBy: by, closedAt: new Date(now), note: note.slice(0, 500) || null, endedAt: row.endedAt ?? new Date(now) } });
  await recordReadings(row.resource, [], { to: now, partial: false, now });
  return updated;
}
