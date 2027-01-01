import type { DocumentFormat } from '@/core/documents/model';
import { plainName } from '@/core/documents/model';
import { drawingSvg } from '@/core/drawing/shapes';
import { madeType } from '@/core/files/made';
import type { ExportFormat, FileKind, FileOrigin } from '@/core/files/model';
import { otherFormats, previewOf } from '@/core/files/model';
import { archiveFiles, officeKind, officeText } from '@/services/files/office';
import type { Look, Rendered } from './render';
import { CannotMake, makeFile, pictureOf, previewPdf, renderText } from './render';

export interface StoredFile {
  name: string;
  kind: string;
  origin: string;
  mediaType: string;
  source: string | null;
  data: Uint8Array;
}

const seen = (file: StoredFile) => ({ name: file.name, kind: file.kind as FileKind, origin: file.origin as FileOrigin, mediaType: file.mediaType });

export const fileText = (file: StoredFile): string | null => file.source ?? (file.kind === 'text' ? Buffer.from(file.data).toString('utf8') : null);

function sheetsText(file: StoredFile): string {
  const data = Buffer.from(file.data);
  const office = officeKind(data);
  return office ? officeText(data, office) : '';
}

/** A stored file in another format, or null when it has none; text that cannot be drawn or written says so by CannotMake. */
export function converted(file: StoredFile, format: ExportFormat, look: Look): Rendered | null {
  if (!otherFormats(seen(file)).includes(format)) return null;
  const text = fileText(file);
  if (text === null) return null;
  const type = madeType(file.name);
  if (format === 'svg') {
    const drawing = pictureOf(text, look);
    if (!drawing) throw new CannotMake(`${file.name} could not be drawn.`);
    return { body: Buffer.from(drawingSvg(drawing), 'utf8'), mediaType: 'image/svg+xml', extension: 'svg' };
  }
  if (format === 'png' || format === 'xlsx') return makeFile(`${plainName(file.name) || 'file'}.${format}`, text, look);
  if (type === 'pptx' && format === 'pdf') return { body: previewPdf(file.name, text, look)!, mediaType: 'application/pdf', extension: 'pdf' };
  if (type === 'pptx' || (type && format === 'md')) return { body: Buffer.from(text, 'utf8'), mediaType: 'text/markdown; charset=utf-8', extension: 'md' };
  return renderText({ title: plainName(file.name) || file.name, text: type === 'xlsx' ? sheetsText(file) : text }, format as DocumentFormat, look);
}

export type Shown = { as: 'pdf'; body: Buffer } | { as: 'text'; text: string } | { as: 'list'; files: { name: string; size: number }[] } | { as: 'file' };

/** What the panel shows of a stored file that a browser cannot open by itself. */
export function shownFile(file: StoredFile, look: Look): Shown {
  switch (previewOf(seen(file))) {
    case 'pages': {
      const pages = file.source === null ? null : previewPdf(file.name, file.source, look);
      return pages ? { as: 'pdf', body: pages } : { as: 'text', text: sheetsText(file) };
    }
    case 'extract':
      return { as: 'text', text: sheetsText(file) };
    case 'listing':
      return { as: 'list', files: archiveFiles(Buffer.from(file.data)) };
    default:
      return { as: 'file' };
  }
}
