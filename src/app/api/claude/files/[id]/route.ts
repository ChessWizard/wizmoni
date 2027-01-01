import { plainName } from '@/core/documents/model';
import { downloadName, isExportFormat } from '@/core/files/model';
import type { FileKind } from '@/core/files/model';
import { apiUser } from '@/services/auth/guard';
import { converted, shownFile } from '@/services/documents/convert';
import { CannotMake, documentLook } from '@/services/documents/render';
import { readableFile } from '@/services/files/access';
import type { FileContent } from '@/services/files/access';
import { byteRange, fileResponse } from '@/services/files/respond';
import { dropUpload } from '@/services/files/store';
import { getLocale } from '@/services/panel/locale';

export const dynamic = 'force-dynamic';

const PAGES = "frame-ancestors 'self'";
const PLAYED = "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'";

function servedAs(kind: string, mediaType: string): string {
  if (kind !== 'text') return mediaType;
  return mediaType === 'image/svg+xml' ? mediaType : 'text/plain; charset=utf-8';
}

async function madeAs(file: FileContent, format: string): Promise<Response> {
  if (!isExportFormat(format)) return new Response('not found', { status: 404 });
  try {
    const made = converted(file, format, await documentLook(await getLocale(), undefined, file.createdAt.getTime()));
    if (!made) return new Response('not found', { status: 404 });
    return fileResponse({ body: made.body, mediaType: made.mediaType, name: `${file.name.replace(/\.[A-Za-z0-9]{1,10}$/, '') || plainName(file.name)}.${made.extension}`, download: true });
  } catch (error) {
    if (error instanceof CannotMake) return new Response(error.message, { status: 422 });
    throw error;
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const file = await readableFile(id);
  if (!file) return new Response('not found', { status: 404 });
  const query = new URL(request.url).searchParams;
  const format = query.get('as');
  if (format !== null) return madeAs(file, format);
  if (query.get('view') === '1') {
    const shown = shownFile(file, await documentLook(await getLocale(), undefined, file.createdAt.getTime()));
    if (shown.as === 'pdf') return fileResponse({ body: shown.body, mediaType: 'application/pdf', name: `${file.name}.pdf`, policy: PAGES });
    if (shown.as === 'text') return fileResponse({ body: Buffer.from(shown.text, 'utf8'), mediaType: 'text/plain; charset=utf-8', name: `${file.name}.md` });
    if (shown.as === 'list') return Response.json({ files: shown.files }, { headers: { 'cache-control': 'private, max-age=3600' } });
  }
  const download = query.get('download') === '1';
  const range = file.kind === 'media' && !download ? byteRange(request.headers.get('range'), file.data.length) : null;
  return fileResponse({
    body: file.data,
    mediaType: servedAs(file.kind, file.mediaType),
    name: downloadName({ name: file.name, kind: file.kind as FileKind }),
    download,
    range,
    ranges: file.kind === 'media',
    ...(file.kind === 'pdf' ? { policy: PAGES } : file.kind === 'media' ? { policy: PLAYED } : {}),
  });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiUser();
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json({ ok: await dropUpload(id, user.id) });
}
