import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { prisma } from '@/services/db/client';
import { underHome } from '@/services/paths';
import { withBasePath } from '@/shared/lib/base-path';

/**
 * How this installation presents itself: its name, a line about what it watches, a logo
 * and a favicon. The images are uploaded from a browser and kept under wizmoni's own data
 * folder (`/data` in the container) rather than in `public/`, which is part of the image
 * and is lost on every redeploy; a route serves them. Without one, wizmoni's own mark shows.
 */
export type BrandKind = 'logo' | 'favicon';

export interface Branding {
  name: string;
  description: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  custom: boolean;
}

export const DEFAULT_BRAND_NAME = 'wizmoni';
export const BRAND_IMAGE_MAX_BYTES = 1024 * 1024;

const storedSchema = z.object({
  name: z.string().trim().max(60).default(''),
  description: z.string().trim().max(240).default(''),
  logoUrl: z.string().trim().max(500).default(''),
  faviconUrl: z.string().trim().max(500).default(''),
  logoFile: z.string().nullable().default(null),
  faviconFile: z.string().nullable().default(null),
  version: z.number().int().default(1),
});
export type StoredBranding = z.infer<typeof storedSchema>;

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
};

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export function brandImageExtension(mime: string): string | null {
  return EXTENSIONS[mime] ?? null;
}

function brandingDir(): string {
  return underHome('branding');
}

export async function storedBranding(): Promise<StoredBranding> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: 'branding' } });
    return storedSchema.parse(row?.value ?? {});
  } catch {
    return storedSchema.parse({});
  }
}

export async function saveStoredBranding(value: StoredBranding): Promise<void> {
  const parsed = storedSchema.parse(value);
  await prisma.setting.upsert({ where: { key: 'branding' }, create: { key: 'branding', value: parsed }, update: { value: parsed } });
}

export async function branding(): Promise<Branding> {
  const stored = await storedBranding();
  const logoUrl = stored.logoFile ? withBasePath(`/api/brand/logo?v=${stored.version}`) : null;
  const faviconUrl = stored.faviconFile ? withBasePath(`/api/brand/favicon?v=${stored.version}`) : null;
  return {
    name: stored.name || DEFAULT_BRAND_NAME,
    description: stored.description || null,
    logoUrl,
    faviconUrl,
    custom: Boolean(stored.name || logoUrl),
  };
}

/** Write an uploaded image and return its file name; any earlier image of that kind is removed. */
export async function saveBrandImage(kind: BrandKind, data: Buffer, mime: string): Promise<string> {
  const extension = brandImageExtension(mime);
  if (!extension) throw new Error('brand.error.type');
  if (data.byteLength > BRAND_IMAGE_MAX_BYTES) throw new Error('brand.error.size');
  await mkdir(brandingDir(), { recursive: true });
  await removeBrandImages(kind);
  const name = `${kind}${extension}`;
  await writeFile(join(/*turbopackIgnore: true*/ brandingDir(), name), data);
  return name;
}

export async function removeBrandImages(kind: BrandKind): Promise<void> {
  let names: string[];
  try {
    names = await readdir(brandingDir());
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith(`${kind}.`)) await unlink(join(/*turbopackIgnore: true*/ brandingDir(), name)).catch(() => undefined);
  }
}

export async function readBrandImage(kind: BrandKind): Promise<{ data: Buffer; mime: string } | null> {
  const stored = await storedBranding();
  const name = kind === 'logo' ? stored.logoFile : stored.faviconFile;
  if (!name || name.includes('/') || name.includes('..')) return null;
  const mime = MIME_TYPES[extname(name).toLowerCase()];
  if (!mime) return null;
  try {
    return { data: await readFile(join(/*turbopackIgnore: true*/ brandingDir(), name)), mime };
  } catch {
    return null;
  }
}
