import type { Finding, Severity } from '@prisma/client';
import type { Candidate, ConfirmSpec } from '@/core/insights/confirm';
import type { ArchiveMode } from '@/core/insights/lifecycle';
import { ARCHIVE_LIVE_MS, archiveSpanMs } from '@/core/insights/lifecycle';
import { CONFIRM_NOW, confirmationOf, expired, immediate, isConfirmed, lapse, sight, windowMs } from '@/core/insights/confirm';
import type { EvaluatedHit, Override } from '@/core/rules/catalog';
import { confirmGroupOf, RULES, ruleConfirm } from '@/core/rules/catalog';
import { fingerprintOf, severityRank } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';

/** A finding resolves itself after this many evaluations in a row without a hit. */
export const RESOLVE_AFTER = 3;

/** An open finding that keeps hitting is rewritten at most this often; the hits in between are counted and written with the next update. */
export const REFRESH_EVERY_MS = 30_000;

/**
 * A finding that comes back this soon after resolving is the same problem flapping, not a
 * new one: it is reopened quietly instead of being announced again.
 */
export const REOPEN_QUIET_MS = 30 * 60_000;

/** Whether a severity is worth a message above the one already sent for this finding. */
export function shouldAnnounce(severity: Severity, notified: Severity | null): boolean {
  if (severity === 'INFO') return false;
  return notified === null || severityRank(severity) > severityRank(notified);
}

const hitStore = globalThis as typeof globalThis & { __wizmoniFindingHits?: Map<string, number> };
const pendingHits: Map<string, number> = hitStore.__wizmoniFindingHits ?? new Map();
hitStore.__wizmoniFindingHits = pendingHits;

/** Rules that can still be evaluated when a collection failed. */
const ERROR_RULES = new Set(RULES.filter((rule) => rule.whenFailed).map((rule) => rule.key));

interface Held {
  candidate: Candidate;
  keepMs: number;
  whenFailed: boolean;
}

const candidateStore = globalThis as typeof globalThis & { __wizmoniCandidates?: Map<string, Map<string, Held>>; __wizmoniEscalations?: Map<string, Candidate> };
const candidates: Map<string, Map<string, Held>> = candidateStore.__wizmoniCandidates ?? new Map();
candidateStore.__wizmoniCandidates = candidates;
const escalations: Map<string, Candidate> = candidateStore.__wizmoniEscalations ?? new Map();
candidateStore.__wizmoniEscalations = escalations;

function spaceKeyOf(projectId: string, source: string, scope: string): string {
  return `${projectId}|${source}|${scope}`;
}

function groupKeyOf(ruleKey: string, subject: string): string {
  return `${confirmGroupOf(ruleKey)}|${subject}`;
}

export function pendingConfirmations(projectId: string, source: string, scope: string): { group: string; candidate: Candidate }[] {
  return [...(candidates.get(spaceKeyOf(projectId, source, scope)) ?? new Map<string, Held>()).entries()].map(([group, held]) => ({ group, candidate: held.candidate }));
}

export function forgetCandidates(): void {
  candidates.clear();
  escalations.clear();
}

function dropCandidate(finding: Pick<Finding, 'projectId' | 'source' | 'scopeKey' | 'resourceId' | 'ruleKey' | 'subject' | 'fingerprint'>): void {
  const space = candidates.get(spaceKeyOf(finding.projectId, finding.source, finding.scopeKey ?? finding.resourceId ?? finding.projectId));
  space?.delete(groupKeyOf(finding.ruleKey, finding.subject));
  escalations.delete(finding.fingerprint);
}

function pruneCandidates(now: number): void {
  for (const [key, space] of candidates) {
    for (const [group, held] of space) if (expired(held.candidate, { mode: 'repeated', frames: 1, minutes: held.keepMs / 60_000 }, now)) space.delete(group);
    if (!space.size) candidates.delete(key);
  }
  for (const [key, candidate] of escalations) if (now - candidate.lastAt > 3_600_000) escalations.delete(key);
}

function escalationConfirmed(fingerprint: string, severity: Severity, current: Severity, spec: ConfirmSpec, now: number): boolean {
  if (severityRank(severity) <= severityRank(current)) {
    escalations.delete(fingerprint);
    return false;
  }
  if (immediate(spec)) {
    escalations.delete(fingerprint);
    return true;
  }
  const held = escalations.get(fingerprint);
  const next = sight(held && severityRank(held.severity) >= severityRank(severity) ? held : undefined, now, severity, windowMs(spec));
  if (isConfirmed(next, spec, now)) {
    escalations.delete(fingerprint);
    return true;
  }
  escalations.set(fingerprint, next);
  return false;
}

