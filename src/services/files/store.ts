import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { EngineFile, WrittenFile } from '@/core/files/claude';
import { mediaRefusal, sentWhole, writtenFile } from '@/core/files/claude';
import { MADE_KIND, madeType } from '@/core/files/made';
import type { FileKind, FileOrigin, FileView } from '@/core/files/model';
import { FILE_LIMITS, cleanFileName, decodeText, isPdf, isZip, maskSecrets, pdfLocked, readImage, textMedia } from '@/core/files/model';
import { PRODUCED_MAX, archiveType, playableType } from '@/core/files/produced';
import type { FilePlace } from '@/core/files/places';
import { prisma } from '@/services/db/client';
import { CannotMake, documentLook, makeFile } from '@/services/documents/render';
import type { Locale } from '@/shared/i18n/config';
import { DEFAULT_LOCALE } from '@/shared/i18n/config';
import { OFFICE_TYPES, OfficeError, officeKind, officeText } from './office';
import { pdfPages } from './pdf';

export class FileRefused extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'FileRefused';
  }
}

const VIEW = { id: true, name: true, kind: true, mediaType: true, size: true, width: true, height: true, pages: true, origin: true, masked: true } as const;
export const FILE_VIEW = VIEW;
export type FileRow = Prisma.ClaudeFileGetPayload<{ select: typeof VIEW }>;

export const WAITING_MS = 24 * 3_600_000;

export function fileView(row: FileRow): FileView {
  return { id: row.id, name: row.name, kind: row.kind as FileKind, mediaType: row.mediaType, size: row.size, width: row.width, height: row.height, pages: row.pages, origin: row.origin as FileOrigin, masked: row.masked };
}

interface Contents {
  kind: FileKind;
  mediaType: string;
  data: Buffer;
  width: number | null;
  height: number | null;
  pages: number | null;
  masked: number;
}

function sized(name: string, size: number, limit: number): void {
  if (size > limit) throw new FileRefused('files.error.size', { name, limit: Math.floor(limit / 1_000_000) });
}

function textContents(name: string, text: string, mediaType: string): Contents {
  const { text: clean, count } = maskSecrets(text, name);
  return { kind: 'text', mediaType, data: Buffer.from(clean, 'utf8'), width: null, height: null, pages: null, masked: count };
}

const isHeic = (data: Buffer) => /^ftyp(?:hei|hev|mif1|msf1|avif)/.test(data.toString('latin1', 4, 12));

