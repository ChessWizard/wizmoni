import type { CodeHost } from '@/core/delivery/model';
import type { DeployMarker, Finding } from '@prisma/client';
import type { DeployView, VersionInfo } from '@/core/deploys/model';
import { CHANGES_BEFORE_MS, deployLabel, graceUntil, versionChanged } from '@/core/deploys/model';
import type { ResourceDerived } from '@/core/resources/derived';
import { prisma } from '@/services/db/client';
import { incidentSettings } from '@/services/incidents/settings';
import { addSuppressor } from '@/services/incidents/suppress';
import { emitDeploy } from '@/services/delivery/events';

const known = new Map<string, VersionInfo>();
const latestCache = new Map<string, { at: number; marker: Pick<DeployMarker, 'id' | 'at'> | null }>();
const LATEST_TTL_MS = 15_000;

export function versionOf(derived: ResourceDerived | null | undefined): VersionInfo | null {
  if (!derived) return null;
  if ((derived.kind === 'proxy' || derived.kind === 'zitadel') && derived.platformInfo === null) return derived.version ? { revision: derived.version, image: null } : null;
  if (derived.kind === 'webapp' && derived.platform === 'none') return derived.web?.buildId ? { revision: derived.web.buildId, image: null } : null;
  if (derived.kind !== 'worker' && derived.kind !== 'api' && derived.kind !== 'webapp' && derived.kind !== 'proxy' && derived.kind !== 'zitadel') return null;
  const info = derived.platformInfo;
  if (!info?.reachable) return null;
  if (!info.revision && !info.image) return null;
  return { revision: info.revision ?? null, image: info.image ?? null };
}

async function storedVersion(resourceId: string): Promise<VersionInfo | null> {
  const marker = await prisma.deployMarker.findFirst({ where: { resourceId, source: 'platform' }, orderBy: { at: 'desc' }, select: { revision: true, image: true } });
  if (marker && (marker.revision || marker.image)) return { revision: marker.revision, image: marker.image };
  const state = await prisma.resourceState.findUnique({ where: { resourceId }, select: { derived: true } });
  return versionOf(state?.derived as ResourceDerived | null | undefined);
}

export async function noteVersion(resource: { id: string; projectId: string }, derived: ResourceDerived | null | undefined, at = new Date()): Promise<DeployMarker | null> {
  const next = versionOf(derived);
  if (!next) return null;
  const previous = known.get(resource.id) ?? (await storedVersion(resource.id));
  known.set(resource.id, { revision: next.revision ?? previous?.revision ?? null, image: next.image ?? previous?.image ?? null });
  if (!previous || !versionChanged(previous, next)) return null;
  const marker = await prisma.deployMarker.create({
    data: {
      projectId: resource.projectId,
      resourceId: resource.id,
      at,
      source: 'platform',
      revision: next.revision,
      previousRevision: previous.revision,
      image: next.image,
      previousImage: previous.image,
    },
  });
  latestCache.delete(resource.id);
  void emitDeploy({ projectId: marker.projectId, deployId: marker.id, resourceId: marker.resourceId });
  return marker;
}

export async function recordDeploy(input: {
  projectId: string;
  resourceId: string | null;
  source: 'api' | 'manual' | CodeHost;
  at?: Date;
  version?: string | null;
  revision?: string | null;
  image?: string | null;
  description?: string | null;
  link?: string | null;
  author?: string | null;
  pipelineRunId?: string | null;
}): Promise<DeployMarker> {
  const marker = await prisma.deployMarker.create({
    data: {
      projectId: input.projectId,
      resourceId: input.resourceId,
      at: input.at ?? new Date(),
      source: input.source,
      version: input.version || null,
      revision: input.revision || null,
      image: input.image || null,
      description: input.description || null,
      link: input.link || null,
      author: input.author || null,
      pipelineRunId: input.pipelineRunId || null,
    },
  });
  if (input.resourceId) latestCache.delete(input.resourceId);
  void emitDeploy({ projectId: marker.projectId, deployId: marker.id, resourceId: marker.resourceId });
  return marker;
}

export async function resolveResource(projectId: string, reference: string | undefined): Promise<{ id: string } | null | 'missing'> {
  if (!reference) return null;
  const found = await prisma.resource.findFirst({ where: { projectId, OR: [{ id: reference }, { name: reference }] }, select: { id: true } });
  return found ?? 'missing';
}