const overrideCache = new Map<string, { at: number; value: Record<string, Override> }>();

export async function ruleOverrides(projectId: string): Promise<Record<string, Override>> {
  const cached = overrideCache.get(projectId);
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  const rows = await prisma.ruleOverride.findMany({ where: { projectId } });
  const value: Record<string, Override> = {};
  for (const row of rows) value[row.ruleKey] = { enabled: row.enabled, params: (row.params ?? {}) as Override['params'] };
  overrideCache.set(projectId, { at: Date.now(), value });
  return value;
}

export function invalidateOverrides(projectId: string): void {
  overrideCache.delete(projectId);
}

type Hook = (finding: Finding, change: 'opened' | 'escalated', quiet: boolean) => Promise<void>;
const hooks: Hook[] = [];

/** Flows and auto-analysis subscribe here, so this module does not import them. */
export function onFinding(hook: Hook): void {
  if (!hooks.includes(hook)) hooks.push(hook);
}

type ResolvedHook = (finding: Finding) => Promise<boolean | void>;
const resolvedHooks: ResolvedHook[] = [];

export function onFindingResolved(hook: ResolvedHook): void {
  if (!resolvedHooks.includes(hook)) resolvedHooks.push(hook);
}

async function runResolvedHooks(finding: Finding): Promise<boolean> {
  let handled = false;
  for (const hook of resolvedHooks) {
    if ((await hook(finding).catch(() => false)) === true) handled = true;
  }
  return handled;
}

/**
 * Bring the stored findings of one resource in line with what the rules saw this time:
 * new hits open a finding, repeated hits refresh it, missed ones count down to resolved.
 */
export async function reconcileFindings(input: {
  projectId: string;
  projectSlug: string;
  resourceId: string;
  resourceName: string;
  hits: EvaluatedHit[];
  collectionFailed: boolean;
}): Promise<void> {
  await reconcile({ ...input, source: 'collector', scopeKey: null });
}

export async function reconcileScope(input: {
  projectId: string;
  projectSlug: string;
  source: string;
  scopeKey: string;
  resourceId: string | null;
  resourceName: string;
  hits: EvaluatedHit[];
  only?: ReadonlySet<string>;
  settled?: boolean;
  quiet?: boolean;
}): Promise<Reconciled> {
  return reconcile({ ...input, collectionFailed: false });
}

export interface Reconciled {
  opened: Finding[];
  escalated: Finding[];
  resolved: Finding[];
}

export async function clearScope(input: { projectId: string; projectSlug: string; source: string; scopeKey: string; resourceId: string | null; resourceName: string }): Promise<void> {
  await reconcile({ ...input, hits: [], collectionFailed: false, forceResolve: true });
}

