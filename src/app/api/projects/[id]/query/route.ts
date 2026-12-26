import { isDashboardRange, queryDefinitionSchema, readDashboardWindow } from '@/core/dashboards/model';
import { apiFeature } from '@/services/auth/guard';
import { runWidgetQuery } from '@/services/dashboards/query';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('resources.explorer', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { definition?: unknown; range?: unknown; from?: unknown; to?: unknown; fresh?: unknown };
  const definition = queryDefinitionSchema.safeParse(body.definition);
  if (!definition.success) return Response.json({ error: 'dashboards.error.query' }, { status: 400 });
  const custom = body.from !== undefined || body.to !== undefined ? readDashboardWindow(body.from, body.to, Date.now()) : null;
  if ((body.from !== undefined || body.to !== undefined) && !custom) return Response.json({ error: 'dashboards.period.error' }, { status: 400 });
  const window = custom ? { from: Math.floor(custom.from / 1000), to: Math.ceil(custom.to / 1000) } : null;
  const outcome = await runWidgetQuery({ projectId: id, definition: definition.data, range: isDashboardRange(body.range) ? body.range : '6h', window, fresh: body.fresh === true, user });
  if ('error' in outcome) return Response.json({ error: outcome.error, ...(outcome.source ? { source: outcome.source } : {}) }, { status: outcome.status });
  return Response.json(outcome);
}
