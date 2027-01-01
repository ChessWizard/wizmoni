import { cloudFailure } from '@/features/security/cloud-failure';
import { apiFeature } from '@/services/auth/guard';
import { accountView } from '@/services/cloudsec';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('security.cloud', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const search = new URL(request.url).searchParams;
  try {
    return Response.json(await accountView(id, search.get('account') ?? '', search.get('fresh') === '1'));
  } catch (error) {
    return Response.json(cloudFailure(error), { status: 502 });
  }
}