async function reconcile(input: {
  projectId: string;
  projectSlug: string;
  source: string;
  scopeKey: string | null;
  resourceId: string | null;
  resourceName: string;
  hits: EvaluatedHit[];
  collectionFailed: boolean;
  forceResolve?: boolean;
  only?: ReadonlySet<string>;
  settled?: boolean;
  quiet?: boolean;
}): Promise<Reconciled> {
  const { projectId, resourceId, hits, source, scopeKey } = input;
  const quietly = input.quiet === true;
  const outcome: Reconciled = { opened: [], escalated: [], resolved: [] };
  const raise = async (finding: Finding, change: 'opened' | 'escalated', kind: 'finding.opened' | 'finding.escalated', params: Record<string, string | number>) => {
    outcome[change].push(finding);
    if (!quietly) await announceFinding(finding, kind, params, `${link}?f=${finding.id}`);
    for (const hook of hooks) await hook(finding, change, quietly).catch(() => undefined);
  };
  const scope = scopeKey ?? resourceId ?? projectId;
  const active = await prisma.finding.findMany({
    where: { projectId, source, ...(scopeKey ? { scopeKey } : { resourceId }), status: { in: ['OPEN', 'ACKNOWLEDGED', 'ARCHIVED'] } },
  });
  const byFingerprint = new Map(active.map((finding) => [finding.fingerprint, finding]));
  const seen = new Set<string>();
  const now = new Date();
  const at = now.getTime();
  const link = `/p/${input.projectSlug}/insights`;
  const overrides = source === 'collector' ? await ruleOverrides(projectId) : {};
  const specOf = (ruleKey: string): ConfirmSpec => (source === 'collector' ? ruleConfirm(ruleKey, overrides[ruleKey]) : CONFIRM_NOW);
  const spaceKey = spaceKeyOf(projectId, source, scope);
  const space = candidates.get(spaceKey) ?? new Map<string, Held>();
  const sighted = new Map<string, Held>();
  if (Math.random() < 0.02) pruneCandidates(at);

  for (const hit of hits) {
    const fingerprint = fingerprintOf(scope, hit.ruleKey, hit.subject);
    seen.add(fingerprint);
    const params = { ...hit.params, resource: input.resourceName };
    const spec = specOf(hit.ruleKey);
    const group = groupKeyOf(hit.ruleKey, hit.subject);
    const before = sighted.get(group);
    const held = before ?? space.get(group);
    const keepMs = Math.max(windowMs(spec), held?.keepMs ?? 0);
    const whenFailed = ERROR_RULES.has(hit.ruleKey) || (held?.whenFailed ?? false);
    const candidate = before ? before.candidate : sight(held?.candidate, at, hit.severity, keepMs);
    const next = { candidate, keepMs, whenFailed };
    sighted.set(group, next);
    space.set(group, next);
    const existing = byFingerprint.get(fingerprint);

    if (existing?.status === 'ARCHIVED') {
      const ceiling = existing.archivedSeverity ?? existing.severity;
      const timeUp = existing.archivedUntil !== null && existing.archivedUntil.getTime() <= at;
      const worse = escalationConfirmed(fingerprint, hit.severity as Severity, ceiling, spec, at);
      if (!timeUp && !worse) {
        if (at - existing.lastSeenAt.getTime() < REFRESH_EVERY_MS) {
          pendingHits.set(existing.id, (pendingHits.get(existing.id) ?? 0) + 1);
          continue;
        }
        const hitsSince = pendingHits.get(existing.id) ?? 0;
        pendingHits.delete(existing.id);
        await prisma.finding.update({
          where: { id: existing.id },
          data: { params, evidence: hit.evidence as object, lastSeenAt: now, missed: 0, occurrences: { increment: 1 + hitsSince }, ...(severityRank(hit.severity) <= severityRank(ceiling) ? { severity: hit.severity as Severity } : {}) },
        });
        continue;
      }
      const hitsSince = pendingHits.get(existing.id) ?? 0;
      pendingHits.delete(existing.id);
      const announce = worse && shouldAnnounce(hit.severity, existing.notifiedSeverity);
      const noted = announce && !quietly;
      const back = await prisma.finding.update({
        where: { id: existing.id },
        data: {
          status: 'OPEN',
          archivedAt: null,
          archivedBy: null,
          archivedUntil: null,
          archivedSeverity: null,
          severity: hit.severity as Severity,
          params,
          evidence: hit.evidence as object,
          lastSeenAt: now,
          missed: 0,
          occurrences: { increment: 1 + hitsSince },
          ...(noted ? { notifiedSeverity: hit.severity as Severity } : {}),
        },
      });
      if (announce) await raise(back, 'escalated', 'finding.escalated', params);
      continue;
    }

    if (!existing) {
      if (!isConfirmed(candidate, spec, at)) continue;
      const confirmation = confirmationOf(candidate, spec, at) as unknown as object;
      const onset = immediate(spec) ? now : new Date(spec.mode === 'repeated' ? candidate.seen.find((time) => time >= at - spec.minutes * 60_000) ?? at : candidate.streakAt);
      const recent = await prisma.finding.findFirst({ where: { projectId, fingerprint, status: 'RESOLVED' }, orderBy: { resolvedAt: 'desc' } });
      if (recent) {
        const quiet = recent.resolvedBy === null && recent.resolvedAt !== null && at - recent.resolvedAt.getTime() < REOPEN_QUIET_MS;
        const announce = quiet ? shouldAnnounce(hit.severity, recent.notifiedSeverity) : hit.severity !== 'INFO';
        const reopened = await prisma.finding.update({
          where: { id: recent.id },
          data: {
            status: 'OPEN',
            resolvedAt: null,
            resolvedBy: null,
            resolveNote: null,
            acknowledgedAt: null,
            acknowledgedBy: null,
            missed: 0,
            severity: hit.severity as Severity,
            params,
            evidence: hit.evidence as object,
            lastSeenAt: now,
            ...(quiet ? {} : { firstSeenAt: onset }),
            occurrences: { increment: 1 },
            reopens: { increment: 1 },
            confirmedAt: now,
            confirmation,
            ...(announce && !quietly ? { notifiedSeverity: hit.severity as Severity } : quiet && !quietly ? {} : { notifiedSeverity: null }),
          },
        });
        if (announce) await raise(reopened, quiet ? 'escalated' : 'opened', quiet ? 'finding.escalated' : 'finding.opened', params);
        else if (quietly && !quiet) outcome.opened.push(reopened);
        continue;
      }
      const created = await prisma.finding.create({
        data: {
          projectId,
          resourceId,
          source,
          scopeKey,
          ruleKey: hit.ruleKey,
          fingerprint,
          subject: hit.subject,
          severity: hit.severity,
          params,
          evidence: hit.evidence as object,
          firstSeenAt: onset,
          lastSeenAt: now,
          occurrences: immediate(spec) ? 1 : Math.max(1, (confirmationOf(candidate, spec, at).seen)),
          confirmedAt: now,
          confirmation,
          notifiedSeverity: hit.severity === 'INFO' || quietly ? null : (hit.severity as Severity),
        },
      });
      outcome.opened.push(created);
      if (hit.severity !== 'INFO' && !quietly) await announceFinding(created, 'finding.opened', params, `${link}?f=${created.id}`);
      for (const hook of hooks) await hook(created, 'opened', quietly).catch(() => undefined);
      continue;
    }

    const rising = severityRank(hit.severity) > severityRank(existing.severity);
    const escalated = rising && escalationConfirmed(fingerprint, hit.severity as Severity, existing.severity, spec, at);
    if (!rising) escalations.delete(fingerprint);
    const severity = rising && !escalated ? existing.severity : (hit.severity as Severity);
    const announce = escalated && shouldAnnounce(hit.severity, existing.notifiedSeverity);
    const unchanged = !escalated && severity === existing.severity && existing.missed === 0;
    if (unchanged && at - existing.lastSeenAt.getTime() < REFRESH_EVERY_MS) {
      pendingHits.set(existing.id, (pendingHits.get(existing.id) ?? 0) + 1);
      continue;
    }
    const hitsSince = pendingHits.get(existing.id) ?? 0;
    pendingHits.delete(existing.id);
    const updated = await prisma.finding.update({
      where: { id: existing.id },
      data: {
        severity,
        params,
        evidence: hit.evidence as object,
        lastSeenAt: now,
        occurrences: { increment: 1 + hitsSince },
        missed: 0,
        ...(announce && !quietly ? { notifiedSeverity: hit.severity as Severity } : {}),
        ...(announce && existing.status === 'ACKNOWLEDGED' ? { status: 'OPEN', acknowledgedAt: null, acknowledgedBy: null } : {}),
      },
    });
    if (announce) await raise(updated, 'escalated', 'finding.escalated', params);
  }

  for (const [group, held] of space) {
    if (sighted.has(group)) continue;
    if (input.only && !input.only.has(group.split('|')[0])) continue;
    if (input.forceResolve || input.settled) {
      space.delete(group);
      continue;
    }
    if (input.collectionFailed && !held.whenFailed) continue;
    const next = lapse(held.candidate, at, held.keepMs);
    if (next) space.set(group, { ...held, candidate: next });
    else space.delete(group);
  }
  if (space.size) candidates.set(spaceKey, space);
  else candidates.delete(spaceKey);

  for (const finding of active) {
    if (seen.has(finding.fingerprint)) continue;
    if (input.only && !input.only.has(finding.ruleKey)) continue;
    if (finding.status === 'ARCHIVED' && !input.forceResolve) continue;
    if (input.collectionFailed && !ERROR_RULES.has(finding.ruleKey)) continue;
    escalations.delete(finding.fingerprint);
    const atOnce = input.forceResolve || input.settled;
    const missed = atOnce ? Math.max(RESOLVE_AFTER, finding.missed + 1) : finding.missed + 1;
    const quietMs = atOnce ? 0 : windowMs(specOf(finding.ruleKey));
    if (missed < RESOLVE_AFTER || at - finding.lastSeenAt.getTime() < quietMs) {
      await prisma.finding.update({ where: { id: finding.id }, data: { missed } });
      continue;
    }
    const hitsSince = pendingHits.get(finding.id) ?? 0;
    pendingHits.delete(finding.id);
    const resolved = await prisma.finding.update({
      where: { id: finding.id },
      data: { missed, status: 'RESOLVED', resolvedAt: now, resolvedBy: null, resolveNote: null, announcePending: false, archivedAt: null, archivedBy: null, archivedUntil: null, archivedSeverity: null, ...(hitsSince ? { occurrences: { increment: hitsSince } } : {}) },
    });
    outcome.resolved.push(resolved);
    await settleResolved(finding, resolved, input.resourceName, input.projectSlug, null);
  }
  return outcome;
}

