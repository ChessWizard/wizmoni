import { isDocumentFormat } from '@/core/documents/model';
import { documentName, isExportSource } from '@/core/files/exports';
import { isTimeZone } from '@/core/flows/cron';
import { exportedText } from '@/services/claude/exports';
import { documentLook } from '@/services/documents/render';
import { fileResponse } from '@/services/files/respond';
import { getLocale } from '@/services/panel/locale';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const of = query.get('of');
  const id = query.get('id') ?? '';
  const format = query.get('as');
  const zone = query.get('tz');
  if (!isExportSource(of) || !isDocumentFormat(format) || !id || id.length > 64) return new Response('not found', { status: 404 });
  const made = await exportedText(of, id, format, await documentLook(await getLocale(), zone && isTimeZone(zone) ? zone : undefined));
  if (!made) return new Response('not found', { status: 404 });
  return fileResponse({ body: made.body, mediaType: made.mediaType, name: documentName(made.title, made.extension), download: true, keep: false });
}