export function readContents(name: string, data: Buffer): Contents {
  if (!data.length) throw new FileRefused('files.error.empty', { name });
  const image = readImage(data);
  if (image) {
    sized(name, data.length, FILE_LIMITS.image);
    if (Math.max(image.width, image.height) > FILE_LIMITS.side) throw new FileRefused('files.error.side', { name, side: FILE_LIMITS.side });
    return { kind: 'image', mediaType: image.mediaType, data, width: image.width, height: image.height, pages: null, masked: 0 };
  }
  if (isHeic(data)) throw new FileRefused('files.error.heic', { name });
  if (isPdf(data)) {
    sized(name, data.length, FILE_LIMITS.pdf);
    if (pdfLocked(data.toString('latin1'))) throw new FileRefused('files.error.pdfLocked', { name });
    const pages = pdfPages(data);
    if (pages !== null && pages > FILE_LIMITS.parts) throw new FileRefused('files.error.pages', { name, count: pages, limit: FILE_LIMITS.parts });
    return { kind: 'pdf', mediaType: 'application/pdf', data, width: null, height: null, pages, masked: 0 };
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

const unattached = { messageId: null, analysisId: null, adviceMessageId: null, botMessageId: null } as const;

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
      pages: contents.pages,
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
  const files = ids.map((id) => fileView(rows.find((row) => row.id === id)!));
  const refusal = mediaRefusal(files);
  if (refusal) throw new FileRefused(refusal.key, refusal.params);
  return files;
}

export async function attachFiles(ids: readonly string[], to: { messageId: string } | { analysisId: string } | { adviceMessageId: string }): Promise<void> {
  if (ids.length) await prisma.claudeFile.updateMany({ where: { id: { in: [...ids] }, ...unattached }, data: to });
}

export async function copyAnalysisFiles(from: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO "ClaudeFile" ("id", "projectId", "ownerId", "place", "origin", "name", "kind", "mediaType", "size", "sha256", "width", "height", "pages", "masked", "data")
    SELECT gen_random_uuid()::text, "projectId", "ownerId", "place", "origin", "name", "kind", "mediaType", "size", "sha256", "width", "height", "pages", "masked", "data"
    FROM "ClaudeFile" WHERE "analysisId" = ${from} AND "origin" = 'person'
    RETURNING "id"`;
  return rows.map((row) => row.id);
}

export async function engineFiles(ids: readonly string[]): Promise<EngineFile[]> {
  if (!ids.length) return [];
  const rows = await prisma.claudeFile.findMany({ where: { id: { in: [...ids] } }, select: { ...VIEW, source: true, data: true } });
  return ids.flatMap((id): EngineFile[] => {
    const row = rows.find((item) => item.id === id);
    if (!row) return [];
    const data = Buffer.from(row.data);
    const facts = { name: row.name, mediaType: row.mediaType, width: row.width, height: row.height, pages: row.pages };
    const text = readableText(row.kind, row.source, data);
    if (text !== null) return [{ ...facts, kind: 'text', size: Buffer.byteLength(text), data: '', text }];
    return [{ ...facts, kind: row.kind as FileKind, size: row.size, data: sentWhole(row.kind as FileKind) ? data.toString('base64') : '', text: null }];
  });
}

/** The text Claude can read of a stored file: what it wrote itself, or what an Office file from its sandbox holds. */
export function readableText(kind: string, source: string | null, data: Buffer): string | null {
  if (source !== null) return source;
  if (kind === 'text') return data.toString('utf8');
  if (kind !== 'office') return null;
  try {
    const office = officeKind(data);
    return office ? maskSecrets(officeText(data, office), '').text : null;
  } catch {
    return null;
  }
}

interface Keep {
  projectId: string | null;
  ownerId: string | null;
  place: FilePlace;
  messageId?: string;
}

async function keepFile(input: Keep, origin: FileOrigin, name: string, contents: Contents, source: string | null = null): Promise<FileView> {
  const row = await prisma.claudeFile.create({
    data: {
      projectId: input.projectId,
      ownerId: input.ownerId,
      place: input.place,
      origin,
      name,
      kind: contents.kind,
      mediaType: contents.mediaType,
      size: contents.data.length,
      sha256: createHash('sha256').update(contents.data).digest('hex'),
      width: contents.width,
      height: contents.height,
      pages: contents.pages,
      masked: contents.masked,
      source,
      data: new Uint8Array(contents.data),
      ...(input.messageId ? { messageId: input.messageId } : {}),
    },
    select: VIEW,
  });
  return fileView(row);
}

/** Keeps a file Claude wrote as text. A PDF, Office file or picture is made from that text, which is kept beside it. */
export async function saveWritten(input: Keep & { file: WrittenFile; locale?: Locale }): Promise<{ file: FileView } | { error: string }> {
  const checked = writtenFile(input.file);
  if ('error' in checked) return checked;
  const { text, count } = maskSecrets(checked.content, checked.name);
  const type = madeType(checked.name);
  if (!type) return { file: await keepFile(input, 'claude', checked.name, { kind: 'text', mediaType: textMedia(checked.name), data: Buffer.from(text, 'utf8'), width: null, height: null, pages: null, masked: count }) };
  try {
    const made = makeFile(checked.name, text, await documentLook(input.locale ?? DEFAULT_LOCALE));
    const image = type === 'png' ? readImage(made.body) : null;
    return { file: await keepFile(input, 'claude', checked.name, { kind: MADE_KIND[type], mediaType: made.mediaType, data: made.body, width: image?.width ?? null, height: image?.height ?? null, pages: type === 'pdf' ? pdfPages(made.body) : null, masked: count }, text) };
  } catch (error) {
    if (error instanceof CannotMake) return { error: error.message };
    throw error;
  }
}

function producedContents(name: string, data: Buffer): Contents {
  const plain = { width: null, height: null, pages: null, masked: 0, data };
  const image = readImage(data);
  if (image) return { ...plain, kind: 'image', mediaType: image.mediaType, width: image.width, height: image.height };
  if (isPdf(data)) return { ...plain, kind: 'pdf', mediaType: 'application/pdf', pages: pdfPages(data) };
  const office = isZip(data) ? officeKind(data) : null;
  if (office) return { ...plain, kind: 'office', mediaType: OFFICE_TYPES[office] };
  const archive = archiveType(name, data);
  if (archive) return { ...plain, kind: 'archive', mediaType: archive };
  const playable = playableType(name, data);
  if (playable) return { ...plain, kind: 'media', mediaType: playable };
  const text = data.length <= FILE_LIMITS.text ? decodeText(data) : null;
  if (text?.trim()) return textContents(name, text, textMedia(name));
  return { ...plain, kind: 'other', mediaType: 'application/octet-stream' };
}

/** Keeps a finished file that came out of Claude's sandbox, whatever kind it is. */
export async function saveProduced(input: Keep & { name: string; data: Buffer }): Promise<{ file: FileView } | { error: string }> {
  const name = cleanFileName(input.name);
  if (!input.data.length) return { error: `${name} is empty.` };
  if (input.data.length > PRODUCED_MAX) return { error: `${name} is too large to keep: at most ${Math.floor(PRODUCED_MAX / 1_000_000)} MB.` };
  return { file: await keepFile(input, 'sandbox', name, producedContents(name, input.data)) };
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
