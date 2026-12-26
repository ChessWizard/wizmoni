import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { EngineFile, WrittenFile } from '@/core/files/claude';
import { writtenFile } from '@/core/files/claude';
import type { FileKind, FileOrigin, FileView } from '@/core/files/model';
import { FILE_LIMITS, cleanFileName, decodeText, isPdf, isZip, maskSecrets, pdfLocked, readImage, textMedia } from '@/core/files/model';
import type { FilePlace } from '@/core/files/places';
import { prisma } from '@/services/db/client';
import { OfficeError, officeKind, officeText } from './office';

export class FileRefused extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'FileRefused';
  }
}

const VIEW = { id: true, name: true, kind: true, mediaType: true, size: true, width: true, height: true, origin: true, masked: true } as const;
export const FILE_VIEW = VIEW;
export type FileRow = Prisma.ClaudeFileGetPayload<{ select: typeof VIEW }>;

export const WAITING_MS = 24 * 3_600_000;

export function fileView(row: FileRow): FileView {
  return { id: row.id, name: row.name, kind: row.kind as FileKind, mediaType: row.mediaType, size: row.size, width: row.width, height: row.height, origin: row.origin as FileOrigin, masked: row.masked };
}

interface Contents {
  kind: FileKind;
  mediaType: string;
  data: Buffer;
  width: number | null;
  height: number | null;
  masked: number;
}

function sized(name: string, size: number, limit: number): void {
  if (size > limit) throw new FileRefused('files.error.size', { name, limit: Math.floor(limit / 1_000_000) });
}

function textContents(name: string, text: string, mediaType: string): Contents {
  const { text: clean, count } = maskSecrets(text, name);
  return { kind: 'text', mediaType, data: Buffer.from(clean, 'utf8'), width: null, height: null, masked: count };
}

const isHeic = (data: Buffer) => /^ftyp(?:hei|hev|mif1|msf1|avif)/.test(data.toString('latin1', 4, 12));

export function readContents(name: string, data: Buffer): Contents {
  if (!data.length) throw new FileRefused('files.error.empty', { name });
  const image = readImage(data);
  if (image) {
    sized(name, data.length, FILE_LIMITS.image);
    if (Math.max(image.width, image.height) > FILE_LIMITS.side) throw new FileRefused('files.error.side', { name, side: FILE_LIMITS.side });
    return { kind: 'image', mediaType: image.mediaType, data, width: image.width, height: image.height, masked: 0 };
  }
  if (isHeic(data)) throw new FileRefused('files.error.heic', { name });
  if (isPdf(data)) {
    sized(name, data.length, FILE_LIMITS.pdf);
    if (pdfLocked(data.toString('latin1'))) throw new FileRefused('files.error.pdfLocked', { name });
    return { kind: 'pdf', mediaType: 'application/pdf', data, width: null, height: null, masked: 0 };
  }
  if (isZip(data)) {
    sized(name, data.length, FILE_LIMITS.office);
    const office = officeKind(data);
    if (!office) throw new FileRefused('files.error.type', { name });
    try {
      const text = officeText(data, office);
      if (!text.trim()) throw new FileRefused('files.error.noText', { name });
      return textContents(name, text, 'text/markdown');
    } catch (error) {
      if (error instanceof OfficeError) throw new FileRefused(error.reason === 'large' ? 'files.error.officeLarge' : 'files.error.officeBroken', { name });
      throw error;
    }
  }
  sized(name, data.length, FILE_LIMITS.text);
  const text = decodeText(data);
  if (text === null) throw new FileRefused('files.error.type', { name });
  if (!text.trim()) throw new FileRefused('files.error.empty', { name });
  return textContents(name, text, textMedia(name));
}

export interface Upload {
  place: FilePlace;
  projectId: string | null;
  ownerId: string;
  name: string;
  data: Buffer;
}

const unattached = { messageId: null, analysisId: null, adviceMessageId: null } as const;

export async function storeUpload(upload: Upload): Promise<FileView> {
  const name = cleanFileName(upload.name);
  const contents = readContents(name, upload.data);
  const waiting = await prisma.claudeFile.aggregate({ where: { ownerId: upload.ownerId, ...unattached, origin: 'person', createdAt: { gte: new Date(Date.now() - WAITING_MS) } }, _count: true, _sum: { size: true } });
  if (waiting._count >= FILE_LIMITS.waiting || (waiting._sum.size ?? 0) + contents.data.length > FILE_LIMITS.waitingBytes) throw new FileRefused('files.error.waiting');
  const row = await prisma.claudeFile.create({
    data: {
      projectId: upload.projectId,
      ownerId: upload.ownerId,
      place: upload.place,
      name,
      kind: contents.kind,
      mediaType: contents.mediaType,
      size: contents.data.length,
      sha256: createHash('sha256').update(contents.data).digest('hex'),
      width: contents.width,
      height: contents.height,
      masked: contents.masked,
      data: new Uint8Array(contents.data),
    },
    select: VIEW,
  });
  return fileView(row);
}

export async function dropUpload(id: string, ownerId: string): Promise<boolean> {
  const { count } = await prisma.claudeFile.deleteMany({ where: { id, ownerId, ...unattached } });
  return count > 0;
}