async function latestDeploy(resourceId: string): Promise<Pick<DeployMarker, 'id' | 'at'> | null> {
  const hit = latestCache.get(resourceId);
  if (hit && Date.now() - hit.at < LATEST_TTL_MS) return hit.marker;
  const marker = await prisma.deployMarker.findFirst({ where: { resourceId }, orderBy: { at: 'desc' }, select: { id: true, at: true } });
  latestCache.set(resourceId, { at: Date.now(), marker });
  return marker;
}

export async function deployHold(finding: Finding, now: Date): Promise<{ key: string; announceAfter: boolean; until: number } | null> {
  if (!finding.resourceId) return null;
  const settings = await incidentSettings(finding.projectId);
  if (!settings.deployGraceMin) return null;
  const marker = await latestDeploy(finding.resourceId);
  if (!marker) return null;
  const until = graceUntil(marker.at.getTime(), settings.deployGraceMin);
  if (now.getTime() >= until || finding.firstSeenAt.getTime() < marker.at.getTime()) return null;
  return { key: `deploy:${marker.id}`, announceAfter: true, until };
}

addSuppressor(deployHold);

function view(marker: DeployMarker & { resource: { name: string } | null }): DeployView {
  return {
    id: marker.id,
    at: marker.at.getTime(),
    resourceId: marker.resourceId,
    resourceName: marker.resource?.name ?? null,
    source: marker.source,
    revision: marker.revision,
    previousRevision: marker.previousRevision,
    image: marker.image,
    previousImage: marker.previousImage,
    version: marker.version,
    description: marker.description,
    link: marker.link,
    author: marker.author,
  };
}

export async function deploysBetween(projectId: string, from: Date, to: Date, resourceIds?: string[], take = 200): Promise<DeployView[]> {
  const rows = await prisma.deployMarker.findMany({
    where: { projectId, at: { gte: from, lte: to }, ...(resourceIds ? { OR: [{ resourceId: { in: resourceIds } }, { resourceId: null }] } : {}) },
    include: { resource: { select: { name: true } } },
    orderBy: { at: 'desc' },
    take,
  });
  return rows.map(view);
}

export async function deploysPage(projectId: string, cursor: string | null, resourceId: string | null, take = 50): Promise<{ items: DeployView[]; next: string | null }> {
  const where = { projectId, ...(resourceId ? { resourceId } : {}) };
  const anchor = cursor ? await prisma.deployMarker.findFirst({ where: { ...where, id: cursor }, select: { id: true } }) : null;
  const rows = await prisma.deployMarker.findMany({
    where,
    include: { resource: { select: { name: true } } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    ...(anchor ? { cursor: { id: anchor.id }, skip: 1 } : {}),
    take: take + 1,
  });
  const items = rows.slice(0, take).map(view);
  return { items, next: rows.length > take ? items[items.length - 1].id : null };
}

export async function incidentChanges(incident: { projectId: string; startedAt: Date; resolvedAt: Date | null }, resourceIds: string[]): Promise<DeployView[]> {
  const from = new Date(incident.startedAt.getTime() - CHANGES_BEFORE_MS);
  const to = incident.resolvedAt ?? new Date();
  return deploysBetween(incident.projectId, from, to, resourceIds.length ? resourceIds : undefined, 30);
}

export async function deleteDeploy(projectId: string, id: string): Promise<boolean> {
  const marker = await prisma.deployMarker.findFirst({ where: { id, projectId } });
  if (!marker) return false;
  await prisma.deployMarker.delete({ where: { id } });
  if (marker.resourceId) latestCache.delete(marker.resourceId);
  return true;
}

export function forgetVersion(resourceId: string): void {
  known.delete(resourceId);
  latestCache.delete(resourceId);
}

export async function resourceDeploys(resourceId: string, from: Date, to: Date): Promise<{ at: number; label: string }[]> {
  const rows = await prisma.deployMarker.findMany({ where: { resourceId, at: { gte: from, lte: to } }, orderBy: { at: 'asc' }, take: 200 });
  return rows.map((row) => ({ at: row.at.getTime(), label: deployLabel(row) }));
}