async function settleResolved(before: Finding, resolved: Finding, resourceName: string, projectSlug: string, by: string | null): Promise<void> {
  const handled = await runResolvedHooks(resolved);
  if (handled || before.notifiedSeverity === null) return;
  const route = await findingRoute(before);
  if (route?.silent) return;
  await notify({
    projectId: before.projectId,
    channelIds: route?.channelIds,
    direct: route?.channelIds !== undefined,
    kind: 'finding.resolved',
    severity: before.notifiedSeverity,
    titleKey: `rule.${before.ruleKey}.title`,
    bodyKey: by === null ? 'notif.finding.resolved.body' : 'notif.finding.resolved.byBody',
    params: { ...(before.params as Record<string, string | number>), resource: resourceName, subject: before.subject, ...(by === null ? {} : { by }) },
    link: `/p/${projectSlug}/insights?f=${before.id}`,
    findingId: before.id,
  });
}

export type AnnounceKind = 'finding.opened' | 'finding.escalated' | 'incident.opened' | 'incident.escalated' | 'incident.reopened';

export interface AnnounceExtra {
  titleKey?: string;
  incidentId?: string;
  params?: Record<string, string | number>;
  channelIds?: string[];
}

export interface FindingRoute {
  silent: boolean;
  channelIds?: string[];
}