export function fileIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64);
  return [...new Set(ids)];
}

export interface Claim {
  ownerId: string;
  place: FilePlace;
  projectId: string | null;
}

export async function claimFiles(ids: readonly string[], claim: Claim): Promise<FileView[]> {
  if (!ids.length) return [];
  if (ids.length > FILE_LIMITS.perMessage) throw new FileRefused('files.error.count', { limit: FILE_LIMITS.perMessage });
  const rows = await prisma.claudeFile.findMany({ where: { id: { in: [...ids] }, ownerId: claim.ownerId, place: claim.place, projectId: claim.projectId, origin: 'person', ...unattached }, select: VIEW });
  if (rows.length !== ids.length) throw new FileRefused('files.error.gone');
  if (rows.reduce((sum, row) => sum + row.size, 0) > FILE_LIMITS.message) throw new FileRefused('files.error.total', { limit: Math.floor(FILE_LIMITS.message / 1_000_000) });
  return ids.map((id) => fileView(rows.find((row) => row.id === id)!));
}

export async function attachFiles(ids: readonly string[], to: { messageId: string } | { analysisId: string } | { adviceMessageId: string }): Promise<void> {
  if (ids.length) await prisma.claudeFile.updateMany({ where: { id: { in: [...ids] }, ...unattached }, data: to });
}

export async function copyAnalysisFiles(from: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO "ClaudeFile" ("id", "projectId", "ownerId", "place", "origin", "name", "kind", "mediaType", "size", "sha256", "width", "height", "masked", "data")
    SELECT gen_random_uuid()::text, "projectId", "ownerId", "place", "origin", "name", "kind", "mediaType", "size", "sha256", "width", "height", "masked", "data"
    FROM "ClaudeFile" WHERE "analysisId" = ${from} AND "origin" = 'person'
    RETURNING "id"`;
  return rows.map((row) => row.id);
}

export async function engineFiles(ids: readonly string[]): Promise<EngineFile[]> {
  if (!ids.length) return [];
  const rows = await prisma.claudeFile.findMany({ where: { id: { in: [...ids] } }, select: { ...VIEW, data: true } });
  return ids.flatMap((id) => {
    const row = rows.find((item) => item.id === id);
    if (!row) return [];
    const data = Buffer.from(row.data);
    return [{ name: row.name, kind: row.kind as FileKind, mediaType: row.mediaType, size: row.size, width: row.width, height: row.height, data: row.kind === 'text' ? '' : data.toString('base64'), text: row.kind === 'text' ? data.toString('utf8') : null }];
  });
}

export async function saveWritten(input: { projectId: string | null; ownerId: string | null; place: FilePlace; file: WrittenFile; messageId?: string }): Promise<{ file: FileView } | { error: string }> {
  const checked = writtenFile(input.file);
  if ('error' in checked) return checked;
  const { text, count } = maskSecrets(checked.content, checked.name);
  const data = Buffer.from(text, 'utf8');
  const row = await prisma.claudeFile.create({
    data: {
      projectId: input.projectId,
      ownerId: input.ownerId,
      place: input.place,
      origin: 'claude',
      name: checked.name,
      kind: 'text',
      mediaType: textMedia(checked.name),
      size: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      masked: count,
      data: new Uint8Array(data),
      ...(input.messageId ? { messageId: input.messageId } : {}),
    },
    select: VIEW,
  });
  return { file: fileView(row) };
}

export async function filesOfMessages(messageIds: readonly string[]): Promise<Map<string, FileView[]>> {
  const out = new Map<string, FileView[]>();
  if (!messageIds.length) return out;
  const rows = await prisma.claudeFile.findMany({ where: { messageId: { in: [...messageIds] } }, orderBy: { createdAt: 'asc' }, select: { ...VIEW, messageId: true } });
  for (const row of rows) out.set(row.messageId!, [...(out.get(row.messageId!) ?? []), fileView(row)]);
  return out;
}

export async function filesOfAdvice(messageIds: readonly string[]): Promise<Map<string, FileView[]>> {
  const out = new Map<string, FileView[]>();
  if (!messageIds.length) return out;
  const rows = await prisma.claudeFile.findMany({ where: { adviceMessageId: { in: [...messageIds] } }, orderBy: { createdAt: 'asc' }, select: { ...VIEW, adviceMessageId: true } });
  for (const row of rows) out.set(row.adviceMessageId!, [...(out.get(row.adviceMessageId!) ?? []), fileView(row)]);
  return out;
}

export async function filesOfAnalyses(analysisIds: readonly string[]): Promise<Map<string, FileView[]>> {
  const out = new Map<string, FileView[]>();
  if (!analysisIds.length) return out;
  const rows = await prisma.claudeFile.findMany({ where: { analysisId: { in: [...analysisIds] } }, orderBy: { createdAt: 'asc' }, select: { ...VIEW, analysisId: true } });
  for (const row of rows) out.set(row.analysisId!, [...(out.get(row.analysisId!) ?? []), fileView(row)]);
  return out;
}

export async function sweepFiles(now = Date.now()): Promise<number> {
  const { count } = await prisma.claudeFile.deleteMany({ where: { ...unattached, createdAt: { lt: new Date(now - WAITING_MS) } } });
  return count;
}
