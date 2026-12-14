import type { Finding, Severity } from '@prisma/client';
import type { EvaluatedHit, Override } from '@/core/rules/catalog';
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
const ERROR_RULES = new Set(['nats.down', 'redis.down', 'clickhouse.down', 'postgres.down', 'worker.platform.unreachable', 'api.platform.unreachable', 'cluster.member.down', 'cluster.quorum.lost']);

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

type Hook = (finding: Finding, change: 'opened' | 'escalated') => Promise<void>;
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
}): Promise<void> {
  await reconcile({ ...input, collectionFailed: false });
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
}): Promise<void> {
  const { projectId, resourceId, hits, source, scopeKey } = input;
  const scope = scopeKey ?? resourceId ?? projectId;
  const active = await prisma.finding.findMany({
    where: { projectId, source, ...(scopeKey ? { scopeKey } : { resourceId }), status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
  });
  const byFingerprint = new Map(active.map((finding) => [finding.fingerprint, finding]));
  const seen = new Set<string>();
  const now = new Date();
  const link = `/p/${input.projectSlug}/insights`;

  for (const hit of hits) {
    const fingerprint = fingerprintOf(scope, hit.ruleKey, hit.subject);
    seen.add(fingerprint);
    const params = { ...hit.params, resource: input.resourceName };
    const existing = byFingerprint.get(fingerprint);
    if (!existing) {
      const recent = await prisma.finding.findFirst({
        where: { projectId, fingerprint, status: 'RESOLVED', resolvedAt: { gte: new Date(now.getTime() - REOPEN_QUIET_MS) } },
        orderBy: { resolvedAt: 'desc' },
      });
      if (recent) {
        const announce = shouldAnnounce(hit.severity, recent.notifiedSeverity);
        const reopened = await prisma.finding.update({
          where: { id: recent.id },
          data: {
            status: 'OPEN',
            resolvedAt: null,
            missed: 0,
            severity: hit.severity as Severity,
            params,
            evidence: hit.evidence as object,
            lastSeenAt: now,
            occurrences: { increment: 1 },
            reopens: { increment: 1 },
            ...(announce ? { notifiedSeverity: hit.severity as Severity } : {}),
          },
        });
        if (announce) {
          await announceFinding(reopened, 'finding.escalated', params, `${link}?f=${reopened.id}`);
          for (const hook of hooks) await hook(reopened, 'escalated').catch(() => undefined);
        }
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
          notifiedSeverity: hit.severity === 'INFO' ? null : (hit.severity as Severity),
        },
      });
      if (hit.severity !== 'INFO') await announceFinding(created, 'finding.opened', params, `${link}?f=${created.id}`);
      for (const hook of hooks) await hook(created, 'opened').catch(() => undefined);
      continue;
    }
    const escalated = severityRank(hit.severity) > severityRank(existing.severity);
    const announce = escalated && shouldAnnounce(hit.severity, existing.notifiedSeverity);
    const unchanged = !escalated && hit.severity === existing.severity && existing.missed === 0;
    if (unchanged && now.getTime() - existing.lastSeenAt.getTime() < REFRESH_EVERY_MS) {
      pendingHits.set(existing.id, (pendingHits.get(existing.id) ?? 0) + 1);
      continue;
    }
    const hitsSince = pendingHits.get(existing.id) ?? 0;
    pendingHits.delete(existing.id);
    const updated = await prisma.finding.update({
      where: { id: existing.id },
      data: {
        severity: hit.severity as Severity,
        params,
        evidence: hit.evidence as object,
        lastSeenAt: now,
        occurrences: { increment: 1 + hitsSince },
        missed: 0,
        ...(announce ? { notifiedSeverity: hit.severity as Severity } : {}),
        ...(announce && existing.status === 'ACKNOWLEDGED' ? { status: 'OPEN', acknowledgedAt: null, acknowledgedBy: null } : {}),
      },
    });
    if (announce) {
      await announceFinding(updated, 'finding.escalated', params, `${link}?f=${existing.id}`);
      for (const hook of hooks) await hook(updated, 'escalated').catch(() => undefined);
    }
  }

  for (const finding of active) {
    if (seen.has(finding.fingerprint)) continue;
    if (input.collectionFailed && !ERROR_RULES.has(finding.ruleKey)) continue;
    const missed = input.forceResolve ? Math.max(RESOLVE_AFTER, finding.missed + 1) : finding.missed + 1;
    if (missed < RESOLVE_AFTER) {
      await prisma.finding.update({ where: { id: finding.id }, data: { missed } });
      continue;
    }
    const hitsSince = pendingHits.get(finding.id) ?? 0;
    pendingHits.delete(finding.id);
    const resolved = await prisma.finding.update({
      where: { id: finding.id },
      data: { missed, status: 'RESOLVED', resolvedAt: now, announcePending: false, ...(hitsSince ? { occurrences: { increment: hitsSince } } : {}) },
    });
    const handled = await runResolvedHooks(resolved);
    if (!handled && finding.notifiedSeverity !== null) {
      await notify({
        projectId,
        kind: 'finding.resolved',
        severity: finding.notifiedSeverity,
        titleKey: `rule.${finding.ruleKey}.title`,
        bodyKey: 'notif.finding.resolved.body',
        params: { ...(finding.params as Record<string, string | number>), resource: input.resourceName, subject: finding.subject },
        link: `${link}?f=${finding.id}`,
        findingId: finding.id,
      });
    }
  }
}

export type AnnounceKind = 'finding.opened' | 'finding.escalated' | 'incident.opened' | 'incident.escalated' | 'incident.reopened';

export interface AnnounceExtra {
  titleKey?: string;
  incidentId?: string;
  params?: Record<string, string | number>;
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
  const announce = (override?: AnnounceKind, overrideLink?: string, extra?: AnnounceExtra) => announcer(finding, override ?? kind, params, overrideLink ?? link, extra);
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
