import { reply } from '@/services/onprem/api';
import { sessionOf } from '@/services/remote/api';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const session = sessionOf(request);
  if (session instanceof Response) return session;
  session.close('left');
  return reply({ ok: true });
}
