import { clientIp } from '@/core/dashboards/share';
import { isListFormat } from '@/core/security/block-lists';
import { readBlockedList } from '@/services/security/block-places';

export const dynamic = 'force-dynamic';

/** The addresses blocked in wizmoni, for a server that puts them in place itself. The key in the address is the only sign-in. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const asked = new URL(request.url).searchParams;
  const format = asked.get('format') ?? 'text';
  if (!isListFormat(format)) return new Response('Unknown format\n', { status: 400 });
  const answer = await readBlockedList(id, { key: asked.get('key') ?? '', format, confirm: asked.get('confirm') === '1', seen: request.headers.get('if-none-match'), from: clientIp(request.headers) });
  if (!answer) return new Response('Not found\n', { status: 404 });
  const headers = { etag: answer.tag, 'cache-control': 'private, no-cache', 'x-robots-tag': 'noindex' };
  return answer.status === 304 ? new Response(null, { status: 304, headers }) : new Response(answer.body, { headers: { ...headers, 'content-type': answer.type } });
}
