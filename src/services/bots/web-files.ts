import { createHash } from 'node:crypto';
import type { SharedFile } from '@/core/bots/files';
import { readsShared, sharedLimit } from '@/core/bots/files';
import type { SharedLimits } from '@/core/bots/limits';
import { cleanFileName } from '@/core/files/model';
import { prisma } from '@/services/db/client';
import { FileRefused, readContents } from '@/services/files/store';
import type { SharedSource } from './shared-files';

const PLACE = 'web';

export interface WebUpload {
  name: string;
  mediaType: string;
  data: Buffer;
}

/** Keep the files a person sent in the web chat. They are read first, so a file the assistant cannot open is refused before anything is written. */
export async function storeWebFiles(uploads: readonly WebUpload[], limits: SharedLimits): Promise<SharedFile[]> {
  if (uploads.length > limits.files) throw new FileRefused('files.error.count', { limit: limits.files });
  const read = uploads.map((upload) => {
    const name = cleanFileName(upload.name, 'file');
    const given = { name, mediaType: upload.mediaType };
    const limit = sharedLimit(given, limits);
    if (upload.data.length > limit) throw new FileRefused('files.error.size', { name, limit: limit / 1_000_000 });
    const contents = readContents(name, upload.data);
    if (!readsShared({ name, mediaType: contents.mediaType })) throw new FileRefused('files.error.type', { name });
    return { name, contents };
  });
  const rows = await prisma.$transaction(
    read.map(({ name, contents }) =>
      prisma.claudeFile.create({
        data: { place: PLACE, name, kind: contents.kind, mediaType: contents.mediaType, size: contents.data.length, sha256: createHash('sha256').update(contents.data).digest('hex'), width: contents.width, height: contents.height, masked: contents.masked, data: new Uint8Array(contents.data) },
        select: { id: true, name: true, mediaType: true, size: true },
      }),
    ),
  );
  return rows.map((row) => ({ id: row.id, name: row.name, mediaType: row.mediaType, size: row.size }));
}

export async function attachWebFiles(files: readonly SharedFile[], botMessageId: string): Promise<void> {
  if (files.length) await prisma.claudeFile.updateMany({ where: { id: { in: files.map((file) => file.id) }, place: PLACE, botMessageId: null }, data: { botMessageId } });
}

export async function dropWebFiles(files: readonly SharedFile[]): Promise<void> {
  if (files.length) await prisma.claudeFile.deleteMany({ where: { id: { in: files.map((file) => file.id) }, place: PLACE, botMessageId: null } });
}

export function webFileSource(conversationId: string): SharedSource {
  return {
    place: `web:${conversationId}`,
    read: async (file) => {
      const row = await prisma.claudeFile.findFirst({ where: { id: file.id, place: PLACE, botMessage: { conversationId } }, select: { data: true } });
      if (!row) throw new FileRefused('files.error.gone');
      return Buffer.from(row.data);
    },
  };
}

export interface WebFile {
  name: string;
  mediaType: string;
  data: Buffer;
}

export async function webFileOf(id: string, owner: { botId: string; contactKey: string }): Promise<WebFile | null> {
  const row = await prisma.claudeFile.findFirst({ where: { id, place: PLACE, botMessage: { conversation: { botId: owner.botId, provider: 'web', contactKey: owner.contactKey } } }, select: { name: true, mediaType: true, data: true } });
  return row ? { name: row.name, mediaType: row.mediaType, data: Buffer.from(row.data) } : null;
}
