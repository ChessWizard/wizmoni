import { apiUser } from '@/services/auth/guard';
import { onCallPayload } from '@/services/oncall/mobile';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await apiUser('view');
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json(await onCallPayload(user), { headers: { 'Cache-Control': 'no-store' } });
}