type RouteOf = (finding: Finding) => Promise<FindingRoute | null>;
let routeOf: RouteOf | null = null;

export function setFindingRoute(next: RouteOf): void {
  routeOf = next;
}

export async function findingRoute(finding: Finding): Promise<FindingRoute | null> {
  return routeOf ? routeOf(finding).catch(() => null) : null;
}

type Announcer = (finding: Finding, kind: AnnounceKind, params: Record<string, string | number>, link: string, extra?: AnnounceExtra) => Promise<void>;

/** The plain announcement; the analysis module replaces it with one that carries an action plan. */
let announcer: Announcer = async (finding, kind, params, link, extra) => {
  await notify({
    projectId: finding.projectId,
    kind,
    severity: finding.severity,
    titleKey: extra?.titleKey ?? `rule.${finding.ruleKey}.title`,
    bodyKey: `rule.${finding.ruleKey}.message`,
    params: { ...params, ...extra?.params },
    link,
    findingId: finding.id,
    incidentId: extra?.incidentId,
    channelIds: extra?.channelIds,
    direct: extra?.channelIds !== undefined,
  });
};

export function setAnnouncer(next: Announcer): void {
  announcer = next;
}

export interface RouteInput {
  finding: Finding;
  kind: 'finding.opened' | 'finding.escalated';
  params: Record<string, string | number>;
  link: string;
  announce: (kind?: AnnounceKind, link?: string, extra?: AnnounceExtra) => Promise<void>;
}

type Router = (input: RouteInput) => Promise<void>;
let router: Router | null = null;

export function setFindingRouter(next: Router): void {
  router = next;
}

async function announceFinding(finding: Finding, kind: 'finding.opened' | 'finding.escalated', params: Record<string, string | number>, link: string): Promise<void> {
  const route = await findingRoute(finding);
  if (route?.silent) return;
  const announce = (override?: AnnounceKind, overrideLink?: string, extra?: AnnounceExtra) => announcer(finding, override ?? kind, params, overrideLink ?? link, route?.channelIds ? { ...extra, channelIds: route.channelIds } : extra);
  if (router) {
    await router({ finding, kind, params, link, announce });
    return;
  }
  await announce();
}

export async function releaseFinding(finding: Finding, resourceName: string, projectSlug: string): Promise<void> {
  const params = { ...(finding.params as Record<string, string | number>), resource: resourceName };
  await announceFinding(finding, 'finding.opened', params, `/p/${projectSlug}/insights?f=${finding.id}`);
}

