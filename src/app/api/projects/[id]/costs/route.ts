import { dayKey, parseCostQuery } from '@/core/costs/query';
import { apiAccess } from '@/services/auth/guard';
import { costReport } from '@/services/costs/read';
import { prisma } from '@/services/db/client';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiAccess('costs', 'view', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const project = await prisma.project.findUnique({ where: { id }, select: { id: true } });
  if (!project) return new Response('not found', { status: 404 });
  const now = Date.now();
  const query = parseCostQuery(Object.fromEntries(new URL(request.url).searchParams), dayKey(now));
  return Response.json(await costReport(project.id, query, now));
}
