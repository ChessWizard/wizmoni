import { currentUser } from '@/services/auth/session';
import { storedAppearance } from '@/services/panel/appearance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await currentUser())) return new Response('unauthorized', { status: 401 });
  const { look, mode } = await storedAppearance();
  return Response.json({ look, mode }, { headers: { 'Cache-Control': 'no-store' } });
}
