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
  const { projectId, resourceId, hits } = input;
  const active = await prisma.finding.findMany({
    where: { projectId, resourceId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
  });
  const byFingerprint = new Map(active.map((finding) => [finding.fingerprint, finding]));
  const seen = new Set<string>();
  const now = new Date();
  const link = `/p/${input.projectSlug}/insights`;

  for (const hit of hits) {
    const fingerprint = fingerprintOf(resourceId, hit.ruleKey, hit.subject);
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
    const missed = finding.missed + 1;
    if (missed < RESOLVE_AFTER) {
      await prisma.finding.update({ where: { id: finding.id }, data: { missed } });
      continue;
    }
    const hitsSince = pendingHits.get(finding.id) ?? 0;
    pendingHits.delete(finding.id);
    await prisma.finding.update({ where: { id: finding.id }, data: { missed, status: 'RESOLVED', resolvedAt: now, ...(hitsSince ? { occurrences: { increment: hitsSince } } : {}) } });
    if (finding.notifiedSeverity !== null) {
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

type Announcer = (finding: Finding, kind: 'finding.opened' | 'finding.escalated', params: Record<string, string | number>, link: string) => Promise<void>;

/** The plain announcement; the analysis module replaces it with one that carries an action plan. */
let announcer: Announcer = async (finding, kind, params, link) => {
  await notify({
    projectId: finding.projectId,
    kind,
    severity: finding.severity,
    titleKey: `rule.${finding.ruleKey}.title`,
    bodyKey: `rule.${finding.ruleKey}.message`,
    params,
    link,
    findingId: finding.id,
  });
};

export function setAnnouncer(next: Announcer): void {
  announcer = next;
}

async function announceFinding(finding: Finding, kind: 'finding.opened' | 'finding.escalated', params: Record<string, string | number>, link: string): Promise<void> {
  await announcer(finding, kind, params, link);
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
