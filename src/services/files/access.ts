import { analysisReaders } from '@/core/claude/readers';
import type { FilePlace } from '@/core/files/places';
import { FILE_PLACES, isFilePlace } from '@/core/files/places';
import { apiAccess, apiAnyFeature, apiUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';

export async function uploaderFor(place: FilePlace, projectId: string | null): Promise<{ id: string } | null> {
  if (place === 'access') return projectId ? null : apiUser('admin');
  const rule = FILE_PLACES[place];
  if (rule.project !== Boolean(projectId)) return null;
  return apiAnyFeature(rule.features, projectId ?? undefined);
}

export interface FileContent {
  id: string;
  name: string;
  kind: string;
  origin: string;
  mediaType: string;
  source: string | null;
  createdAt: Date;
  data: Uint8Array<ArrayBuffer>;
}

export async function readableFile(id: string): Promise<FileContent | null> {
  const row = await prisma.claudeFile.findUnique({
    where: { id },
    select: { id: true, ownerId: true, place: true, origin: true, projectId: true, message: { select: { session: { select: { projectId: true } } } }, analysis: { select: { projectId: true, kind: true } }, adviceMessage: { select: { advice: { select: { createdById: true } } } }, botMessageId: true },
  });
  if (!row) return null;
  let allowed: { id: string } | null = null;
  if (row.botMessageId) allowed = await apiAnyFeature(['bots.conversations']);
  else if (row.message) allowed = await apiAccess('assistant', 'view', row.message.session.projectId);
  else if (row.analysis) allowed = await apiAnyFeature(analysisReaders(row.analysis.kind), row.analysis.projectId);
  else if (row.adviceMessage) {
    const reader = await uploaderFor('bots', null);
    allowed = reader && reader.id === row.adviceMessage.advice.createdById ? reader : null;
  } else if (isFilePlace(row.place)) {
    const owner = (row.origin === 'claude' || row.origin === 'sandbox') && row.place === 'chat' && row.projectId ? await apiAccess('assistant', 'view', row.projectId) : await uploaderFor(row.place, row.projectId);
    allowed = owner && owner.id === row.ownerId ? owner : null;
  }
  if (!allowed) return null;
  const content = await prisma.claudeFile.findUnique({ where: { id }, select: { id: true, name: true, kind: true, origin: true, mediaType: true, source: true, createdAt: true, data: true } });
  return content ? { ...content, data: new Uint8Array(content.data) } : null;
}
