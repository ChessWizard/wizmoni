import { z } from 'zod';
import { IMAGE_TYPES, extensionOf, isOffice, languageOf } from '../files/model';

export const SHARED_LIMITS = { files: 5, image: 5_000_000, file: 10_000_000, again: 2, days: 6 } as const;

const sharedFileSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(300).default(''),
  mediaType: z.string().max(200).default(''),
  size: z.number().int().nonnegative().nullable().default(null),
  number: z.string().max(64).optional(),
  url: z.string().max(2000).optional(),
});
export type SharedFile = z.infer<typeof sharedFileSchema>;

export function sharedFiles(meta: unknown): SharedFile[] {
  if (!meta || typeof meta !== 'object' || !('files' in meta) || !Array.isArray(meta.files)) return [];
  return meta.files.flatMap((item) => {
    const parsed = sharedFileSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export type SharedKind = 'image' | 'document' | 'audio' | 'video' | 'other';

const DOCUMENT_TYPES = /^(?:text\/|application\/(?:pdf|json|xml|yaml|x-yaml|sql|csv|vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))\b)/;

export function sharedKind(file: Pick<SharedFile, 'mediaType' | 'name'>): SharedKind {
  const type = file.mediaType.toLowerCase().split(';')[0].trim();
  if ((IMAGE_TYPES as readonly string[]).includes(type)) return 'image';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (DOCUMENT_TYPES.test(type) || extensionOf(file.name) === 'pdf' || extensionOf(file.name) === 'txt' || isOffice(file.name) || languageOf(file.name)) return 'document';
  return 'other';
}

export function readsShared(file: Pick<SharedFile, 'mediaType' | 'name'>): boolean {
  const kind = sharedKind(file);
  return kind === 'image' || kind === 'document';
}

export function sharedLimit(file: Pick<SharedFile, 'mediaType' | 'name'>): number {
  return sharedKind(file) === 'image' ? SHARED_LIMITS.image : SHARED_LIMITS.file;
}

export function sharedName(file: Pick<SharedFile, 'mediaType' | 'name'>): string {
  if (file.name.trim()) return file.name.trim();
  const type = file.mediaType.toLowerCase().split(';')[0].trim();
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'text/plain': 'txt' }[type];
  const kind = sharedKind(file);
  return `${kind === 'image' ? 'photo' : kind === 'other' ? 'file' : kind}${extension ? `.${extension}` : ''}`;
}

export function spokenFiles(files: readonly SharedFile[], words = ''): string {
  return [...files.map((file) => `[${sharedName(file)}]`), words.trim()].filter(Boolean).join(' ');
}

export function wordsBeside(text: string, files: readonly SharedFile[]): string {
  const names = spokenFiles(files);
  return names && text.startsWith(names) ? text.slice(names.length).trim() : text;
}

export const FILE_WITHOUT_WORDS = 'The person sent this without writing anything. Look at it and answer what they most likely need. If that is not clear, say in one sentence what you see and ask what they would like to know.';
