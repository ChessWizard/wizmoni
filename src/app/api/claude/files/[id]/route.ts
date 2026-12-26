import { downloadName } from '@/core/files/model';
import type { FileKind } from '@/core/files/model';
import { apiUser } from '@/services/auth/guard';
import { readableFile } from '@/services/files/access';
import { dropUpload } from '@/services/files/store';

export const dynamic = 'force-dynamic';

const INERT = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

function servedAs(kind: string, mediaType: string): string {
  if (kind !== 'text') return mediaType;
  return mediaType === 'image/svg+xml' ? mediaType : 'text/plain; charset=utf-8';
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const file = await readableFile(id);
  if (!file) return new Response('not found', { status: 404 });
  const download = new URL(request.url).searchParams.get('download') === '1';
  const name = downloadName({ name: file.name, kind: file.kind as FileKind });
  return new Response(file.data, {
    headers: {
      'content-type': download ? 'application/octet-stream' : servedAs(file.kind, file.mediaType),
      'content-length': String(file.data.length),
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': file.kind === 'pdf' ? "frame-ancestors 'self'" : INERT,
    },
  });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiUser();
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json({ ok: await dropUpload(id, user.id) });
}
