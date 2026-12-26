import { apiFeature } from '@/services/auth/guard';
import { testTalk, testView } from '@/services/bots/tests';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiFeature('bots.try.live'))) return new Response('unauthorized', { status: 401 });
  const test = await testView(id);
  if (!test) return new Response('botflow.live.error.over', { status: 404 });
  const wanted = new URL(request.url).searchParams.get('target') ?? '';
  const target = test.targets.find((item) => item.id === wanted) ?? test.targets[0];
  return Response.json({ test, talk: target ? await testTalk(id, target.id) : null }, { headers: { 'cache-control': 'no-store' } });
}
