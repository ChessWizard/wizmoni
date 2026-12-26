import { apiFeature } from '@/services/auth/guard';
import { runExplorer } from '@/services/explorer/run';

export const dynamic = 'force-dynamic';

/** Run one Server Query Explorer query; the answer is shown and dropped, never stored. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('resources.explorer', { resource: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { query?: string; params?: Record<string, unknown>; member?: string | null };
  const outcome = await runExplorer({ resourceId: id, query: String(body.query ?? ''), params: body.params ?? {}, member: body.member || null, user });
  if ('error' in outcome) return Response.json({ error: outcome.error }, { status: outcome.status });
  return Response.json(outcome);
}
