import { prisma } from '@/services/db/client';
import type { IncidentMessageDetail } from '@/services/notifications/notify';
import { ackUrl } from './links';

const slugs = new Map<string, { at: number; slug: string }>();

export async function projectSlug(projectId: string): Promise<string> {
  const hit = slugs.get(projectId);
  if (hit && Date.now() - hit.at < 60_000) return hit.slug;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } });
  const slug = project?.slug ?? projectId;
  slugs.set(projectId, { at: Date.now(), slug });
  return slug;
}

export async function incidentPath(incident: { projectId: string; number: number }): Promise<string> {
  return `/p/${await projectSlug(incident.projectId)}/incidents/${incident.number}`;
}

export async function incidentMessageDetail(incidentId: string, pagedUserId: string | null = null): Promise<IncidentMessageDetail | null> {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    include: { findings: { select: { id: true, status: true, ruleKey: true, params: true } } },
  });
  if (!incident) return null;
  const lead = incident.findings.find((finding) => finding.id === incident.leadFindingId) ?? incident.findings[0] ?? null;
  const [root, owner] = await Promise.all([
    incident.rootResourceId ? prisma.resource.findUnique({ where: { id: incident.rootResourceId }, select: { name: true } }) : Promise.resolve(null),
    incident.ownerId ? prisma.user.findUnique({ where: { id: incident.ownerId }, select: { name: true } }) : Promise.resolve(null),
  ]);
  return {
    id: incident.id,
    number: incident.number,
    status: incident.status,
    title: incident.title,
    leadRuleKey: lead?.ruleKey ?? null,
    leadParams: (lead?.params ?? {}) as Record<string, string | number>,
    startedAt: incident.startedAt,
    resolvedAt: incident.resolvedAt,
    root: root?.name ?? null,
    findings: incident.findings.length,
    activeFindings: incident.findings.filter((finding) => finding.status !== 'RESOLVED').length,
    owner: owner?.name ?? null,
    ackUrl: incident.status === 'OPEN' ? ackUrl(incident.id, pagedUserId) : null,
  };
}
