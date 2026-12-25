import { readCapped } from '@/services/ingest/body';
import { refuse, reply } from '@/services/onprem/api';
import { PUSH_MAX, sessionOf } from '@/services/remote/api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const session = sessionOf(request);
  if (session instanceof Response) return session;
  const body = await readCapped(request, PUSH_MAX);
  if (!body) return refuse('The request is too large.', 413, 'size');
  try {
    return reply({ next: session.push(body) });
  } catch {
    return refuse('The message cannot be read.', 400, 'message');
  }
}
