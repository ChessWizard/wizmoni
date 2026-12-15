import { isDashboardRange, queryDefinitionSchema } from '@/core/dashboards/model';
import { apiUser } from '@/services/auth/guard';
import { runWidgetQuery } from '@/services/dashboards/query';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiUser('view', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { definition?: unknown; range?: unknown; fresh?: unknown };
  const definition = queryDefinitionSchema.safeParse(body.definition);
  if (!definition.success) return Response.json({ error: 'dashboards.error.query' }, { status: 400 });
  const outcome = await runWidgetQuery({ projectId: id, definition: definition.data, range: isDashboardRange(body.range) ? body.range : '6h', fresh: body.fresh === true, user });
  if ('error' in outcome) return Response.json({ error: outcome.error }, { status: outcome.status });
  return Response.json(outcome);
}
