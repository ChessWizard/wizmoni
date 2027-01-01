import type { FileKind } from './model';
import { extensionOf } from './model';

export const MADE_TYPES = ['pdf', 'docx', 'pptx', 'xlsx', 'png'] as const;
export type MadeType = (typeof MADE_TYPES)[number];

export const MADE_MEDIA: Record<MadeType, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
};

export const MADE_KIND: Record<MadeType, FileKind> = { pdf: 'pdf', docx: 'office', pptx: 'office', xlsx: 'office', png: 'image' };

/** The type of a file that wizmoni makes from the text Claude writes; null for a file that is text itself. */
export function madeType(name: string): MadeType | null {
  const extension = extensionOf(name);
  return (MADE_TYPES as readonly string[]).includes(extension) ? (extension as MadeType) : null;
}
