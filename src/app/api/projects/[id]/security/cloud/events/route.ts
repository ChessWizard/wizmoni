import { cloudFailure } from '@/features/security/cloud-failure';
import { apiFeature } from '@/services/auth/guard';
import { EVENT_DAYS, accountEvents } from '@/services/cloudsec';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('security.cloud', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const search = new URL(request.url).searchParams;
  const days = EVENT_DAYS.find((option) => String(option) === search.get('days')) ?? EVENT_DAYS[0];
  try {
    return Response.json({ events: await accountEvents(id, search.get('account') ?? '', days) });
  } catch (error) {
    return Response.json(cloudFailure(error), { status: 502 });
  }
}
