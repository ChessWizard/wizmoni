import type { Finding } from '@prisma/client';
import type { MaintenanceSchedule, SilenceMatchers } from '@/core/incidents/silence';
import { maintenanceCovers, readSchedule, silenceMatches, silenceMatchersSchema } from '@/core/incidents/silence';
import { prisma } from '@/services/db/client';
import { releaseFinding } from '@/services/insights/findings';
import { expandClusters, projectGraph } from './graph';

export interface Hold {
  key: string;
  announceAfter: boolean;
  until: number | null;
}

type Suppressor = (finding: Finding, now: Date) => Promise<Hold | null>;
const suppressors: Suppressor[] = [];

export function addSuppressor(suppressor: Suppressor): void {
  if (!suppressors.includes(suppressor)) suppressors.push(suppressor);
}

interface SilenceRow {
  id: string;
  matchers: SilenceMatchers;
  startsAt: number;
  endsAt: number;
}

interface WindowRow {
  id: string;
  resourceIds: string[];
  schedule: MaintenanceSchedule | null;
  announceAfter: boolean;
  enabled: boolean;
}

const silenceCache = new Map<string, { at: number; rows: SilenceRow[] }>();
const windowCache = new Map<string, { at: number; rows: WindowRow[] }>();
const TTL_MS = 5_000;

export function invalidateSuppression(projectId: string): void {
  silenceCache.delete(projectId);
  windowCache.delete(projectId);
}

async function silences(projectId: string, now: Date): Promise<SilenceRow[]> {
  const hit = silenceCache.get(projectId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows.filter((row) => row.startsAt <= now.getTime() && now.getTime() < row.endsAt);
  const rows = await prisma.silence.findMany({ where: { projectId, endsAt: { gt: now } } });
  const parsed = rows.flatMap((row) => {
    const matchers = silenceMatchersSchema.safeParse(row.matchers);
    return matchers.success ? [{ id: row.id, matchers: matchers.data, startsAt: row.startsAt.getTime(), endsAt: row.endsAt.getTime() }] : [];
  });
  silenceCache.set(projectId, { at: Date.now(), rows: parsed });
  return parsed.filter((row) => row.startsAt <= now.getTime() && now.getTime() < row.endsAt);
}

async function windows(projectId: string): Promise<WindowRow[]> {
  const hit = windowCache.get(projectId);
  if (hit && Date.now() - hit.at < TTL_MS * 3) return hit.rows;
  const [rows, graph] = await Promise.all([prisma.maintenanceWindow.findMany({ where: { projectId, enabled: true } }), projectGraph(projectId)]);
  const parsed = rows.map((row) => ({
    id: row.id,
    resourceIds: expandClusters(Array.isArray(row.resourceIds) ? (row.resourceIds as string[]) : [], graph),
    schedule: readSchedule(row.schedule),
    announceAfter: row.announceAfter,
    enabled: row.enabled,
  }));
  windowCache.set(projectId, { at: Date.now(), rows: parsed });
  return parsed;
}

export async function suppressionFor(finding: Finding, now = new Date()): Promise<Hold | null> {
  const target = { resourceId: finding.resourceId, ruleKey: finding.ruleKey, subject: finding.subject, severity: finding.severity, incidentId: finding.incidentId, findingId: finding.id };
  for (const silence of await silences(finding.projectId, now)) {
    if (silenceMatches(silence.matchers, target)) return { key: `silence:${silence.id}`, announceAfter: true, until: silence.endsAt };
  }
  for (const window of await windows(finding.projectId)) {
    const span = maintenanceCovers(window, finding.resourceId, now.getTime());
    if (span) return { key: `maintenance:${window.id}`, announceAfter: window.announceAfter, until: span.to };
  }
  for (const suppressor of suppressors) {
    const hold = await suppressor(finding, now).catch(() => null);
    if (hold) return hold;
  }
  return null;
}

export async function incidentSilence(projectId: string, incidentId: string, now = new Date()): Promise<{ id: string; endsAt: number } | null> {
  const found = (await silences(projectId, now)).find((row) => row.matchers.incidentId === incidentId);
  return found ? { id: found.id, endsAt: found.endsAt } : null;
}

export async function releaseTick(now = new Date()): Promise<void> {
  const held = await prisma.finding.findMany({
    where: { suppressedBy: { not: null }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
    include: { resource: { select: { name: true } }, project: { select: { slug: true } } },
    orderBy: { firstSeenAt: 'asc' },
    take: 200,
  });
  for (const finding of held) {
    const hold = await suppressionFor(finding, now);
    if (hold) {
      if (hold.key !== finding.suppressedBy) await prisma.finding.update({ where: { id: finding.id }, data: { suppressedBy: hold.key } });
      continue;
    }
    if (!finding.announcePending) {
      await prisma.finding.update({ where: { id: finding.id }, data: { suppressedBy: null } });
      continue;
    }
    const claimed = await prisma.finding.updateMany({
      where: { id: finding.id, announcePending: true },
      data: { announcePending: false, suppressedBy: null, notifiedSeverity: finding.severity === 'INFO' ? null : finding.severity },
    });
    if (!claimed.count || finding.severity === 'INFO') continue;
    const released = { ...finding, announcePending: false, suppressedBy: null, notifiedSeverity: finding.severity };
    await releaseFinding(released, finding.resource?.name ?? finding.subject, finding.project.slug);
  }
}
