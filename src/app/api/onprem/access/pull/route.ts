import { jsonBody } from '@/services/onprem/api';
import { bytes, sessionOf } from '@/services/remote/api';
import { noteSeen } from '@/services/remote/links';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const session = sessionOf(request);
  if (session instanceof Response) return session;
  const body = await jsonBody(request, 1_000);
  if (body instanceof Response) return body;
  const after = Number((body as { after?: unknown }).after);
  if (session.proven) void noteSeen(session.link.id).catch(() => undefined);
  return bytes(await session.pull(Number.isSafeInteger(after) && after >= 0 ? after : 0, request.signal));
}
