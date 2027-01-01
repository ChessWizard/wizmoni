import { createHash, randomInt } from 'node:crypto';
import { cleanFileName } from '@/core/files/model';
import type { PictureType, PictureView } from '@/core/pictures/model';
import { PICTURE_BYTES_MAX, PICTURE_NAME_MAX, PICTURE_TYPES, isPictureType, pictureId, pictureRef } from '@/core/pictures/model';
import { readPicture } from '@/core/pictures/read';
import { prisma } from '@/services/db/client';

export class PictureRefused extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'PictureRefused';
  }
}

const VIEW = { id: true, name: true, mediaType: true, size: true, width: true, height: true, isMoving: true, createdAt: true } as const;
const LISTED_MAX = 200;
const SIGNS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ID_LENGTH = 24;

const newId = () => Array.from({ length: ID_LENGTH }, () => SIGNS[randomInt(SIGNS.length)]).join('');

interface PictureRow {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  width: number | null;
  height: number | null;
  isMoving: boolean;
  createdAt: Date;
}

function viewOf({ createdAt, ...row }: PictureRow): PictureView {
  const mediaType = row.mediaType as PictureType;
  return { ...row, mediaType, ref: pictureRef(row.id, mediaType), createdAt: createdAt.toISOString() };
}

export async function savePicture({ name: given, data, userId }: { name: string; data: Uint8Array; userId: string | null }): Promise<PictureView> {
  const name = cleanFileName(given, 'picture').slice(0, PICTURE_NAME_MAX);
  if (data.length > PICTURE_BYTES_MAX) throw new PictureRefused('pictures.error.size', { name, limit: PICTURE_BYTES_MAX / 1_000_000 });
  const facts = readPicture(name, data);
  if (typeof facts === 'string') throw new PictureRefused(facts, { name });
  const sha256 = createHash('sha256').update(data).digest('hex');
  const known = await prisma.picture.findUnique({ where: { sha256 }, select: VIEW });
  if (known) return viewOf(known);
  const row = await prisma.picture.upsert({ where: { sha256 }, update: {}, create: { id: newId(), name, ...facts, size: data.length, sha256, data: new Uint8Array(data), createdById: userId }, select: VIEW });
  return viewOf(row);
}

export async function listPictures(): Promise<PictureView[]> {
  return (await prisma.picture.findMany({ orderBy: { createdAt: 'desc' }, take: LISTED_MAX, select: VIEW })).map(viewOf);
}

export interface PictureContent {
  id: string;
  name: string;
  mediaType: PictureType;
  sha256: string;
  data: Uint8Array;
}

export async function pictureContent(value: string): Promise<PictureContent | null> {
  const id = pictureId(value);
  const row = id ? await prisma.picture.findUnique({ where: { id }, select: { id: true, name: true, mediaType: true, sha256: true, data: true } }) : null;
  if (!row || !isPictureType(row.mediaType) || !value.endsWith(`.${PICTURE_TYPES[row.mediaType]}`)) return null;
  return { ...row, mediaType: row.mediaType };
}

export async function pictureUses(id: string): Promise<string[]> {
  const [channels, setups] = await Promise.all([
    prisma.botChannel.findMany({ where: { provider: 'web' }, select: { config: true, bot: { select: { name: true } } } }),
    prisma.sdkSetup.findMany({ select: { name: true, content: true } }),
  ]);
  const holds = (value: unknown) => JSON.stringify(value).includes(`picture:${id}.`);
  return [...new Set([...channels.filter((row) => holds(row.config)).map((row) => row.bot.name), ...setups.filter((row) => holds(row.content)).map((row) => row.name)])];
}

export async function dropPicture(id: string): Promise<PictureView | null> {
  const row = await prisma.picture.findUnique({ where: { id }, select: VIEW });
  if (!row) return null;
  const uses = await pictureUses(id);
  if (uses.length) throw new PictureRefused('pictures.error.used', { names: uses.join(', ') });
  await prisma.picture.delete({ where: { id } });
  return viewOf(row);
}

export interface PackedPicture {
  ref: string;
  name: string;
  data: string;
}

export async function packPictures(refs: readonly string[], room: { count: number; chars: number }): Promise<PackedPicture[]> {
  const packed: PackedPicture[] = [];
  let { chars } = room;
  for (const ref of refs.slice(0, room.count)) {
    const picture = await pictureContent(ref);
    const data = picture ? Buffer.from(picture.data).toString('base64') : '';
    if (!picture || data.length > chars) continue;
    chars -= data.length;
    packed.push({ ref, name: picture.name, data });
  }
  return packed;
}

export async function unpackPictures(packed: readonly PackedPicture[], userId: string | null): Promise<Map<string, string>> {
  const arrived = new Map<string, string>();
  for (const { ref, name, data } of packed) {
    try {
      arrived.set(ref, (await savePicture({ name, data: Buffer.from(data, 'base64'), userId })).ref);
    } catch (error) {
      if (!(error instanceof PictureRefused)) throw error;
    }
  }
  return arrived;
}