export async function acknowledgeFinding(id: string, userId: string): Promise<void> {
  await prisma.finding.update({
    where: { id },
    data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date(), acknowledgedBy: userId },
  });
}

export async function reopenFinding(id: string): Promise<void> {
  await prisma.finding.update({ where: { id }, data: { status: 'OPEN', acknowledgedAt: null, acknowledgedBy: null } });
}

const WITH_NAMES = { resource: { select: { name: true } }, project: { select: { slug: true } } } as const;

async function userLabel(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  return user?.name || user?.email || '—';
}

export async function resolveFindings(ids: string[], userId: string, note: string | null): Promise<number> {
  const rows = await prisma.finding.findMany({ where: { id: { in: ids }, status: { in: ['OPEN', 'ACKNOWLEDGED', 'ARCHIVED'] } }, include: WITH_NAMES });
  if (!rows.length) return 0;
  const now = new Date();
  const by = await userLabel(userId);
  for (const finding of rows) {
    const claimed = await prisma.finding.updateMany({
      where: { id: finding.id, status: { in: ['OPEN', 'ACKNOWLEDGED', 'ARCHIVED'] } },
      data: { status: 'RESOLVED', resolvedAt: now, resolvedBy: userId, resolveNote: note, missed: RESOLVE_AFTER, announcePending: false, archivedAt: null, archivedBy: null, archivedUntil: null, archivedSeverity: null },
    });
    if (!claimed.count) continue;
    const hitsSince = pendingHits.get(finding.id) ?? 0;
    pendingHits.delete(finding.id);
    const resolved = await prisma.finding.update({ where: { id: finding.id }, data: hitsSince ? { occurrences: { increment: hitsSince } } : {} });
    dropCandidate(finding);
    await settleResolved(finding, resolved, finding.resource?.name ?? finding.subject, finding.project.slug, by);
  }
  return rows.length;
}

export async function archiveFindings(ids: string[], userId: string, mode: ArchiveMode): Promise<number> {
  const rows = await prisma.finding.findMany({ where: { id: { in: ids }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } } });
  const now = new Date();
  const span = archiveSpanMs(mode);
  for (const finding of rows) {
    const claimed = await prisma.finding.updateMany({
      where: { id: finding.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      data: { status: 'ARCHIVED', archivedAt: now, archivedBy: userId, archivedUntil: span === null ? null : new Date(now.getTime() + span), archivedSeverity: finding.severity },
    });
    if (!claimed.count) continue;
    escalations.delete(finding.fingerprint);
    const archived = await prisma.finding.findUnique({ where: { id: finding.id } });
    if (archived) await runResolvedHooks(archived);
  }
  return rows.length;
}

export async function reopenFindings(ids: string[]): Promise<number> {
  const rows = await prisma.finding.findMany({ where: { id: { in: ids }, status: { in: ['RESOLVED', 'ARCHIVED'] } } });
  for (const finding of rows) {
    await prisma.finding.updateMany({
      where: { id: finding.id, status: finding.status },
      data: {
        status: 'OPEN',
        missed: 0,
        resolvedAt: null,
        resolvedBy: null,
        resolveNote: null,
        archivedAt: null,
        archivedBy: null,
        archivedUntil: null,
        archivedSeverity: null,
        acknowledgedAt: null,
        acknowledgedBy: null,
        lastSeenAt: finding.status === 'RESOLVED' ? new Date() : finding.lastSeenAt,
      },
    });
  }
  return rows.length;
}

export async function archiveTick(now = new Date()): Promise<number> {
  const due = await prisma.finding.findMany({ where: { status: 'ARCHIVED', archivedUntil: { lte: now } }, select: { id: true, lastSeenAt: true }, take: 200 });
  const cleared = { archivedAt: null, archivedBy: null, archivedUntil: null, archivedSeverity: null };
  let done = 0;
  for (const finding of due) {
    const live = now.getTime() - finding.lastSeenAt.getTime() < ARCHIVE_LIVE_MS;
    const moved = await prisma.finding.updateMany({
      where: { id: finding.id, status: 'ARCHIVED' },
      data: live ? { status: 'OPEN', missed: 0, ...cleared } : { status: 'RESOLVED', resolvedAt: now, resolvedBy: null, resolveNote: null, missed: RESOLVE_AFTER, ...cleared },
    });
    done += moved.count;
  }
  return done;
}
